import { NextRequest, NextResponse } from 'next/server';
import {
  getListingsForSuburb,
  getRowsNearby,
  haversineKm,
  type PropertyListingRecord,
} from '@/lib/db/queries';
import { getListingsForSuburbAll } from '@/lib/db/listings-inactive';
import { getPriceHistoryFor, priceHistoryKey, type PriceHistoryEntry } from '@/lib/db/price-history';
import { GEO_SCAN_CAP, MAX_RADIUS_KM, SUBURB_SCAN_CAP, pageOf, parsePaging } from '@/lib/listings/page';
import { daysOnMarket, type DaysOnMarketBasis, type LifecycleColumns } from '@/lib/listings/days-on-market';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// Upper sanity bound on a plausible asking price. Drops upstream price anomalies
// while keeping price-less ("Contact Agent") listings, which are legitimate.
const MAX_PLAUSIBLE_PRICE = 50_000_000;

// Rows dedup on (raw_address, source) in the DB, so the same property can appear
// once per feed (Domain, REA Apify, Homely). Collapse to one row per address here,
// keeping whichever source has seen it most recently.
function dedupeByAddress(rows: PropertyListingRecord[]): PropertyListingRecord[] {
  const byAddress = new Map<string, PropertyListingRecord>();
  for (const r of rows) {
    const key = r.raw_address.trim().toLowerCase();
    const existing = byAddress.get(key);
    if (!existing) {
      byAddress.set(key, r);
      continue;
    }
    const existingSeen = existing.last_seen_at ? new Date(existing.last_seen_at).getTime() : 0;
    const candidateSeen = r.last_seen_at ? new Date(r.last_seen_at).getTime() : 0;
    if (candidateSeen > existingSeen) byAddress.set(key, r);
  }
  return Array.from(byAddress.values());
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

interface OnMarketListingResult {
  rawAddress: string;
  suburb: string | null;
  postcode: string | null;
  displayPrice: string | null;
  priceLow: number | null;
  priceHigh: number | null;
  status: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  carSpaces: number | null;
  landAreaSqm: number | null;
  propertyType: string | null;
  latitude: number | null;
  longitude: number | null;
  agencyName: string | null;
  agentName: string | null;
  listingUrl: string | null;
  imageUrl: string | null;
  source: string;
  createdAt: string | null;
  lastSeenAt: string | null;
  listedDate: string | null;
  // Lifecycle (migration 015; R6, R9, R12). Additive only.
  lifecycleStatus: string | null;
  removedAt: string | null;
  daysOnMarket: number | null;
  daysOnMarketBasis: DaysOnMarketBasis;
  priceHistory: PriceHistoryEntry[];
  saleMethod: string | null;
  auctionDate: string | null;
}

// Migration-015 columns; typed here until PropertyListingRecord carries them.
type ListingRow = PropertyListingRecord & LifecycleColumns & {
  lifecycle_status?: string | null;
  sale_method?: string | null;
  auction_date?: string | null;
};

/**
 * GET /api/on-market-listings
 *
 * Current on-market (for-sale) listings around a location, backed by the
 * `property_listings` table (Domain Apify /sale/ feed). Mirrors /api/sold-sales:
 * query by suburb OR by lat/lng+radius.
 *
 * Query params (suburb OR lat/lng required):
 *   suburb  — suburb mode
 *   state   — optional (defaults to "VIC")
 *   lat,lng — radius mode: centre point
 *   radius  — radius mode: kilometres (default 2, max 50; larger values → 400)
 *   sinceDays — optional: only listings first seen within the last N days ("just listed")
 *   includeInactive — optional ('true' | '1'): also return closed rows (active=false)
 *   limit   — optional, rows per page (default 200, max 1000)
 *   offset  — optional, rows to skip (pass the previous response's nextOffset)
 *
 * Response: { total, returned, limit, offset, nextOffset, truncated, complete,
 * count (= returned), results }. truncated:true means more matches exist than
 * this page holds, so "address not in results" does NOT mean "not on market".
 * For a single address use GET /api/listing-status.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const suburb = searchParams.get('suburb') ?? '';
  const state = (searchParams.get('state') ?? 'VIC').toUpperCase();
  const lat = searchParams.get('lat') ? Number(searchParams.get('lat')) : undefined;
  const lng = searchParams.get('lng') ? Number(searchParams.get('lng')) : undefined;
  const radius = searchParams.get('radius') ? Number(searchParams.get('radius')) : 2;
  // Ignore non-finite / negative sinceDays rather than silently distorting the window.
  const sinceDaysRaw = searchParams.get('sinceDays') !== null ? Number(searchParams.get('sinceDays')) : undefined;
  const sinceDays = sinceDaysRaw !== undefined && Number.isFinite(sinceDaysRaw) && sinceDaysRaw >= 0 ? sinceDaysRaw : undefined;
  const paging = parsePaging(searchParams);
  const includeInactive = ['true', '1'].includes(searchParams.get('includeInactive') ?? '');

  // "Just listed" window: keep only rows listed within sinceDays. Prefer the real
  // listed_date, falling back to created_at (first-seen) for rows predating it.
  const sinceMs = sinceDays && sinceDays > 0 ? Date.now() - sinceDays * 86_400_000 : null;
  const withinWindow = (r: PropertyListingRecord) => {
    if (sinceMs === null) return true;
    const stamp = r.listed_date ?? r.created_at;
    if (!stamp) return false;
    const t = new Date(stamp).getTime();
    return Number.isFinite(t) && t >= sinceMs;
  };

  // Sold rows are never on-market, whatever `active` says.
  const notSold = (r: PropertyListingRecord) => includeInactive || (r as ListingRow).lifecycle_status !== 'sold';

  const hasGeo = lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng);
  if (!suburb && !hasGeo) {
    return NextResponse.json(
      { error: 'suburb, or lat & lng, query params are required' },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  if (hasGeo && !(Number.isFinite(radius) && radius > 0 && radius <= MAX_RADIUS_KM)) {
    return NextResponse.json(
      { error: `radius is in km and must be greater than 0 and at most ${MAX_RADIUS_KM} km` },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  try {
    let rows: PropertyListingRecord[];
    let complete: boolean;
    if (hasGeo) {
      const box = await getRowsNearby<PropertyListingRecord>('property_listings', lat!, lng!, radius, GEO_SCAN_CAP);
      complete = box.length < GEO_SCAN_CAP;
      rows = box
        .filter((r) => includeInactive || r.active !== false)
        .filter(notSold)
        .filter(withinWindow)
        .filter((r) => typeof r.latitude === 'number' && typeof r.longitude === 'number'
          && haversineKm(lat!, lng!, r.latitude, r.longitude) <= radius)
        // Sort by distance BEFORE limiting — otherwise arbitrary DB order
        // decides which listings survive the cut in dense areas.
        .sort((a, b) =>
          haversineKm(lat!, lng!, a.latitude as number, a.longitude as number) -
          haversineKm(lat!, lng!, b.latitude as number, b.longitude as number));
    } else if (includeInactive) {
      rows = await getListingsForSuburbAll(suburb, state, SUBURB_SCAN_CAP);
      complete = rows.length < SUBURB_SCAN_CAP;
      rows = rows.filter(withinWindow);
    } else {
      // Suburb mode pushes the sinceDays window into the DB query (before the limit).
      rows = await getListingsForSuburb(suburb, state, SUBURB_SCAN_CAP, { sinceDays });
      complete = rows.length < SUBURB_SCAN_CAP;
      rows = rows.filter(notSold);
    }

    const matches = dedupeByAddress(rows)
      // Lighter touch than sold-sales: only drop garbage price outliers; keep
      // price-less listings ("Contact Agent") since those are legitimate.
      .filter((r) => !(typeof r.price_low === 'number' && r.price_low > MAX_PLAUSIBLE_PRICE));
    // Page last — after distance sort, dedupe and price sanity — so total counts
    // distinct listings and each page holds the next N closest/newest.
    const { items, meta } = pageOf(matches, paging, complete);
    const page = items as ListingRow[];
    const history = await getPriceHistoryFor('listings', page);
    const now = new Date();

    const results: OnMarketListingResult[] = page.map((r) => ({
      rawAddress: r.raw_address,
      suburb: r.suburb ?? null,
      postcode: r.postcode ?? null,
      displayPrice: r.display_price ?? null,
      priceLow: r.price_low ?? null,
      priceHigh: r.price_high ?? null,
      status: r.status ?? null,
      bedrooms: r.bedrooms ?? null,
      bathrooms: r.bathrooms ?? null,
      carSpaces: r.car_spaces ?? null,
      landAreaSqm: r.land_area_sqm ?? null,
      propertyType: r.property_type ?? null,
      latitude: r.latitude ?? null,
      longitude: r.longitude ?? null,
      agencyName: r.agency_name ?? null,
      agentName: r.agent_name ?? null,
      listingUrl: r.listing_url ?? null,
      imageUrl: r.image_url ?? null,
      source: r.source,
      createdAt: r.created_at ?? null,
      lastSeenAt: r.last_seen_at ?? null,
      listedDate: r.listed_date ?? null,
      lifecycleStatus: r.lifecycle_status ?? null,
      removedAt: r.removed_at ?? null,
      ...daysOnMarket(r, now),
      priceHistory: history.get(priceHistoryKey(r)) ?? [],
      saleMethod: r.sale_method ?? null,
      auctionDate: r.auction_date ?? null,
    }));

    return NextResponse.json(
      { suburb: suburb || null, state, count: results.length, ...meta, results },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err) {
    console.error('[on-market-listings] error:', err);
    return NextResponse.json(
      { error: 'Failed to fetch on-market listings' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

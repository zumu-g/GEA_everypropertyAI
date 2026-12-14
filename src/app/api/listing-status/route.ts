import { NextRequest, NextResponse } from 'next/server';
import { parseAddress, toSlug } from '@/lib/utils/address';
import { findActiveBySlug, findSalesBySlug, type ActiveFeedRow, type SaleRow } from '@/lib/db/listing-status';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

const EMPTY = { listing_type: null, agency: null, agent_name: null, price_text: null, listing_url: null, first_seen: null, last_seen: null, lifecycle_status: null };

interface Sale { date: string; price: number | null; agency: string | null }

// Feeds record the same sale separately; keep one per date, preferring the row with a price.
function salesHistory(rows: SaleRow[]): Sale[] {
  const byDate = new Map<string, Sale>();
  for (const r of rows) {
    if (!r.sale_date) continue;
    const prev = byDate.get(r.sale_date);
    const price = r.sale_price === null || r.sale_price === undefined ? null : Number(r.sale_price);
    byDate.set(r.sale_date, { date: r.sale_date, price: prev?.price ?? price, agency: prev?.agency ?? r.agency_name ?? null });
  }
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

const newestFirst = (a: ActiveFeedRow, b: ActiveFeedRow) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? '');

/**
 * GET /api/listing-status?address=<free text Victorian address>
 *
 * Is this exact address on the market (for sale or for rent) right now? Matches
 * on the normalised address slug, so "Cct" = "Circuit", the unit is part of the
 * key ("2/18" ≠ "18") and the street number must match exactly. The address
 * needs a street number, suburb, VIC and postcode.
 *
 * Also returns sales (newest first, one per sale date) and last_sale, so one
 * fast call answers both "has it sold recently?" and "is it on the market?".
 *
 * check: 'complete'     → on_market is a definite true/false (200)
 * check: 'inconclusive' → a lookup failed; on_market is null (503). Never read
 *                         this as "not on market".
 */
export async function GET(request: NextRequest) {
  const address = request.nextUrl.searchParams.get('address')?.trim() ?? '';
  const parsed = address ? parseAddress(address) : null;
  if (!parsed?.streetNumber || !parsed.streetName || !parsed.suburb || !/^\d{4}$/.test(parsed.postcode ?? '')) {
    return NextResponse.json(
      { error: 'address must be a full Victorian address: street number, street, suburb, VIC, postcode' },
      { status: 400, headers: CORS_HEADERS }
    );
  }
  if (parsed.state !== 'VIC') {
    return NextResponse.json({ error: 'only Victorian (VIC) addresses are supported' }, { status: 400, headers: CORS_HEADERS });
  }
  const slug = toSlug(parsed);

  const [sales, rentals, sold] = await Promise.allSettled([
    findActiveBySlug('property_listings', slug),
    findActiveBySlug('property_rentals', slug),
    findSalesBySlug(slug),
  ]);
  if (sales.status === 'rejected' || rentals.status === 'rejected' || sold.status === 'rejected') {
    const reason = [sales, rentals, sold].flatMap((r) => (r.status === 'rejected' ? [String(r.reason?.message ?? r.reason)] : []));
    console.error('[listing-status] lookup failed:', reason.join('; '));
    return NextResponse.json(
      { address, slug, check: 'inconclusive', on_market: null, reason: 'listing lookup failed; retry later', ...EMPTY, sales: null, last_sale: null },
      { status: 503, headers: CORS_HEADERS }
    );
  }

  // Sold rows can still carry active=true until the sweep closes them.
  const live = (rows: ActiveFeedRow[]) => rows.filter((r) => r.lifecycle_status !== 'sold').sort(newestFirst);
  const sale = live(sales.value)[0];
  const rental = live(rentals.value)[0];
  const hit = sale ?? rental;
  const body = hit
    ? {
        on_market: true,
        listing_type: sale ? 'sale' : 'rental',
        agency: hit.agency_name ?? null,
        agent_name: hit.agent_name ?? null,
        price_text: hit.display_price ?? null,
        listing_url: hit.listing_url ?? null,
        first_seen: hit.created_at ?? null,
        last_seen: hit.last_seen_at ?? null,
        lifecycle_status: hit.lifecycle_status ?? null,
      }
    : { on_market: false, ...EMPTY };
  const history = salesHistory(sold.value);
  return NextResponse.json({ address, slug, check: 'complete', ...body, sales: history, last_sale: history[0] ?? null }, { status: 200, headers: CORS_HEADERS });
}

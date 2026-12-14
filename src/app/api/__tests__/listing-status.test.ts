import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db/listing-status', () => ({ findActiveBySlug: vi.fn(), findSalesBySlug: vi.fn(async () => []) }));

async function call(address: string | null) {
  const { GET } = await import('../listing-status/route');
  const qs = address === null ? '' : `?address=${encodeURIComponent(address)}`;
  const res = await GET(new NextRequest(new URL(`/api/listing-status${qs}`, 'http://localhost:3000')));
  return { res, body: await res.json() };
}

const sale = { raw_address: '18 Kosciuszko Circuit, Clyde VIC 3978', agency_name: 'OBrien Real Estate - Narre Warren', agent_name: 'A Agent', display_price: '$700,000', listing_url: 'https://x', created_at: '2026-11-01T00:00:00Z', last_seen_at: '2026-12-10T00:00:00Z', lifecycle_status: 'active' };

beforeEach(async () => {
  const db = await import('@/lib/db/listing-status');
  vi.mocked(db.findActiveBySlug).mockReset();
  vi.mocked(db.findSalesBySlug).mockReset().mockResolvedValue([]);
});

describe('GET /api/listing-status', () => {
  it('matches "Cct" to Circuit by exact slug and returns the sale listing', async () => {
    const db = await import('@/lib/db/listing-status');
    vi.mocked(db.findActiveBySlug).mockImplementation(async (table) => (table === 'property_listings' ? [sale] : []) as never);
    const { res, body } = await call('18 Kosciuszko Cct, Clyde VIC 3978');
    expect(res.status).toBe(200);
    expect(vi.mocked(db.findActiveBySlug)).toHaveBeenCalledWith('property_listings', '18-kosciuszko-circuit-clyde-vic-3978');
    expect(body).toMatchObject({ check: 'complete', on_market: true, listing_type: 'sale', agency: 'OBrien Real Estate - Narre Warren', agent_name: 'A Agent', price_text: '$700,000', listing_url: 'https://x', first_seen: sale.created_at, last_seen: sale.last_seen_at, lifecycle_status: 'active' });
  });

  it('unit number is part of the match key', async () => {
    const db = await import('@/lib/db/listing-status');
    vi.mocked(db.findActiveBySlug).mockResolvedValue([]);
    await call('Unit 2, 18 Kosciuszko Cct, Clyde VIC 3978');
    expect(vi.mocked(db.findActiveBySlug)).toHaveBeenCalledWith('property_listings', '2-18-kosciuszko-circuit-clyde-vic-3978');
  });

  it('ignores sold rows and returns a complete not-on-market answer', async () => {
    const db = await import('@/lib/db/listing-status');
    vi.mocked(db.findActiveBySlug).mockResolvedValue([{ ...sale, lifecycle_status: 'sold' }] as never);
    const { body } = await call('18 Kosciuszko Cct, Clyde VIC 3978');
    expect(body).toMatchObject({ check: 'complete', on_market: false, listing_type: null, agency: null });
  });

  it('a failed lookup is inconclusive, never "not on market"', async () => {
    const db = await import('@/lib/db/listing-status');
    vi.mocked(db.findActiveBySlug).mockImplementation(async (table) => { if (table === 'property_rentals') throw new Error('timeout'); return []; });
    const { res, body } = await call('18 Kosciuszko Cct, Clyde VIC 3978');
    expect(res.status).toBe(503);
    expect(body).toMatchObject({ check: 'inconclusive', on_market: null });
  });

  it('rejects a missing, unparseable or non-Victorian address', async () => {
    expect((await call(null)).res.status).toBe(400);
    expect((await call('Kosciuszko Cct')).res.status).toBe(400);
    expect((await call('18 George St, Sydney NSW 2000')).res.status).toBe(400);
  });

  it('returns the sale history newest first, one entry per sale date, with last_sale', async () => {
    const db = await import('@/lib/db/listing-status');
    vi.mocked(db.findActiveBySlug).mockResolvedValue([]);
    vi.mocked(db.findSalesBySlug).mockResolvedValue([
      { sale_date: '2019-12-20', sale_price: null, agency_name: null, source: 'profile-crawl' },
      { sale_date: '2022-04-12', sale_price: null, agency_name: null, source: 'domain-apify' },
      { sale_date: '2022-04-12', sale_price: 950000, agency_name: 'Agency X', source: 'domain-web-unlocker' },
    ] as never);
    const { body } = await call('295 Tynong North Rd, Tynong North VIC 3813');
    expect(vi.mocked(db.findSalesBySlug)).toHaveBeenCalledWith('295-tynong-north-road-tynong-north-vic-3813');
    expect(body.sales).toEqual([
      { date: '2022-04-12', price: 950000, agency: 'Agency X' },
      { date: '2019-12-20', price: null, agency: null },
    ]);
    expect(body.last_sale).toEqual(body.sales[0]);
    expect(body).toMatchObject({ check: 'complete', on_market: false });
  });

  it('a failed sales lookup is inconclusive too', async () => {
    const db = await import('@/lib/db/listing-status');
    vi.mocked(db.findActiveBySlug).mockResolvedValue([]);
    vi.mocked(db.findSalesBySlug).mockRejectedValue(new Error('timeout'));
    const { res, body } = await call('295 Tynong North Rd, Tynong North VIC 3813');
    expect(res.status).toBe(503);
    expect(body).toMatchObject({ check: 'inconclusive', sales: null, last_sale: null });
  });
});

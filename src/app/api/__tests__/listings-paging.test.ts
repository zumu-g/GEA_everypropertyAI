import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db/queries', () => ({
  getListingsForSuburb: vi.fn(),
  getRentalsForSuburb: vi.fn(),
  getRowsNearby: vi.fn(async () => []),
  haversineKm: () => 0,
}));
vi.mock('@/lib/db/listings-inactive', () => ({ getListingsForSuburbAll: vi.fn(), getRentalsForSuburbAll: vi.fn() }));
vi.mock('@/lib/db/price-history', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/price-history')>('@/lib/db/price-history');
  return { priceHistoryKey: actual.priceHistoryKey, getPriceHistoryFor: vi.fn(async () => new Map()) };
});

async function call(route: 'on-market-listings' | 'rental-listings', query: string) {
  const { GET } = await import(`../${route}/route`);
  const res = await GET(new NextRequest(new URL(`/api/${route}?${query}`, 'http://localhost:3000')));
  return { res, body: await res.json() };
}

const row = (i: number, source = 'domain') => ({ raw_address: `${i} Test St, Clyde VIC 3978`, suburb: 'Clyde', state: 'VIC', source, active: true, lifecycle_status: 'active', created_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-10T00:00:00Z' });

beforeEach(async () => {
  const q = await import('@/lib/db/queries');
  // 250 distinct addresses, 30 of them also seen on a second feed (280 DB rows).
  vi.mocked(q.getListingsForSuburb).mockResolvedValue([...Array.from({ length: 250 }, (_, i) => row(i)), ...Array.from({ length: 30 }, (_, i) => row(i, 'rea'))] as never);
  vi.mocked(q.getRentalsForSuburb).mockResolvedValue(Array.from({ length: 250 }, (_, i) => row(i)) as never);
});

describe.each(['on-market-listings', 'rental-listings'] as const)('GET /api/%s paging', (route) => {
  it('without limit, reports truncated:true and the full distinct total', async () => {
    const { body } = await call(route, 'suburb=Clyde');
    expect(body.results).toHaveLength(200);
    expect(body).toMatchObject({ total: 250, returned: 200, limit: 200, offset: 0, nextOffset: 200, truncated: true, count: 200 });
  });
  it('offset pages to the end with truncated:false', async () => {
    const { body } = await call(route, 'suburb=Clyde&offset=200');
    expect(body).toMatchObject({ total: 250, returned: 50, nextOffset: null, truncated: false });
  });
  it('rejects radius over 50 km with an error that says km', async () => {
    const { res, body } = await call(route, 'lat=-38.1&lng=145.3&radius=150');
    expect(res.status).toBe(400);
    expect(body.error).toMatch(/km/);
  });
});

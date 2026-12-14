import { describe, it, expect, vi, afterEach } from 'vitest';
import { PropertyIQClient } from '../client';
import { compactStreet, STREET_ROW_LIMIT } from '../street';

afterEach(() => vi.unstubAllGlobals());

describe('suggestAddresses (VIC only, ported from the 05/11/2026 dist patch)', () => {
  it('asks for VIC by default and drops interstate suggestions', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ suggestions: [{ state: 'VIC', display: 'a' }, { state: 'NSW', display: 'b' }, { state: 'vic', display: 'c' }] }), { status: 200 });
    }));
    const out = await new PropertyIQClient({ baseUrl: 'http://x', token: 't' }).suggestAddresses('1 Main St');
    expect(new URL(urls[0]).searchParams.get('state')).toBe('VIC');
    expect(out.suggestions.map((s) => (s as unknown as { display: string }).display)).toEqual(['a', 'c']);
  });
});

describe('compactStreet', () => {
  const row = (i: number, state = 'VIC', sold: string | null = null) => ({ address: `${i} X St`, state, propertyHref: '/p', lastSaleDate: sold, lastListedDate: null, beds: null });
  it('keeps VIC rows only, history first, capped, without propertyHref or nulls', () => {
    const rows = [...Array.from({ length: 60 }, (_, i) => row(i)), row(99, 'NSW', '2020-01-01'), row(100, 'VIC', '2021-01-01')];
    const out = compactStreet({ rows, streetLabel: 's', locationLabel: 'l' } as never) as { rows: Record<string, unknown>[]; totalRows: number; note?: string };
    expect(out.totalRows).toBe(61);
    expect(out.rows).toHaveLength(STREET_ROW_LIMIT);
    expect(out.rows[0]).toEqual({ address: '100 X St', state: 'VIC', lastSaleDate: '2021-01-01' });
    expect(out.rows.every((r) => r.state === 'VIC' && !('propertyHref' in r))).toBe(true);
    expect(out.note).toMatch(/50 of 61/);
  });
});

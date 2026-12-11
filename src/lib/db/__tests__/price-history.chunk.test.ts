import { describe, it, expect, vi } from 'vitest';

const inCalls: string[][] = [];
vi.mock('../supabase', () => {
  const builder = () => {
    const b: Record<string, unknown> = {};
    for (const m of ['from', 'select', 'eq', 'order']) b[m] = () => b;
    b.in = (col: string, vals: string[]) => { if (col === 'raw_address') inCalls.push(vals); return b; };
    b.range = async () => ({ data: [], error: null });
    return b;
  };
  return { isSupabaseConfigured: () => true, getSupabaseServerClient: () => builder() };
});

describe('getPriceHistoryFor', () => {
  it('splits a large page into bounded address chunks (one huge IN() URL fails after ~10s in prod)', async () => {
    const { getPriceHistoryFor } = await import('../price-history');
    const rows = Array.from({ length: 450 }, (_, i) => ({ raw_address: `${i} Long Street Name, Clyde VIC 3978`, source: 'domain' }));
    await getPriceHistoryFor('listings', rows);
    expect(inCalls.length).toBeGreaterThan(1);
    expect(Math.max(...inCalls.map((c) => c.length))).toBeLessThanOrEqual(100);
    expect(inCalls.flat()).toHaveLength(450);
  });
});

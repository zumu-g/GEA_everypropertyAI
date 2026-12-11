import { describe, it, expect } from 'vitest';
import { parsePaging, pageOf, DEFAULT_LIMIT, MAX_LIMIT } from '../page';

describe('parsePaging', () => {
  it('defaults to limit 200, offset 0; caps limit at 1000; ignores junk', () => {
    expect(parsePaging(new URLSearchParams())).toEqual({ limit: DEFAULT_LIMIT, offset: 0 });
    expect(DEFAULT_LIMIT).toBe(200);
    expect(MAX_LIMIT).toBe(1000);
    expect(parsePaging(new URLSearchParams('limit=5000&offset=20'))).toEqual({ limit: 1000, offset: 20 });
    expect(parsePaging(new URLSearchParams('limit=abc&offset=-3'))).toEqual({ limit: DEFAULT_LIMIT, offset: 0 });
  });
});

describe('pageOf', () => {
  const rows = Array.from({ length: 250 }, (_, i) => i);
  it('reports total, returned and truncated when more rows exist', () => {
    const p = pageOf(rows, { limit: 200, offset: 0 }, true);
    expect(p.items).toHaveLength(200);
    expect(p.meta).toEqual({ total: 250, returned: 200, limit: 200, offset: 0, nextOffset: 200, truncated: true, complete: true });
  });
  it('last page is not truncated', () => {
    const p = pageOf(rows, { limit: 200, offset: 200 }, true);
    expect(p.items).toEqual(rows.slice(200));
    expect(p.meta).toMatchObject({ total: 250, returned: 50, nextOffset: null, truncated: false });
  });
  it('an incomplete scan is always truncated, even on the last page', () => {
    expect(pageOf(rows, { limit: 1000, offset: 0 }, false).meta).toMatchObject({ truncated: true, complete: false });
  });
});

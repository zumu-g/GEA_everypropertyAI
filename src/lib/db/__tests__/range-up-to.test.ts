import { describe, it, expect } from 'vitest';
import { rangeUpTo } from '../range-up-to';

const table = Array.from({ length: 2500 }, (_, i) => i);
const fake = (from: number, to: number) => Promise.resolve({ data: table.slice(from, to + 1), error: null });

describe('rangeUpTo', () => {
  it('pages past the 1000-row server cap up to the requested limit', async () => {
    expect(await rangeUpTo(fake, 2200)).toEqual(table.slice(0, 2200));
    expect(await rangeUpTo(fake, 5000)).toEqual(table);
  });
  it('throws on a DB error instead of returning a partial set', async () => {
    await expect(rangeUpTo(() => Promise.resolve({ data: null, error: { message: 'boom' } }), 10)).rejects.toThrow('boom');
  });
});

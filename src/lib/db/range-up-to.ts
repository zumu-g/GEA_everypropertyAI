/** PostgREST serves at most 1000 rows per request; page with .range() up to `limit`. */
export async function rangeUpTo<T>(
  fetchRange: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  limit: number,
  page = 1000,
): Promise<T[]> {
  const out: T[] = [];
  while (out.length < limit) {
    const want = Math.min(page, limit - out.length);
    const { data, error } = await fetchRange(out.length, out.length + want - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < want) break;
  }
  return out;
}

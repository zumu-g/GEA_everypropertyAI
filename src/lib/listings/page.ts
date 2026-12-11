/** Paging contract shared by the list routes, so no response truncates silently. */
export const DEFAULT_LIMIT = 200;
export const MAX_LIMIT = 1000;

export interface Paging { limit: number; offset: number }

export interface PageMeta {
  /** Distinct matches found (a lower bound when complete is false). */
  total: number;
  returned: number;
  limit: number;
  offset: number;
  /** Pass as ?offset= for the next page; null on the last page. */
  nextOffset: number | null;
  /** True when this response does not hold every match. */
  truncated: boolean;
  /** False when the DB scan hit its own cap, so total itself is incomplete. */
  complete: boolean;
}

export function parsePaging(params: URLSearchParams): Paging {
  const limit = Number(params.get('limit'));
  const offset = Number(params.get('offset'));
  return {
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT,
    offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
  };
}

export function pageOf<T>(rows: T[], { limit, offset }: Paging, complete: boolean): { items: T[]; meta: PageMeta } {
  const items = rows.slice(offset, offset + limit);
  const end = offset + items.length;
  const more = end < rows.length;
  return {
    items,
    meta: { total: rows.length, returned: items.length, limit, offset, nextOffset: more ? end : null, truncated: more || !complete, complete },
  };
}

/** Radius is in km; anything wider is almost always a metres-for-km mistake. */
export const MAX_RADIUS_KM = 50;

// Rows scanned per request before paging. A scan that hits a cap reports
// complete:false / truncated:true rather than pretending the set is whole.
export const SUBURB_SCAN_CAP = 5000;
export const GEO_SCAN_CAP = 1000; // PostgREST's per-request row cap

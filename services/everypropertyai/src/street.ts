import { GEA_STATE } from "./client.js";
import type { StreetRow } from "./types.js";

export const STREET_ROW_LIMIT = 50;

/** Rows the cap must keep first: addresses with sale or listing history. */
const hasHistory = (r: StreetRow) => r.lastSaleDate !== null || r.lastListedDate !== null;

/** Trim a street result for an LLM caller: Victorian rows only, capped, without the page link or empty fields. */
export function compactStreet<T extends { rows: StreetRow[] }>(result: T) {
  const all = (result.rows ?? []).filter((r) => r.state === GEA_STATE);
  const rows = [...all]
    .sort((x, y) => Number(hasHistory(y)) - Number(hasHistory(x)))
    .slice(0, STREET_ROW_LIMIT)
    .map((row) => Object.fromEntries(Object.entries(row).filter(([k, v]) => k !== "propertyHref" && v !== null)));
  return {
    ...result,
    rows,
    totalRows: all.length,
    ...(all.length > STREET_ROW_LIMIT && {
      note: `Showing ${STREET_ROW_LIMIT} of ${all.length} rows. Add the suburb to the query to narrow the street.`,
    }),
  };
}

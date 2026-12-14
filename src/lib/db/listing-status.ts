import { getSupabaseServerClient } from './supabase';

export interface ActiveFeedRow {
  raw_address: string;
  agency_name: string | null;
  agent_name: string | null;
  display_price: string | null;
  listing_url: string | null;
  created_at: string | null;
  last_seen_at: string | null;
  lifecycle_status: string | null;
}

const LOOKUP_TIMEOUT_MS = 5000;

/**
 * Active feed rows for one exact address slug (indexed). Throws on DB error or
 * timeout so the caller can answer "inconclusive" instead of "not on market".
 */
export async function findActiveBySlug(table: 'property_listings' | 'property_rentals', slug: string): Promise<ActiveFeedRow[]> {
  const { data, error } = await getSupabaseServerClient()
    .from(table)
    .select('raw_address, agency_name, agent_name, display_price, listing_url, created_at, last_seen_at, lifecycle_status')
    .eq('address_slug', slug)
    .eq('active', true)
    .abortSignal(AbortSignal.timeout(LOOKUP_TIMEOUT_MS));
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data ?? []) as ActiveFeedRow[];
}

export interface SaleRow {
  sale_date: string | null;
  sale_price: number | null;
  agency_name: string | null;
  source: string;
}

/** Recorded sales for one exact address slug (indexed), across every feed. Throws on error/timeout. */
export async function findSalesBySlug(slug: string): Promise<SaleRow[]> {
  const { data, error } = await getSupabaseServerClient()
    .from('property_sales')
    .select('sale_date, sale_price, agency_name, source')
    .eq('address_slug', slug)
    .abortSignal(AbortSignal.timeout(LOOKUP_TIMEOUT_MS));
  if (error) throw new Error(`property_sales: ${error.message}`);
  return (data ?? []) as SaleRow[];
}

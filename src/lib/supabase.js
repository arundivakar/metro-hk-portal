import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase environment variables.\n' +
    'Please copy .env.example to .env and fill in your Supabase project URL and anon key.'
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
});

/**
 * Fetch all rows of a query, 1000 at a time (the Supabase API limit).
 * Without a unique order the database may return pages in a different order each
 * time, so rows are skipped or repeated. The key is added after the query's own order.
 * @param {object} queryBuilder - The Supabase query builder object (e.g. supabase.from('...').select('...').gte('...'))
 * @param {string[]} key - Columns that identify a row; needed only for tables without an id
 * @returns {Promise<{data: any[], error: any}>}
 */
export async function fetchAll(queryBuilder, key = ['id']) {
  const step = 1000;
  let allData = [];
  key.forEach((column) => queryBuilder.order(column));
  for (let from = 0; ; from += step) {
    const { data, error } = await queryBuilder.range(from, from + step - 1);
    if (error) return { data: null, error };
    allData = allData.concat(data ?? []);
    if (!data || data.length < step) return { data: allData, error: null };
  }
}

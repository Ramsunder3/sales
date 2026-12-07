import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isCloudConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let cachedClient = null;

/**
 * Returns a singleton Supabase client when VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
 * are configured, or null in pure offline/local mode.
 */
export const getSupabaseClient = () => {
  if (!isCloudConfigured) return null;
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
      realtime: { params: { eventsPerSecond: 10 } }
    });
  }
  return cachedClient;
};

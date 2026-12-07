import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Supabase client when keys are configured, otherwise null (the app runs in demo mode). */
export const supabase: SupabaseClient | null = url && anon ? createClient(url, anon) : null;
export const isSupabase = !!supabase;

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
}

const baseAuthClient = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

export function createUserClient(jwt: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        Authorization: `Bearer ${jwt}`
      }
    }
  });
}

export function createAdminClient(): SupabaseClient | null {
  if (!env.SUPABASE_SECRET_KEY) return null;
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

export async function verifyAccessToken(jwt: string): Promise<AuthUser | null> {
  if (!jwt) return null;
  const { data, error } = await baseAuthClient.auth.getUser(jwt);
  if (error || !data.user) return null;
  const u = data.user;
  const email = u.email ?? '';
  const metaName = typeof u.user_metadata?.full_name === 'string' ? u.user_metadata.full_name.trim() : '';
  return {
    id: u.id,
    email,
    fullName: metaName || email.split('@')[0] || 'User'
  };
}

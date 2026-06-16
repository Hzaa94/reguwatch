import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/**
 * Cookie-bound Supabase client for use in Server Components, Server Actions,
 * and Route Handlers that act on behalf of a signed-in user (e.g. the
 * dashboard). Subject to row-level security.
 *
 * `cookies()` is async in Next 16, so this helper is async too.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // `setAll` is called from a Server Component where cookies are
          // read-only. Safe to ignore when session refresh is handled by
          // middleware/proxy.
        }
      },
    },
  });
}

/**
 * Service-role Supabase client. Bypasses row-level security — use only in
 * trusted server contexts (the cron-triggered ingest pipeline, key
 * management, and the public read API that filters to approved records
 * itself). Never expose the service-role key to the browser.
 */
export function createServiceClient() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

  return createSupabaseClient(SUPABASE_URL, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

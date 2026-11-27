import { createClient } from "@supabase/supabase-js";

const STORAGE_KEY = "multichat-auth-handoff";
export function pkceHandoffClient(
  url: string,
  publishableKey: string,
  initial: Record<string, string> = {},
  persistVerifier?: (snapshot: Record<string, string>) => Promise<void>,
  fetcher?: typeof fetch,
) {
  const storage = new Map(Object.entries(initial));
  return createClient(url, publishableKey, {
    auth: {
      storageKey: STORAGE_KEY,
      flowType: "pkce",
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        async setItem(key, value) {
          storage.set(key, value);
          if (key === STORAGE_KEY + "-code-verifier" && persistVerifier)
            await persistVerifier(Object.fromEntries(storage));
        },
        removeItem: (key) => {
          storage.delete(key);
        },
      },
    },
    ...(fetcher ? { global: { fetch: fetcher } } : {}),
  });
}

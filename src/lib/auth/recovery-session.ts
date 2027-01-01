import { createClient } from "@supabase/supabase-js";

export async function createRecoverySession(hash: string, url: string | undefined, key: string | undefined) {
  const params = new URLSearchParams(hash.slice(1));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (!["recovery", "invite"].includes(params.get("type") ?? "") || !accessToken || !refreshToken) {
    throw new Error("This link is invalid or expired. Please request a new email.");
  }
  if (!url || !key) throw new Error("Password recovery is not configured. Contact support.");

  const client = createClient(url, key, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  if (error || !data.session) throw new Error("This link is invalid or expired. Please request a new email.");
  return client;
}

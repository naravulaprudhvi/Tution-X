// Public frontend configuration for Supabase & OneSignal.
// ONLY public/publishable identifiers live here.
// NEVER place SUPABASE_SERVICE_ROLE_KEY (sb_secret_*) or ONESIGNAL_REST_API_KEY (os_v2_app_*) here.
export const publicConfig = {
  supabaseUrl: "https://qgtfydjhocohbqybiqhg.supabase.co",
  supabaseAnonKey: "sb_publishable_e4OcxtW9bn2nd5rC9WnU5w_sm3EBWFS",
  onesignalAppId: "9238aa0d-00ce-41e2-914a-9ddd63b4577d",
  apiBaseUrl: ""
};

let hydrated = false;

export async function loadPublicConfig() {
  if (hydrated) return publicConfig;
  try {
    const res = await fetch("/api/public-config", {method: "GET"});
    if (res.ok) {
      const json = await res.json();
      if (json.supabaseUrl) publicConfig.supabaseUrl = json.supabaseUrl;
      if (json.supabaseAnonKey) publicConfig.supabaseAnonKey = json.supabaseAnonKey;
      if (json.onesignalAppId) publicConfig.onesignalAppId = json.onesignalAppId;
    }
  } catch {
    // Static hosting fallback uses publicConfig defaults above
  }
  hydrated = true;
  return publicConfig;
}

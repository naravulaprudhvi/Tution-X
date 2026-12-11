// Public frontend configuration for Supabase & OneSignal.
// ONLY public/publishable identifiers live here.
// NEVER place SUPABASE_SERVICE_ROLE_KEY (sb_secret_*) or ONESIGNAL_REST_API_KEY (os_v2_app_*) here.
export const publicConfig = {
  supabaseUrl: "https://qgtfydjhocohbqybiqhg.supabase.co",
  supabaseAnonKey: "sb_publishable_e4OcxtW9bn2nd5rC9WnU5w_sm3EBWFS",
  onesignalAppId: "9238aa0d-00ce-41e2-914a-9ddd63b4577d",
  apiBaseUrl: ""
};

const CACHE_KEY = "tx_public_cfg";
let hydrated = false;
let hydratePromise = null;

function readSessionCache() {
  try {
    if (typeof sessionStorage === "undefined") return;
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.supabaseUrl) publicConfig.supabaseUrl = parsed.supabaseUrl;
    if (parsed?.supabaseAnonKey) publicConfig.supabaseAnonKey = parsed.supabaseAnonKey;
    if (parsed?.onesignalAppId) publicConfig.onesignalAppId = parsed.onesignalAppId;
  } catch {
    // ignore storage errors
  }
}

async function fetchRemoteConfig() {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const res = await fetch("/api/public-config", {method: "GET"});
      if (res.ok) {
        const json = await res.json();
        if (json.supabaseUrl) publicConfig.supabaseUrl = json.supabaseUrl;
        if (json.supabaseAnonKey) publicConfig.supabaseAnonKey = json.supabaseAnonKey;
        if (json.onesignalAppId) publicConfig.onesignalAppId = json.onesignalAppId;
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.setItem(CACHE_KEY, JSON.stringify({
              supabaseUrl: publicConfig.supabaseUrl,
              supabaseAnonKey: publicConfig.supabaseAnonKey,
              onesignalAppId: publicConfig.onesignalAppId
            }));
          }
        } catch {
          // ignore storage quota errors
        }
      }
    } catch {
      // Static hosting fallback uses publicConfig defaults above
    } finally {
      hydrated = true;
      hydratePromise = null;
    }
    return publicConfig;
  })();
  return hydratePromise;
}

export async function loadPublicConfig() {
  if (hydrated) return publicConfig;
  readSessionCache();
  // Return immediately when valid public credentials are already present,
  // avoiding a blocking /api/public-config round-trip before Supabase init.
  if (publicConfig.supabaseUrl && publicConfig.supabaseAnonKey) {
    hydrated = true;
    setTimeout(() => { fetchRemoteConfig().catch(() => {}); }, 250);
    return publicConfig;
  }
  return fetchRemoteConfig();
}

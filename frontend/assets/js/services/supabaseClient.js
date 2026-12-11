import {loadPublicConfig, publicConfig} from "./supabaseConfig.js";

let _client = null;
let _clientPromise = null;

export async function getSupabase() {
  if (_client) return _client;
  if (_clientPromise) return _clientPromise;
  _clientPromise = (async () => {
    const [{createClient}, cfg] = await Promise.all([
      import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm"),
      loadPublicConfig()
    ]);
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error(
        "Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env or frontend/assets/js/services/supabaseConfig.js."
      );
    }
    _client = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    return _client;
  })();
  try {
    return await _clientPromise;
  } catch (err) {
    _clientPromise = null;
    throw err;
  }
}

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

export async function apiCall(fnName, data = {}) {
  const supabase = await getSupabase();
  const {data: sessionData} = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token || "";

  const base = (publicConfig.apiBaseUrl || "").replace(/\/$/, "");
  const headers = {"Content-Type": "application/json"};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(`${base}/api/rpc/${encodeURIComponent(fnName)}`, {
    method: "POST",
    headers,
    body: JSON.stringify({data})
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload.ok === false) {
    const err = new Error(payload?.error?.message || `Request failed (HTTP ${res.status}).`);
    err.code = payload?.error?.code || "internal";
    err.status = res.status;
    throw err;
  }
  return payload.data !== undefined ? payload.data : payload;
}

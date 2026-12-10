const {createClient} = require("@supabase/supabase-js");
const config = require("./config");

let _adminClient = null;

function getSupabaseAdmin() {
  if (_adminClient) return _adminClient;
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      "Supabase backend credentials are missing. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
    );
  }
  _adminClient = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
  return _adminClient;
}

module.exports = {getSupabaseAdmin};

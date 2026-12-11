const fs = require("node:fs");
const path = require("node:path");

function loadDotEnvIfPresent(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key && !(key in process.env) && val) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore optional local env read issues
  }
}

loadDotEnvIfPresent(path.resolve(process.cwd(), ".env"));
loadDotEnvIfPresent(path.resolve(process.cwd(), "backend/server/.env"));

module.exports = {
  PORT: Number(process.env.PORT || 3000),
  SUPABASE_URL: (process.env.SUPABASE_URL || "").trim(),
  SUPABASE_ANON_KEY: (process.env.SUPABASE_ANON_KEY || "").trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
  ONESIGNAL_APP_ID: (process.env.ONESIGNAL_APP_ID || "").trim(),
  ONESIGNAL_REST_API_KEY: (process.env.ONESIGNAL_REST_API_KEY || "").trim(),
  RAZORPAY_KEY_ID: (process.env.RAZORPAY_KEY_ID || "").trim(),
  RAZORPAY_KEY_SECRET: (process.env.RAZORPAY_KEY_SECRET || "").trim(),
  RAZORPAY_WEBHOOK_SECRET: (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim(),
  CRON_SECRET: (process.env.CRON_SECRET || "").trim(),
  APP_ORIGIN: (process.env.APP_ORIGIN || "https://tution-x.vercel.app").trim(),
  GOOGLE_CLIENT_ID: (process.env.GOOGLE_CLIENT_ID || "").trim(),
  GOOGLE_CLIENT_SECRET: (process.env.GOOGLE_CLIENT_SECRET || "").trim(),
  GOOGLE_REDIRECT_URI: (process.env.GOOGLE_REDIRECT_URI || "").trim(),
  GOOGLE_TOKEN_ENCRYPTION_KEY: (process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "").trim()
};

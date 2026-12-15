/* ════════════════════════════════════════════════════════════════════
   BiG-DreamzZ AI Studio — Cloudinary Upload Signer
   --------------------------------------------------------------------
   Only the signed in BD Director Panel admin can upload images to
   Cloudinary. The admin panel asks this function for a one time
   "signature"; this function checks the admin's Supabase login, then
   signs the upload with your Cloudinary API Secret.

   The secret lives ONLY in Netlify Environment Variables:
     CLOUDINARY_API_KEY     (your Cloudinary API Key)
     CLOUDINARY_API_SECRET  (your Cloudinary API Secret)
   It never appears in your website code, GitHub, or the browser.

   SELF-TEST: open this function's link in a browser. It tells you, in
   plain words, whether the two keys are set and accepted by Cloudinary.
   It never uploads anything and never shows the secret.
   ════════════════════════════════════════════════════════════════════ */

const crypto = require("crypto");

const SUPABASE_URL = "https://gxvqaylriqnjkxmsacyx.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_SEJ2ywrOw5YQIh5GY7pLEg_RmbeyedB"; // public key, safe here
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "hassanzubility@gmail.com").trim().toLowerCase();

const CLOUD_NAME = (process.env.CLOUDINARY_CLOUD_NAME || "dbfn9stf1").trim();
const UPLOAD_PRESET = (process.env.CLOUDINARY_PRESET || "bigdreamzz_uploads").trim();

const EXTRA_ALLOWED_ORIGINS = ["https://big-dreamzz-ai-studio.netlify.app"];

exports.handler = async function (event) {
  if (event.httpMethod === "GET") return await healthCheck();
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

  const headers = lower(event.headers || {});
  if (!isFromUs(headers["host"] || "", headers["origin"] || "", headers["referer"] || "")) {
    return json(403, { error: "This request did not come from your own site." });
  }

  // Only the signed in admin.
  const bearer = (headers["authorization"] || "").replace(/^Bearer\s+/i, "").trim();
  if (!bearer) return json(401, { error: "Sign in to the BD Director Panel to upload images." });
  try {
    const who = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { "apikey": SUPABASE_PUBLISHABLE_KEY, "Authorization": "Bearer " + bearer }
    });
    if (!who.ok) return json(401, { error: "Your login has expired. Sign out of the panel and sign in again." });
    const user = await who.json();
    if (String((user && user.email) || "").trim().toLowerCase() !== ADMIN_EMAIL) {
      return json(403, { error: "Only the studio admin can upload images." });
    }
  } catch (e) {
    return json(502, { error: "Could not check your login: " + e.message });
  }

  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  if (!apiKey || !apiSecret) {
    return json(500, {
      error: "Server not configured: CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET must be added in Netlify (Environment variables), then the site redeployed."
    });
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const toSign = "timestamp=" + timestamp + "&upload_preset=" + UPLOAD_PRESET;
  const signature = crypto.createHash("sha1").update(toSign + apiSecret).digest("hex");

  return json(200, {
    cloud_name: CLOUD_NAME,
    api_key: apiKey,
    timestamp: timestamp,
    upload_preset: UPLOAD_PRESET,
    signature: signature
  });
};

async function healthCheck() {
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  if (!apiKey || !apiSecret) {
    return json(200, {
      ok: false,
      message: "Not set up yet: add CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in Netlify, then redeploy.",
      api_key_set: !!apiKey,
      api_secret_set: !!apiSecret
    });
  }
  try {
    const res = await fetch("https://api.cloudinary.com/v1_1/" + CLOUD_NAME + "/ping", {
      headers: { "Authorization": "Basic " + Buffer.from(apiKey + ":" + apiSecret).toString("base64") }
    });
    if (res.ok) {
      return json(200, { ok: true, message: "Cloudinary keys are set and accepted. Signed uploads are ready.", cloud_name: CLOUD_NAME, upload_preset: UPLOAD_PRESET });
    }
    return json(200, { ok: false, message: "Cloudinary refused the keys (HTTP " + res.status + "). Check that the API Key and API Secret were copied exactly, from cloud " + CLOUD_NAME + "." });
  } catch (e) {
    return json(200, { ok: false, message: "Could not reach Cloudinary: " + e.message });
  }
}

function isFromUs(host, origin, referer) {
  const oHost = hostOf(origin), rHost = hostOf(referer);
  if (host && (oHost === host || rHost === host)) return true;
  const src = origin || referer || "";
  return EXTRA_ALLOWED_ORIGINS.some(function (o) { return src.indexOf(o) === 0; });
}
function hostOf(u) { try { return new URL(u).host; } catch (e) { return ""; } }
function lower(obj) { const out = {}; Object.keys(obj).forEach(function (k) { out[k.toLowerCase()] = obj[k]; }); return out; }
function json(status, obj) {
  return { statusCode: status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(obj) };
}

/* ════════════════════════════════════════════════════════════════════
   BiG-DreamzZ AI Studio — Secure Notification Sender  (v3)
   --------------------------------------------------------------------
   This is the ONLY thing allowed to send push notifications.
   It reads your secret OneSignal REST API Key from a Netlify
   Environment Variable called  ONESIGNAL_API_KEY  — so the secret
   NEVER appears in your website code, GitHub, or the browser.

   It is called by your admin panel (admin.html) when you:
     • add a new video / client review / student review  → auto-send
     • type a custom message and press "Send"            → manual send

   ── WHAT CHANGED IN v2 (and why notifications were not arriving) ──
   1) Sends to the REAL "everyone" group: "Subscribed Users".
      (The old code used "Total Subscriptions", which is a dashboard
       number, not a real group — so it reached nobody.)
   2) Accepts the request as long as it comes from YOUR OWN site,
      no matter what web address your site is on. (The old code was
      locked to one exact URL and rejected everything else.)
   3) Uses OneSignal's CURRENT sending address + key format.
      New keys (os_v2_app_...) go to api.onesignal.com with "Key".
      Old keys still work the old way as a fallback.
   4) Adds a SELF-TEST: open the function's link in a browser
      (a normal GET visit) and it tells you, in plain words, whether
      your secret key is set and valid — without sending anything.
   ── WHAT CHANGED IN v3 (Dec 2026) ──
   5) v2 sent to a group called "Subscribed Users", but this OneSignal
      app has no group with that name (its "everyone" group is
      "Total Subscriptions"), so OneSignal refused every message.
      v3 asks OneSignal for the app's real group names and picks the
      "everyone" group by itself.
   6) OneSignal can answer "OK" but with an empty message id, which
      means NOTHING was sent. v2 treated that as success, so the admin
      panel said "sent". v3 reports it as a failure, with the reason.
   7) The self-test now also shows which group will be used.
   ════════════════════════════════════════════════════════════════════ */

// Only the signed in BD Director Panel admin may send. The panel sends its
// Supabase login pass; this function asks Supabase who it belongs to.
const SUPABASE_URL = "https://gxvqaylriqnjkxmsacyx.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_SEJ2ywrOw5YQIh5GY7pLEg_RmbeyedB"; // public key, safe here
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "hassanzubility@gmail.com").trim().toLowerCase();

// Your OneSignal App ID is public and safe to keep here.
const ONESIGNAL_APP_ID = "3a6bdaaf-54fd-4b19-9142-190a5dee459f";

// The "everyone who is subscribed" group. Newer OneSignal apps call it
// "Total Subscriptions"; older ones call it "Subscribed Users". The
// function checks which one this app really has (see pickSegment).
// To force a group, set an env var ONESIGNAL_SEGMENT in Netlify.
const FORCED_SEGMENT = (process.env.ONESIGNAL_SEGMENT || "").trim();
const SEGMENT_PREFERENCE = ["Total Subscriptions", "Subscribed Users"];

// Optional extra web addresses you want to allow (besides your own site,
// which is always allowed automatically). Usually you can leave this empty.
const EXTRA_ALLOWED_ORIGINS = [
  "https://big-dreamzz-ai-studio.netlify.app"
];

exports.handler = async function (event) {
  // ───────────────────────────────────────────────────────────────
  // SELF-TEST: a normal browser visit (GET) reports the setup status.
  // It NEVER sends a notification and NEVER reveals your secret key.
  // ───────────────────────────────────────────────────────────────
  if (event.httpMethod === "GET") {
    return await healthCheck();
  }

  // 1) Real sends must be POST.
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  // 2) Only accept requests that come from your own website.
  //    "Your own site" = the same address this function is hosted on.
  //    This works no matter what your domain is.
  const headers = lower(event.headers || {});
  const host = headers["host"] || "";
  const origin = headers["origin"] || "";
  const referer = headers["referer"] || "";

  if (!isFromUs(host, origin, referer)) {
    return json(403, {
      error: "Forbidden — this request did not come from your own site."
    });
  }

  // 2b) Only the signed in admin. Anyone else is refused, even from your own site.
  const bearer = (headers["authorization"] || "").replace(/^Bearer\s+/i, "").trim();
  if (!bearer) {
    return json(401, { error: "Sign in to the BD Director Panel to send notifications." });
  }
  try {
    const who = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { "apikey": SUPABASE_PUBLISHABLE_KEY, "Authorization": "Bearer " + bearer }
    });
    if (!who.ok) {
      return json(401, { error: "Your login has expired. Sign out of the panel and sign in again." });
    }
    const user = await who.json();
    if (String((user && user.email) || "").trim().toLowerCase() !== ADMIN_EMAIL) {
      return json(403, { error: "Only the studio admin can send notifications." });
    }
  } catch (e) {
    return json(502, { error: "Could not check your login: " + e.message });
  }

  // 3) Make sure the secret key has been set up in Netlify.
  const apiKey = (process.env.ONESIGNAL_API_KEY || "").trim();
  if (!apiKey) {
    return json(500, {
      error: "Server not configured: the ONESIGNAL_API_KEY environment variable is missing in Netlify. Add it under Site settings → Environment variables, then redeploy."
    });
  }

  // 4) Read the message that was sent in.
  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return json(400, { error: "Invalid request body" });
  }

  const title = (body.title || "BiG-DreamzZ AI Studio").toString().slice(0, 120);
  const message = (body.message || "").toString().slice(0, 400);
  if (!message.trim()) {
    return json(400, { error: "Message text is required" });
  }
  const url = (body.url || "https://big-dreamzz-ai-studio.netlify.app/").toString();

  // 5) Build the notification for OneSignal.
  const seg = await pickSegment(apiKey);
  if (!seg.name) {
    return json(502, { error: seg.problem || "Could not find the 'everyone' group in OneSignal." });
  }
  const payload = {
    app_id: ONESIGNAL_APP_ID,
    target_channel: "push",
    included_segments: [seg.name],
    headings: { en: title },
    contents: { en: message },
    url: url
  };

  // 6) Send it, using the correct address + auth for the key you have.
  try {
    const { endpoint, scheme } = routeFor(apiKey);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Authorization": scheme + " " + apiKey
      },
      body: JSON.stringify(payload)
    });

    let data = {};
    try { data = await res.json(); } catch (e) { /* ignore */ }

    if (!res.ok) {
      return json(res.status, { error: readError(data, res.status), details: data });
    }

    // OneSignal's rule: an empty id means the message was NOT sent,
    // even though the answer was "200 OK". Report it honestly.
    if (!data.id) {
      const reason = readError(data, res.status);
      const plain = /not subscribed/i.test(reason)
        ? "No one in the group '" + seg.name + "' is subscribed right now, so nothing was sent."
        : "OneSignal did not send it: " + reason;
      return json(502, { error: plain, details: data });
    }

    return json(200, {
      ok: true,
      sent_to_group: seg.name,
      id: data.id,
      recipients: typeof data.recipients === "number" ? data.recipients : null
    });
  } catch (e) {
    return json(502, { error: "Could not reach OneSignal: " + e.message });
  }
};

/* ─────────────────────────── helpers ─────────────────────────── */

// New keys start with os_v2_  →  new address + "Key".
// Old/legacy keys             →  old address + "Basic".
function routeFor(apiKey) {
  if (apiKey.indexOf("os_v2_") === 0) {
    return { endpoint: "https://api.onesignal.com/notifications", scheme: "Key" };
  }
  return { endpoint: "https://onesignal.com/api/v1/notifications", scheme: "Basic" };
}

// Allow the request if it comes from the same site this function lives on,
// OR from one of the extra addresses you explicitly listed above.
function isFromUs(host, origin, referer) {
  // Same-site: the page's origin host matches the function's host.
  const oHost = hostOf(origin);
  const rHost = hostOf(referer);
  if (host && (oHost === host || rHost === host)) return true;

  // Explicit allow-list (handles odd hosting setups).
  const src = origin || referer || "";
  return EXTRA_ALLOWED_ORIGINS.some(function (o) {
    return src.indexOf(o) === 0;
  });
}

function hostOf(u) {
  try { return new URL(u).host; } catch (e) { return ""; }
}

function lower(obj) {
  const out = {};
  Object.keys(obj).forEach(function (k) { out[k.toLowerCase()] = obj[k]; });
  return out;
}

function readError(data, status) {
  if (data && data.errors) {
    return Array.isArray(data.errors) ? data.errors.join("; ") : String(data.errors);
  }
  if (data && data.error) return String(data.error);
  return "OneSignal returned HTTP " + status;
}

// Plain-English self-test for a browser visit. Pings OneSignal to confirm
// the key actually works, without sending any notification.
async function healthCheck() {
  const apiKey = (process.env.ONESIGNAL_API_KEY || "").trim();
  if (!apiKey) {
    return json(200, {
      self_test: "FAILED",
      reason: "Your secret key (ONESIGNAL_API_KEY) is NOT set in Netlify.",
      fix: "Netlify → Site settings → Environment variables → add ONESIGNAL_API_KEY → paste your OneSignal REST API key (the one starting with os_v2_app_) → Save → then Deploys → Trigger deploy."
    });
  }

  const keyLooksNew = apiKey.indexOf("os_v2_") === 0;
  const scheme = keyLooksNew ? "Key" : "Basic";
  const appEndpoint = keyLooksNew
    ? "https://api.onesignal.com/apps/" + ONESIGNAL_APP_ID
    : "https://onesignal.com/api/v1/apps/" + ONESIGNAL_APP_ID;

  try {
    const res = await fetch(appEndpoint, {
      method: "GET",
      headers: { "Authorization": scheme + " " + apiKey }
    });
    let data = {};
    try { data = await res.json(); } catch (e) {}

    if (res.ok) {
      const seg = await pickSegment(apiKey);
      if (!seg.name) {
        return json(200, {
          self_test: "FAILED",
          reason: "Your key works, but: " + (seg.problem || "the 'everyone' group was not found."),
          groups_in_your_app: seg.all || []
        });
      }
      return json(200, {
        self_test: "PASSED ✅",
        meaning: "Your secret key is set, OneSignal accepts it, and the group exists. Sending should work.",
        sending_to_group: seg.name,
        groups_in_your_app: seg.all || [],
        key_format: keyLooksNew ? "new (os_v2_app_)" : "legacy",
        app_name: data.name || "(unknown)"
      });
    }

    return json(200, {
      self_test: "FAILED",
      reason: "OneSignal rejected your key (HTTP " + res.status + ").",
      likely_cause: res.status === 401 || res.status === 403
        ? "The key value is wrong, or it's a key for a different app. Copy the REST API key for THIS app from OneSignal → Settings → Keys & IDs."
        : readError(data, res.status),
      key_format_detected: keyLooksNew ? "new (os_v2_app_)" : "legacy"
    });
  } catch (e) {
    return json(200, { self_test: "FAILED", reason: "Could not reach OneSignal: " + e.message });
  }
}

// Ask OneSignal which groups ("segments") this app really has, and pick
// the "everyone" group. Returns { name, all, problem }.
async function pickSegment(apiKey) {
  let all = [];
  try {
    const { scheme } = routeFor(apiKey);
    const res = await fetch("https://api.onesignal.com/apps/" + ONESIGNAL_APP_ID + "/segments?limit=300", {
      method: "GET",
      headers: { "Authorization": scheme + " " + apiKey }
    });
    if (res.ok) {
      const data = await res.json();
      all = (data && Array.isArray(data.segments) ? data.segments : [])
        .map(function (s) { return String((s && s.name) || ""); })
        .filter(Boolean);
    }
  } catch (e) { /* fall through to the defaults below */ }

  if (FORCED_SEGMENT) {
    if (all.length && all.indexOf(FORCED_SEGMENT) === -1) {
      return { name: "", all: all, problem: "The group '" + FORCED_SEGMENT + "' (set in ONESIGNAL_SEGMENT) does not exist in OneSignal." };
    }
    return { name: FORCED_SEGMENT, all: all };
  }
  if (!all.length) {
    // Could not read the list: use the name newer OneSignal apps use.
    return { name: SEGMENT_PREFERENCE[0], all: all };
  }
  for (let i = 0; i < SEGMENT_PREFERENCE.length; i++) {
    if (all.indexOf(SEGMENT_PREFERENCE[i]) !== -1) return { name: SEGMENT_PREFERENCE[i], all: all };
  }
  return { name: "", all: all, problem: "None of these groups exist in OneSignal: " + SEGMENT_PREFERENCE.join(", ") + "." };
}

function json(statusCode, obj) {
  return {
    statusCode: statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(obj, null, 2)
  };
}

// Environment Canada weather alerts (warnings, watches, advisories) for Ottawa.
// Source: MSC GeoMet OGC API, collection "weather-alerts". Free, no key.

import { cachedSource, fetchWithTimeout } from "./cache.js";
import { localParts, formatClock, localDateString, weekdayForDate } from "./time.js";

const TYPE_RANK = { warning: 0, watch: 1, advisory: 2, statement: 3 };

export function alertsUrl(latitude, longitude) {
  const d = 0.02;
  const bbox = [longitude - d, latitude - d, longitude + d, latitude + d].map((v) => v.toFixed(4)).join(",");
  const properties = [
    "alert_type", "alert_name_en", "alert_short_name_en", "status_en", "risk_colour_en",
    "feature_name_en", "expiration_datetime", "event_end_datetime", "validity_datetime", "alert_text_en"
  ].join(",");
  return `https://api.weather.gc.ca/collections/weather-alerts/items?f=json&lang=en&skipGeometry=true&limit=50&bbox=${bbox}&properties=${properties}`;
}

// One short line from Environment Canada's description: the opening sentence
// plus the "What:" line, e.g. "Rain continuing through tonight · Total
// rainfall amounts of 30 to 50 mm".
export function summarizeAlertText(text, maxLength = 130) {
  const paragraphs = String(text || "")
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return "";

  const tidy = (t) => t
    .replace(/\bmillimetres\b/gi, "mm")
    .replace(/\bcentimetres\b/gi, "cm")
    .replace(/\bkilometres per hour\b/gi, "km/h")
    .replace(/\s*\.+\s*$/, "")
    .trim();

  const parts = [];
  const opening = paragraphs.find((p) => !/^(what|when|where|additional information)\s*:/i.test(p));
  if (opening) parts.push(tidy(opening.split(/(?<=\.)\s/)[0]));

  const whatIndex = paragraphs.findIndex((p) => /^what\s*:/i.test(p));
  if (whatIndex >= 0) {
    let what = paragraphs[whatIndex].replace(/^what\s*:\s*/i, "");
    if (!what && paragraphs[whatIndex + 1]) what = paragraphs[whatIndex + 1];
    what = tidy(what.split(/(?<=\.)\s/)[0]);
    if (what && !parts.includes(what)) parts.push(what);
  }

  let summary = parts.filter(Boolean).join(" · ");
  if (summary.length > maxLength) summary = `${summary.slice(0, maxLength - 1).replace(/\s+\S*$/, "")}…`;
  return summary;
}

function untilLabel(isoString, now) {
  const end = new Date(isoString || "");
  if (Number.isNaN(end.getTime())) return "";
  const p = localParts(end);
  const sameDay = localDateString(end) === localDateString(now);
  return sameDay ? `until ${formatClock(p)}` : `until ${weekdayForDate(localDateString(end)).slice(0, 3)} ${formatClock(p)}`;
}

export function parseEcAlerts(json, now = new Date()) {
  const features = Array.isArray(json?.features) ? json.features : [];
  const nowMs = now.getTime();
  const byName = new Map();

  for (const feature of features) {
    const p = feature?.properties || {};
    if (String(p.status_en || "").toLowerCase() === "ended") continue;
    const expires = Date.parse(p.expiration_datetime || "");
    if (Number.isFinite(expires) && expires < nowMs) continue;
    const eventEnd = Date.parse(p.event_end_datetime || "");
    if (Number.isFinite(eventEnd) && eventEnd < nowMs) continue;
    const name = String(p.alert_name_en || p.alert_short_name_en || "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const area = String(p.feature_name_en || "");
    // The same alert often covers Ottawa and Gatineau; keep the Ottawa one.
    if (byName.has(key) && (/ottawa/i.test(byName.get(key).area) || !/ottawa/i.test(area))) continue;
    const type = String(p.alert_type || "").toLowerCase();
    byName.set(key, {
      type,
      rank: TYPE_RANK[type] ?? 4,
      name: name.toUpperCase(),
      colour: String(p.risk_colour_en || ""),
      area,
      summary: summarizeAlertText(p.alert_text_en),
      until: untilLabel(p.event_end_datetime || p.expiration_datetime, now)
    });
  }

  return [...byName.values()].sort((a, b) => a.rank - b.rank).map(({ rank, ...rest }) => rest);
}

export function createAlertSource({ latitude, longitude }) {
  return cachedSource({
    name: "Environment Canada alerts",
    ttlMs: 10 * 60 * 1000,
    fallback: { features: [] },
    load: async () => {
      const response = await fetchWithTimeout(alertsUrl(latitude, longitude), {
        headers: { Accept: "application/geo+json, application/json", "User-Agent": "ottawa-trmnl-weather" }
      });
      if (!response.ok) throw new Error(`Environment Canada alerts returned HTTP ${response.status}`);
      return await response.json();
    }
  });
}

export function alertsPayload(json, now) {
  const alerts = parseEcAlerts(json, now);
  if (alerts.length === 0) return { active: false, count: 0, items: [] };
  const top = alerts[0];
  const more = alerts.length > 1 ? ` · +${alerts.length - 1} more` : "";
  return {
    active: true,
    count: alerts.length,
    level: top.type === "warning" ? "warning" : "notice",
    headline: top.name,
    detail: [top.until, "Environment Canada"].filter(Boolean).join(" · ") + more,
    summary: top.summary || "",
    items: alerts.slice(0, 3)
  };
}

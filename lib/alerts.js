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
    "feature_name_en", "expiration_datetime", "event_end_datetime", "validity_datetime"
  ].join(",");
  return `https://api.weather.gc.ca/collections/weather-alerts/items?f=json&lang=en&skipGeometry=true&limit=50&bbox=${bbox}&properties=${properties}`;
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
    if (byName.has(key)) continue;
    const type = String(p.alert_type || "").toLowerCase();
    byName.set(key, {
      type,
      rank: TYPE_RANK[type] ?? 4,
      name: name.toUpperCase(),
      colour: String(p.risk_colour_en || ""),
      area: String(p.feature_name_en || ""),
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
    items: alerts.slice(0, 3)
  };
}

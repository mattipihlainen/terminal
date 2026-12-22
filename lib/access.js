// Who may see the family's data.
//
// The screen's data includes calendar titles, names, chores and trip dates,
// so it must not be readable by anyone who learns the address.
//
//   POLL_TOKEN      (private settings) a long random secret. TRMNL polls
//                   /s/<POLL_TOKEN>/weather and gets the full screen.
//   LEGACY_WEATHER  (private settings) what the old /weather address gives:
//                   "full"  - everything (only when no POLL_TOKEN is set)
//                   "trmnl" - everything to TRMNL's own servers, weather only to others
//                   "off"   - weather only to everyone
//
// "Weather only" means Ottawa weather, alerts and sunset: no calendar, names,
// chores, birthdays, trips or travel mode.

import crypto from "node:crypto";
import { cachedSource, fetchWithTimeout } from "./cache.js";

// TRMNL's published server addresses (https://trmnl.com/api/ips), used when
// the live list cannot be fetched.
const FALLBACK_TRMNL_IPS = [
  "157.230.59.36", "176.9.106.45", "178.128.155.118", "178.63.44.53",
  "78.46.130.97", "78.46.67.98", "88.198.48.93",
  "2604:a880:400:d1:0:1:705e:1001", "2604:a880:400:d1:0:4:c3a7:8001",
  "2a01:4f8:120:52b6::2", "2a01:4f8:120:53b5::2", "2a01:4f8:151:5339::2",
  "2a01:4f8:2210:1cde::2", "2a01:4f8:221:439b::2"
];

const trmnlIpSource = cachedSource({
  name: "TRMNL server IPs",
  ttlMs: 6 * 60 * 60 * 1000,
  timeoutMs: 3000,
  fallback: FALLBACK_TRMNL_IPS,
  load: async () => {
    const response = await fetchWithTimeout("https://trmnl.com/api/ips", { headers: { "User-Agent": "ottawa-trmnl-weather" } });
    if (!response.ok) throw new Error(`TRMNL IP list returned HTTP ${response.status}`);
    const data = (await response.json())?.data || {};
    const ips = [...(data.ipv4 || []), ...(data.ipv6 || [])].map(String);
    if (ips.length === 0) throw new Error("TRMNL IP list was empty");
    return ips;
  }
});

export async function trmnlIps() {
  const ips = await trmnlIpSource.get();
  return Array.isArray(ips) && ips.length ? ips : FALLBACK_TRMNL_IPS;
}

export function resetAccessCache() {
  trmnlIpSource.reset();
}

function normalizeIp(ip) {
  return String(ip || "").trim().replace(/^::ffff:/i, "").toLowerCase();
}

// The caller's address. Behind Caddy on the same box the socket is loopback,
// and Caddy puts the real client address last in X-Forwarded-For. A forwarded
// header from anywhere else is ignored.
export function clientIp(request) {
  const socketIp = normalizeIp(request.socket?.remoteAddress);
  const loopback = socketIp === "127.0.0.1" || socketIp === "::1";
  if (loopback) {
    const forwarded = String(request.headers["x-forwarded-for"] || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (forwarded.length) return normalizeIp(forwarded[forwarded.length - 1]);
  }
  return socketIp;
}

export function tokenMatches(given, expected) {
  if (!expected || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function legacyMode(settings) {
  const mode = String(settings.LEGACY_WEATHER || "").toLowerCase();
  if (!settings.POLL_TOKEN) return "full";
  return ["full", "trmnl", "off"].includes(mode) ? mode : "trmnl";
}

// Remove everything private, keep the weather.
export function weatherOnly(payload) {
  const strip = payload.sun?.visible ? [payload.sun.text] : [];
  return {
    ...payload,
    calendar: { visible: false, heading: "", has_events: false, events: [], empty_message: "" },
    clare_work: { active: false },
    next_day: { visible: false, date: payload.next_day?.date || "", date_label: "", info: [] },
    travel: { visible: false, legs: [], trip: { active: false } },
    travel_mode: { active: false },
    theme: { visible: false, kind: "", title: "", sub: "", extra: "" },
    countdowns: [],
    chores: { visible: false, items: [], text: "" },
    uber: { active: false },
    strip: { items: strip, updated: payload.strip?.updated || "" },
    layout: { ...(payload.layout || {}), extra_rows: payload.urgent?.active ? 1 : 0 },
    private_data: false
  };
}

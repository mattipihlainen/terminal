// Ottawa Student Transportation Authority (OSTA) cancellations.
// The public page https://osta.mybusplanner.ca/Cancellations.aspx loads its
// tables from two JSON endpoints; we call the same endpoints.
//
// Optional config (env):
//   SCHOOL_BUS_SCHOOLS  comma list of school names (substring match)
//   SCHOOL_BUS_RUNS     comma list of route/run numbers
// General notices (e.g. "All transportation cancelled today") always show.

import { cachedSource, fetchWithTimeout } from "./cache.js";

const BASE = "https://osta.mybusplanner.ca/Alerts.aspx";

function requestBody(columns) {
  const cols = columns.map((data) => ({ data }));
  const order = [{ column: 0, dir: "asc" }];
  const search = { value: "", regex: false };
  return JSON.stringify({
    draw: 1, start: 0, length: 100, columns: cols, order, search,
    alertCondition: { RangeType: "Today" },
    dataTableData: { draw: 1, length: 100, start: 0, columns: cols, order, search, SortFieldName: columns[0] }
  });
}

async function post(endpoint, columns) {
  const response = await fetchWithTimeout(`${BASE}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json" },
    body: requestBody(columns)
  });
  if (!response.ok) throw new Error(`OSTA ${endpoint} returned HTTP ${response.status}`);
  const json = await response.json();
  if (json?.d?.error) throw new Error(`OSTA ${endpoint} error: ${json.d.error}`);
  return Array.isArray(json?.d?.data) ? json.d.data : [];
}

export function createSchoolBusSource() {
  return cachedSource({
    name: "OSTA school buses",
    ttlMs: 5 * 60 * 1000,
    fallback: null,
    load: async () => {
      const [general, buses] = await Promise.all([
        post("GetGeneralNotices", ["AppliesTo", "Message", "CreateTimeDisplay"]),
        post("GetBusNotifications", ["RouteRun", "AppliesTo", "Operator", "Action", "AffectsSchools", "TransfersSchools", "Comment", "CreateTimeDisplay"])
      ]);
      return { general, buses };
    }
  });
}

export function cleanText(value) {
  return String(value ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function listFromEnv(value) {
  return String(value || "").split(",").map((s) => s.trim()).filter(Boolean);
}

export function schoolBusPayload(data, env = process.env) {
  const schools = listFromEnv(env.SCHOOL_BUS_SCHOOLS).map((s) => s.toLowerCase());
  const runs = listFromEnv(env.SCHOOL_BUS_RUNS).map((s) => s.toLowerCase());
  const configured = schools.length > 0 || runs.length > 0;

  if (!data) return { checked: false, configured, active: false, lines: [], ok_message: "" };

  const lines = [];
  let cancelledAll = false;

  for (const notice of data.general || []) {
    const message = cleanText(notice.Message);
    if (!message) continue;
    if (/cancel/i.test(message)) cancelledAll = true;
    lines.push(message);
  }

  const mine = (data.buses || []).filter((bus) => {
    const run = cleanText(bus.RouteRun).toLowerCase();
    const affected = `${cleanText(bus.AffectsSchools)} ${cleanText(bus.TransfersSchools)}`.toLowerCase();
    return runs.some((r) => run.includes(r)) || schools.some((s) => affected.includes(s));
  });

  for (const bus of mine.slice(0, 2)) {
    const bits = [`Bus ${cleanText(bus.RouteRun)}`, cleanText(bus.Action), cleanText(bus.Comment)].filter(Boolean);
    lines.push(bits.join(" · "));
  }

  return {
    checked: true,
    configured,
    active: lines.length > 0,
    cancelled_all: cancelledAll,
    headline: cancelledAll ? "SCHOOL BUSES CANCELLED" : "SCHOOL BUS NOTICE",
    lines: lines.slice(0, 2).map((line) => (line.length > 120 ? `${line.slice(0, 117)}…` : line)),
    ok_message: lines.length === 0 ? (configured ? "Our school bus: no delays posted" : "No school bus cancellations posted") : ""
  };
}

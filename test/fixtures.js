// Deterministic fake data sources for tests and screen previews.

import { addCalendarDays } from "../lib/time.js";

export const CAL_URL = "https://calendar.test/family.ics";

// Open-Meteo-shaped forecast. `hour(date, h)` returns overrides for that hour.
export function openMeteo({ start, days = 3, hour = () => ({}), current = {} }) {
  const hourly = {
    time: [], temperature_2m: [], apparent_temperature: [], precipitation_probability: [],
    precipitation: [], rain: [], showers: [], snowfall: [], weather_code: [], wind_speed_10m: [], wind_gusts_10m: [], uv_index: []
  };
  const daily = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_probability_max: [] };

  for (let d = 0; d < days; d += 1) {
    const date = addCalendarDays(start, d);
    const temps = [];
    let code = 2;
    for (let h = 0; h < 24; h += 1) {
      const o = { temp: 2, feels: -2, code: 2, pop: 5, rain: 0, showers: 0, snowfall: 0, wind: 10, gust: 20, uv: 0, ...hour(date, h) };
      hourly.time.push(`${date}T${String(h).padStart(2, "0")}:00`);
      hourly.temperature_2m.push(o.temp);
      hourly.apparent_temperature.push(o.feels);
      hourly.precipitation_probability.push(o.pop);
      hourly.precipitation.push(o.rain + o.showers + o.snowfall / 10);
      hourly.rain.push(o.rain);
      hourly.showers.push(o.showers);
      hourly.snowfall.push(o.snowfall);
      hourly.weather_code.push(o.code);
      hourly.wind_speed_10m.push(o.wind);
      hourly.wind_gusts_10m.push(o.gust);
      hourly.uv_index.push(o.uv);
      temps.push(o.temp);
      if (o.code > code) code = o.code;
    }
    daily.time.push(date);
    daily.weather_code.push(code);
    daily.temperature_2m_max.push(Math.max(...temps));
    daily.temperature_2m_min.push(Math.min(...temps));
    daily.precipitation_probability_max.push(50);
  }

  return {
    current: { temperature_2m: -3, apparent_temperature: -9, weather_code: 3, precipitation: 0, rain: 0, showers: 0, ...current },
    hourly,
    daily
  };
}

export function ecAlerts(list = []) {
  return {
    type: "FeatureCollection",
    features: list.map((a) => ({
      type: "Feature",
      geometry: null,
      properties: {
        alert_type: a.type || "warning",
        alert_name_en: a.name,
        status_en: a.status || "active",
        risk_colour_en: "orange",
        feature_name_en: a.area || "Ottawa North - Kanata - Orléans",
        expiration_datetime: a.expires || "2099-01-01T00:00:00Z",
        event_end_datetime: a.ends || "2099-01-01T00:00:00Z",
        alert_text_en: a.text || ""
      }
    }))
  };
}

export function osta({ general = [], buses = [] } = {}) {
  return {
    general: { d: { UpdateTime: "6:20:00 AM", draw: 1, recordsTotal: general.length, data: general.map((Message) => ({ AppliesTo: "All", Message, CreateTimeDisplay: "6:15 AM" })), error: null } },
    buses: { d: { draw: 1, recordsTotal: buses.length, data: buses, error: null } }
  };
}

function icsDate(value) {
  return value.replace(/[-:]/g, "");
}

// events: [{ summary, start: "2027-03-03T06:15:00" | "2027-03-03", end, rrule }]
export function ics(events = []) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN"];
  events.forEach((e, i) => {
    lines.push("BEGIN:VEVENT", `UID:test-${i}@calendar.test`, `SUMMARY:${e.summary}`);
    if (e.start.length === 10) {
      lines.push(`DTSTART;VALUE=DATE:${icsDate(e.start)}`, `DTEND;VALUE=DATE:${icsDate(e.end || addCalendarDays(e.start, 1))}`);
    } else {
      lines.push(`DTSTART;TZID=America/Toronto:${icsDate(e.start)}`, `DTEND;TZID=America/Toronto:${icsDate(e.end)}`);
    }
    if (e.location) lines.push(`LOCATION:${e.location}`);
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Replace global fetch with a router over the known hosts.
export function installFetch({ weather, alerts = ecAlerts([]), bus = osta(), calendar = ics([]), destination = { temp: 29, code: 0 }, destForecast = null, calls = [] } = {}) {
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("https://api.open-meteo.com/v1/forecast") && url.includes("past_days")) {
      return jsonResponse({ daily: { time: [], snowfall_sum: [] } });
    }
    if (url.startsWith("https://api.open-meteo.com/v1/forecast") && url.includes("timezone=auto")) {
      return jsonResponse({ current: { temperature_2m: destination.temp, weather_code: destination.code } });
    }
    if (url.startsWith("https://api.open-meteo.com/v1/forecast") && url.includes("timezone=America%2FNew_York")) {
      return destForecast ? jsonResponse(destForecast) : jsonResponse({ error: true }, 500);
    }
    if (url.startsWith("https://api.open-meteo.com/v1/forecast")) {
      return weather ? jsonResponse(weather) : jsonResponse({ error: true }, 500);
    }
    if (url.startsWith("https://geocoding-api.open-meteo.com/")) {
      return jsonResponse({ results: [{ name: "Miami", latitude: 25.77, longitude: -80.19, timezone: "America/New_York" }] });
    }
    if (url.startsWith("https://api.met.no/")) return jsonResponse({}, 503);
    if (url === "https://trmnl.com/api/ips") return jsonResponse({ data: { ipv4: ["78.46.130.97", "157.230.59.36"], ipv6: [] } });
    if (url.startsWith("https://api.weather.gc.ca/")) return jsonResponse(alerts);
    if (url.includes("GetGeneralNotices")) return jsonResponse(bus.general);
    if (url.includes("GetBusNotifications")) return jsonResponse(bus.buses);
    if (url === CAL_URL) return new Response(calendar, { status: 200 });
    throw new Error(`Unexpected fetch in test: ${url} ${init.method || "GET"}`);
  };
  return calls;
}

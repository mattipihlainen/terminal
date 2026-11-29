// Family trips: countdown, a tropical (or other) theme in the days before,
// and flight / train details on the screen whenever travel is coming up.
//
// Trips come from two places, merged:
//  1. Private config: env TRIPS (JSON) or TRIPS_FILE (path to a JSON file).
//     Trip details never go in this public repo. Format:
//       [{ "name": "Florida", "start": "2027-03-03", "end": "2027-03-10",
//          "theme": "tropical", "destination": "Miami",
//          "legs": [{ "type": "flight", "number": "AC 1234", "from": "YOW", "to": "MIA",
//                     "depart": "2027-03-03T06:15", "arrive": "2027-03-03T10:05" }] }]
//     Times are wall-clock times at the departure / arrival airport.
//  2. The iCloud calendars: any event that looks like a flight or train
//     ("Flight AC 1234 YOW → MIA", "VIA 45 Ottawa → Toronto", "✈ ...") becomes
//     a leg, and a multi-day all-day event like "Florida trip 🌴" becomes a trip.

import fs from "node:fs";
import { addCalendarDays, daysBetween, weekdayForDate, formatClock, localDateString, localParts } from "./time.js";
import { cachedSource, fetchWithTimeout } from "./cache.js";

const WARM_PLACES = /mexico|cancun|cancún|cabo|vallarta|riviera|playa|tulum|cozumel|huatulco|ixtapa|mazatl|caribbean|cuba|varadero|jamaica|punta cana|dominican|bahamas|aruba|barbados|florida|miami|orlando|hawaii|maui|costa rica|belize|beach|tropical|🌴|🏝/i;
const TRIP_WORDS = /\b(trip|vacation|holiday|getaway|travel)\b|🌴|🏝|✈/i;
const FLIGHT_WORDS = /\bflight\b|✈|\bfly(ing)?\b|\b(AC|WS|TS|PD|F8|WG|UA|AA|DL|AM|Y4|B6)\s?\d{1,4}\b/i;
const TRAIN_WORDS = /\btrain\b|\bvia rail\b|🚆|🚄/i;
const VIA_TRAIN_NUMBER = /\bVIA\s+\d{1,3}\b/;

function readConfiguredTrips(env) {
  let raw = env.TRIPS || "";
  if (!raw && env.TRIPS_FILE) {
    try {
      raw = fs.readFileSync(env.TRIPS_FILE, "utf8");
    } catch (error) {
      console.error("TRIPS_FILE could not be read:", error.message);
    }
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return (Array.isArray(parsed) ? parsed : [parsed]).filter((t) => t && t.start);
  } catch (error) {
    console.error("TRIPS is not valid JSON:", error.message);
    return [];
  }
}

function wallClock(value) {
  // "2027-03-03T06:15" -> { date: "2027-03-03", hour: 6, minute: 15 }
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (!match) return null;
  return { date: match[1], hour: match[2] === undefined ? null : Number(match[2]), minute: Number(match[3] || 0) };
}

function clockText(wc) {
  if (!wc || wc.hour === null) return "";
  return formatClock({ hour: wc.hour, minute: wc.minute });
}

function shortDay(date) {
  const [, m, d] = date.split("-").map(Number);
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${weekdayForDate(date).slice(0, 3)} ${month} ${d}`;
}

export function legFromCalendarEvent(event) {
  const text = `${event.title || ""} ${event.location || ""}`;
  const isFlight = FLIGHT_WORDS.test(text);
  const isTrain = !isFlight && (TRAIN_WORDS.test(text) || VIA_TRAIN_NUMBER.test(text));
  if ((!isFlight && !isTrain) || event.all_day) return null;

  const title = String(event.title || "");
  const number = ((isTrain ? title.match(VIA_TRAIN_NUMBER) : null) || title.match(/\b([A-Z][A-Z0-9])\s?(\d{1,4})\b/) || [])[0] || "";
  // City names: drop the "Flight"/"Train"/"VIA 45"/flight-number words first.
  const places = title
    .replace(number, " ")
    .replace(/\b(flight|train|via rail|fly(ing)?)\b|✈️?|🚆|🚄/gi, " ")
    .replace(/^[\s:·\-–]+/, "")
    .trim();
  const route = text.match(/\b([A-Z]{3})\s*(?:→|->|–|-|to)\s*([A-Z]{3})\b/) ||
    places.match(/(\p{Lu}[\p{L}.'’ ]*?)\s*(?:→|->|–|\bto\b)\s*(\p{Lu}[\p{L}.'’ ]*?)(?:\s*[(,·|]|$)/u);
  const toOnly = route ? null : places.match(/^to\s+(\p{Lu}[\p{L}.'’ ]*?)(?:\s*[(,·|]|$)/u);

  return {
    type: isFlight ? "flight" : "train",
    number: number.replace(/\s+/, " "),
    from: route ? route[1].trim() : "",
    to: route ? route[2].trim() : (toOnly ? toOnly[1].trim() : ""),
    title: event.title,
    depart: { date: localDateString(event.start), ...pickClock(event.start) },
    arrive: event.end ? { date: localDateString(event.end), ...pickClock(event.end) } : null
  };
}

function pickClock(date) {
  const p = localParts(date);
  return { hour: p.hour, minute: p.minute };
}

function normalizeConfiguredLeg(leg) {
  return {
    type: leg.type === "train" ? "train" : "flight",
    number: String(leg.number || ""),
    from: String(leg.from || ""),
    to: String(leg.to || ""),
    title: String(leg.title || ""),
    note: String(leg.note || ""),
    depart: wallClock(leg.depart),
    arrive: wallClock(leg.arrive)
  };
}

function legLines(leg) {
  const mode = leg.type === "train" ? "Train" : "Flight";
  const route = leg.from && leg.to ? `${leg.from} → ${leg.to}` : (leg.to ? `to ${leg.to}` : leg.title);
  const label = [leg.number ? `${mode} ${leg.number}` : mode, route].filter(Boolean).join(" · ");
  const times = [clockText(leg.depart), clockText(leg.arrive)].filter(Boolean).join(" → ");
  const when = [leg.depart ? shortDay(leg.depart.date) : "", times].filter(Boolean).join(" · ");
  return { type: leg.type, label, when: [when, leg.note].filter(Boolean).join(" · ") };
}

export function tripsFromCalendar(events) {
  return events
    .filter((e) => e.all_day && TRIP_WORDS.test(e.title || "") && e.end_date && e.end_date > e.date)
    .map((e) => ({
      name: String(e.title).replace(/\b(trip|vacation)\b/gi, "").replace(/[🌴🏝✈️]/gu, "").replace(/\s+/g, " ").trim() || e.title,
      start: e.date,
      end: e.end_date,
      destination: "",
      legs: []
    }));
}

export function buildTravel({ today, calendarEvents = [], env = process.env }) {
  const configured = readConfiguredTrips(env).map((trip) => ({ ...trip, legs: (trip.legs || []).map(normalizeConfiguredLeg) }));
  const calendarTrips = tripsFromCalendar(calendarEvents);
  const calendarLegs = calendarEvents.map(legFromCalendarEvent).filter(Boolean);

  // Configured trips win over calendar trips that cover the same start date.
  const trips = [...configured];
  for (const trip of calendarTrips) {
    if (!trips.some((t) => t.start === trip.start)) trips.push(trip);
  }

  const horizon = addCalendarDays(today, 60);
  const current = trips.find((t) => t.start <= today && (t.end || t.start) >= today) || null;
  const next = trips
    .filter((t) => t.start > today && t.start <= horizon)
    .sort((a, b) => a.start.localeCompare(b.start))[0] || null;
  const trip = current || next;

  // Legs departing in the next 3 days, from config and calendar (no duplicates).
  const soon = addCalendarDays(today, 3);
  const allLegs = [...trips.flatMap((t) => t.legs || []), ...calendarLegs]
    .filter((leg) => leg.depart && leg.depart.date >= today && leg.depart.date <= soon)
    .sort((a, b) => (a.depart.date + String(a.depart.hour ?? 0).padStart(2, "0")).localeCompare(b.depart.date + String(b.depart.hour ?? 0).padStart(2, "0")));
  const seen = new Set();
  const legs = [];
  for (const leg of allLegs) {
    const key = `${leg.depart.date}|${leg.number || leg.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    legs.push(legLines(leg));
  }

  let tripInfo = { active: false };
  if (trip) {
    const days = daysBetween(today, trip.start);
    const place = trip.name || trip.destination || "our trip";
    const warm = trip.theme ? trip.theme === "tropical" : WARM_PLACES.test(`${trip.name} ${trip.destination}`);
    let phase = "countdown";
    let headline = days === 1 ? `1 sleep to ${place}!` : `${days} sleeps to ${place}!`;
    if (days === 0) {
      phase = "departure";
      headline = `Today we leave for ${place}!`;
    } else if (days < 0) {
      phase = trip.end === today ? "return" : "away";
      headline = phase === "return" ? `Coming home from ${place} today` : `Away in ${place}`;
    }
    const homeText = trip.end ? `home ${shortDay(trip.end)}` : "";
    const legsOfTrip = trip.legs || [];
    const outbound = legsOfTrip.filter((l) => l.depart && l.depart.date === trip.start).pop();
    const homebound = legsOfTrip.filter((l) => l.depart && l.depart.date === trip.end)[0];
    tripInfo = {
      active: true,
      start: trip.start,
      end: trip.end || trip.start,
      day_number: days <= 0 ? 1 - days : 0,
      trip_days: daysBetween(trip.start, trip.end || trip.start) + 1,
      arrives: outbound?.arrive || null,
      leaves: homebound?.depart || null,
      coords: Number.isFinite(Number(trip.lat)) && Number.isFinite(Number(trip.lon)) ? { lat: Number(trip.lat), lon: Number(trip.lon) } : null,
      timezone: trip.timezone || "",
      name: place,
      destination: trip.destination || trip.name || "",
      phase,
      days_to_go: Math.max(0, days),
      warm,
      headline,
      sub: phase === "away" ? homeText : (phase === "countdown" && warm ? "Sun, sand + tacos · pack the sunscreen!" : homeText),
      // Big themed banner for the last 3 days and on departure day.
      theme: (phase === "countdown" && days <= 3) || phase === "departure" ? (warm ? "tropical" : "trip") : "",
      countdown_text: phase === "countdown" ? headline.replace(/!$/, "") : ""
    };
  }

  return { trip: tripInfo, legs: legs.slice(0, 2), has_legs: legs.length > 0 };
}

// Is the family at the destination right now? `local` is the destination's
// local time ({ date, hour, minute }). From the outbound flight's landing (or
// noon on the first day) until the homebound flight leaves (or noon on the
// last day).
export function inTravelWindow(trip, local) {
  if (!trip || !trip.active || trip.phase === "countdown") return false;
  const minutes = local.hour * 60 + local.minute;
  const at = (wc, fallbackHour) => (wc && wc.hour !== null && wc.hour !== undefined ? wc.hour * 60 + (wc.minute || 0) : fallbackHour * 60);
  const arriveDate = trip.arrives?.date || trip.start;
  if (local.date < arriveDate) return false;
  if (local.date === arriveDate && minutes < at(trip.arrives, 12)) return false;
  if (local.date > trip.end) return false;
  if (local.date === trip.end && minutes >= at(trip.leaves, 12)) return false;
  return true;
}

// Where a trip goes: coordinates and IANA time zone, from the trip config or
// Open-Meteo's geocoder (cached for a day).
export function createPlaceResolver() {
  const sources = new Map();
  return async function resolvePlace(name, coords = null, timezone = "") {
    if (coords && timezone) return { name, latitude: coords.lat, longitude: coords.lon, timezone };
    const key = String(name || "").toLowerCase();
    if (!key) return null;
    if (!sources.has(key)) {
      sources.set(key, cachedSource({
        name: `Geocoding (${name})`,
        ttlMs: 24 * 60 * 60 * 1000,
        timeoutMs: 4000,
        load: async () => {
          const geo = await fetchWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(name)}`);
          if (!geo.ok) throw new Error(`Geocoding returned HTTP ${geo.status}`);
          const result = (await geo.json())?.results?.[0];
          if (!result) throw new Error(`No place found for ${name}`);
          return { name: result.name || name, latitude: result.latitude, longitude: result.longitude, timezone: result.timezone || "" };
        }
      }));
    }
    const place = await sources.get(key).get();
    if (!place) return null;
    return {
      ...place,
      ...(coords ? { latitude: coords.lat, longitude: coords.lon } : {}),
      ...(timezone ? { timezone } : {})
    };
  };
}

// Current weather at the destination, for the banner ("Miami now: 28° sunny").
export function createDestinationWeather({ describe, isBlocked = () => false }) {
  const sources = new Map();
  return async function destinationWeather(name, coords) {
    const key = coords ? `${coords.lat},${coords.lon}` : String(name || "").toLowerCase();
    if (!key || isBlocked()) return null;
    if (!sources.has(key)) {
      sources.set(key, cachedSource({
        name: `Destination weather (${name})`,
        ttlMs: 30 * 60 * 1000,
        timeoutMs: 3000,
        load: async () => {
          let place = coords ? { latitude: coords.lat, longitude: coords.lon, name } : null;
          if (!place) {
            const geo = await fetchWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(name)}`);
            if (!geo.ok) throw new Error(`Geocoding returned HTTP ${geo.status}`);
            const result = (await geo.json())?.results?.[0];
            if (!result) throw new Error(`No place found for ${name}`);
            place = result;
          }
          const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,weather_code&timezone=auto`;
          const response = await fetchWithTimeout(url);
          if (!response.ok) throw new Error(`Destination weather returned HTTP ${response.status}`);
          const current = (await response.json())?.current || {};
          return { name: place.name || name, temp: Math.round(Number(current.temperature_2m)), condition: describe(current.weather_code) };
        }
      }));
    }
    return await sources.get(key).get();
  };
}

import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import ical from "node-ical";
import {
  TIMEZONE, pad2, localParts, isoDate, localDateString, addCalendarDays, dayOfYearIndex,
  formatHour, formatDateTime, weekdayForDate, daysBetween, isValidTimeZone
} from "./lib/time.js";
import { buildWear } from "./lib/wear.js";
import { createAlertSource, alertsPayload } from "./lib/alerts.js";
import { createSchoolBusSource, schoolBusPayload } from "./lib/schoolbus.js";
import { sunPayload } from "./lib/sun.js";
import { buildCountdowns, pickTheme, buildChores, isFirstSnow, configuredBirthdays } from "./lib/extras.js";
import { buildTravel, createDestinationWeather, createPlaceResolver, inTravelWindow } from "./lib/trips.js";
import { cachedSource, fetchWithTimeout } from "./lib/cache.js";
import { settings, privateConfigStatus } from "./lib/private.js";
import { clientIp, tokenMatches, legacyMode, weatherOnly, trmnlIps, resetAccessCache } from "./lib/access.js";

const VERSION = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;

const PORT = Number(process.env.PORT || 3000);

const LATITUDE = 45.4215;
const LONGITUDE = -75.6972;


const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const WEATHER_STALE_MAX_MS = 12 * 60 * 60 * 1000;
const CALENDAR_CACHE_TTL_MS = 5 * 60 * 1000;

let weatherCache = { data: null, fetchedAt: 0 };
let weatherFetchInFlight = null;
let lastWeatherError = null;
let lastWeatherProvider = null;
let openMeteoBlockedUntil = 0;

const calendarCache = new Map();
const calendarFetchInFlight = new Map();


// Keep calendar URLs in Render environment variables so they are not exposed in GitHub.
// ICLOUD_CALENDAR_URL = primary calendar
// ICLOUD_CALENDAR_URL_2 = second calendar
const ICLOUD_CALENDAR_URLS = [
  process.env.ICLOUD_CALENDAR_URL || "",
  process.env.ICLOUD_CALENDAR_URL_2 || ""
].filter(Boolean);

const JOKES = [
  ["Why did the bicycle fall over?", "Because it was two-tired."],
  ["What do you call a bear with no teeth?", "A gummy bear."],
  ["Why did the math book look sad?", "Because it had too many problems."],
  ["What did one wall say to the other wall?", "I'll meet you at the corner."],
  ["Why can't your nose be 12 inches long?", "Because then it would be a foot."],
  ["What do you call cheese that isn't yours?", "Nacho cheese."],
  ["Why did the cookie go to the doctor?", "Because it felt crummy."],
  ["What kind of tree fits in your hand?", "A palm tree."],
  ["What did the ocean say to the beach?", "Nothing. It just waved."],
  ["Why are fish so smart?", "Because they live in schools."],
  ["What do you call a sleeping bull?", "A bulldozer."],
  ["Why did the banana go to the doctor?", "Because it wasn't peeling well."],
  ["What does a cloud wear under its raincoat?", "Thunderwear."],
  ["Why did the teddy bear say no to dessert?", "Because it was stuffed."],
  ["What do you call an alligator in a vest?", "An investigator."],
  ["Why did the golfer bring two pairs of pants?", "In case he got a hole in one."],
  ["Why did the computer go to the doctor?", "Because it caught a virus."],
  ["Why did the tomato turn red?", "Because it saw the salad dressing."],
  ["What do you call a boomerang that won't come back?", "A stick."],
  ["Why don't eggs tell jokes?", "They might crack each other up."],
  ["What kind of music do balloons hate?", "Pop music."],
  ["Why did the scarecrow win an award?", "Because he was outstanding in his field."],
  ["What do you call a fake noodle?", "An impasta."],
  ["How do you make a tissue dance?", "Put a little boogie in it."],
  ["What do you call a pig that knows karate?", "A pork chop."],
  ["Why are frogs so happy?", "Because they eat whatever bugs them."],
  ["What did the zero say to the eight?", "Nice belt!"],
  ["Why couldn't the pony sing?", "Because it was a little hoarse."],
  ["What do you call a dog magician?", "A labracadabrador."],
  ["Why did the picture go to jail?", "Because it was framed."],
  ["What kind of shoes do ninjas wear?", "Sneakers."],
  ["Why did the broom arrive late?", "It over-swept."],
  ["What did the left eye say to the right eye?", "Between us, something smells."],
  ["What do you call a snowman in summer?", "A puddle."],
  ["How do you organize a space party?", "You planet."],
  ["What do you call a duck that gets good grades?", "A wise quacker."],
  ["Why couldn't the leopard play hide-and-seek?", "Because it was always spotted."],
  ["What kind of room has no doors or windows?", "A mushroom."],
  ["What do you call a fly without wings?", "A walk."],
  ["Why did the chicken join a band?", "Because it had the drumsticks."],
  ["Why do bees have sticky hair?", "Because they use honeycombs."],
  ["Why was six afraid of seven?", "Because seven eight nine."],
  ["What is a cat's favourite colour?", "Purrr-ple."],
  ["Why did the mushroom get invited to the party?", "Because he was a fungi."],
  ["Why did the music teacher need a ladder?", "To reach the high notes."],
  ["Why do seagulls fly over the sea?", "Because if they flew over the bay they'd be bagels."],
  ["Why are elevator jokes so good?", "They work on many levels."],
  ["Why was the computer cold?", "It left its Windows open."],
  ["How does a penguin build its house?", "Igloos it together."],
  ["Why are spiders great at computers?", "They're good at websites."],
  ["What kind of snacks do computers eat?", "Microchips."]
];

const ANIMAL_FACTS = [
  "Octopuses have three hearts.",
  "A group of flamingos is called a flamboyance.",
  "Sea otters sometimes hold hands while sleeping so they do not drift apart.",
  "Elephants can recognize themselves in a mirror.",
  "A hummingbird can fly backward.",
  "Dolphins use unique whistles that work a bit like names.",
  "Penguins have knees, but most of their legs are hidden by feathers.",
  "A giraffe has the same number of neck vertebrae as a human: seven.",
  "Bees can communicate the direction of food with a waggle dance.",
  "Crows can remember human faces for years.",
  "A snail can have thousands of tiny teeth on its tongue-like radula.",
  "Koalas have fingerprints that look remarkably similar to human fingerprints.",
  "Butterflies taste with sensors on their feet.",
  "Owls cannot move their eyes around in their sockets, so they turn their heads instead.",
  "A blue whale's heart can weigh more than 150 kilograms.",
  "Goats have rectangular pupils.",
  "Frogs absorb water through their skin instead of drinking it like we do.",
  "Polar bears have black skin under their fur.",
  "Ravens can imitate sounds, including some human speech.",
  "A kangaroo cannot walk backward easily because of its large tail and legs.",
  "Cats cannot taste sweetness the way humans can.",
  "A group of porcupines is called a prickle.",
  "Sharks existed before trees appeared on Earth.",
  "Woodpeckers wrap their very long tongues around the inside of their skulls.",
  "Some turtles can breathe through specialized tissues near their tails while underwater.",
  "A cheetah can accelerate faster than many sports cars over a short distance.",
  "Male emperor penguins keep eggs warm on their feet under a fold of skin.",
  "Squirrels help plant forests by forgetting where some of their buried nuts are.",
  "A group of hedgehogs is sometimes called an array.",
  "Dragonflies can fly forward, backward, sideways, and hover.",
  "Orcas are the largest members of the dolphin family.",
  "A rabbit's teeth never stop growing.",
  "Axolotls can regrow lost limbs and parts of some organs.",
  "Camels have three sets of eyelids to help protect their eyes from sand.",
  "Sloths can hold their breath underwater for much longer than most people.",
  "A platypus lays eggs even though it is a mammal.",
  "Pigeons can recognize themselves in mirrors after training.",
  "Meerkats take turns acting as lookouts for their group.",
  "A tiger's stripe pattern is unique, much like a fingerprint.",
  "Some geckos can climb smooth walls using millions of microscopic hairs on their toes.",
  "Wombats produce cube-shaped droppings.",
  "A group of crows is traditionally called a murder.",
  "Starfish can regrow lost arms, and some species can regrow much more than that.",
  "Hippos make sounds both above and below water.",
  "Antarctic icefish have nearly transparent blood because they lack hemoglobin.",
  "Prairie dogs use different alarm calls for different kinds of predators.",
  "Parrots can use one foot like a hand to hold food.",
  "Some bats can eat hundreds of insects in a single hour.",
  "A narwhal's tusk is actually a very long tooth.",
  "Red pandas use their bushy tails like blankets in cold weather.",
  "Honeybees can recognize simple visual patterns and remember them.",
  "The tiny bones in a cat's ear help give it excellent balance and hearing."
];

function roundTemperature(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return null;
  return Math.round(Number(value));
}

function formatTodayDate(parts) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12));
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "UTC",
    month: "long",
    day: "numeric"
  }).format(date);
}
function formatGeneratedTime(parts) {
  const hour12 = parts.hour === 0 ? 12 : parts.hour > 12 ? parts.hour - 12 : parts.hour;
  const suffix = parts.hour >= 12 ? "PM" : "AM";
  return `${hour12}:${pad2(parts.minute)} ${suffix}`;
}

function weatherDescription(code) {
  const c = Number(code);
  if (c === 0) return "Clear";
  if (c === 1) return "Mostly clear";
  if (c === 2) return "Partly cloudy";
  if (c === 3) return "Cloudy";
  if (c === 45 || c === 48) return "Fog";
  if ([51, 53, 55].includes(c)) return "Drizzle";
  if ([56, 57].includes(c)) return "Freezing drizzle";
  if (c === 61) return "Light rain";
  if (c === 63) return "Rain";
  if (c === 65) return "Heavy rain";
  if ([66, 67].includes(c)) return "Freezing rain";
  if (c === 71) return "Light snow";
  if (c === 73) return "Snow";
  if (c === 75) return "Heavy snow";
  if (c === 77) return "Snow grains";
  if (c === 80) return "Light showers";
  if (c === 81) return "Showers";
  if (c === 82) return "Heavy showers";
  if ([85, 86].includes(c)) return "Snow showers";
  if ([95, 96, 99].includes(c)) return "Thunderstorm";
  return "Mixed weather";
}

function weatherIcon(code) {
  const c = Number(code);
  if (c === 0 || c === 1) return "☀";
  if (c === 2) return "◐";
  if (c === 3) return "☁";
  if (c === 45 || c === 48) return "≋";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(c)) return "☂";
  if ([71, 73, 75, 77, 85, 86].includes(c)) return "❄";
  return "○";
}

// Icon names for the SVG sprite in full.liquid (e-ink safe, no font glyphs).
function weatherIconKey(code) {
  const c = Number(code);
  if (c === 0 || c === 1) return "clear";
  if (c === 2) return "partly";
  if (c === 3) return "cloud";
  if (c === 45 || c === 48) return "fog";
  if ([56, 57, 66, 67].includes(c)) return "ice";
  if ([95, 96, 99].includes(c)) return "storm";
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(c)) return "rain";
  if ([71, 73, 75, 77, 85, 86].includes(c)) return "snow";
  return "cloud";
}

function hourlyRows(weather) {
  const result = [];
  if (!weather || !weather.hourly || !Array.isArray(weather.hourly.time)) return result;
  for (let i = 0; i < weather.hourly.time.length; i += 1) {
    const time = weather.hourly.time[i];
    const match = time.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):/);
    if (!match) continue;
    result.push({
      date: match[1],
      hour: Number(match[2]),
      temp: roundTemperature(weather.hourly.temperature_2m[i]),
      feels: roundTemperature(weather.hourly.apparent_temperature[i]),
      probability: Math.round(Number(weather.hourly.precipitation_probability[i] || 0)),
      rain: Number(weather.hourly.rain[i] || 0),
      showers: Number(weather.hourly.showers[i] || 0),
      precipitation: Number(weather.hourly.precipitation[i] || 0),
      snowfall: Number(weather.hourly.snowfall?.[i] || 0),
      wind: Number(weather.hourly.wind_speed_10m?.[i] || 0),
      gust: Number(weather.hourly.wind_gusts_10m?.[i] || 0),
      uv: weather.hourly.uv_index ? Number(weather.hourly.uv_index[i]) : null,
      code: Number(weather.hourly.weather_code[i])
    });
  }
  return result;
}

function dailyRow(weather, targetDate) {
  if (!weather || !weather.daily || !Array.isArray(weather.daily.time)) {
    return { high: "--", low: "--", code: 0, description: "Forecast unavailable" };
  }
  const index = weather.daily.time.findIndex((date) => date === targetDate);
  if (index < 0) {
    return { high: "--", low: "--", code: 0, description: "Forecast unavailable" };
  }
  return {
    high: roundTemperature(weather.daily.temperature_2m_max[index]),
    low: roundTemperature(weather.daily.temperature_2m_min[index]),
    code: Number(weather.daily.weather_code[index]),
    description: weatherDescription(weather.daily.weather_code[index])
  };
}

function buildDisplayHours(rows, mode, today, tomorrow, currentHour, clareWorkActive = false) {
  let chosen = [];

  if (mode === "school") {
    chosen = rows.filter((row) => row.date === today && row.hour >= 7 && row.hour <= 14);
  } else if (mode === "calendar") {
    chosen = rows.filter((row) => row.date === today && row.hour >= Math.max(currentHour, 8) && row.hour <= 15);
  } else if (mode === "evening") {
    chosen = rows.filter((row) => row.date === tomorrow && row.hour >= (clareWorkActive ? 8 : 7) && row.hour <= 14);
  } else {
    const currentIndex = rows.findIndex((row) => row.date === today && row.hour >= currentHour);
    if (currentIndex >= 0) chosen = rows.slice(currentIndex, currentIndex + 8);
  }

  return chosen.slice(0, 8).map((row) => ({
    time: formatHour(row.hour),
    temp: row.temp,
    pop: row.probability,
    icon: weatherIcon(row.code),
    icon_key: weatherIconKey(row.code),
    condition: weatherDescription(row.code)
  }));
}

function findMorningTemperature(rows, date) {
  const seven = rows.find((row) => row.date === date && row.hour === 7);
  const eight = rows.find((row) => row.date === date && row.hour === 8);
  if (seven && eight) return Math.round((seven.temp + eight.temp) / 2);
  if (seven) return seven.temp;
  if (eight) return eight.temp;
  return null;
}

function selectJoke(today) {
  const index = dayOfYearIndex(today) % JOKES.length;
  const [question, answer] = JOKES[index];
  return { question, answer };
}

function selectAnimalFact(today) {
  const index = (dayOfYearIndex(today) * 7 + 3) % ANIMAL_FACTS.length;
  return { text: ANIMAL_FACTS[index] };
}

function normalizeCalendarUrl(url) {
  if (!url) return "";
  return url.replace(/^webcal:/i, "https:");
}

function eventLocalHour(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  return localParts(date).hour;
}

function isAllDayCalendarEvent(event) {
  return event?.datetype === "date";
}

function eventDurationMs(event) {
  if (!(event?.start instanceof Date) || !(event?.end instanceof Date)) return 0;
  return Math.max(0, event.end.getTime() - event.start.getTime());
}

function addCalendarOccurrence(results, event, start, end, targetDate, sourceIndex) {
  if (!(start instanceof Date) || Number.isNaN(start.getTime())) return;

  const allDay = isAllDayCalendarEvent(event);
  const startDate = localDateString(start);
  let endDate = end instanceof Date && !Number.isNaN(end.getTime()) ? localDateString(end) : startDate;

  if (allDay && end instanceof Date && !Number.isNaN(end.getTime())) {
    endDate = localDateString(new Date(end.getTime() - 1000));
  }

  if (targetDate < startDate || targetDate > endDate) return;

  const title = String(event.summary || "Untitled event").trim();
  const location = String(event.location || "").trim();

  results.push({
    title,
    location,
    all_day: allDay,
    start,
    end: end instanceof Date && !Number.isNaN(end.getTime()) ? end : null,
    time: allDay ? "All day" : formatDateTime(start),
    end_time: !allDay && end instanceof Date && !Number.isNaN(end.getTime()) ? formatDateTime(end) : "",
    source_index: sourceIndex,
    uid: String(event.uid || ""),
    sort_time: allDay ? 0 : start.getTime()
  });
}

function expandCalendarEvents(parsed, targetDate, sourceIndex) {
  const results = [];
  const [y, m, d] = targetDate.split("-").map(Number);
  const rangeStart = new Date(Date.UTC(y, m - 1, d - 1, 0, 0, 0));
  const rangeEnd = new Date(Date.UTC(y, m - 1, d + 2, 0, 0, 0));

  for (const component of Object.values(parsed || {})) {
    if (!component || component.type !== "VEVENT") continue;
    if (String(component.status || "").toUpperCase() === "CANCELLED") continue;
    if (!(component.start instanceof Date) || Number.isNaN(component.start.getTime())) continue;

    const duration = eventDurationMs(component);

    if (component.rrule && typeof component.rrule.between === "function") {
      const occurrences = component.rrule.between(rangeStart, rangeEnd, true);
      for (const occurrence of occurrences) {
        const start = new Date(occurrence);
        const end = duration > 0 ? new Date(start.getTime() + duration) : null;
        addCalendarOccurrence(results, component, start, end, targetDate, sourceIndex);
      }
    } else {
      addCalendarOccurrence(results, component, component.start, component.end, targetDate, sourceIndex);
    }
  }

  return results;
}

// One parsed copy of each calendar feed, shared by the per-day lists and the
// upcoming-events scan (countdowns, birthdays, trips, flights and trains).
const parsedCalendarCache = new Map();

async function loadParsedCalendar(url, sourceIndex) {
  const cached = parsedCalendarCache.get(url);
  if (cached && Date.now() - cached.fetchedAt < CALENDAR_CACHE_TTL_MS) return cached.parsed;
  if (cached?.inFlight) return cached.inFlight;

  const inFlight = (async () => {
    const response = await fetchWithTimeout(normalizeCalendarUrl(url), {
      headers: { "User-Agent": "ottawa-trmnl-weather" }
    }, 20000);
    if (!response.ok) {
      throw new Error(`iCloud calendar ${sourceIndex + 1} returned HTTP ${response.status}`);
    }
    const parsed = ical.sync.parseICS(await response.text());
    parsedCalendarCache.set(url, { parsed, fetchedAt: Date.now() });
    return parsed;
  })();

  parsedCalendarCache.set(url, { ...(cached || {}), inFlight });
  try {
    return await inFlight;
  } catch (error) {
    if (cached?.parsed) {
      parsedCalendarCache.set(url, { parsed: cached.parsed, fetchedAt: cached.fetchedAt });
      console.error("Calendar refresh failed; using cached calendar:", error.message);
      return cached.parsed;
    }
    parsedCalendarCache.delete(url);
    throw error;
  }
}

async function fetchSingleCalendar(url, targetDate, sourceIndex) {
  const parsed = await loadParsedCalendar(url, sourceIndex);
  return expandCalendarEvents(parsed, targetDate, sourceIndex);
}

// Events starting from today up to `days` ahead, one entry per occurrence:
// { title, location, start, end, all_day, date, end_date }.
function upcomingFromParsed(parsed, today, days) {
  const [y, m, d] = today.split("-").map(Number);
  const rangeStart = new Date(Date.UTC(y, m - 1, d - 1));
  const rangeEnd = new Date(Date.UTC(y, m - 1, d + days + 1));
  const last = addCalendarDays(today, days);
  const results = [];

  for (const component of Object.values(parsed || {})) {
    if (!component || component.type !== "VEVENT") continue;
    if (String(component.status || "").toUpperCase() === "CANCELLED") continue;
    if (!(component.start instanceof Date) || Number.isNaN(component.start.getTime())) continue;
    const duration = eventDurationMs(component);
    const starts = component.rrule && typeof component.rrule.between === "function"
      ? component.rrule.between(rangeStart, rangeEnd, true).map((o) => new Date(o))
      : [component.start];

    for (const start of starts) {
      const allDay = isAllDayCalendarEvent(component);
      const end = duration > 0 ? new Date(start.getTime() + duration) : null;
      // All-day events are stored at UTC midnight; read their date in UTC.
      const date = allDay ? start.toISOString().slice(0, 10) : localDateString(start);
      const endDate = end ? (allDay ? new Date(end.getTime() - 1000).toISOString().slice(0, 10) : localDateString(end)) : date;
      if (endDate < today || date > last) continue;
      results.push({
        title: String(component.summary || "").trim(),
        location: String(component.location || "").trim(),
        start,
        end,
        all_day: allDay,
        date,
        end_date: endDate
      });
    }
  }
  return results.sort((a, b) => a.start - b.start);
}

async function fetchUpcomingEvents(today, days = 60) {
  if (ICLOUD_CALENDAR_URLS.length === 0) return [];
  const settled = await Promise.allSettled(
    ICLOUD_CALENDAR_URLS.map((url, index) => loadParsedCalendar(url, index))
  );
  const events = [];
  const seen = new Set();
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const event of upcomingFromParsed(result.value, today, days)) {
      const key = `${event.title}|${event.start.toISOString()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(event);
    }
  }
  return events;
}

async function fetchCalendarsFromSource(targetDate) {
  if (ICLOUD_CALENDAR_URLS.length === 0) return [];

  const settled = await Promise.allSettled(
    ICLOUD_CALENDAR_URLS.map((url, index) => fetchSingleCalendar(url, targetDate, index))
  );

  const events = [];
  for (const result of settled) {
    if (result.status === "fulfilled") events.push(...result.value);
    else console.error("Calendar fetch failed:", result.reason?.message || result.reason);
  }

  const seen = new Set();
  const deduped = [];
  for (const event of events) {
    const key = `${event.uid}|${event.start?.toISOString?.() || ""}|${event.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(event);
  }

  return deduped.sort((a, b) => a.sort_time - b.sort_time);
}

async function fetchCalendars(targetDate) {
  if (ICLOUD_CALENDAR_URLS.length === 0) return [];

  const cached = calendarCache.get(targetDate);
  const nowMs = Date.now();
  if (cached && nowMs - cached.fetchedAt < CALENDAR_CACHE_TTL_MS) {
    return cached.events;
  }

  if (!calendarFetchInFlight.has(targetDate)) {
    const promise = fetchCalendarsFromSource(targetDate)
      .then((events) => {
        calendarCache.set(targetDate, { events, fetchedAt: Date.now() });
        return events;
      })
      .finally(() => {
        calendarFetchInFlight.delete(targetDate);
      });

    calendarFetchInFlight.set(targetDate, promise);
  }

  try {
    return await calendarFetchInFlight.get(targetDate);
  } catch (error) {
    if (cached) {
      console.error("Calendar refresh failed; using cached calendar:", error.message);
      return cached.events;
    }
    throw error;
  }
}

// "9–10 AM", "6:15–7:15 PM", "11:30 AM–1 PM": short enough to keep each
// event on one line of the two-column calendar.
export function compactTimeRange(start, end) {
  const valid = (d) => d instanceof Date && !Number.isNaN(d.getTime());
  if (!valid(start)) return "";
  const part = (d) => {
    const p = localParts(d);
    const h12 = p.hour === 0 ? 12 : p.hour > 12 ? p.hour - 12 : p.hour;
    return { text: p.minute ? `${h12}:${pad2(p.minute)}` : `${h12}`, ampm: p.hour >= 12 ? "PM" : "AM" };
  };
  const a = part(start);
  if (!valid(end)) return `${a.text} ${a.ampm}`;
  const b = part(end);
  return a.ampm === b.ampm ? `${a.text}–${b.text} ${b.ampm}` : `${a.text} ${a.ampm}–${b.text} ${b.ampm}`;
}

function displayCalendarEvents(events) {
  const filtered = events.filter((event) => !/CLARE\s+WORK/i.test(event.title || ""));
  const seen = new Set();
  const unique = [];

  for (const event of filtered) {
    const displayTime = event.all_day
      ? event.time
      : (compactTimeRange(event.start, event.end) || (event.end_time ? `${event.time}–${event.end_time}` : event.time));
    const key = [
      String(event.title || "").trim().toLowerCase(),
      String(displayTime || "").trim().toLowerCase(),
      String(event.location || "").trim().toLowerCase()
    ].join("|");

    if (seen.has(key)) continue;
    seen.add(key);

    unique.push({
      title: event.title,
      location: event.location,
      time: displayTime,
      all_day: event.all_day
    });

    if (unique.length >= 4) break;
  }

  return unique;
}

function findClareWorkEvent(events, startDate) {
  if (!startDate) return null;
  const nextDate = addCalendarDays(startDate, 1);

  return events.find((event) => {
    // Exact title only: "Clare work christmas party", "Clare work dinner"
    // and similar titles are not night shifts.
    if (!/^clare\s+work$/i.test(String(event.title || "").trim())) return false;
    if (event.all_day) return false;
    if (!(event.start instanceof Date) || Number.isNaN(event.start.getTime())) return false;
    if (!(event.end instanceof Date) || Number.isNaN(event.end.getTime())) return false;

    // A night shift must START on the evening in question and END the next
    // morning. An event that merely overlaps the day (last night's shift
    // ending this morning) is not tonight's shift, even though it appears
    // in today's event list.
    if (localDateString(event.start) !== startDate) return false;
    if (localDateString(event.end) !== nextDate) return false;

    return true;
  }) || null;
}

function clareWalkHomeLine(event, rows, dayWord) {
  if (!event || !(event.end instanceof Date) || Number.isNaN(event.end.getTime())) return null;
  const endDate = localDateString(event.end);
  const endHour = eventLocalHour(event.end) ?? 7;
  const row = nearestWeatherRow(rows, endDate, endHour);
  const summary = summarizeWeatherRow(row, "");
  return `Clare walks home ${dayWord} around ${formatDateTime(event.end)} · ${summary.temp}° · feels ${summary.feels}° · ${summary.condition}`;
}

function weatherSeverity(code) {
  const c = Number(code);
  if ([95, 96, 99].includes(c)) return 6;
  if ([66, 67].includes(c)) return 5;
  if ([75, 82, 86].includes(c)) return 4;
  if ([63, 65, 73, 81, 85].includes(c)) return 3;
  if ([51, 53, 55, 56, 57, 61, 71, 80].includes(c)) return 2;
  if ([45, 48].includes(c)) return 1;
  return 0;
}

function nearestWeatherRow(rows, date, hour) {
  const candidates = rows.filter((row) => row.date === date);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, row) => {
    if (!best) return row;
    return Math.abs(row.hour - hour) < Math.abs(best.hour - hour) ? row : best;
  }, null);
}

function summarizeWeatherRow(row, label) {
  if (!row) {
    return {
      label,
      temp: "--",
      feels: "--",
      condition: "Forecast unavailable",
      pop: 0,
      wind: "--",
      gust: "--",
      detail: "Forecast unavailable"
    };
  }

  const extras = [];
  if (row.snowfall >= 0.2) extras.push(`${row.snowfall.toFixed(1)} cm snow`);
  else if (row.rain + row.showers >= 0.2) extras.push(`${(row.rain + row.showers).toFixed(1)} mm rain`);
  if (row.gust >= 40) extras.push(`gusts ${Math.round(row.gust)} km/h`);

  return {
    label,
    temp: row.temp,
    feels: row.feels,
    condition: weatherDescription(row.code),
    pop: row.probability,
    wind: Math.round(row.wind || 0),
    gust: Math.round(row.gust || 0),
    detail: extras.length ? extras.join(" · ") : `${row.probability}% precip.`
  };
}

function buildClareWorkSummary(events, rows, today, tomorrow, nowHour) {
  const event = findClareWorkEvent(events, today);
  const present = Boolean(event);
  const active = present && nowHour >= 16 && nowHour < 19;

  if (!active) {
    return {
      active: false,
      present,
      event_title: event ? event.title : "",
      event_time: event ? (event.end_time ? `${event.time}–${event.end_time}` : event.time) : ""
    };
  }

  let walkDate = today;
  let walkHour = 22;
  let walkLabel = "Walk home";

  if (event.end instanceof Date && !Number.isNaN(event.end.getTime())) {
    walkDate = localDateString(event.end);
    walkHour = eventLocalHour(event.end) ?? 22;
    walkLabel = `Walk home around ${formatDateTime(event.end)}`;
  } else if (event.start instanceof Date && !Number.isNaN(event.start.getTime())) {
    const startHour = eventLocalHour(event.start);
    if (startHour !== null) walkHour = Math.min(23, startHour + 4);
  }

  const walkRow = nearestWeatherRow(rows, walkDate, walkHour);
  const sevenRow = nearestWeatherRow(rows, tomorrow, 7);

  const overnightRows = rows.filter((row) =>
    (row.date === today && row.hour >= 19) ||
    (row.date === tomorrow && row.hour <= 5)
  );

  const snowTotal = overnightRows.reduce((sum, row) => sum + (row.snowfall || 0), 0);
  const rainTotal = overnightRows.reduce((sum, row) => sum + (row.rain || 0) + (row.showers || 0), 0);
  const maxPop = overnightRows.reduce((max, row) => Math.max(max, row.probability || 0), 0);
  const maxGust = overnightRows.reduce((max, row) => Math.max(max, row.gust || 0), 0);
  const minTemp = overnightRows.length ? Math.min(...overnightRows.map((row) => row.temp).filter((v) => v !== null)) : null;
  const minFeels = overnightRows.length ? Math.min(...overnightRows.map((row) => row.feels).filter((v) => v !== null)) : null;
  const worst = overnightRows.reduce((best, row) => !best || weatherSeverity(row.code) > weatherSeverity(best.code) ? row : best, null);

  const overnightBits = [];
  if (snowTotal >= 0.5) overnightBits.push(`${snowTotal.toFixed(snowTotal >= 10 ? 0 : 1)} cm snow overnight`);
  else if (rainTotal >= 0.5) overnightBits.push(`${rainTotal.toFixed(rainTotal >= 10 ? 0 : 1)} mm rain overnight`);
  else if (maxPop >= 40) overnightBits.push(`Precipitation chance up to ${Math.round(maxPop)}% overnight`);
  else overnightBits.push("No significant precipitation expected overnight");

  if (worst && weatherSeverity(worst.code) >= 1) overnightBits.push(weatherDescription(worst.code));
  if (minTemp !== null && Number.isFinite(minTemp)) overnightBits.push(`low ${Math.round(minTemp)}°`);
  if (minFeels !== null && Number.isFinite(minFeels) && minFeels <= (minTemp ?? 999) - 3) overnightBits.push(`feels ${Math.round(minFeels)}°`);
  if (maxGust >= 40) overnightBits.push(`gusts to ${Math.round(maxGust)} km/h`);

  const urgent = snowTotal >= 10 || rainTotal >= 15 || maxGust >= 60 || (worst && weatherSeverity(worst.code) >= 5);

  return {
    active: true,
    present: true,
    urgent,
    event_title: event.title,
    event_time: event.end_time ? `${event.time}–${event.end_time}` : event.time,
    walk_home: summarizeWeatherRow(walkRow, walkLabel),
    overnight: overnightBits.join(" · "),
    tomorrow_7am: summarizeWeatherRow(sevenRow, "Tomorrow 7 AM")
  };
}

function weatherRequestUrl(latitude = LATITUDE, longitude = LONGITUDE, timezone = TIMEZONE) {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    timezone,
    forecast_days: "3",
    current: ["temperature_2m", "apparent_temperature", "weather_code", "precipitation", "rain", "showers"].join(","),
    hourly: ["temperature_2m", "apparent_temperature", "precipitation_probability", "precipitation", "rain", "showers", "snowfall", "weather_code", "wind_speed_10m", "wind_gusts_10m", "uv_index"].join(","),
    daily: ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_probability_max"].join(",")
  });

  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

function metNoSymbolToCode(symbolCode = "") {
  const s = String(symbolCode).toLowerCase();
  if (s.includes("thunder")) return 95;
  if (s.includes("snow")) return 73;
  if (s.includes("sleet")) return 67;
  if (s.includes("rain")) return s.includes("showers") ? 81 : 63;
  if (s.includes("fog")) return 45;
  if (s.includes("partlycloudy")) return 2;
  if (s.includes("cloudy")) return 3;
  if (s.includes("fair")) return 1;
  if (s.includes("clearsky")) return 0;
  return 3;
}

function apparentTemperatureC(tempC, windMs, humidity) {
  const t = Number(tempC);
  const windKmh = Number(windMs || 0) * 3.6;
  const rh = Number(humidity || 0);

  if (Number.isFinite(t) && t <= 10 && windKmh > 4.8) {
    return 13.12 + 0.6215 * t - 11.37 * Math.pow(windKmh, 0.16) + 0.3965 * t * Math.pow(windKmh, 0.16);
  }

  // Keep the fallback conservative in warm weather rather than inventing a humidex.
  if (Number.isFinite(t)) return t;
  return null;
}

function metNoToWeather(data) {
  const series = data?.properties?.timeseries;
  if (!Array.isArray(series) || series.length === 0) {
    throw new Error("MET Norway response was missing hourly data");
  }

  const hourly = {
    time: [],
    temperature_2m: [],
    apparent_temperature: [],
    precipitation_probability: [],
    precipitation: [],
    rain: [],
    showers: [],
    snowfall: [],
    weather_code: [],
    wind_speed_10m: [],
    wind_gusts_10m: []
  };

  const dailyMap = new Map();
  let firstCurrent = null;

  for (const point of series.slice(0, 80)) {
    const instant = point?.data?.instant?.details || {};
    const next1 = point?.data?.next_1_hours || {};
    const next6 = point?.data?.next_6_hours || {};
    const summary = next1.summary || next6.summary || {};
    const details = next1.details || next6.details || {};
    const d = new Date(point.time);
    if (Number.isNaN(d.getTime())) continue;

    const lp = localParts(d);
    const date = isoDate(lp);
    const localStamp = `${date}T${pad2(lp.hour)}:00`;
    const temp = Number(instant.air_temperature);
    const humidity = Number(instant.relative_humidity);
    const windMs = Number(instant.wind_speed || 0);
    const gustMs = Number(instant.wind_speed_of_gust || windMs || 0);
    const precip = Number(details.precipitation_amount || 0);
    const pop = Number(details.probability_of_precipitation || 0);
    const symbol = String(summary.symbol_code || "cloudy");
    const code = metNoSymbolToCode(symbol);
    const snowish = symbol.toLowerCase().includes("snow") || symbol.toLowerCase().includes("sleet");

    hourly.time.push(localStamp);
    hourly.temperature_2m.push(Number.isFinite(temp) ? temp : null);
    hourly.apparent_temperature.push(apparentTemperatureC(temp, windMs, humidity));
    hourly.precipitation_probability.push(Number.isFinite(pop) ? pop : 0);
    hourly.precipitation.push(precip);
    hourly.rain.push(snowish ? 0 : precip);
    hourly.showers.push(0);
    // MET Norway gives liquid-equivalent precipitation. For the fallback only,
    // use a conservative 1 mm water ~= 1 cm snow estimate when the symbol is snow/sleet.
    hourly.snowfall.push(snowish ? precip : 0);
    hourly.weather_code.push(code);
    hourly.wind_speed_10m.push(windMs * 3.6);
    hourly.wind_gusts_10m.push(gustMs * 3.6);

    if (!firstCurrent) {
      firstCurrent = {
        temperature_2m: Number.isFinite(temp) ? temp : null,
        apparent_temperature: apparentTemperatureC(temp, windMs, humidity),
        weather_code: code,
        precipitation: precip,
        rain: snowish ? 0 : precip,
        showers: 0
      };
    }

    const existing = dailyMap.get(date) || {
      temps: [],
      codes: [],
      pops: []
    };
    if (Number.isFinite(temp)) existing.temps.push(temp);
    existing.codes.push(code);
    if (Number.isFinite(pop)) existing.pops.push(pop);
    dailyMap.set(date, existing);
  }

  const dates = [...dailyMap.keys()].sort();
  const daily = {
    time: [],
    weather_code: [],
    temperature_2m_max: [],
    temperature_2m_min: [],
    precipitation_probability_max: []
  };

  for (const date of dates.slice(0, 4)) {
    const d = dailyMap.get(date);
    const temps = d.temps.length ? d.temps : [null];
    const validTemps = temps.filter(Number.isFinite);
    const codes = d.codes.length ? d.codes : [3];
    const representative = codes.reduce((best, code) => weatherSeverity(code) > weatherSeverity(best) ? code : best, codes[0]);

    daily.time.push(date);
    daily.weather_code.push(representative);
    daily.temperature_2m_max.push(validTemps.length ? Math.max(...validTemps) : null);
    daily.temperature_2m_min.push(validTemps.length ? Math.min(...validTemps) : null);
    daily.precipitation_probability_max.push(d.pops.length ? Math.max(...d.pops) : 0);
  }

  return {
    provider: "MET Norway",
    current: firstCurrent || {},
    hourly,
    daily
  };
}

async function fetchMetNoWeather() {
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${LATITUDE}&lon=${LONGITUDE}`;
  const response = await fetch(url, {
    headers: {
      "User-Agent": "ottawa-trmnl-weather/8.0 contact: trmnl-weather",
      "Accept": "application/json"
    }
  });

  if (!response.ok) {
    throw new Error(`MET Norway returned HTTP ${response.status}`);
  }

  return metNoToWeather(await response.json());
}

async function fetchOpenMeteoWeather() {
  const response = await fetch(weatherRequestUrl(), {
    headers: {
      "User-Agent": "ottawa-trmnl-weather/8.0",
      "Accept": "application/json"
    }
  });

  if (response.status === 429) {
    openMeteoBlockedUntil = Date.now() + 30 * 60 * 1000;
    throw new Error("Open-Meteo returned HTTP 429");
  }

  if (!response.ok) {
    throw new Error(`Open-Meteo returned HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!data || !data.current || !data.hourly || !data.daily) {
    throw new Error("Open-Meteo response was missing required weather fields");
  }

  data.provider = "Open-Meteo";
  return data;
}

async function fetchWeatherFromSource() {
  const errors = [];

  if (Date.now() >= openMeteoBlockedUntil) {
    try {
      return await fetchOpenMeteoWeather();
    } catch (error) {
      errors.push(error?.message || String(error));
      console.warn("Primary weather source unavailable:", errors[errors.length - 1]);
    }
  } else {
    errors.push("Open-Meteo temporarily in 429 cooldown");
  }

  try {
    const fallback = await fetchMetNoWeather();
    console.log("Using MET Norway weather fallback");
    return fallback;
  } catch (error) {
    errors.push(error?.message || String(error));
  }

  throw new Error(`All weather sources failed: ${errors.join("; ")}`);
}

function startWeatherRefresh() {
  if (weatherFetchInFlight) return weatherFetchInFlight;

  weatherFetchInFlight = fetchWeatherFromSource()
    .then((data) => {
      weatherCache = { data, fetchedAt: Date.now() };
      lastWeatherError = null;
      lastWeatherProvider = data?.provider || "unknown";
      console.log(`Weather cache refreshed successfully via ${lastWeatherProvider}`);
      return data;
    })
    .catch((error) => {
      lastWeatherError = error?.message || String(error);
      console.error("Weather refresh failed:", lastWeatherError);
      throw error;
    })
    .finally(() => {
      weatherFetchInFlight = null;
    });

  return weatherFetchInFlight;
}

function softTimeout(promise, timeoutMs) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`Weather request still pending after ${Math.round(timeoutMs / 1000)} seconds`)), timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
    })
  ]);
}

async function getWeather() {
  const age = weatherCache.data ? Date.now() - weatherCache.fetchedAt : Infinity;

  if (weatherCache.data && age < WEATHER_CACHE_TTL_MS) {
    return { data: weatherCache.data, stale: false };
  }

  const refresh = startWeatherRefresh();

  if (weatherCache.data) {
    // Never make TRMNL wait on a refresh when we already have usable data.
    refresh.catch(() => {});
    return {
      data: weatherCache.data,
      stale: age >= WEATHER_CACHE_TTL_MS,
      very_stale: age >= WEATHER_STALE_MAX_MS
    };
  }

  // Cold start only: wait longer for the first successful weather fetch.
  const data = await softTimeout(refresh, 35000);
  return { data, stale: false };
}

// ---------------------------------------------------------------------------
// Optional sources. Each is cached and can never hold the screen up for long.

const alertSource = createAlertSource({ latitude: LATITUDE, longitude: LONGITUDE });
const schoolBusSource = createSchoolBusSource();
const destinationWeather = createDestinationWeather({
  describe: weatherDescription,
  isBlocked: () => Date.now() < openMeteoBlockedUntil
});

// Daily snowfall history for the "first snow of the season" banner.
const snowHistorySource = cachedSource({
  name: "Snow history",
  ttlMs: 6 * 60 * 60 * 1000,
  timeoutMs: 3000,
  load: async () => {
    if (Date.now() < openMeteoBlockedUntil) throw new Error("Open-Meteo in 429 cooldown");
    const params = new URLSearchParams({
      latitude: String(LATITUDE),
      longitude: String(LONGITUDE),
      timezone: TIMEZONE,
      daily: "snowfall_sum",
      past_days: "92",
      forecast_days: "1"
    });
    const response = await fetchWithTimeout(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (response.status === 429) openMeteoBlockedUntil = Date.now() + 30 * 60 * 1000;
    if (!response.ok) throw new Error(`Snow history returned HTTP ${response.status}`);
    return (await response.json())?.daily || null;
  }
});

export function screenMode(now) {
  const isWeekend = now.weekday === "Saturday" || now.weekday === "Sunday";
  if (now.hour >= 18) return "evening";
  if (now.hour >= 8 && now.hour < 9) return "calendar";
  if (!isWeekend && now.hour >= 7 && now.hour < 8) return "school";
  return "day";
}

function modeTitle(mode) {
  return mode === "evening" ? "TOMORROW" : mode === "school" ? "SCHOOL MORNING" : "TODAY";
}

function rowsBetween(rows, date, startHour, endHour) {
  return rows.filter((row) => row.date === date && row.hour >= startHour && row.hour <= endHour);
}

export function wearForMode(rows, mode, now, today, tomorrow, high) {
  if (mode === "evening") {
    return buildWear({
      rows: rowsBetween(rows, tomorrow, 6, 15),
      coldRows: rowsBetween(rows, tomorrow, 7, 9),
      high,
      dayWord: "TOMORROW"
    });
  }
  if (now.hour >= 15) {
    const wear = buildWear({ rows: rowsBetween(rows, today, now.hour, 21), high: null, dayWord: "TONIGHT" });
    if (wear.title === "NO RAINCOAT NEEDED") wear.message = "No rain expected this evening";
    return wear;
  }
  const start = Math.max(now.hour, 6);
  return buildWear({
    rows: rowsBetween(rows, today, start, 15),
    coldRows: mode === "school" ? rowsBetween(rows, today, 7, 9) : rowsBetween(rows, today, start, 15),
    high,
    dayWord: "TODAY"
  });
}

function legacyRaincoat(wear) {
  // Older copies of the TRMNL markup only know `raincoat`; feed it the new banner.
  return { needed: wear.level !== "ok", title: wear.title, message: wear.message };
}

// How much the screen has to fit. Calendar events sit two to a row; with
// two or more rows (3+ events), or a calendar plus another extra row, the
// layout tightens (no hourly icons, smaller joke) so nothing gets cut off.
function layoutFor(extraRows, calendarEvents) {
  const calendarRows = calendarEvents < 0 ? 0 : Math.max(1, Math.ceil(calendarEvents / 2));
  return {
    extra_rows: extraRows,
    calendar_rows: calendarRows,
    compact: extraRows >= 1 || calendarRows >= 1,
    tight: extraRows >= 2 || calendarRows >= 2 || (calendarRows >= 1 && extraRows >= 1)
  };
}

// Footer strip: short facts in priority order, within what fits on one line.
function stripItems({ stale, updated, sun, countdowns, chores, schoolBus, mode, trip = null }) {
  const candidates = [];
  if (stale) candidates.push("Weather from last good update");
  if (trip?.active && (trip.phase === "away" || trip.phase === "return")) candidates.push([trip.headline, trip.phase === "away" ? trip.sub : ""].filter(Boolean).join(" · "));
  if (mode === "school" && schoolBus.checked && !schoolBus.active) candidates.push(schoolBus.ok_message);
  if (countdowns[0]) candidates.push(countdowns[0].text);
  if (chores.visible) candidates.push(chores.text);
  if (sun.visible) candidates.push(sun.text);
  if (countdowns[1]) candidates.push(countdowns[1].text);

  const budget = 118;
  const items = [];
  let used = 0;
  for (const item of candidates.filter(Boolean)) {
    const cost = item.length + (items.length ? 3 : 0);
    if (used + cost > budget) continue;
    items.push(item);
    used += cost;
  }
  return { items, updated: `Updated ${updated}` };
}

// ---------------------------------------------------------------------------
// Travel mode: while the family is at a trip's destination, the whole screen
// shows that place (its weather, local time and sunset) instead of Ottawa.

const resolvePlace = createPlaceResolver();
const destinationForecasts = new Map();

async function destinationForecast(place) {
  const key = `${place.latitude},${place.longitude},${place.timezone}`;
  if (!destinationForecasts.has(key)) {
    destinationForecasts.set(key, cachedSource({
      name: `Forecast (${place.name})`,
      ttlMs: WEATHER_CACHE_TTL_MS,
      timeoutMs: 8000,
      load: async () => {
        if (Date.now() < openMeteoBlockedUntil) throw new Error("Open-Meteo in 429 cooldown");
        const response = await fetchWithTimeout(weatherRequestUrl(place.latitude, place.longitude, place.timezone), {
          headers: { "User-Agent": "ottawa-trmnl-weather", Accept: "application/json" }
        });
        if (response.status === 429) openMeteoBlockedUntil = Date.now() + 30 * 60 * 1000;
        if (!response.ok) throw new Error(`Destination forecast returned HTTP ${response.status}`);
        const data = await response.json();
        if (!data?.current || !data?.hourly || !data?.daily) throw new Error("Destination forecast incomplete");
        data.provider = "Open-Meteo";
        return data;
      }
    }));
  }
  return await destinationForecasts.get(key).get();
}

// Returns the place and its forecast when travel mode applies now, else null.
async function travelContext(nowDate, env) {
  const travel = buildTravel({ today: isoDate(localParts(nowDate)), env });
  const trip = travel.trip;
  if (!trip.active || trip.phase === "countdown") return null;
  const place = await resolvePlace(trip.destination || trip.name, trip.coords, trip.timezone).catch(() => null);
  if (!place || !isValidTimeZone(place.timezone)) return null;
  const local = localParts(nowDate, place.timezone);
  if (!inTravelWindow(trip, { date: isoDate(local), hour: local.hour, minute: local.minute })) return null;
  const forecast = await destinationForecast(place).catch(() => null);
  if (!forecast) return null;
  return { travel, place, forecast };
}

function shortDate(date) {
  const [, m, d] = date.split("-").map(Number);
  return `${weekdayForDate(date).slice(0, 3)} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${d}`;
}

async function makeTravelPayload(nowDate, env, { travel, place, forecast }) {
  const now = localParts(nowDate, place.timezone);
  const today = isoDate(now);
  const tomorrow = addCalendarDays(today, 1);
  const mode = now.hour >= 18 ? "evening" : "day";
  const trip = travel.trip;

  const rows = hourlyRows(forecast);
  const focusDate = mode === "evening" ? tomorrow : today;
  const focusDaily = dailyRow(forecast, focusDate);
  const cur = forecast.current || {};
  const current = {
    temp: roundTemperature(cur.temperature_2m) ?? "--",
    feels: roundTemperature(cur.apparent_temperature) ?? "--",
    condition: weatherDescription(cur.weather_code),
    icon: weatherIcon(cur.weather_code),
    icon_key: weatherIconKey(cur.weather_code)
  };
  const wear = wearForMode(rows, mode, now, today, tomorrow, focusDaily.high);

  // A line about home, from the Ottawa cache (never waits long).
  let homeLine = "";
  try {
    const home = await softTimeout(getWeather(), 3000);
    const hc = home?.data?.current || {};
    if (Number.isFinite(Number(hc.temperature_2m))) {
      homeLine = `Ottawa now: ${roundTemperature(hc.temperature_2m)}° · ${weatherDescription(hc.weather_code)}`;
    }
  } catch {
    homeLine = "";
  }

  const dayNumber = daysBetween(trip.start, today) + 1;
  const lastDay = today === trip.end;
  const theme = {
    visible: true,
    kind: trip.warm ? "tropical" : "trip",
    title: lastDay ? `Last day in ${trip.name}` : `Day ${dayNumber} of ${trip.trip_days} in ${trip.name}`,
    sub: lastDay ? "Flying home today" : `Home ${shortDate(trip.end)}`,
    extra: homeLine
  };

  const sun = sunPayload(today, place.latitude, place.longitude, place.timezone);
  const countdowns = buildCountdowns({ today, upcomingEvents: configuredBirthdays(today, env) });
  const showTravel = travel.has_legs;
  const extraRows = 1 + (showTravel ? 1 : 0);
  const updated = formatGeneratedTime(now);

  return {
    weather_ok: true,
    weather_source: forecast.provider || "Open-Meteo",
    stale: false,
    location: place.name,
    timezone: place.timezone,
    travel_mode: { active: true, place: place.name, timezone: place.timezone },
    mode,
    mode_title: modeTitle(mode),
    date_label: `${now.weekday.toUpperCase()} · ${formatTodayDate(now).toUpperCase()}`,
    current,
    focus: {
      date: focusDate,
      high: focusDaily.high ?? "--",
      low: focusDaily.low ?? "--",
      condition: focusDaily.description || "Forecast unavailable",
      icon: weatherIcon(focusDaily.code),
      icon_key: weatherIconKey(focusDaily.code),
      morning_temp: findMorningTemperature(rows, focusDate) ?? "--"
    },
    wear,
    raincoat: legacyRaincoat(wear),
    urgent: { active: false, lines: [] },
    alerts: { active: false, count: 0, items: [] },
    school_bus: { checked: false, active: false, lines: [] },
    theme,
    travel: { visible: showTravel, legs: travel.legs, trip },
    layout: { extra_rows: extraRows, compact: true, tight: extraRows >= 2 },
    hours: buildDisplayHours(rows, mode, today, tomorrow, now.hour),
    calendar: { visible: false, heading: "", has_events: false, events: [], empty_message: "" },
    clare_work: { active: false },
    next_day: { visible: false, date: tomorrow, date_label: "", info: [] },
    sun,
    countdowns,
    chores: { visible: false, items: [], text: "" },
    strip: stripItems({ stale: false, updated, sun, countdowns, chores: { visible: false }, schoolBus: { checked: false }, mode }),
    uber: uberPayload(),
    joke: selectJoke(today),
    animal_fact: selectAnimalFact(today),
    animal_fact_text: selectAnimalFact(today).text,
    animal_fact_of_day: selectAnimalFact(today).text,
    updated,
    status_message: ""
  };
}

export async function makePayload(nowDate = new Date()) {
  const env = settings();
  const away = await travelContext(nowDate, env).catch((error) => {
    console.error("Travel mode check failed:", error.message);
    return null;
  });
  if (away) return makeTravelPayload(nowDate, env, away);
  return makeHomePayload(nowDate, env);
}

// Weather only (always Ottawa, never travel mode), for callers that are not
// allowed the family's data.
export async function makePublicPayload(nowDate = new Date()) {
  const env = settings();
  return weatherOnly(await makeHomePayload(nowDate, env));
}

async function makeHomePayload(nowDate, env) {
  const now = localParts(nowDate);
  const today = isoDate(now);
  const tomorrow = addCalendarDays(today, 1);
  const isWeekend = now.weekday === "Saturday" || now.weekday === "Sunday";
  const mode = screenMode(now);

  const busWindow = !isWeekend && now.hour >= 6 && now.hour < 10;

  // Optional sources start right away, in parallel with the weather.
  const alertsPromise = alertSource.get();
  const busPromise = busWindow ? schoolBusSource.get() : Promise.resolve(null);
  const upcomingPromise = fetchUpcomingEvents(today, 60).catch((error) => {
    console.error("Upcoming calendar scan failed:", error.message);
    return [];
  });

  const weatherResult = await getWeather();
  const weather = weatherResult.data;

  const morningCalendarWindow = now.hour >= 7 && now.hour < 10;
  const lateRundownWindow = now.hour >= 20;

  let allCalendarEvents = [];
  if (morningCalendarWindow || mode === "calendar" || lateRundownWindow || (now.hour >= 16 && now.hour < 19)) {
    try {
      allCalendarEvents = await fetchCalendars(today);
    } catch (error) {
      console.error("Calendar fetch failed:", error.message);
      allCalendarEvents = [];
    }
  }

  let tomorrowCalendarEvents = [];
  if (lateRundownWindow) {
    try {
      tomorrowCalendarEvents = await fetchCalendars(tomorrow);
    } catch (error) {
      console.error("Tomorrow calendar fetch failed:", error.message);
      tomorrowCalendarEvents = [];
    }
  }

  const calendarResult = displayCalendarEvents(lateRundownWindow ? tomorrowCalendarEvents : allCalendarEvents);

  const rows = hourlyRows(weather);
  const focusDate = mode === "evening" ? tomorrow : today;
  const focusDaily = dailyRow(weather, focusDate);
  const currentWeather = weather.current || {};

  const current = {
    temp: roundTemperature(currentWeather.temperature_2m) ?? "--",
    feels: roundTemperature(currentWeather.apparent_temperature) ?? "--",
    condition: weatherDescription(currentWeather.weather_code),
    icon: weatherIcon(currentWeather.weather_code),
    icon_key: weatherIconKey(currentWeather.weather_code)
  };

  const wear = wearForMode(rows, mode, now, today, tomorrow, focusDaily.high);
  const clareWork = buildClareWorkSummary(allCalendarEvents, rows, today, tomorrow, now.hour);

  // Next-day rundown (8 PM to midnight): what tomorrow holds and what the
  // household needs to know tonight, in short lines.
  const nextDayInfo = [];
  if (lateRundownWindow) {
    const morningTemp = findMorningTemperature(rows, tomorrow);
    const morningRow = nearestWeatherRow(rows, tomorrow, 7);
    const morningCondition = morningRow ? weatherDescription(morningRow.code) : (focusDaily.description || "Forecast unavailable");
    nextDayInfo.push(`Tomorrow morning: around ${morningTemp ?? "--"}° at 7–8 AM · ${morningCondition}`);
    if (wear.level !== "ok") nextDayInfo.push(`${wear.title.charAt(0)}${wear.title.slice(1).toLowerCase()} · ${wear.message}`);

    const tonightShift = findClareWorkEvent(allCalendarEvents, today);
    const tonightWalk = clareWalkHomeLine(tonightShift, rows, "tomorrow");
    if (tonightWalk) nextDayInfo.push(tonightWalk);

    const tomorrowShift = findClareWorkEvent(tomorrowCalendarEvents, tomorrow);
    if (tomorrowShift) {
      nextDayInfo.push(`Clare works tomorrow night · ${tomorrowShift.time}–${tomorrowShift.end_time}`);
      const tomorrowWalk = clareWalkHomeLine(tomorrowShift, rows, "the next morning");
      if (tomorrowWalk) nextDayInfo.push(tomorrowWalk);
    }
  }

  // Extras: trips, countdowns, themes, sun, chores.
  // Calendar events plus the private BIRTHDAYS list (skipping any birthday the
  // calendar already has on the same day).
  const calendarUpcoming = await upcomingPromise;
  const upcoming = [...calendarUpcoming];
  for (const birthday of configuredBirthdays(today, env)) {
    const dup = calendarUpcoming.some((e) => e.date === birthday.date && e.title.toLowerCase().includes(birthday.birthday.name.toLowerCase()) && /birthday/i.test(e.title));
    if (!dup) upcoming.push(birthday);
  }
  const travel = buildTravel({ today, calendarEvents: upcoming, env });
  const todaysEvents = upcoming.filter((e) => e.date <= today && e.end_date >= today);
  const todaySnowCm = rows.filter((row) => row.date === today).reduce((sum, row) => sum + (row.snowfall || 0), 0);
  const snowSeason = now.month >= 10 || now.month <= 4;
  const snowHistory = snowSeason && todaySnowCm >= 1 ? await snowHistorySource.get() : null;
  const firstSnow = isFirstSnow({ today, history: snowHistory, todaySnowCm });

  const theme = pickTheme({ today, todaysEvents, trip: travel.trip, firstSnow, bigSnowCm: todaySnowCm });
  let themeExtra = "";
  if (travel.trip.active && (theme?.kind === "tropical" || theme?.kind === "trip" || travel.trip.phase === "away")) {
    const dest = await destinationWeather(travel.trip.destination || travel.trip.name).catch(() => null);
    if (dest && Number.isFinite(dest.temp)) themeExtra = `${dest.name} now: ${dest.temp}° · ${dest.condition}`;
  }

  const countdowns = buildCountdowns({
    today,
    upcomingEvents: upcoming,
    trip: theme?.kind === "tropical" || theme?.kind === "trip" ? null : travel.trip,
    keywords: String(env.COUNTDOWN_KEYWORDS || "").split(",").map((s) => s.trim()).filter(Boolean)
  });
  const sun = sunPayload(today, LATITUDE, LONGITUDE);
  const chores = buildChores(today, env);

  const alerts = alertsPayload(await alertsPromise, nowDate);
  const schoolBus = schoolBusPayload(await busPromise, env);

  const urgentLines = [];
  if (alerts.active) urgentLines.push({ title: alerts.headline, detail: alerts.detail, summary: alerts.summary || "" });
  if (schoolBus.active) urgentLines.push({ title: schoolBus.headline, detail: schoolBus.lines.join(" · "), summary: "" });

  const showTravel = travel.has_legs && clareWork.active !== true;
  const extraRows = [Boolean(theme), urgentLines.length > 0, showTravel, uberPayload().active].filter(Boolean).length;

  const updated = formatGeneratedTime(now);

  return {
    weather_ok: true,
    weather_source: weather?.provider || lastWeatherProvider || "unknown",
    stale: Boolean(weatherResult.stale),
    location: "Ottawa",
    timezone: TIMEZONE,
    travel_mode: { active: false },
    mode,
    mode_title: modeTitle(mode),
    date_label: `${now.weekday.toUpperCase()} · ${formatTodayDate(now).toUpperCase()}`,
    current,
    focus: {
      date: focusDate,
      high: focusDaily.high ?? "--",
      low: focusDaily.low ?? "--",
      condition: focusDaily.description || "Forecast unavailable",
      icon: weatherIcon(focusDaily.code),
      icon_key: weatherIconKey(focusDaily.code),
      morning_temp: findMorningTemperature(rows, mode === "evening" ? tomorrow : today) ?? "--"
    },
    wear,
    raincoat: legacyRaincoat(wear),
    urgent: { active: urgentLines.length > 0, lines: urgentLines.slice(0, 2) },
    alerts,
    school_bus: schoolBus,
    theme: theme ? { visible: true, ...theme, extra: themeExtra } : { visible: false, kind: "", title: "", sub: "", extra: "" },
    travel: { visible: showTravel, legs: travel.legs, trip: travel.trip },
    layout: layoutFor(extraRows, morningCalendarWindow || lateRundownWindow ? calendarResult.length : -1),
    hours: buildDisplayHours(rows, mode, today, tomorrow, now.hour, Boolean(clareWork && clareWork.active)),
    calendar: {
      visible: morningCalendarWindow || lateRundownWindow,
      heading: lateRundownWindow ? "Tomorrow's calendar" : "Today's calendar",
      has_events: calendarResult.length > 0,
      events: extraRows >= 2 ? calendarResult.slice(0, 2) : calendarResult,
      empty_message: ICLOUD_CALENDAR_URLS.length > 0
        ? (lateRundownWindow
            ? "Nothing on these calendars tomorrow"
            : (clareWork && clareWork.present ? "No other calendar events today" : "Nothing on these calendars today"))
        : "Calendar not configured"
    },
    clare_work: clareWork,
    next_day: {
      visible: lateRundownWindow,
      date: tomorrow,
      date_label: `${weekdayForDate(tomorrow).toUpperCase()} · ${tomorrow}`,
      info: extraRows >= 2 ? nextDayInfo.slice(0, 2) : nextDayInfo.slice(0, 3)
    },
    sun,
    countdowns,
    chores,
    strip: stripItems({ stale: weatherResult.stale, updated, sun, countdowns, chores, schoolBus, mode, trip: travel.trip }),
    uber: uberPayload(),
    joke: selectJoke(today),
    animal_fact: selectAnimalFact(today),
    animal_fact_text: selectAnimalFact(today).text,
    animal_fact_of_day: selectAnimalFact(today).text,
    updated,
    status_message: ""
  };
}

export function makeFallbackPayload(error, nowDate = new Date()) {
  const env = settings();
  const now = localParts(nowDate);
  const today = isoDate(now);
  const tomorrow = addCalendarDays(today, 1);
  const mode = screenMode(now);
  const updated = formatGeneratedTime(now);
  const sun = sunPayload(today, LATITUDE, LONGITUDE);
  const chores = buildChores(today, env);
  const countdowns = buildCountdowns({ today, upcomingEvents: configuredBirthdays(today, env) });
  const wear = { level: "ok", icon_key: "alert", title: "WEATHER TEMPORARILY UNAVAILABLE", message: "Trying again automatically", rain_needed: false };

  return {
    weather_ok: false,
    weather_source: lastWeatherProvider || "unavailable",
    stale: false,
    location: "Ottawa",
    timezone: TIMEZONE,
    mode,
    mode_title: modeTitle(mode),
    date_label: `${now.weekday.toUpperCase()} · ${formatTodayDate(now).toUpperCase()}`,
    current: { temp: "--", feels: "--", condition: "Weather unavailable", icon: "!", icon_key: "alert" },
    focus: {
      date: mode === "evening" ? tomorrow : today,
      high: "--",
      low: "--",
      condition: "Forecast unavailable",
      icon: "!",
      icon_key: "alert",
      morning_temp: "--"
    },
    wear,
    raincoat: { needed: false, title: wear.title, message: wear.message },
    urgent: { active: false, lines: [] },
    alerts: { active: false, count: 0, items: [] },
    school_bus: { checked: false, active: false, lines: [] },
    theme: { visible: false, kind: "", title: "", sub: "", extra: "" },
    travel: { visible: false, legs: [], trip: { active: false } },
    layout: { extra_rows: 0, compact: false, tight: false },
    hours: [],
    calendar: {
      visible: mode === "calendar",
      heading: "Today's calendar",
      has_events: false,
      events: [],
      empty_message: "Calendar will return when weather service reconnects"
    },
    clare_work: { active: false },
    next_day: { visible: false, date: tomorrow, date_label: "", info: [] },
    sun,
    countdowns,
    chores,
    strip: stripItems({ stale: false, updated, sun, countdowns, chores, schoolBus: { checked: false }, mode }),
    uber: uberPayload(),
    joke: selectJoke(today),
    animal_fact: selectAnimalFact(today),
    animal_fact_text: selectAnimalFact(today).text,
    animal_fact_of_day: selectAnimalFact(today).text,
    updated,
    status_message: error?.message || "Weather service unavailable"
  };
}

function sendJson(response, statusCode, object, cacheControl = "public, max-age=300") {
  const body = JSON.stringify(object);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": cacheControl
  });
  response.end(body);
}


// Uber Eats delivery relay: an external watcher posts the live status of one
// delivery to UBER_RELAY_PATH; /weather exposes it as `uber` while fresh.
// When UBER_RELAY_TOKEN is set, posts must carry it in the X-Relay-Token header
// (this repository is public, so the path alone is not a secret).
const UBER_RELAY_PATH = "/uber-relay-7a36521892509790";
let uberRelayState = null;
function uberPayload() {
  if (!uberRelayState) return { active: false };
  if (Date.now() - uberRelayState.at > 12 * 60 * 1000) return { active: false };
  return { active: true, ...uberRelayState.data };
}

function relayTokenOk(request) {
  const expected = process.env.UBER_RELAY_TOKEN || "";
  if (!expected) return true;
  const given = String(request.headers["x-relay-token"] || "");
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

    if (url.pathname === "/health") {
      sendJson(response, 200, {
        ok: true,
        service: "ottawa-trmnl-weather",
        version: VERSION,
        calendar_feeds_configured: ICLOUD_CALENDAR_URLS.length,
        has_cached_weather: Boolean(weatherCache.data),
        weather_cache_age_seconds: weatherCache.data ? Math.round((Date.now() - weatherCache.fetchedAt) / 1000) : null,
        weather_refresh_in_flight: Boolean(weatherFetchInFlight),
        last_weather_error: lastWeatherError,
        last_weather_provider: lastWeatherProvider,
        open_meteo_cooldown_seconds: Math.max(0, Math.round((openMeteoBlockedUntil - Date.now()) / 1000)),
        alerts_source: alertSource.status(),
        school_bus_source: schoolBusSource.status(),
        trips_configured: Boolean(settings().TRIPS || process.env.TRIPS_FILE),
        chores_configured: Boolean(settings().CHORES),
        birthdays_configured: configuredBirthdays("2000-01-01", settings()).length,
        private_config: privateConfigStatus(),
        polling: { secret_address: Boolean(settings().POLL_TOKEN), old_address: legacyMode(settings()) },
        deploy: deployInfo(),
        uber_relay_token_required: Boolean(process.env.UBER_RELAY_TOKEN)
      });
      return;
    }

    if (url.pathname === UBER_RELAY_PATH) {
      if (request.method === "POST") {
        if (!relayTokenOk(request)) {
          sendJson(response, 403, { error: "forbidden" });
          return;
        }
        let body = "";
        request.on("data", (chunk) => { body += chunk; if (body.length > 10000) request.destroy(); });
        request.on("end", () => {
          try {
            const data = JSON.parse(body || "{}");
            uberRelayState = { at: Date.now(), data: {
              status: String(data.status || ""), eta: String(data.eta || ""),
              restaurant: String(data.restaurant || ""), detail: String(data.detail || "")
            } };
            sendJson(response, 200, { ok: true });
          } catch (e) { sendJson(response, 400, { error: "bad json" }); }
        });
        return;
      }
      sendJson(response, 200, { uber: uberPayload() });
      return;
    }

    // The screen's own address: /s/<POLL_TOKEN>/weather gets everything.
    const secretRoute = url.pathname.match(/^\/s\/([^/]+)\/weather$/);
    if (secretRoute) {
      const env = settings();
      if (!tokenMatches(secretRoute[1], env.POLL_TOKEN)) {
        sendJson(response, 404, { error: "Not found" });
        return;
      }
      try {
        sendJson(response, 200, await makePayload(), "private, no-store");
      } catch (error) {
        console.error("Weather payload failed:", error);
        sendJson(response, 200, makeFallbackPayload(error), "private, no-store");
      }
      return;
    }

    // The old public address. Full data only while no secret address is set,
    // or (mode "trmnl") to TRMNL's own servers; weather only for everyone else.
    if (url.pathname === "/" || url.pathname === "/weather") {
      const mode = legacyMode(settings());
      let full = mode === "full";
      if (mode === "trmnl") full = (await trmnlIps()).includes(clientIp(request));
      try {
        sendJson(response, 200, full ? await makePayload() : await makePublicPayload(), full ? "private, no-store" : undefined);
      } catch (error) {
        console.error("Weather payload failed:", error);
        sendJson(response, 200, makeFallbackPayload(error));
      }
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    console.error(error);
    sendJson(response, 500, { error: "Weather service failed", detail: error.message });
  }
});

// Deploy state for /health, so deploys can be confirmed over HTTPS.
function readText(file) {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

function deployInfo() {
  const base = process.env.DEPLOY_BASE || "/srv/apps/terminal-deploy";
  let last = null;
  try {
    last = JSON.parse(readText(`${base}/status.json`) || "null");
  } catch {
    last = null;
  }
  return {
    release: readText(new URL("./.release", import.meta.url)) || null,
    last,
    private_recipient: readText(`${base}/private/recipient.txt`)
  };
}

// Test hooks: reset every cache between test cases.
export function __resetForTests() {
  weatherCache = { data: null, fetchedAt: 0 };
  weatherFetchInFlight = null;
  lastWeatherError = null;
  lastWeatherProvider = null;
  openMeteoBlockedUntil = 0;
  calendarCache.clear();
  calendarFetchInFlight.clear();
  parsedCalendarCache.clear();
  destinationForecasts.clear();
  resetAccessCache();
  alertSource.reset();
  schoolBusSource.reset();
  snowHistorySource.reset();
  uberRelayState = null;
}

export { hourlyRows, findClareWorkEvent, buildClareWorkSummary, weatherIconKey, displayCalendarEvents, upcomingFromParsed };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  server.listen(PORT, () => {
    console.log(`Ottawa TRMNL weather v${VERSION} running on port ${PORT}`);
    startWeatherRefresh().catch(() => {});
  });
}

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Liquid } from "liquidjs";
import { CAL_URL, installFetch, openMeteo, ics } from "./fixtures.js";
import { scenarios } from "../scripts/scenarios.js";

process.env.ICLOUD_CALENDAR_URL = CAL_URL;
const server = await import("../server.js");
const template = fs.readFileSync(new URL("../full.liquid", import.meta.url), "utf8");
const engine = new Liquid({ strictFilters: true });

async function run(name) {
  const scenario = scenarios[name]();
  const saved = {};
  for (const [k, v] of Object.entries(scenario.env)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  server.__resetForTests();
  const calls = installFetch(scenario.fetch);
  try {
    let payload;
    try {
      payload = await server.makePayload(new Date(scenario.now));
    } catch (error) {
      payload = server.makeFallbackPayload(error, new Date(scenario.now));
    }
    const html = await engine.parseAndRender(template, payload);
    return { payload, html, calls };
  } finally {
    for (const k of Object.keys(scenario.env)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

beforeEach(() => server.__resetForTests());

test("screen mode follows the clock", () => {
  const at = (weekday, hour) => server.screenMode({ weekday, hour });
  assert.equal(at("Monday", 7), "school");
  assert.equal(at("Saturday", 7), "day");
  assert.equal(at("Monday", 8), "calendar");
  assert.equal(at("Monday", 12), "day");
  assert.equal(at("Monday", 18), "evening");
});

test("every scenario renders and keeps the old fields", async () => {
  for (const name of Object.keys(scenarios)) {
    const { payload, html } = await run(name);
    assert.ok(html.includes("wx-screen"), name);
    assert.ok(!/Liquid|undefined/.test(html), `${name} leaked template errors`);
    // Older pasted markup still reads these.
    for (const key of ["raincoat", "current", "focus", "hours", "calendar", "joke", "animal_fact_text", "updated", "date_label"]) {
      assert.ok(key in payload, `${name} missing ${key}`);
    }
    for (const hour of payload.hours) assert.ok(hour.icon_key, `${name} hour without icon_key`);
  }
});

test("tropical countdown: banner, destination weather, flight leg", async () => {
  const { payload, html } = await run("tropical-countdown");
  assert.equal(payload.theme.kind, "tropical");
  assert.equal(payload.theme.title, "3 sleeps to Florida!");
  assert.equal(payload.theme.extra, "Miami now: 29° · Clear");
  assert.equal(payload.travel.visible, true);
  assert.match(payload.travel.legs[0].label, /YOW → MIA/);
  assert.ok(html.includes("#th-tropical"));
  // The trip is in the banner, so the footer counts down to something else.
  assert.ok(!payload.countdowns.some((c) => /Florida/.test(c.text)));
});

test("storm morning: warning and bus cancellation in the urgent bar", async () => {
  const { payload, html } = await run("storm-school-morning");
  assert.equal(payload.mode, "school");
  assert.equal(payload.wear.title, "ICY — FREEZING RAIN");
  assert.equal(payload.urgent.lines.length, 2);
  assert.equal(payload.urgent.lines[0].title, "FREEZING RAIN WARNING");
  assert.equal(payload.urgent.lines[0].summary, "Freezing rain is expected this morning · Ice buildup of 5 to 10 mm");
  assert.ok(html.includes("Ice buildup of 5 to 10 mm"));
  assert.equal(payload.urgent.lines[1].title, "SCHOOL BUSES CANCELLED");
  assert.equal(payload.raincoat.title, "ICY — FREEZING RAIN");
  assert.ok(html.includes("wx-urgent"));
});

test("school buses are only checked on weekday mornings", async () => {
  const { calls: weekday } = await run("storm-school-morning");
  assert.ok(weekday.some((u) => u.includes("GetGeneralNotices")));
  const { calls: afternoon } = await run("plain");
  assert.ok(!afternoon.some((u) => u.includes("osta")));
});

test("calendar birthdays, countdowns and the snow banner", async () => {
  const { payload } = await run("snow-cold-calendar");
  assert.equal(payload.wear.title, "SNOW PANTS + BOOTS");
  assert.equal(payload.calendar.events.length, 2);
  assert.ok(payload.countdowns.some((c) => c.text === "5 sleeps to Kid A's birthday"));
  // Snow history fixture is empty, so this must NOT be called the first snow.
  assert.equal(payload.theme.visible, false);
  assert.match(payload.strip.items.join(" "), /No school bus cancellations posted/);

  const { payload: bday } = await run("birthday");
  assert.equal(bday.theme.title, "Happy birthday, Kid B!");
});

test("calendar train shows as a travel leg", async () => {
  const { payload } = await run("christmas-train");
  assert.equal(payload.theme.title, "Merry Christmas!");
  assert.deepEqual(payload.travel.legs[0], { type: "train", label: "Train VIA 45 · Ottawa → Toronto", when: "Sat Dec 26 · 9:30 AM → 1:55 PM" });
});

test("weather outage falls back without crashing", async () => {
  const { payload, html } = await run("weather-down");
  assert.equal(payload.weather_ok, false);
  assert.ok(html.includes("WEATHER TEMPORARILY UNAVAILABLE"));
});

test("alerts and calendar failures never break the screen", async () => {
  server.__resetForTests();
  const weather = openMeteo({ start: "2027-02-03" });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://api.open-meteo.com/v1/forecast") && !u.includes("past_days")) {
      return new Response(JSON.stringify(weather), { status: 200 });
    }
    throw new Error("network down");
  };
  const payload = await server.makePayload(new Date("2027-02-03T13:00:00Z"));
  assert.equal(payload.weather_ok, true);
  assert.equal(payload.alerts.active, false);
  assert.equal(payload.school_bus.active, false);
});

test("Clare work: exact title, starts tonight, ends tomorrow morning", async () => {
  installFetch({
    weather: openMeteo({ start: "2026-12-16" }),
    calendar: ics([
      { summary: "Clare work", start: "2026-12-15T19:00:00", end: "2026-12-16T07:00:00" },
      { summary: "Clare work", start: "2026-12-16T19:00:00", end: "2026-12-17T07:00:00" },
      { summary: "Clare work christmas party", start: "2026-12-16T18:00:00", end: "2026-12-16T22:00:00" }
    ])
  });
  const payload = await server.makePayload(new Date("2026-12-16T22:00:00Z")); // 5 PM
  assert.equal(payload.clare_work.active, true);
  assert.equal(payload.clare_work.event_time, "7:00 PM–7:00 AM");
  assert.ok(!payload.calendar.events.some((e) => /^Clare work$/i.test(e.title)));
});

test("rundown after 8 PM includes tomorrow's what-to-wear", async () => {
  const { payload } = await run("trip-eve-rundown");
  assert.equal(payload.next_day.visible, true);
  assert.ok(payload.next_day.info.some((line) => /Hat \+ mitts · Feels like -13° at 7 AM/.test(line)));
});

test("private BIRTHDAYS show on the screen without the calendar", async () => {
  process.env.BIRTHDAYS = "Kid W=2017-12-25";
  try {
    installFetch({ weather: openMeteo({ start: "2026-11-29" }) });
    const before = await server.makePayload(new Date("2026-11-29T17:00:00Z"));
    assert.ok(before.strip.items.includes("26 sleeps to Kid W's birthday"));
    server.__resetForTests();
    installFetch({ weather: openMeteo({ start: "2026-12-25" }) });
    const day = await server.makePayload(new Date("2026-12-25T15:00:00Z"));
    assert.equal(day.theme.title, "Happy 9th birthday, Kid W!");
    assert.equal(day.theme.kind, "birthday");
  } finally {
    delete process.env.BIRTHDAYS;
  }
});

test("private settings file (decrypted on deploy) feeds trips, birthdays and chores", async () => {
  const fsMod = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const file = path.join(fsMod.mkdtempSync(path.join(os.tmpdir(), "priv-")), ".private-config.json");
  fsMod.writeFileSync(file, JSON.stringify({
    TRIPS: [{ name: "Beach", start: "2026-12-01", end: "2026-12-05", destination: "Miami",
      legs: [{ type: "flight", number: "XX 9", from: "YOW", to: "MIA", depart: "2026-12-01T06:00", arrive: "2026-12-01T10:05" }] }],
    BIRTHDAYS: "Kid W=2017-12-25",
    CHORES: "Dishes=Ann,Ben",
    NOT_ALLOWED: "ignored"
  }));
  process.env.PRIVATE_CONFIG_FILE = file;
  try {
    installFetch({ weather: openMeteo({ start: "2026-11-28" }) });
    const p = await server.makePayload(new Date("2026-11-28T17:00:00Z"));
    assert.equal(p.theme.title, "3 sleeps to Beach!");
    assert.equal(p.travel.legs[0].label, "Flight XX 9 · YOW → MIA");
    assert.ok(p.strip.items.includes("27 sleeps to Kid W's birthday"));
    assert.equal(p.chores.visible, true);
    const { privateConfigStatus } = await import("../lib/private.js");
    assert.deepEqual(privateConfigStatus().keys, ["TRIPS", "BIRTHDAYS", "CHORES"]);
  } finally {
    delete process.env.PRIVATE_CONFIG_FILE;
  }
});


test("travel mode: mid-trip the whole screen is the destination", async () => {
  const { payload, html } = await run("travel-day3");
  assert.equal(payload.travel_mode.active, true);
  assert.equal(payload.location, "Miami");
  assert.equal(payload.timezone, "America/New_York");
  assert.equal(payload.current.temp, 29);
  assert.equal(payload.theme.title, "Day 3 of 8 in Florida");
  assert.equal(payload.theme.sub, "Home Wed Mar 10");
  assert.equal(payload.theme.extra, "Ottawa now: -8° · Snow");
  assert.equal(payload.wear.title, "HOT — SUNSCREEN + WATER");
  assert.equal(payload.wear.message, "High of 29° · UV 10 around 12 PM · Passing shower around 3 PM");
  assert.equal(payload.urgent.active, false);
  assert.equal(payload.calendar.visible, false);
  assert.equal(payload.updated, "12:00 PM");
  assert.match(payload.strip.items.join(" "), /Sunset 6:2\d PM/);
  assert.ok(html.includes("Miami · Now"));
});

test("travel mode: last morning shows the flight home, then switches back after takeoff", async () => {
  const { payload } = await run("travel-last-morning");
  assert.equal(payload.travel_mode.active, true);
  assert.equal(payload.theme.title, "Last day in Florida");
  assert.equal(payload.theme.sub, "Flying home today");
  assert.equal(payload.travel.legs[0].label, "Flight XX 124 · MIA → YOW");

  // 1 PM local: the noon flight has left, so the screen is Ottawa again.
  const scenario = scenarios["travel-last-morning"]();
  process.env.TRIPS = scenario.env.TRIPS;
  try {
    server.__resetForTests();
    installFetch(scenario.fetch);
    const after = await server.makePayload(new Date("2027-03-10T18:00:00Z"));
    assert.equal(after.travel_mode.active, false);
    assert.equal(after.location, "Ottawa");
  } finally {
    delete process.env.TRIPS;
  }
});

test("travel mode: departure day stays home until the plane lands", async () => {
  const scenario = scenarios["travel-day3"]();
  process.env.TRIPS = scenario.env.TRIPS;
  try {
    for (const [instant, away] of [["2027-03-03T13:00:00Z", false], ["2027-03-03T16:00:00Z", true]]) {
      server.__resetForTests();
      installFetch({ ...scenario.fetch, weather: openMeteo({ start: "2027-03-03" }), destForecast: openMeteo({ start: "2027-03-03" }) });
      const p = await server.makePayload(new Date(instant));
      assert.equal(p.travel_mode.active, away, instant);
    }
  } finally {
    delete process.env.TRIPS;
  }
});

test("travel mode: if the destination forecast fails, the home screen still works", async () => {
  const scenario = scenarios["travel-day3"]();
  process.env.TRIPS = scenario.env.TRIPS;
  try {
    installFetch({ weather: scenario.fetch.weather, destForecast: null });
    const p = await server.makePayload(new Date(scenario.now));
    assert.equal(p.travel_mode.active, false);
    assert.equal(p.location, "Ottawa");
    assert.equal(p.weather_ok, true);
  } finally {
    delete process.env.TRIPS;
  }
});

test("calendar times are short so events stay on one line", () => {
  const t = (s) => new Date(s);
  assert.equal(server.compactTimeRange(t("2026-12-16T14:00:00Z"), t("2026-12-16T15:00:00Z")), "9–10 AM");
  assert.equal(server.compactTimeRange(t("2026-12-16T23:15:00Z"), t("2026-12-17T00:15:00Z")), "6:15–7:15 PM");
  assert.equal(server.compactTimeRange(t("2026-12-16T16:30:00Z"), t("2026-12-16T18:00:00Z")), "11:30 AM–1 PM");
  assert.equal(server.compactTimeRange(t("2026-12-16T14:00:00Z"), null), "9 AM");
});

test("a busy morning calendar tightens the layout so the joke is not cut off", async () => {
  const { payload } = await run("busy-school-morning");
  assert.equal(payload.calendar.events.length, 3);
  assert.deepEqual(payload.calendar.events.map((e) => e.time), ["9–10 AM", "6:15–7:15 PM", "7:45–8:45 PM"]);
  assert.equal(payload.layout.calendar_rows, 2);
  assert.equal(payload.layout.tight, true);
});

import { test } from "node:test";
import assert from "node:assert/strict";

import { buildWear } from "../lib/wear.js";
import { parseEcAlerts, alertsPayload } from "../lib/alerts.js";
import { schoolBusPayload, cleanText } from "../lib/schoolbus.js";
import { sunTimes, sunPayload } from "../lib/sun.js";
import { buildCountdowns, pickTheme, buildChores, birthdayName, builtInHolidays, isFirstSnow } from "../lib/extras.js";
import { buildTravel, legFromCalendarEvent } from "../lib/trips.js";
import { ecAlerts } from "./fixtures.js";

const row = (hour, o = {}) => ({ date: "2026-12-14", hour, temp: 0, feels: -3, probability: 5, rain: 0, showers: 0, precipitation: 0, snowfall: 0, wind: 10, gust: 20, code: 2, ...o });

test("wear: calm day says no raincoat", () => {
  const wear = buildWear({ rows: [7, 8, 9, 10].map((h) => row(h)) });
  assert.equal(wear.title, "NO RAINCOAT NEEDED");
  assert.equal(wear.level, "ok");
});

test("wear: rain keeps the old raincoat wording", () => {
  const wear = buildWear({ rows: [row(9), row(10, { rain: 1, code: 61, probability: 80 }), row(11, { rain: 1, code: 61, probability: 80 })] });
  assert.equal(wear.title, "RAINCOAT TODAY");
  assert.match(wear.message, /Rain likely 10 AM–12 PM/);
});

test("wear: snow beats rain and reports centimetres", () => {
  const rows = [7, 8, 9, 10].map((h) => row(h, { snowfall: 1, code: 73, probability: 90 }));
  const wear = buildWear({ rows });
  assert.equal(wear.title, "SNOW PANTS + BOOTS");
  assert.equal(wear.icon_key, "snow");
  assert.match(wear.message, /About 4 cm snow 7 AM–11 AM/);
});

test("wear: freezing rain is the top hazard", () => {
  const rows = [row(7, { code: 66, probability: 80, precipitation: 1 }), row(8, { snowfall: 2, code: 73 })];
  const wear = buildWear({ rows });
  assert.equal(wear.title, "ICY — FREEZING RAIN");
  assert.equal(wear.level, "danger");
});

test("wear: wind chill picks the right bundle-up level", () => {
  assert.equal(buildWear({ rows: [row(8, { feels: -8 })] }).title, "HAT + MITTS");
  assert.equal(buildWear({ rows: [row(8, { feels: -18 })] }).title, "MITTS, HAT + NECK WARMER");
  const extreme = buildWear({ rows: [row(8, { feels: -31 })] });
  assert.equal(extreme.title, "EXTREME COLD — COVER UP");
  assert.match(extreme.message, /Feels like -31° at 8 AM/);
});

test("wear: hot day reminds about sunscreen", () => {
  assert.equal(buildWear({ rows: [row(13, { feels: 30 })], high: 31 }).title, "HOT — SUNSCREEN + WATER");
});

test("alerts: ended and expired alerts are dropped, warnings first", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const json = ecAlerts([
    { name: "snowfall advisory", type: "advisory" },
    { name: "freezing rain warning", type: "warning", ends: "2026-12-14T23:00:00Z" },
    { name: "wind warning", type: "warning", status: "ended" },
    { name: "fog advisory", type: "advisory", expires: "2026-12-14T11:00:00Z" }
  ]);
  const alerts = parseEcAlerts(json, now);
  assert.deepEqual(alerts.map((a) => a.name), ["FREEZING RAIN WARNING", "SNOWFALL ADVISORY"]);
  assert.equal(alerts[0].until, "until 6:00 PM");
  const payload = alertsPayload(json, now);
  assert.equal(payload.active, true);
  assert.match(payload.detail, /Environment Canada · \+1 more/);
});

test("alerts: nothing active means no bar", () => {
  assert.equal(alertsPayload({ features: [] }, new Date()).active, false);
  assert.equal(alertsPayload(undefined, new Date()).active, false);
});

test("school bus: general cancellation always shows", () => {
  const p = schoolBusPayload({ general: [{ Message: "<p>All transportation <b>cancelled</b> today</p>" }], buses: [] }, {});
  assert.equal(p.active, true);
  assert.equal(p.cancelled_all, true);
  assert.equal(p.headline, "SCHOOL BUSES CANCELLED");
  assert.deepEqual(p.lines, ["All transportation cancelled today"]);
});

test("school bus: only our school or run is listed", () => {
  const buses = [
    { RouteRun: "1234", Action: "Cancelled", AffectsSchools: "Elmdale PS", Comment: "No driver" },
    { RouteRun: "9999", Action: "Delayed 20 min", AffectsSchools: "Other School" }
  ];
  const mine = schoolBusPayload({ general: [], buses }, { SCHOOL_BUS_SCHOOLS: "elmdale" });
  assert.deepEqual(mine.lines, ["Bus 1234 · Cancelled · No driver"]);
  const none = schoolBusPayload({ general: [], buses }, {});
  assert.equal(none.active, false);
  assert.equal(none.ok_message, "No school bus cancellations posted");
  assert.equal(schoolBusPayload(null, {}).checked, false);
});

test("school bus: html cleanup", () => {
  assert.equal(cleanText("A&amp;B<br/>C &nbsp; D"), "A&B C D");
});

test("sun: Ottawa solstice times within a few minutes", () => {
  const minutes = (d) => {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(d);
    return Number(p.find((x) => x.type === "hour").value) * 60 + Number(p.find((x) => x.type === "minute").value);
  };
  const dec = sunTimes("2026-12-21", 45.4215, -75.6972);
  assert.ok(Math.abs(minutes(dec.sunrise) - (7 * 60 + 41)) <= 3, "December sunrise");
  assert.ok(Math.abs(minutes(dec.sunset) - (16 * 60 + 22)) <= 3, "December sunset");
  const jun = sunTimes("2026-06-21", 45.4215, -75.6972);
  assert.ok(Math.abs(minutes(jun.sunrise) - (5 * 60 + 15)) <= 3, "June sunrise");
  assert.ok(Math.abs(minutes(jun.sunset) - (20 * 60 + 52)) <= 3, "June sunset");
  assert.match(sunPayload("2026-03-20", 45.4215, -75.6972).text, /^Sunset 7:1\d PM · 12h \d\dm daylight \(\+3 min\)$/);
});

test("extras: Easter dates", () => {
  const easter = (y) => builtInHolidays(y).find((h) => h.label === "Easter").date;
  assert.equal(easter(2026), "2026-04-05");
  assert.equal(easter(2027), "2027-03-28");
});

test("extras: countdowns pick the nearest, sleeps wording", () => {
  const list = buildCountdowns({
    today: "2026-11-28",
    upcomingEvents: [{ title: "Kid A's birthday", date: "2026-12-20" }, { title: "Dentist", date: "2026-12-01" }]
  });
  assert.deepEqual(list.map((c) => c.text), ["22 sleeps to Kid A's birthday", "27 sleeps to Christmas"]);
  const one = buildCountdowns({ today: "2026-12-24" });
  assert.equal(one[0].text, "1 sleep to Christmas");
});

test("extras: a trip countdown always makes the list", () => {
  const list = buildCountdowns({
    today: "2026-11-28",
    trip: { active: true, phase: "countdown", days_to_go: 4, name: "Florida" },
    upcomingEvents: [{ title: "Countdown: Hockey tournament", date: "2026-11-30" }]
  });
  assert.deepEqual(list.map((c) => c.text), ["2 sleeps to Hockey tournament", "4 sleeps to Florida"]);
});

test("extras: birthday names", () => {
  assert.equal(birthdayName("Kid A's birthday"), "Kid A");
  assert.equal(birthdayName("Kid A’s 9th birthday"), "Kid A");
  assert.equal(birthdayName("Birthday - Grandma"), "Grandma");
  assert.equal(birthdayName("Birthday party"), "party");
});

test("extras: theme priority", () => {
  assert.equal(pickTheme({ today: "2026-12-25", todaysEvents: [{ title: "Kid B's birthday" }] }).kind, "birthday");
  assert.equal(pickTheme({ today: "2026-12-25" }).title, "Merry Christmas!");
  assert.equal(pickTheme({ today: "2026-12-24" }).kind, "christmas");
  assert.equal(pickTheme({ today: "2026-12-31" }).sub, "Last day of 2026 · countdown at midnight!");
  assert.equal(pickTheme({ today: "2026-10-31" }).kind, "halloween");
  assert.equal(pickTheme({ today: "2026-11-29", trip: { active: true, theme: "tropical", headline: "3 sleeps to Florida!", sub: "x" } }).kind, "tropical");
  assert.equal(pickTheme({ today: "2027-06-25", todaysEvents: [{ title: "Last day of school" }] }).kind, "school");
  assert.equal(pickTheme({ today: "2026-11-20", firstSnow: true }).title, "First snow of the season!");
  assert.equal(pickTheme({ today: "2026-11-20" }), null);
});

test("extras: chores rotate daily and stay hidden when unset", () => {
  const env = { CHORES: "Dishes=Ann,Ben; Cat=Ben,Ann" };
  const a = buildChores("2026-11-28", env);
  const b = buildChores("2026-11-29", env);
  assert.notEqual(a.items[0].person, b.items[0].person);
  assert.equal(a.items[0].person, a.items[1].person === "Ann" ? "Ben" : "Ann");
  // No jump at New Year: Dec 31 and Jan 1 still alternate.
  assert.notEqual(buildChores("2026-12-31", env).items[0].person, buildChores("2027-01-01", env).items[0].person);
  assert.equal(buildChores("2026-11-28", {}).visible, false);
});

test("extras: first snow needs real history", () => {
  const history = { time: [], snowfall_sum: [] };
  for (let i = 0; i < 60; i += 1) {
    history.time.push(new Date(Date.UTC(2026, 8, 30 + i)).toISOString().slice(0, 10));
    history.snowfall_sum.push(0);
  }
  assert.equal(isFirstSnow({ today: "2026-11-28", history, todaySnowCm: 3 }), true);
  history.snowfall_sum[50] = 2;
  assert.equal(isFirstSnow({ today: "2026-11-28", history, todaySnowCm: 3 }), false);
  assert.equal(isFirstSnow({ today: "2026-11-28", history: { time: [], snowfall_sum: [] }, todaySnowCm: 3 }), false);
});

const TRIPS = JSON.stringify([{
  name: "Florida", start: "2027-03-03", end: "2027-03-10", destination: "Miami",
  legs: [{ type: "flight", number: "XX 1", from: "YOW", to: "MIA", depart: "2027-03-03T06:15", arrive: "2027-03-03T11:05" }]
}]);

test("trips: tropical theme for the last three days only", () => {
  const at = (today) => buildTravel({ today, env: { TRIPS } }).trip;
  assert.equal(at("2027-02-27").theme, "");
  assert.equal(at("2027-02-27").headline, "4 sleeps to Florida!");
  for (const day of ["2027-02-28", "2027-03-01", "2027-03-02"]) assert.equal(at(day).theme, "tropical", day);
  assert.equal(at("2027-03-02").headline, "1 sleep to Florida!");
  assert.equal(at("2027-03-03").phase, "departure");
  assert.equal(at("2027-03-06").phase, "away");
  assert.equal(at("2027-03-06").sub, "home Wed Mar 10");
  assert.equal(at("2027-03-10").phase, "return");
  assert.equal(at("2027-03-11").active, false);
});

test("trips: legs show up to three days ahead", () => {
  assert.equal(buildTravel({ today: "2027-02-27", env: { TRIPS } }).has_legs, false);
  const travel = buildTravel({ today: "2027-02-28", env: { TRIPS } });
  assert.deepEqual(travel.legs, [{ type: "flight", label: "Flight XX 1 · YOW → MIA", when: "Wed Mar 3 · 6:15 AM → 11:05 AM" }]);
});

test("trips: bad config is ignored, not fatal", () => {
  assert.equal(buildTravel({ today: "2026-11-28", env: { TRIPS: "{not json" } }).trip.active, false);
});

test("trips: calendar flights and trains", () => {
  const ev = (title, start, end, extra = {}) => ({ title, location: "", start: new Date(start), end: new Date(end), all_day: false, ...extra });
  const flight = legFromCalendarEvent(ev("Flight AC 1234 YOW → MIA", "2027-03-03T11:15:00Z", "2027-03-03T16:05:00Z"));
  assert.equal(flight.type, "flight");
  assert.equal(flight.number, "AC 1234");
  assert.equal(flight.from, "YOW");
  assert.equal(flight.to, "MIA");
  const train = legFromCalendarEvent(ev("VIA 45 Ottawa → Toronto", "2026-12-26T14:30:00Z", "2026-12-26T18:55:00Z"));
  assert.equal(train.type, "train");
  assert.equal(train.from, "Ottawa");
  assert.equal(train.to, "Toronto");
  assert.equal(legFromCalendarEvent(ev("Meeting via Zoom", "2027-03-03T15:00:00Z", "2027-03-03T16:00:00Z")), null);
  assert.equal(legFromCalendarEvent(ev("Training", "2027-03-03T15:00:00Z", "2027-03-03T16:00:00Z")), null);
});

test("trips: a multi-day all-day calendar event is a trip", () => {
  const travel = buildTravel({
    today: "2027-03-10",
    env: {},
    calendarEvents: [{ title: "Florida trip 🌴", all_day: true, date: "2027-03-12", end_date: "2027-03-19", start: new Date("2027-03-12") }]
  });
  assert.equal(travel.trip.name, "Florida");
  assert.equal(travel.trip.theme, "tropical");
  assert.equal(travel.trip.days_to_go, 2);
});

test("birthdays from private config: countdown wins over the holiday, banner has the age", async () => {
  const { configuredBirthdays } = await import("../lib/extras.js");
  const env = { BIRTHDAYS: "Kid W=2017-12-25, Kid G=07-14" };
  const nov29 = configuredBirthdays("2026-11-29", env);
  assert.deepEqual(nov29.map((e) => [e.title, e.date, e.birthday.age]), [["Kid W's birthday", "2026-12-25", 9], ["Kid G's birthday", "2027-07-14", null]]);
  const countdowns = buildCountdowns({ today: "2026-11-29", upcomingEvents: nov29 });
  assert.equal(countdowns[0].text, "26 sleeps to Kid W's birthday");
  assert.ok(!countdowns.some((c) => /Christmas/.test(c.text)));
  const theme = pickTheme({ today: "2026-12-25", todaysEvents: configuredBirthdays("2026-12-25", env).filter((e) => e.date === "2026-12-25") });
  assert.equal(theme.kind, "birthday");
  assert.equal(theme.title, "Happy 9th birthday, Kid W!");
  assert.equal(theme.sub, "Have the best day ever");
  assert.ok(!/Christmas/.test(JSON.stringify(theme)));
  assert.deepEqual(configuredBirthdays("2026-11-29", { BIRTHDAYS: "nonsense" }), []);
});

test("wear: strong UV means sunscreen, and joins the heat warning", () => {
  const uvRows = [10, 11, 12, 13].map((h) => row(h, { feels: 27, uv: h === 12 ? 9.4 : 5 }));
  const sun = buildWear({ rows: uvRows, high: 26 });
  assert.equal(sun.title, "SUNSCREEN + HAT");
  assert.match(sun.message, /UV 9 around 12 PM/);
  const hot = buildWear({ rows: uvRows, high: 30 });
  assert.equal(hot.title, "HOT — SUNSCREEN + WATER");
  assert.match(hot.message, /High of 30° · UV 9 around 12 PM/);
  assert.equal(buildWear({ rows: [row(12, { uv: 3 })] }).title, "NO RAINCOAT NEEDED");
});

const EC_RAIN_TEXT = "Rain continuing through tonight.\n\nWhat:\nTotal rainfall amounts of 30 to 50 millimetres.\n\nWhen:\nContinuing through tonight.\n\nAdditional information:\nThe rain is expected to clear from west to east overnight.\n\nWater will likely pool on roads and in low-lying areas.";

test("alerts: Environment Canada's text becomes a one-line summary", async () => {
  const { summarizeAlertText } = await import("../lib/alerts.js");
  assert.equal(summarizeAlertText(EC_RAIN_TEXT), "Rain continuing through tonight · Total rainfall amounts of 30 to 50 mm");
  assert.equal(summarizeAlertText("What: Snowfall amounts of 15 to 25 centimetres. Winds gusting to 70 kilometres per hour."), "Snowfall amounts of 15 to 25 cm");
  assert.equal(summarizeAlertText(""), "");
  assert.ok(summarizeAlertText("x ".repeat(200)).length <= 130);
});

test("alerts: the Ottawa version of a shared alert is kept, with its summary", () => {
  const now = new Date("2026-12-14T23:00:00Z");
  const json = ecAlerts([
    { name: "special weather statement", type: "statement", area: "Gatineau", text: "Gatineau text.\n\nWhat:\nSomething else." },
    { name: "special weather statement", type: "statement", area: "Ottawa North - Kanata - Orléans", text: EC_RAIN_TEXT }
  ]);
  const payload = alertsPayload(json, now);
  assert.equal(payload.count, 1);
  assert.equal(payload.summary, "Rain continuing through tonight · Total rainfall amounts of 30 to 50 mm");
});

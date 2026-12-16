// Named screen scenarios, shared by the tests and the preview script.
// Each returns { now, env, fetch } for makePayload. Times are UTC instants.

import { openMeteo, ecAlerts, osta, ics } from "../test/fixtures.js";

const SAMPLE_TRIP = JSON.stringify([{
  name: "Florida",
  start: "2027-03-03",
  end: "2027-03-10",
  destination: "Miami",
  legs: [
    { type: "flight", number: "XX 123", from: "YOW", to: "MIA", depart: "2027-03-03T06:00", arrive: "2027-03-03T10:30" },
    { type: "flight", number: "XX 124", from: "MIA", to: "YOW", depart: "2027-03-10T12:00", arrive: "2027-03-10T16:45" }
  ]
}]);

const CHORES = "Dishes=Kid A,Kid B; Feed the cat=Kid B,Kid A";

export const scenarios = {
  // Sunday before the trip, mid-day: tropical banner + countdown.
  "tropical-countdown": () => ({
    now: "2027-02-28T17:00:00Z",
    env: { TRIPS: SAMPLE_TRIP, CHORES },
    fetch: { weather: openMeteo({ start: "2027-02-28", hour: (d, h) => ({ temp: -4 + (h > 10 && h < 16 ? 3 : 0), feels: -10 }) }) }
  }),

  // Tuesday evening, rundown window, the day before the early flight.
  "trip-eve-rundown": () => ({
    now: "2027-03-03T02:30:00Z",
    env: { TRIPS: SAMPLE_TRIP, CHORES },
    fetch: {
      weather: openMeteo({ start: "2027-03-02", hour: (d, h) => ({ temp: -6, feels: -13 }) }),
      calendar: ics([{ summary: "Pack the car", start: "2027-03-02T19:00:00", end: "2027-03-02T20:00:00" }])
    }
  }),

  // A stormy school morning: freezing rain warning, buses cancelled.
  "storm-school-morning": () => ({
    now: "2026-12-14T12:20:00Z",
    env: { CHORES },
    fetch: {
      weather: openMeteo({
        start: "2026-12-14",
        current: { temperature_2m: -1, apparent_temperature: -7, weather_code: 67 },
        hour: (d, h) => (h >= 6 && h <= 11 ? { code: 67, pop: 90, rain: 1.2, temp: -1, feels: -8, gust: 55 } : { temp: -1, feels: -6 })
      }),
      alerts: ecAlerts([{ name: "freezing rain warning", type: "warning", ends: "2026-12-14T23:00:00Z", text: "Freezing rain is expected this morning.\n\nWhat:\nIce buildup of 5 to 10 millimetres.\n\nWhen:\nThis morning." }]),
      bus: osta({ general: ["All school transportation is cancelled today for all OCDSB and OCSB schools due to freezing rain."] })
    }
  }),

  // Evening with a special weather statement (like the photo of 14 Dec).
  "rain-statement-evening": () => ({
    now: "2026-12-15T00:30:00Z",
    env: { CHORES },
    fetch: {
      weather: openMeteo({ start: "2026-12-14", current: { temperature_2m: 8, apparent_temperature: 6, weather_code: 61 }, hour: (d, h) => ({ temp: 5, feels: 2, code: 3 }) }),
      alerts: ecAlerts([{ name: "special weather statement", type: "statement", ends: "2026-12-15T11:00:00Z", text: "Rain continuing through tonight.\n\nWhat:\nTotal rainfall amounts of 30 to 50 millimetres.\n\nWhen:\nContinuing through tonight." }])
    }
  }),

  // Busy school morning: three calendar events (like the photo of 16 Dec).
  "busy-school-morning": () => ({
    now: "2026-12-16T12:53:00Z",
    env: { CHORES },
    fetch: {
      weather: openMeteo({ start: "2026-12-16", current: { temperature_2m: 0, apparent_temperature: -5, weather_code: 3 }, hour: (d, h) => ({ temp: h < 10 ? 0 : -1, feels: -5, code: 3, pop: 6 }) }),
      calendar: ics([
        { summary: "Hair appointment", start: "2026-12-16T09:00:00", end: "2026-12-16T10:00:00" },
        { summary: "Dinner with friends and kids", start: "2026-12-16T18:15:00", end: "2026-12-16T19:15:00" },
        { summary: "Going out with a friend", start: "2026-12-16T19:45:00", end: "2026-12-16T20:45:00" }
      ])
    }
  }),

  // Snowy cold school morning, calendar window.
  "snow-cold-calendar": () => ({
    now: "2026-12-15T12:30:00Z",
    env: {},
    fetch: {
      weather: openMeteo({
        start: "2026-12-15",
        current: { temperature_2m: -12, apparent_temperature: -21, weather_code: 73 },
        hour: (d, h) => (h >= 7 && h <= 12 ? { code: 73, pop: 80, snowfall: 0.8, temp: -12, feels: -21 } : { temp: -10, feels: -18 })
      }),
      calendar: ics([
        { summary: "Hockey practice", start: "2026-12-15T17:00:00", end: "2026-12-15T18:00:00", location: "Bell Sensplex" },
        { summary: "Dentist", start: "2026-12-15T14:00:00", end: "2026-12-15T15:00:00" },
        { summary: "Kid A's birthday", start: "2026-12-20", rrule: "FREQ=YEARLY" }
      ])
    }
  }),

  // Birthday banner on an ordinary afternoon.
  birthday: () => ({
    now: "2027-01-10T19:00:00Z",
    env: { CHORES },
    fetch: {
      weather: openMeteo({ start: "2027-01-10" }),
      calendar: ics([{ summary: "Kid B's birthday", start: "2027-01-10", rrule: "FREQ=YEARLY" }])
    }
  }),

  // Christmas morning with a train leg from the calendar.
  "christmas-train": () => ({
    now: "2026-12-25T15:00:00Z",
    env: {},
    fetch: {
      weather: openMeteo({ start: "2026-12-25", hour: () => ({ code: 71, snowfall: 0.2, pop: 60 }) }),
      calendar: ics([{ summary: "VIA 45 Ottawa → Toronto", start: "2026-12-26T09:30:00", end: "2026-12-26T13:55:00" }])
    }
  }),

  // Halloween evening (existing decorations, now driven by the theme).
  halloween: () => ({
    now: "2027-10-31T21:00:00Z",
    env: {},
    fetch: { weather: openMeteo({ start: "2027-10-31", hour: () => ({ temp: 8, feels: 6 }) }) }
  }),

  // Travel mode: mid-trip, the screen shows the destination.
  "travel-day3": () => ({
    now: "2027-03-05T17:00:00Z",
    env: { TRIPS: SAMPLE_TRIP, CHORES },
    fetch: {
      weather: openMeteo({ start: "2027-03-05", current: { temperature_2m: -8, apparent_temperature: -15, weather_code: 73 } }),
      destForecast: openMeteo({
        start: "2027-03-05",
        current: { temperature_2m: 29, apparent_temperature: 32, weather_code: 1 },
        hour: (d, h) => ({ temp: h > 9 && h < 17 ? 29 : 24, feels: h > 9 && h < 17 ? 32 : 25, code: h === 15 ? 80 : 1, pop: h === 15 ? 45 : 10, showers: h === 15 ? 0.6 : 0, uv: h >= 11 && h <= 14 ? 10 : 3 })
      })
    }
  }),

  // Last morning: still in Florida until the flight home at noon.
  "travel-last-morning": () => ({
    now: "2027-03-10T14:00:00Z",
    env: { TRIPS: SAMPLE_TRIP },
    fetch: {
      weather: openMeteo({ start: "2027-03-10" }),
      destForecast: openMeteo({ start: "2027-03-10", current: { temperature_2m: 27, apparent_temperature: 29, weather_code: 2 }, hour: () => ({ temp: 27, feels: 29, uv: 7 }) })
    }
  }),

  // Plain day, nothing special.
  plain: () => ({
    now: "2027-02-03T16:00:00Z",
    env: {},
    fetch: { weather: openMeteo({ start: "2027-02-03", hour: (d, h) => ({ code: h > 13 ? 61 : 2, pop: h > 13 ? 70 : 10, rain: h > 13 ? 0.6 : 0 }) }) }
  }),

  // Every source failing at once.
  "weather-down": () => ({
    now: "2027-02-03T16:00:00Z",
    env: {},
    fetch: { weather: null }
  })
};

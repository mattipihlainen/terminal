// Named screen scenarios, shared by the tests and the preview script.
// Each returns { now, env, fetch } for makePayload. Times are UTC instants.

import { openMeteo, ecAlerts, osta, ics } from "../test/fixtures.js";

const SAMPLE_TRIP = JSON.stringify([{
  name: "Mexico",
  start: "2026-12-02",
  end: "2026-12-09",
  destination: "Cancun",
  legs: [
    { type: "flight", number: "XX 123", from: "YOW", to: "CUN", depart: "2026-12-02T06:00", arrive: "2026-12-02T10:30" },
    { type: "flight", number: "XX 124", from: "CUN", to: "YOW", depart: "2026-12-09T12:00", arrive: "2026-12-09T16:45" }
  ]
}]);

const CHORES = "Dishes=Kid A,Kid B; Feed the cat=Kid B,Kid A";

export const scenarios = {
  // Sunday before the trip, mid-day: tropical banner + countdown.
  "tropical-countdown": () => ({
    now: "2026-11-29T17:00:00Z",
    env: { TRIPS: SAMPLE_TRIP, CHORES },
    fetch: { weather: openMeteo({ start: "2026-11-29", hour: (d, h) => ({ temp: -4 + (h > 10 && h < 16 ? 3 : 0), feels: -10 }) }) }
  }),

  // Tuesday evening, rundown window, the day before the early flight.
  "trip-eve-rundown": () => ({
    now: "2026-12-02T02:30:00Z",
    env: { TRIPS: SAMPLE_TRIP, CHORES },
    fetch: {
      weather: openMeteo({ start: "2026-12-01", hour: (d, h) => ({ temp: -6, feels: -13 }) }),
      calendar: ics([{ summary: "Pack the car", start: "2026-12-01T19:00:00", end: "2026-12-01T20:00:00" }])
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
      alerts: ecAlerts([{ name: "freezing rain warning", type: "warning", ends: "2026-12-14T23:00:00Z" }]),
      bus: osta({ general: ["All school transportation is cancelled today for all OCDSB and OCSB schools due to freezing rain."] })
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

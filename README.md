# Ottawa family screen for TRMNL

A custom TRMNL private plugin for the family: Ottawa weather plus everything
the household needs at a glance on its way out the door.

## What it shows

- **Now and today/tomorrow**: current temperature with an icon, high/low, and
  hour-by-hour weather. All icons are inline SVG (no font glyphs), so they
  render the same on the e-ink screen.
- **What to wear**: one banner that picks the most important thing: icy
  freezing rain, snow (with cm), raincoat, wind chill (hat + mitts, neck
  warmer, extreme cold), strong wind or heat. It turns black when it's serious.
- **Environment Canada alerts**: active warnings, watches and advisories
  for Ottawa appear in a black bar at the top.
- **School buses**: on weekday mornings (6–10 AM) the OSTA cancellations page
  is checked. Board-wide notices like "all transportation cancelled" always
  show. Set `SCHOOL_BUS_SCHOOLS` and/or `SCHOOL_BUS_RUNS` to also flag your own
  school's run.
- **Trips**: a countdown before a trip, a themed banner for the last 3 days
  (tropical for warm places, with live weather at the destination), and
  flight/train details whenever one leaves within 3 days. The footer shows
  "Away in … · home …" while away.
- **Travel mode**: while a trip is under way (from the outbound flight's
  landing until the flight home leaves, or noon on the first and last days
  when there are no flights), the whole screen shows the destination. That
  means its weather, local time, sunset and what to wear (heat, UV,
  showers), with "Day 3 of 8 in Florida" and Ottawa's current weather in the
  banner. Ottawa-only parts (alerts, school buses, calendar, Clare's panel)
  are hidden. The destination is looked up by name, or set with
  `lat`/`lon`/`timezone` in the trip. If the destination forecast fails, the
  normal Ottawa screen shows.
- **Holidays and birthdays**: banners for Christmas Eve/Day, New Year's Eve/Day,
  Valentine's, Easter, Canada Day, Halloween (with the spider and pumpkins),
  birthdays from the calendar, the first and last day of school, the first
  snow of the season and big snow days.
- **Countdowns**: "27 sleeps to Christmas". Includes calendar events with
  *birthday* or *countdown* in the title, plus `COUNTDOWN_KEYWORDS`.
- **Sunset and daylight**: "Sunset 4:22 PM · 8h 43m daylight (+1 min)".
- **Chores**: a daily rotation from `CHORES`.
- Calendar (7–10 AM and after 8 PM), Clare's work panel and walk-home weather,
  the tomorrow rundown, Uber Eats delivery strip, joke and animal fact of the day.

## Configuration

Family settings (trips, birthdays, chores, school) normally live in the
encrypted `private/config.json.age` (see `deploy/SETUP.md`). They use the same
names as the environment settings below, and override them.

### Environment

| Variable | What it does |
| --- | --- |
| `ICLOUD_CALENDAR_URL`, `ICLOUD_CALENDAR_URL_2` | Private iCloud calendar feeds (`webcal://` is fine). |
| `TRIPS` or `TRIPS_FILE` | Trips as JSON (see below). Keep trip details out of this public repo. |
| `POLL_TOKEN`, `LEGACY_WEATHER` | Private settings only: the screen's secret polling address, and what the old `/weather` address gives (`full`, `trmnl` or `off`). |
| `PRIVATE_CONFIG_FILE` | Where the decrypted private settings are read from. Defaults to `.private-config.json` next to `server.js`, which each deploy writes from `private/config.json.age`. |
| `BIRTHDAYS` | `Sam=2018-05-14, Ann=09-03`: birthdays shown even when they are not in the calendar. With a year the banner says "Happy 8th birthday". A birthday replaces a holiday on the same day. |
| `CHORES` | `Dishes=Ann,Ben; Feed the cat=Ben,Ann`: one name per chore, rotating daily. |
| `SCHOOL_BUS_SCHOOLS` | Comma list of school names to watch on the OSTA page. |
| `SCHOOL_BUS_RUNS` | Comma list of bus route/run numbers to watch. |
| `COUNTDOWN_KEYWORDS` | Extra calendar words that get a countdown, e.g. `tournament,recital`. |
| `UBER_RELAY_TOKEN` | When set, posts to the Uber relay must send `X-Relay-Token`. |
| `PORT` | Port to listen on (3106 on the apps box). |

Trips JSON (times are local wall-clock times at each airport or station):

```json
[{
  "name": "Florida", "start": "2027-03-03", "end": "2027-03-10",
  "destination": "Miami", "theme": "tropical",
  "legs": [
    { "type": "flight", "number": "AC 1234", "from": "YOW", "to": "MIA",
      "depart": "2027-03-03T06:15", "arrive": "2027-03-03T10:05" },
    { "type": "train", "number": "VIA 45", "from": "Ottawa", "to": "Toronto",
      "depart": "2027-03-12T09:30", "arrive": "2027-03-12T13:55" }
  ]
}]
```

`theme` is optional; warm destinations get the tropical banner automatically.

Flights and trains can also just live in the iCloud calendar. Timed events
titled like `Flight AC 1234 YOW → MIA`, `✈ Ottawa to Miami` or
`VIA 45 Ottawa → Toronto` are picked up. A multi-day all-day event like
`Florida trip 🌴` becomes a trip with a countdown.

## Running it

- Production: the OVH apps box, systemd service `fc-terminal`, port 3106,
  working directory `/srv/apps/terminal`, env file `/etc/fc-apps/terminal.env`.
  It moved off Render on 2026-11-28; do not redeploy to Render.
- Public address: `https://terminal.51-255-45-141.sslip.io` (Caddy → port 3106).
- Deploys are automatic: the box checks `main` every 2 minutes and deploys
  each new commit once GitHub's `test` check passes on it. Each deploy is
  health-checked and rolled back automatically if it fails. See
  `deploy/SETUP.md`. `server.js` needs the `lib/` folder.
- TRMNL polls a secret address, `/s/<POLL_TOKEN>/weather`, which gives
  the full screen. `POLL_TOKEN` lives only in the encrypted private settings.
  The old `/weather` address gives weather only (no calendar, names, chores,
  birthdays or trips) to everyone, except TRMNL's own servers while
  `LEGACY_WEATHER` is `trmnl`. See `lib/access.js`. `GET /health` shows the
  version, the state of every data source, the last deploy and which
  addresses are open.

## TRMNL markup

Paste `full.liquid` into the private plugin's **Full** markup editor. Older
pasted markup keeps working with this server, but you need the new markup to
see the new features.

## Development

```sh
npm install
npm test                 # unit + end-to-end tests, no network needed
npm run preview          # renders every scenario to preview/*.html
npm run preview -- --png # also 800x480 screenshots + overflow check (needs Playwright)
```

Scenarios live in `scripts/scenarios.js` (tropical countdown, ice storm with
cancelled buses, snow day, birthday, Christmas with a train, Halloween, plain
day, weather outage).

## Data sources

- Weather: Open-Meteo, with MET Norway as fallback after an HTTP 429. Shared
  cache, 15 minutes.
- Alerts: Environment Canada MSC GeoMet `weather-alerts`, 10-minute cache.
- School buses: OSTA (`osta.mybusplanner.ca`), 5-minute cache, weekday mornings only.
- Sunrise/sunset: calculated locally.
- Destination weather: Open-Meteo geocoding + forecast, 30-minute cache.

Every optional source has a short timeout and falls back to its last good
value, so none of them can hold up or break the screen.

// Fun extras: holiday / birthday themes, countdowns and the chore rotation.

import { daysBetween, dayNumber } from "./time.js";

function easterSunday(year) {
  // Anonymous Gregorian algorithm.
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function builtInHolidays(year) {
  return [
    { date: `${year}-01-01`, label: "New Year's Day", theme: "newyear" },
    { date: `${year}-02-14`, label: "Valentine's Day", theme: "valentine" },
    { date: easterSunday(year), label: "Easter", theme: "easter" },
    { date: `${year}-07-01`, label: "Canada Day", theme: "canada" },
    { date: `${year}-10-31`, label: "Halloween", theme: "halloween" },
    { date: `${year}-12-24`, label: "Christmas Eve", theme: "christmas", countdown: false },
    { date: `${year}-12-25`, label: "Christmas", theme: "christmas" },
    { date: `${year}-12-31`, label: "New Year's Eve", theme: "newyear", countdown: false }
  ];
}

const THEME_TEXT = {
  "christmas-eve": ["Christmas Eve", "Santa is on his way to Ottawa!"],
  christmas: ["Merry Christmas!", "Ho ho ho from the whole family"],
  newyear: ["Happy New Year!", "Welcome to {year}"],
  "newyear-eve": ["New Year's Eve", "Last day of {year} · countdown at midnight!"],
  valentine: ["Happy Valentine's Day", "Love you lots"],
  easter: ["Happy Easter!", "Egg hunt time"],
  canada: ["Happy Canada Day!", "Fireworks tonight"],
  halloween: ["Happy Halloween", "Trick or treat, Ottawa!"]
};

function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
}

// BIRTHDAYS="Sam=2018-05-14, Ann=09-03": birthdays that should show
// even when they are not in the calendar. A year gives the age ("7th").
// Kept in the server's private env, never in this public repo.
export function configuredBirthdays(today, env = process.env) {
  const raw = String(env.BIRTHDAYS || "").trim();
  if (!raw) return [];
  const year = Number(today.slice(0, 4));
  const events = [];
  for (const part of raw.split(/[,;]/)) {
    const match = part.trim().match(/^(.+?)\s*=\s*(?:(\d{4})-)?(\d{2})-(\d{2})$/);
    if (!match) continue;
    const [, name, birthYear, month, day] = match;
    for (const y of [year, year + 1]) {
      const date = `${y}-${month}-${day}`;
      if (date < today) continue;
      events.push({
        title: `${name.trim()}'s birthday`,
        date,
        end_date: date,
        all_day: true,
        birthday: { name: name.trim(), age: birthYear ? y - Number(birthYear) : null }
      });
      break;
    }
  }
  return events;
}

export function birthdayName(title) {
  const text = String(title || "").replace(/#?countdown:?/i, "").trim();
  let match = text.match(/^(.+?)['’]s\s+(?:\d+\w*\s+)?birthday/i);
  if (match) return match[1].trim();
  match = text.match(/birthday\s*[:\-–—]?\s*(?:of\s+)?([^\d(].*?)\s*$/i);
  if (match && match[1]) return match[1].trim();
  return "";
}

function cleanCountdownTitle(title) {
  return String(title || "").replace(/\s*#?countdown:?\s*/i, " ").replace(/\s+/g, " ").trim();
}

export function isCountdownEvent(title, keywords = []) {
  const text = String(title || "");
  if (/birthday|#?countdown|last day of school|first day of school/i.test(text)) return true;
  return keywords.some((k) => k && text.toLowerCase().includes(k.toLowerCase()));
}

export function buildCountdowns({ today, upcomingEvents = [], trip = null, keywords = [], limit = 2 }) {
  const horizon = 60;
  const items = [];
  const year = Number(today.slice(0, 4));

  for (const holiday of [...builtInHolidays(year), ...builtInHolidays(year + 1)]) {
    if (holiday.countdown === false) continue;
    const days = daysBetween(today, holiday.date);
    if (days >= 1 && days <= horizon) items.push({ days, label: holiday.label });
  }

  for (const event of upcomingEvents) {
    if (!isCountdownEvent(event.title, keywords)) continue;
    const days = daysBetween(today, event.date);
    if (days < 1 || days > horizon) continue;
    items.push({ days, label: cleanCountdownTitle(event.title) });
  }

  if (trip && trip.active && trip.phase === "countdown" && trip.days_to_go >= 1) {
    items.push({ days: trip.days_to_go, label: trip.name, trip: true });
  }

  // Nearest first; a trip always makes the cut.
  const seen = new Set();
  const sorted = items
    .sort((a, b) => (b.trip ? 1 : 0) - (a.trip ? 1 : 0) || a.days - b.days)
    .filter((item) => {
      const key = item.label.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .reduce((merged, item) => {
      const same = merged.find((m) => m.days === item.days);
      if (!same) merged.push({ ...item });
      else if (/birthday/i.test(item.label) && !/birthday/i.test(same.label) && !same.trip) same.label = item.label;
      return merged;
    }, [])
    .slice(0, limit)
    .sort((a, b) => a.days - b.days);

  return sorted.map((item) => ({
    days: item.days,
    label: item.label,
    text: item.days === 1 ? `1 sleep to ${item.label}` : `${item.days} sleeps to ${item.label}`
  }));
}

// Pick today's banner theme. Order: birthday, trip, holidays, school days, snow.
export function pickTheme({ today, todaysEvents = [], trip = null, firstSnow = false, bigSnowCm = 0 }) {
  const year = today.slice(0, 4);
  const md = today.slice(5);
  const fill = (text) => text.replace("{year}", year);

  const birthdays = todaysEvents.filter((e) => /birthday/i.test(e.title || ""));
  if (birthdays.length) {
    const people = [];
    for (const event of birthdays) {
      const name = event.birthday?.name || birthdayName(event.title);
      if (!name || people.some((p) => p.name.toLowerCase() === name.toLowerCase())) continue;
      people.push({ name, age: event.birthday?.age || null });
    }
    const names = people.map((p) => p.name);
    let title = names.length ? `Happy birthday, ${names.join(" + ")}!` : "Happy birthday!";
    if (people.length === 1 && people[0].age) title = `Happy ${ordinal(people[0].age)} birthday, ${names[0]}!`;
    return { kind: "birthday", title, sub: "Have the best day ever" };
  }

  if (trip && trip.active && trip.theme) {
    return { kind: trip.theme, title: trip.headline, sub: trip.sub };
  }

  const holiday = {
    "12-24": "christmas-eve",
    "12-25": "christmas",
    "12-31": "newyear-eve",
    "01-01": "newyear",
    "02-14": "valentine",
    "07-01": "canada",
    "10-31": "halloween"
  }[md] || (today === easterSunday(Number(year)) ? "easter" : "");

  if (holiday) {
    const [title, sub] = THEME_TEXT[holiday];
    return { kind: holiday.replace(/-eve$/, ""), title: fill(title), sub: fill(sub) };
  }

  if (todaysEvents.some((e) => /last day of school/i.test(e.title || ""))) {
    return { kind: "school", title: "Last day of school!", sub: "Summer holidays start tomorrow" };
  }
  if (todaysEvents.some((e) => /first day of school/i.test(e.title || ""))) {
    return { kind: "school", title: "First day of school!", sub: "Have a great year" };
  }

  if (firstSnow) return { kind: "snow", title: "First snow of the season!", sub: "Time to find the mitts" };
  if (bigSnowCm >= 10) return { kind: "snow", title: "Big snow day!", sub: `About ${Math.round(bigSnowCm)} cm · snow forts after school?` };

  return null;
}

// CHORES="Dishes=Ava,Leo; Feed the cat=Leo,Ava" rotates one name per chore each day.
export function buildChores(today, env = process.env) {
  const raw = String(env.CHORES || "").trim();
  if (!raw) return { visible: false, items: [], text: "" };
  const items = [];
  for (const part of raw.split(";")) {
    const [chore, people] = part.split("=");
    const names = String(people || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!chore || !chore.trim() || names.length === 0) continue;
    const person = names[((dayNumber(today) % names.length) + names.length) % names.length];
    items.push({ chore: chore.trim(), person });
  }
  return {
    visible: items.length > 0,
    items,
    text: items.map((item) => `${item.chore}: ${item.person}`).join(" · ")
  };
}

// First snow: no snow this season so far (since Sep 1) and at least 1 cm today.
export function isFirstSnow({ today, history, todaySnowCm }) {
  // Without most of the season's history we cannot tell; stay quiet.
  if (!history || !Array.isArray(history.time) || history.time.length < 30 || todaySnowCm < 1) return false;
  const month = Number(today.slice(5, 7));
  const seasonStart = `${month >= 9 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1}-09-01`;
  let earlier = 0;
  history.time.forEach((date, i) => {
    if (date >= seasonStart && date < today) earlier += Number(history.snowfall_sum?.[i] || 0);
  });
  return earlier < 0.5;
}

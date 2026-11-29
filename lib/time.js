// Date and time helpers shared by the server and the feature modules.
// Every "date" string here is a local Ottawa calendar date, YYYY-MM-DD.

export const TIMEZONE = "America/Toronto";

export function pad2(value) {
  return String(value).padStart(2, "0");
}

const partsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  weekday: "long"
});

const zoneFormatters = new Map();
function formatterFor(timeZone) {
  if (!timeZone || timeZone === TIMEZONE) return partsFormatter;
  if (!zoneFormatters.has(timeZone)) {
    zoneFormatters.set(timeZone, new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "long"
    }));
  }
  return zoneFormatters.get(timeZone);
}

export function isValidTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone });
    return Boolean(timeZone);
  } catch {
    return false;
  }
}

// Local parts in Ottawa by default, or in another IANA time zone.
export function localParts(date = new Date(), timeZone = TIMEZONE) {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: parts.weekday
  };
}

export function isoDate(parts) {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

export function localDateString(date, timeZone = TIMEZONE) {
  return isoDate(localParts(date, timeZone));
}

export function addCalendarDays(dateString, numberOfDays) {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + numberOfDays));
  return [date.getUTCFullYear(), pad2(date.getUTCMonth() + 1), pad2(date.getUTCDate())].join("-");
}

export function daysBetween(fromDate, toDate) {
  const [y1, m1, d1] = fromDate.split("-").map(Number);
  const [y2, m2, d2] = toDate.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function dayOfYearIndex(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000);
}

// Days since 2000-01-01; used for rotations that must not jump on Jan 1.
export function dayNumber(dateString) {
  return daysBetween("2000-01-01", dateString);
}

export function formatHour(hour) {
  const normalized = ((Number(hour) % 24) + 24) % 24;
  if (normalized === 0) return "12 AM";
  if (normalized === 12) return "12 PM";
  if (normalized > 12) return `${normalized - 12} PM`;
  return `${normalized} AM`;
}

export function formatClock(parts) {
  const hour12 = parts.hour === 0 ? 12 : parts.hour > 12 ? parts.hour - 12 : parts.hour;
  return `${hour12}:${pad2(parts.minute)} ${parts.hour >= 12 ? "PM" : "AM"}`;
}

export function formatDateTime(date, timeZone = TIMEZONE) {
  return formatClock(localParts(date, timeZone));
}

export function weekdayForDate(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return new Intl.DateTimeFormat("en-CA", { weekday: "long", timeZone: "UTC" }).format(date);
}

export function isWeekendDate(dateString) {
  const weekday = weekdayForDate(dateString);
  return weekday === "Saturday" || weekday === "Sunday";
}

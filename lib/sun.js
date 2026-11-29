// Sunrise / sunset from the standard sunrise equation (accurate to about a
// minute at Ottawa's latitude). Computed locally so it works with every
// weather provider and never needs a network call.

import { addCalendarDays, formatDateTime, TIMEZONE } from "./time.js";

const RAD = Math.PI / 180;

export function sunTimes(dateString, latitude, longitude) {
  const [y, m, d] = dateString.split("-").map(Number);
  const julianNoonUtc = Date.UTC(y, m - 1, d, 12) / 86400000 + 2440587.5;
  const n = julianNoonUtc - 2451545.0;
  const meanSolarTime = n - longitude / 360;
  const M = (357.5291 + 0.98560028 * meanSolarTime) % 360;
  const C = 1.9148 * Math.sin(M * RAD) + 0.02 * Math.sin(2 * M * RAD) + 0.0003 * Math.sin(3 * M * RAD);
  const lambda = (M + C + 180 + 102.9372) % 360;
  const transit = 2451545.0 + meanSolarTime + 0.0053 * Math.sin(M * RAD) - 0.0069 * Math.sin(2 * lambda * RAD);
  const declination = Math.asin(Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD));
  const cosH = (Math.sin(-0.833 * RAD) - Math.sin(latitude * RAD) * Math.sin(declination)) /
    (Math.cos(latitude * RAD) * Math.cos(declination));
  if (cosH > 1 || cosH < -1) return null;
  const H = Math.acos(cosH) / RAD;
  const toDate = (julian) => new Date((julian - 2440587.5) * 86400000);
  const sunrise = toDate(transit - H / 360);
  const sunset = toDate(transit + H / 360);
  return { sunrise, sunset, daylightMinutes: Math.round((sunset - sunrise) / 60000) };
}

function formatDuration(minutes) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function sunPayload(today, latitude, longitude, timeZone = TIMEZONE) {
  const sun = sunTimes(today, latitude, longitude);
  const yesterday = sunTimes(addCalendarDays(today, -1), latitude, longitude);
  if (!sun) return { visible: false };
  const change = yesterday ? sun.daylightMinutes - yesterday.daylightMinutes : 0;
  // Around the solstice the change is a few seconds a day; say so plainly.
  let trend = "";
  if (change > 0) trend = `+${change} min`;
  else if (change < 0) trend = `${change} min`;
  else if (yesterday) {
    const month = Number(today.slice(5, 7));
    trend = month >= 5 && month <= 8 ? "longest days" : "shortest days";
  }
  return {
    visible: true,
    sunrise: formatDateTime(sun.sunrise, timeZone),
    sunset: formatDateTime(sun.sunset, timeZone),
    daylight: formatDuration(sun.daylightMinutes),
    change_minutes: change,
    text: `Sunset ${formatDateTime(sun.sunset, timeZone)} · ${formatDuration(sun.daylightMinutes)} daylight${trend ? ` (${trend})` : ""}`
  };
}

// "What to wear" banner: picks the most important thing to tell the kids
// before they leave the house (ice, snow, rain, cold, wind, heat).

import { formatHour } from "./time.js";

const FREEZING_CODES = [56, 57, 66, 67];
const RAIN_CODES = [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99];
const SNOW_CODES = [71, 73, 75, 77, 85, 86];

const RAIN_PROBABILITY_THRESHOLD = 40;
const RAIN_MM_THRESHOLD = 0.2;

function firstRunText(hours) {
  if (hours.length === 0) return "";
  const sorted = [...hours].sort((a, b) => a - b);
  const first = sorted[0];
  let last = first;
  for (const hour of sorted.slice(1)) {
    if (hour === last + 1) last = hour;
    else break;
  }
  return first === last ? `around ${formatHour(first)}` : `${formatHour(first)}–${formatHour(last + 1)}`;
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatCm(value) {
  if (value < 1) return "under 1 cm";
  return `about ${Math.round(value)} cm`;
}

// rows: hourly rows for the window (already filtered to one day and hours).
// coldRows: the hours that matter for bundling up (walk to school/bus).
export function buildWear({ rows, coldRows = rows, high = null, dayWord = "TODAY" }) {
  const freezingHours = rows
    .filter((row) => FREEZING_CODES.includes(row.code) && (row.probability >= 30 || row.precipitation > 0))
    .map((row) => row.hour);

  const snowRows = rows.filter((row) => row.snowfall >= 0.1 || (SNOW_CODES.includes(row.code) && row.probability >= RAIN_PROBABILITY_THRESHOLD));
  const snowTotal = rows.reduce((sum, row) => sum + (row.snowfall || 0), 0);

  const rainHours = rows
    .filter((row) => !FREEZING_CODES.includes(row.code))
    .filter((row) => (row.rain + row.showers) >= RAIN_MM_THRESHOLD || (row.probability >= RAIN_PROBABILITY_THRESHOLD && RAIN_CODES.includes(row.code)))
    .map((row) => row.hour);

  const coldCandidates = coldRows.filter((row) => Number.isFinite(row.feels));
  const coldest = coldCandidates.reduce((best, row) => (!best || row.feels < best.feels ? row : best), null);
  const maxGust = rows.reduce((max, row) => Math.max(max, row.gust || 0), 0);

  const hazards = [];
  let title = "";
  let icon = "check";
  let level = "ok";

  if (freezingHours.length) {
    title = "ICY — FREEZING RAIN";
    icon = "ice";
    level = "danger";
    hazards.push(`Freezing rain ${firstRunText(freezingHours)} · icy sidewalks`);
  }

  if (snowTotal >= 0.5 || snowRows.length >= 2) {
    if (!title) {
      title = snowTotal >= 2 ? "SNOW PANTS + BOOTS" : "BOOTS — A LITTLE SNOW";
      icon = "snow";
      level = snowTotal >= 10 ? "danger" : "warn";
    }
    hazards.push(capitalize(`${formatCm(snowTotal)} snow ${firstRunText(snowRows.map((row) => row.hour))}`));
  }

  if (rainHours.length) {
    if (!title) {
      title = `RAINCOAT ${dayWord}`;
      icon = "rain";
      level = "warn";
    }
    hazards.push(`Rain likely ${firstRunText(rainHours)}`);
  }

  if (coldest && coldest.feels <= -5) {
    let coldTitle = "HAT + MITTS";
    if (coldest.feels <= -27) coldTitle = "EXTREME COLD — COVER UP";
    else if (coldest.feels <= -15) coldTitle = "MITTS, HAT + NECK WARMER";
    if (!title) {
      title = coldTitle;
      icon = "cold";
      level = coldest.feels <= -27 ? "danger" : "warn";
    }
    hazards.push(`Feels like ${coldest.feels}° at ${formatHour(coldest.hour)}`);
  }

  if (maxGust >= 50) {
    hazards.push(`Gusts to ${Math.round(maxGust)} km/h`);
    if (!title) {
      title = "WINDY — HOLD ON TO HATS";
      icon = "wind";
      level = "warn";
    }
  }

  if (!title && high !== null && Number(high) >= 28) {
    title = "HOT — SUNSCREEN + WATER";
    icon = "hot";
    level = "warn";
    hazards.push(`High of ${high}°`);
  }

  if (!title) {
    title = "NO RAINCOAT NEEDED";
    hazards.unshift("No rain expected before 3 PM");
  }

  return {
    level,
    icon_key: icon,
    title,
    message: hazards.slice(0, 3).join(" · "),
    rain_needed: rainHours.length > 0 || freezingHours.length > 0
  };
}

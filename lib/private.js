// Private family settings that must never be in this public repo (trips,
// birthdays, chores, school). They reach the server ENCRYPTED: the repo holds
// private/config.json.age, which only the box can decrypt. The deploy script
// writes the decrypted copy to .private-config.json next to server.js
// (mode 600, owned by the app user).
//
// The file holds the same names as the environment settings:
//   { "TRIPS": [...], "BIRTHDAYS": "Sam=2018-05-14", "CHORES": "...",
//     "SCHOOL_BUS_SCHOOLS": "...", "SCHOOL_BUS_RUNS": "...", "COUNTDOWN_KEYWORDS": "..." }
// A value here wins over the same name in the environment.

import fs from "node:fs";
import { fileURLToPath } from "node:url";

const ALLOWED = ["TRIPS", "BIRTHDAYS", "CHORES", "SCHOOL_BUS_SCHOOLS", "SCHOOL_BUS_RUNS", "COUNTDOWN_KEYWORDS", "POLL_TOKEN", "LEGACY_WEATHER"];

const defaultPath = fileURLToPath(new URL("../.private-config.json", import.meta.url));
let cache = { path: "", mtimeMs: -1, values: {}, error: null };

export function privateConfigPath(env = process.env) {
  return env.PRIVATE_CONFIG_FILE || defaultPath;
}

export function loadPrivateConfig(env = process.env) {
  const path = privateConfigPath(env);
  let stat;
  try {
    stat = fs.statSync(path);
  } catch {
    cache = { path, mtimeMs: -1, values: {}, error: null };
    return cache;
  }
  if (cache.path === path && cache.mtimeMs === stat.mtimeMs) return cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(path, "utf8"));
    const values = {};
    for (const key of ALLOWED) {
      if (parsed[key] === undefined || parsed[key] === null) continue;
      values[key] = typeof parsed[key] === "string" ? parsed[key] : JSON.stringify(parsed[key]);
    }
    cache = { path, mtimeMs: stat.mtimeMs, values, error: null };
  } catch (error) {
    console.error("Private config could not be read:", error.message);
    cache = { path, mtimeMs: stat.mtimeMs, values: {}, error: error.message };
  }
  return cache;
}

// process.env with the private settings laid over it.
export function settings(env = process.env) {
  return { ...env, ...loadPrivateConfig(env).values };
}

export function privateConfigStatus(env = process.env) {
  const loaded = loadPrivateConfig(env);
  return { loaded: Object.keys(loaded.values).length > 0, keys: Object.keys(loaded.values), error: loaded.error };
}

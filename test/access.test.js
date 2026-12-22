import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { installFetch, openMeteo } from "./fixtures.js";

const TOKEN = "test-token-0123456789abcdefghijklmnop";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "access-"));
const configFile = path.join(dir, ".private-config.json");
function writeConfig(extra = {}) {
  fs.writeFileSync(configFile, JSON.stringify({ CHORES: "Dishes=Ann,Ben", BIRTHDAYS: "Ann=05-14", ...extra }));
  // A new mtime so the settings cache reloads.
  const t = new Date(Date.now() + Math.random() * 1e6);
  fs.utimesSync(configFile, t, t);
}
process.env.PRIVATE_CONFIG_FILE = configFile;
writeConfig({ POLL_TOKEN: TOKEN });

const { server, __resetForTests } = await import("../server.js");
let base;

before(async () => {
  __resetForTests();
  installFetch({ weather: openMeteo({ start: new Date().toISOString().slice(0, 10), days: 4 }) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function get(pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(`${base}${pathname}`, { headers }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, cache: res.headers["cache-control"], json: JSON.parse(body) }));
    }).on("error", reject);
  });
}

const isFull = (j) => j.chores.visible === true;

test("old address: weather only for an ordinary caller", async () => {
  const { status, json } = await get("/weather", { "X-Forwarded-For": "203.0.113.9" });
  assert.equal(status, 200);
  assert.equal(isFull(json), false);
  assert.equal(json.private_data, false);
  assert.equal(json.calendar.visible, false);
  assert.deepEqual(json.countdowns, []);
  assert.ok(!JSON.stringify(json).includes("Ann"));
  assert.ok(json.current && json.hours.length > 0, "still has the weather");
});

test("old address: everything for TRMNL's own servers", async () => {
  const { json, cache } = await get("/weather", { "X-Forwarded-For": "78.46.130.97" });
  assert.equal(isFull(json), true);
  assert.equal(cache, "private, no-store");
});

test("old address: a forged forwarding header does not pass for TRMNL", async () => {
  // Caddy puts the real client last; a forged first entry is ignored.
  const { json } = await get("/weather", { "X-Forwarded-For": "78.46.130.97, 203.0.113.9" });
  assert.equal(isFull(json), false);
});

test("secret address: right token gets everything, wrong token gets nothing", async () => {
  const ok = await get(`/s/${TOKEN}/weather`, { "X-Forwarded-For": "203.0.113.9" });
  assert.equal(ok.status, 200);
  assert.equal(isFull(ok.json), true);
  const bad = await get(`/s/${TOKEN.slice(0, -1)}x/weather`);
  assert.equal(bad.status, 404);
  assert.equal(bad.json.error, "Not found");
});

test("LEGACY_WEATHER off: even TRMNL's servers get weather only on the old address", async () => {
  writeConfig({ POLL_TOKEN: TOKEN, LEGACY_WEATHER: "off" });
  const { json } = await get("/weather", { "X-Forwarded-For": "78.46.130.97" });
  assert.equal(isFull(json), false);
  const health = await get("/health");
  assert.deepEqual(health.json.polling, { secret_address: true, old_address: "off" });
});

test("without a POLL_TOKEN the old address keeps working as before", async () => {
  writeConfig({});
  const { json } = await get("/weather", { "X-Forwarded-For": "203.0.113.9" });
  assert.equal(isFull(json), true);
  const secret = await get(`/s/${TOKEN}/weather`);
  assert.equal(secret.status, 404);
  writeConfig({ POLL_TOKEN: TOKEN });
});

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installFetch, openMeteo } from "./fixtures.js";

process.env.UBER_RELAY_TOKEN = "test-token";
const { server, __resetForTests } = await import("../server.js");
let base;

before(async () => {
  __resetForTests();
  installFetch({ weather: openMeteo({ start: new Date().toISOString().slice(0, 10), days: 4 }) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

// Our fake fetch handles outside hosts; requests to the local server use the real one.
const realFetch = globalThis.fetch;
async function local(path, init) {
  const http = await import("node:http");
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method: init?.method || "GET", headers: init?.headers || {} }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
    });
    req.on("error", reject);
    if (init?.body) req.write(init.body);
    req.end();
  });
}

test("health reports the package version", async () => {
  const { status, json } = await local("/health");
  assert.equal(status, 200);
  assert.equal(json.version, (await import("../package.json", { with: { type: "json" } })).default.version);
  assert.equal(json.uber_relay_token_required, true);
});

test("weather endpoint answers", async () => {
  const { status, json } = await local("/weather");
  assert.equal(status, 200);
  assert.equal(json.location, "Ottawa");
  assert.ok(json.wear && json.strip);
});

test("uber relay needs the token when one is set", async () => {
  const path = "/uber-relay-7a36521892509790";
  const body = JSON.stringify({ status: "On the way", eta: "6:42 PM", restaurant: "Pizza" });
  const denied = await local(path, { method: "POST", body, headers: { "Content-Type": "application/json" } });
  assert.equal(denied.status, 403);
  const ok = await local(path, { method: "POST", body, headers: { "Content-Type": "application/json", "X-Relay-Token": "test-token" } });
  assert.equal(ok.status, 200);
  const state = await local(path);
  assert.equal(state.json.uber.active, true);
  assert.equal(state.json.uber.eta, "6:42 PM");
});

test("unknown paths are 404", async () => {
  assert.equal((await local("/nope")).status, 404);
  assert.ok(realFetch);
});

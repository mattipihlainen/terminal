// Render full.liquid for each scenario in scripts/scenarios.js.
//
//   npm run preview                 -> HTML files in preview/
//   npm run preview -- --png        -> also 800x480 PNGs (needs Playwright installed)
//   npm run preview -- tropical-countdown --png
//
// With --png it also reports any element that spills off the 800x480 screen.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Liquid } from "liquidjs";
import { CAL_URL, installFetch } from "../test/fixtures.js";
import { scenarios } from "./scenarios.js";

process.env.ICLOUD_CALENDAR_URL = CAL_URL;
const server = await import("../server.js");

const args = process.argv.slice(2);
const wantPng = args.includes("--png");
const names = args.filter((a) => !a.startsWith("--"));
const outDir = path.resolve("preview");
fs.mkdirSync(outDir, { recursive: true });

const engine = new Liquid();
const template = fs.readFileSync(new URL("../full.liquid", import.meta.url), "utf8");

export function pageHtml(markup) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}.frame{width:800px;height:480px;overflow:hidden}</style></head><body><div class="frame">${markup}</div></body></html>`;
}

const rendered = [];
for (const name of names.length ? names : Object.keys(scenarios)) {
  const scenario = scenarios[name]();
  const savedEnv = {};
  for (const [key, value] of Object.entries(scenario.env || {})) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
  server.__resetForTests();
  installFetch(scenario.fetch);
  let payload;
  try {
    payload = await server.makePayload(new Date(scenario.now));
  } catch (error) {
    payload = server.makeFallbackPayload(error, new Date(scenario.now));
  }
  for (const key of Object.keys(scenario.env || {})) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  const html = pageHtml(await engine.parseAndRender(template, payload));
  const file = path.join(outDir, `${name}.html`);
  fs.writeFileSync(file, html);
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(payload, null, 2));
  rendered.push({ name, file });
  console.log(`rendered ${name}`);
}

if (wantPng) {
  // require() honours NODE_PATH, so a globally installed Playwright works too.
  const { chromium } = createRequire(import.meta.url)("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 800, height: 480 }, deviceScaleFactor: 1 });
  for (const { name, file } of rendered) {
    await page.goto(`file://${file}`);
    const problems = await page.evaluate(() => {
      const out = [];
      const frame = document.querySelector(".frame").getBoundingClientRect();
      for (const el of document.querySelectorAll(".wx-screen > *")) {
        const r = el.getBoundingClientRect();
        if (r.height > 0 && r.bottom > frame.bottom + 0.5) out.push(`${el.className} bottom ${Math.round(r.bottom)}`);
      }
      const fun = document.querySelector(".wx-fun-row");
      if (fun && getComputedStyle(fun).display !== "none") {
        // Content height of each column against the room the row has.
        const room = fun.clientHeight;
        const used = Math.max(...[...fun.children].map((c) => [...c.children].reduce((sum, el) => sum + el.getBoundingClientRect().height, 0)));
        const spare = Math.round(room - used - 6);
        if (spare < 0) out.push(`fun row clipped by ${-spare}px`);
        else if (spare < 16) out.push(`fun row only ${spare}px spare`);
      }
      return out;
    });
    await page.screenshot({ path: path.join(outDir, `${name}.png`) });
    console.log(`${name}.png${problems.length ? `  ⚠ ${problems.join("; ")}` : "  ok"}`);
  }
  await browser.close();
}

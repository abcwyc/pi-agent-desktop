import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

test("chat reports keep the matching legend without mounting report markup", async (t) => {
  const playwright = await import("playwright").catch(() => null);
  if (!playwright) return t.skip("Playwright unavailable");
  const browser = await playwright.chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL }).catch(() => null);
  if (!browser) return t.skip("Chromium unavailable");
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests = [];
  await page.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const source = await readFile(new URL("./report-diagram.ts", import.meta.url), "utf8");
  await page.addScriptTag({ content: stripTypeScriptTypes(source).replace("export function", "function") });
  const read = (html) => page.evaluate((report) => window.extractReportGraphic(report), html);
  const svg = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="#185fa5"/></svg>';
  const legend = `<div class="legend">
    <div class="lg"><i style="background:#185fa5"></i><span>A &amp; B</span><span>12 · 60%</span></div>
    <div class="lg"><i style="background:url(https://example.org/tracker)"></i><span>Other</span><span>8 · 40%</span></div>
    <div class="total"><span>合计</span><span>20</span></div>
  </div>`;
  const graphic = await read(`<section><div>${svg}</div>${legend}</section>
    <img src="https://example.org/image"><script>window.executed=true</script>`);
  assert.equal(graphic.legend.length, 3);
  assert.deepEqual(graphic.legend[0], { color: "rgb(24, 95, 165)", label: "A & B", value: "12 · 60%", total: false });
  // A background image has a transparent background-color in Chromium.
  assert.ok(!graphic.legend[1].color || graphic.legend[1].color === "transparent");
  assert.equal(graphic.legend[2].total, true);
  assert.equal(graphic.legend[2].value, "20");
  assert.deepEqual((await read(svg)).legend, []);
  assert.deepEqual((await read(`<div>${svg}</div><div>${svg}${legend}</div>`)).legend, []);
  const embedded = svg.replace("</svg>", '<g class="legend"><text>A</text></g></svg>');
  assert.deepEqual((await read(embedded + legend)).legend, []);
  const pie = '<svg viewBox="0 0 100 100"><path class="slice" d="M0 0 L10 0 L10 10Z" fill="#185fa5"><title>A</title></path></svg>';
  const fence = pie.replace('class="slice"', "").replace("<title>A</title>", "").replace("<svg", '<svg width="380"');
  const match = (code) => page.evaluate(([report, copy]) => window.extractReportGraphic(report, copy),
    [`<section>${svg}</section><section>${pie}${legend}</section>`, code]);
  assert.deepEqual((await match(fence)).legend, graphic.legend);
  assert.equal(await match(fence.replace("#185fa5", "red")), null);
  assert.equal(await match(fence.replace("L10", "L20")), null);
  assert.equal(await match(fence.replace("</svg>", '<g class="legend"></g></svg>')), null);
  assert.equal(await page.evaluate(() => Boolean(window.executed)), false);
  assert.deepEqual(requests, []);
});

// Run: node e2e/demo-guide.e2e.mjs
//
// The demo page's first-capture guide (website/public/try.html, PLAN-qa-workflow
// P0): shown only when the page is opened from TraceBug (or ?guide=1), it ticks
// its three steps by watching TraceBug's own elements. No extension needed:
// those elements are added by hand here, the way the extension adds them.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { PUBLIC_DIR } from "./paths.mjs";

const PORT = 4947;
const MIME = { ".html": "text/html", ".js": "text/javascript" };
const server = createServer((req, res) => {
  const p = join(PUBLIC_DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
});
await new Promise((r) => server.listen(PORT, r));

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
};
const browser = await chromium.launch({ channel: "chromium", headless: false, args: ["--headless=new"] });
try {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${PORT}/try.html`);
  check("a plain visit shows no guide (the e2e suites and visitors from search)", await page.isHidden("#guide"));

  await page.goto(`http://localhost:${PORT}/try.html?utm_source=popup`);
  check("opened from TraceBug: the guide shows, on step 1", await page.isVisible("#guide") &&
    (await page.getAttribute('#guide [data-step="start"]', "class")) === "cur");
  await page.evaluate(() => document.documentElement.setAttribute("data-tb-caps", JSON.stringify({ shortcut: "Ctrl+Shift+Y" })));
  await page.waitForTimeout(100);
  check("it names the shortcut the browser bound", (await page.textContent("#guideKey")) === "Ctrl+Shift+Y");
  await page.click("#applyBtn");
  check("breaking something before TraceBug runs doesn't tick step 2", (await page.getAttribute('#guide [data-step="break"]', "class")) === "");
  await page.evaluate(() => { const d = document.createElement("div"); d.id = "tracebug-recording-hud"; document.body.appendChild(d); });
  await page.waitForTimeout(100);
  check("TraceBug's capture appears: step 1 ticks", (await page.getAttribute('#guide [data-step="start"]', "class")) === "done");
  await page.fill("#coupon", "SAVE20");
  await page.click("#applyBtn");
  check("…the coupon bug: step 2 ticks", (await page.getAttribute('#guide [data-step="break"]', "class")) === "done");
  await page.evaluate(() => { const d = document.createElement("div"); d.id = "tracebug-quick-bug-modal"; document.body.appendChild(d); });
  await page.waitForTimeout(100);
  check("the ticket opens: all three done, and it says where saved tickets go",
    (await page.getAttribute('#guide [data-step="ticket"]', "class")) === "done" && await page.isVisible("#guideEnd"));
  await page.click("#guideClose");
  await page.goto(`http://localhost:${PORT}/try.html?utm_source=home`);
  check("✕ hides it for good", await page.isHidden("#guide"));
} finally {
  await browser.close();
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed — ${passes}/${passes + failures} checks passed` : `\nAll checks passed — ${passes}/${passes + failures} checks passed`);
process.exit(failures ? 1 : 0);

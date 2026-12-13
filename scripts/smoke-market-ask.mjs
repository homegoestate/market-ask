// 本機驗收：首屏傳輸 < 300 KB，且查同一門牌的基準日、筆數、unitWan 與 V5 匯出一致。
// 用法：node scripts/smoke-market-ask.mjs http://127.0.0.1:8765 /path/to/market-ref
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const shotDir = process.env.SHOT_DIR || "/tmp/market-ask-shots";
mkdirSync(shotDir, { recursive: true });

const origin = process.argv[2] || "http://127.0.0.1:8765";
const refDir = process.argv[3];
if (!refDir) {
  console.error("usage: node scripts/smoke-market-ask.mjs <origin> <market-ref-dir>");
  process.exit(2);
}
const LIMIT = 300 * 1024;
const index = JSON.parse(readFileSync(path.join(refDir, "index.json"), "utf8"));

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const traffic = [];
page.on("response", async response => {
  const request = response.request();
  let wire = 0;
  try {
    const sizes = await request.sizes();
    wire = (sizes?.requestBodySize || 0) + (sizes?.requestHeadersSize || 0) + (sizes?.responseBodySize || 0) + (sizes?.responseHeadersSize || 0);
  } catch { /* navigation requests can close early */ }
  if (!wire) {
    try { wire = (await response.body()).length; } catch { wire = 0; }
  }
  traffic.push({ url: response.url(), status: response.status(), wire });
});
await page.route("https://homegoestate.github.io/tainan-map/market-ref/**", async route => {
  const url = new URL(route.request().url());
  const name = path.basename(url.pathname);
  if (!/^(index|d\d+)\.json$/.test(name)) return route.abort();
  const body = readFileSync(path.join(refDir, name));
  await route.fulfill({
    status: 200,
    contentType: "application/json; charset=utf-8",
    headers: { "access-control-allow-origin": "*", "cache-control": "no-cache" },
    body
  });
});

const firstMark = traffic.length;
await page.goto(origin + "/index.html?test=1", { waitUntil: "networkidle" });
await page.waitForFunction(() => document.getElementById("meta")?.textContent?.includes("2026-12-12") && document.getElementById("meta").textContent.includes("49,127"));
await page.waitForTimeout(400);
const first = traffic.slice(firstMark);
const firstBytes = first.reduce((sum, item) => sum + item.wire, 0);
const bad = first.filter(item => /tainan\.json|data\/ref\/d\d+\.json/.test(item.url) || /market-ref\/d\d+\.json/.test(item.url));
console.log("first-screen bytes", firstBytes);
for (const item of first) console.log(`  ${item.status} ${item.wire} ${item.url.slice(0, 140)}`);
if (bad.length) throw new Error("first screen fetched district or stale file: " + bad.map(item => item.url).join(", "));
if (firstBytes >= LIMIT) throw new Error(`first screen ${firstBytes} bytes exceeds 300 KB`);
if (!first.some(item => item.url.includes("/tainan-map/market-ref/index.json") && item.status === 200)) {
  throw new Error("index.json was not loaded");
}

await page.locator("#months").selectOption("24");
await page.locator("#modeTabs button[data-mode='line']").click();
await page.locator("#q").fill("安平區建平十七街165號");
const beforeQuery = traffic.length;
await page.locator("#go").click();
await page.waitForFunction(() => document.getElementById("refMatch")?.textContent?.includes("104"));
const queryHits = traffic.slice(beforeQuery).filter(item => item.url.includes("market-ref/"));
console.log("query files", queryHits.map(item => item.url.replace(/\?.*$/, "").split("/").pop() + " " + item.status).join(", "));
const districtFiles = queryHits.filter(item => /d\d+\.json/.test(item.url));
if (districtFiles.length !== 1 || !districtFiles[0].url.includes(index.files["安平區"])) {
  throw new Error("expected only 安平區 file, got " + districtFiles.map(item => item.url).join(", "));
}
const match = await page.locator("#refMatch").innerText();
if (!match.includes("2026-12-12") || !match.includes("104")) throw new Error(match);
const sample = await page.locator("#out table.tbl").innerText();
if (!sample.includes("23.0")) throw new Error("missing mapped unit price 23.0 for 22.950058345642546");
if (sample.includes("車位 null") || sample.includes("車位 undefined") || sample.includes("null房")) {
  throw new Error("null field leaked into the table");
}

await page.locator("#q").fill("安平區建平七街560號");
await page.locator("#go").click();
await page.waitForFunction(() => document.getElementById("refMatch")?.textContent?.includes("0 筆"));
const zeroFiles = traffic.slice(beforeQuery).filter(item => /market-ref\/d(?!14\.)\d+\.json/.test(item.url));
if (zeroFiles.length) throw new Error("extra district fetched " + zeroFiles.map(item => item.url).join(", "));
const warn560 = await page.locator("#out").innerText();
if (!warn560.includes("同路段其他門牌")) throw new Error("missing door-miss warning");
await page.screenshot({ path: path.join(shotDir, "market-ask-jianping-560.png"), fullPage: false });

await page.locator("#q").fill("安平區建平十七街165號");
await page.locator("#go").click();
await page.waitForFunction(() => document.getElementById("refMatch")?.textContent?.includes("104"));
await page.screenshot({ path: path.join(shotDir, "market-ask-jianping-165.png"), fullPage: true });
await page.setViewportSize({ width: 375, height: 812 });
await page.screenshot({ path: path.join(shotDir, "market-ask-375.png"), fullPage: false });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
if (overflow) throw new Error("375px page has horizontal overflow");
await page.goto(origin + "/index.html", { waitUntil: "networkidle" });
await page.locator("#gateLink").waitFor({ state: "visible", timeout: 8000 });
const gate = await page.locator("#gateLink").innerText();
if (!gate.includes("前往 HomeGo ERP 登入")) throw new Error("ERP gate link missing");
if (await page.locator("#gateLink a").getAttribute("href") !== "https://homegoestate.github.io/mainmanagement/") {
  throw new Error("ERP gate href changed");
}
console.log("PASS first-screen", firstBytes, "bytes; door 104; unit 23.0; 560 is 0; gate kept");
await browser.close();

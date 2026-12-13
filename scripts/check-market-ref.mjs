// 對照 tainan-map/market-ref（或本機複本）確認問行情的列轉換沒有補造缺值，
// 且同一門牌的筆數與 unitWan 與 V5 匯出一致。
// 用法：node scripts/check-market-ref.mjs /path/to/tainan-map/market-ref
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { adaptRow, doorMatch, extractRoad, F } from "../market-ref.js";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node scripts/check-market-ref.mjs <market-ref-dir>");
  process.exit(2);
}

const index = JSON.parse(readFileSync(path.join(dir, "index.json"), "utf8"));
if (index.asOf !== "2026-12-12" || index.transactionCount !== 49127 || index.districtCount !== 33) {
  throw new Error(`index header ${index.asOf} ${index.transactionCount} ${index.districtCount}`);
}

let total = 0;
let roadMiss = 0;
const missSample = [];
let nullUnitKept = 0;
let priced = 0;

for (const item of index.districts) {
  const file = path.join(dir, item.file);
  const raw = readFileSync(file);
  const hex = createHash("sha256").update(raw).digest("hex");
  if (hex !== item.sha256) throw new Error(`sha256 ${item.file}`);
  const body = JSON.parse(raw.toString("utf8"));
  if (body.asOf !== index.asOf || body.district !== item.district || body.count !== body.rows.length || body.count !== item.count) {
    throw new Error(`header ${item.file}`);
  }
  for (const src of body.rows) {
    total++;
    const row = adaptRow(src);
    if (row[F.unit] !== src.unitWan) throw new Error(`unitWan changed ${src.transactionId}`);
    if (src.unitWan == null) nullUnitKept++;
    else priced++;
    if (row[F.parkPing] !== null || row[F.parkWan] !== null || row[F.floors] !== null || row[F.lift] !== null || row[F.main] !== null) {
      throw new Error(`fabricated empty field ${src.transactionId}`);
    }
    if (src.unitWan == null && src.priceWan > 0 && src.areaPing > 0 && row[F.unit] === src.priceWan / src.areaPing) {
      throw new Error(`unit filled from price/area ${src.transactionId}`);
    }
    if (!row[F.road]) {
      roadMiss++;
      if (missSample.length < 12) missSample.push(src.address);
    }
  }
}
if (total !== 49127) throw new Error(`row total ${total}`);

const anpingName = index.files["安平區"];
const anping = JSON.parse(readFileSync(path.join(dir, anpingName), "utf8"));
const door = "建平十七街165號";
const road = "建平十七街";
const hits = anping.rows.filter(r => doorMatch(r.address, road, "165號"));
if (hits.length !== 104) throw new Error(`建平十七街165號 count ${hits.length}`);
const sample = hits.find(r => r.transactionId === "RPSNMLOLPHLGFAD38DA");
if (!sample || sample.unitWan !== 22.950058345642546) throw new Error("sample unitWan mismatch");
if (sample.date !== "2026-07-12") throw new Error("sample date mismatch");
const adapted = adaptRow(sample);
if (adapted[F.date] !== 20260712 || adapted[F.unit] !== sample.unitWan || adapted[F.parkWan] !== null) {
  throw new Error("sample adapt mismatch");
}
if (extractRoad("台南市安平區怡平里2鄰建平十七街165號五樓之8") !== "建平十七街") {
  throw new Error("village road parse");
}
if (extractRoad("永康區東橋七路189號十一樓之6") !== "東橋七路") throw new Error("yongkang road");
if (!doorMatch("臺南市安平區建平八街450巷10之3號", "建平八街", "450巷10號")) throw new Error("之號 door");

const missRate = roadMiss / total;
console.log(`PASS asOf ${index.asOf} rows ${total} unitWan ${priced} nullUnit ${nullUnitKept} roadMiss ${roadMiss} (${(missRate * 100).toFixed(2)}%)`);
if (missSample.length) console.log("road miss sample:", missSample.join(" | "));
if (missRate > 0.02) throw new Error("too many addresses without a parsed road");

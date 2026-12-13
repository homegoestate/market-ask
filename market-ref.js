// 台南房產地圖 V5 分區行情（market-ref）。
// 先讀 index.json，再依 files[行政區] 只抓該區。unitWan 原樣使用；null 不回算。
// road／主建物坪／總樓層／電梯／車位價／車位坪 V5 沒有獨立欄位，這裡不補 0。

export const MARKET_REF_BASE = "https://homegoestate.github.io/tainan-map/market-ref/";

export const F = {
  id: 0, dist: 1, road: 2, addr: 3, date: 4, btype: 5, total: 6, unit: 7, bld: 8,
  main: 9, done: 10, floor: 11, floors: 12, room: 13, hall: 14, bath: 15, lift: 16,
  park: 17, note: 18, use: 19, parkPing: 20, parkWan: 21, community: 22, eligible: 23
};

const ROAD_BODY = "[\\u4e00-\\u9fff]{1,12}(?:大道|路|街)(?:(?:\\d+|[一二三四五六七八九十]+)段)?";
const ROAD_RE = new RegExp(`(${ROAD_BODY})`, "g");
const ROAD_END = new RegExp(`(?:大道|路|街)(?:(?:\\d+|[一二三四五六七八九十]+)段)?$`);

export function normText(value) {
  return String(value ?? "").normalize("NFKC").replace(/臺/g, "台").replace(/\s+/g, "");
}

export function districtIn(text, districts) {
  const s = normText(text);
  let best = "";
  for (const name of districts || []) {
    const d = normText(name);
    if (d && s.includes(d) && d.length > best.length) best = name;
  }
  return best;
}

function cleanRoad(raw) {
  let s = String(raw || "");
  // 比對用路名不含行政區、里、鄰。剩下的仍須以路／街／大道結尾。
  s = s.replace(/^[\u4e00-\u9fff]{1,3}區/, "");
  s = s.replace(/^[\u4e00-\u9fff]{1,6}[里村]/, "");
  s = s.replace(/^鄰+/, "");
  return s;
}

function placeBeforeDoor(text) {
  let s = normText(text).replace(/^台南市/, "");
  s = s.replace(/^[\u4e00-\u9fff]{1,3}區/, "");
  s = s.replace(/^[\u4e00-\u9fff]{1,6}[里村]/, "");
  s = s.replace(/^\d+鄰/, "");
  const m = s.match(/^([\u4e00-\u9fff]{2,12})(?=\d)/);
  return m ? m[1] : "";
}

// 從已公布的 address（或使用者輸入）切出路段，供比對。
// 有路／街／大道就用那段；沒有時用門牌號前的地名（如同安寮）。切不出來回傳空字串。
export function extractRoad(text) {
  const s = normText(text).replace(/^台南市/, "");
  let best = "";
  for (const match of s.matchAll(ROAD_RE)) {
    const road = cleanRoad(match[1]);
    if (!ROAD_END.test(road)) continue;
    if (road.length > best.length) best = road;
  }
  return best || placeBeforeDoor(text);
}

export function dateInt(iso) {
  const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? Number(m[1] + m[2] + m[3]) : null;
}

export function completionYear(iso) {
  const m = String(iso ?? "").match(/^(\d{4})/);
  if (!m) return null;
  const year = Number(m[1]);
  return year >= 1900 && year <= 2100 ? year : null;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function adaptRow(raw) {
  const addr = raw?.address ?? "";
  const unit = numberOrNull(raw?.unitWan);
  const park = raw?.park === "車位已拆" || raw?.park === "車位未拆價" ? raw.park : "";
  return [
    raw?.transactionId ?? "",
    raw?.district ?? "",
    extractRoad(addr) || null,
    addr,
    dateInt(raw?.date),
    raw?.buildingType ?? "",
    numberOrNull(raw?.priceWan),
    unit,
    numberOrNull(raw?.areaPing),
    null,
    completionYear(raw?.buildingCompletionDate),
    raw?.floor ? String(raw.floor) : "",
    null,
    numberOrNull(raw?.roomCount),
    numberOrNull(raw?.hallCount),
    numberOrNull(raw?.bathCount),
    null,
    park,
    raw?.notes ?? "",
    raw?.mainUse ?? "",
    null,
    null,
    raw?.communityId || null,
    raw?.eligible === true ? true : raw?.eligible === false ? false : null
  ];
}

// 門牌比對：路名之後接上門牌號。10之3號與 10號 視為同一門牌主號。
export function doorMatch(addr, road, no) {
  if (!road || !no) return false;
  const a = normText(addr).replace(/之\d+號/g, "號");
  const r = normText(road);
  const n = normText(no).replace(/之\d+號/g, "號");
  let from = 0;
  while (from < a.length) {
    const i = a.indexOf(r, from);
    if (i < 0) return false;
    const after = a.slice(i + r.length);
    if (after.startsWith(n)) {
      const next = after.charAt(n.length);
      // 「165號7樓」的 7 是樓層；還沒寫到「號」時才避免 16 吃進 165。
      if (n.endsWith("號") || !/^\d/.test(next)) return true;
    }
    from = i + r.length;
  }
  return false;
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function fetchMarketIndex(base = MARKET_REF_BASE) {
  const root = base.endsWith("/") ? base : base + "/";
  const res = await fetch(new URL("index.json", root), { credentials: "omit", cache: "no-cache" });
  if (!res.ok) throw new Error("行情索引 HTTP " + res.status);
  const index = await res.json();
  if (index?.schema !== 1 || !index.files || !index.asOf || !Number.isFinite(Number(index.transactionCount))) {
    throw new Error("行情索引格式不符");
  }
  return index;
}

export async function fetchDistrictFile(index, district, base = MARKET_REF_BASE) {
  const file = index.files?.[district];
  if (!file || file.includes("/") || file.includes("..")) throw new Error("沒有這個行政區的行情檔");
  const meta = (index.districts || []).find(d => d.district === district && d.file === file);
  const root = base.endsWith("/") ? base : base + "/";
  const url = new URL(file, root);
  if (meta?.sha256) url.searchParams.set("v", String(meta.sha256).slice(0, 12));
  const res = await fetch(url, { credentials: "omit", cache: "no-cache" });
  if (!res.ok) throw new Error(district + " HTTP " + res.status);
  const buf = await res.arrayBuffer();
  if (meta?.sha256) {
    const hex = await sha256Hex(buf);
    if (hex !== meta.sha256) throw new Error(district + " 校驗不符");
  }
  const body = JSON.parse(new TextDecoder().decode(buf));
  if (body?.asOf !== index.asOf) throw new Error(district + " 基準日與索引不一致");
  if (body?.district !== district) throw new Error(district + " 行政區不符");
  if (!Array.isArray(body.rows) || body.count !== body.rows.length) throw new Error(district + " 筆數不符");
  return body;
}

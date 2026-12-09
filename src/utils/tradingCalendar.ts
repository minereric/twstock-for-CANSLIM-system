/**
 * 台股正式交易日曆（純函式）。
 *
 * 為什麼不能用個股日 K 推定休市：個股停牌、資料源漏抓、上市日之前都會讓日 K 缺日，
 * 把「缺 K 棒」當成「休市」會把真正缺漏的法人資料當成完整。
 * 因此交易日曆只接受「官方休市日表」（證交所 holidaySchedule）作為來源；
 * 取不到或未涵蓋查詢區間時，一律回報「日曆無法確認」，由呼叫端降級，不做推定。
 */

export interface TradingCalendar {
  /** 官方公告的休市日（YYYY-MM-DD；週末不必列出，週末一律非交易日） */
  holidays: Set<string>;
  /** 日曆涵蓋區間（含端點），區間外的日期無法判斷是否為交易日 */
  from: string;
  to: string;
  /** 來源說明，例如 "TWSE holidaySchedule 2026" 或 "合成資料（預覽）" */
  source: string;
  /** 是否為可驗證的官方來源；false 時不得用於正式評分 */
  verified: boolean;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const addDays = (iso: string, d: number) => {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
};

export const taipeiDate = (nowMs: number) => new Date(nowMs + 8 * 3600e3).toISOString().slice(0, 10);
export const taipeiMinutes = (nowMs: number) => {
  const t = new Date(nowMs + 8 * 3600e3);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
};

export function covers(cal: TradingCalendar | null | undefined, iso: string): boolean {
  return !!cal && ISO.test(iso) && iso >= cal.from && iso <= cal.to;
}

/** 是否為交易日；日曆未涵蓋時回傳 null（未知），而不是猜測 */
export function isTradingDay(cal: TradingCalendar | null | undefined, iso: string): boolean | null {
  if (!covers(cal, iso)) return null;
  const d = dow(iso);
  if (d === 0 || d === 6) return false;
  return !cal!.holidays.has(iso);
}

/** 不晚於 iso 的最近一個交易日；超出日曆涵蓋範圍回傳 null */
export function lastTradingDayOnOrBefore(cal: TradingCalendar | null | undefined, iso: string): string | null {
  let d = iso;
  for (let k = 0; k < 40; k++) {
    const t = isTradingDay(cal, d);
    if (t === null) return null;
    if (t) return d;
    d = addDays(d, -1);
  }
  return null;
}

/** 以 end（必須是交易日）為終點往回取 n 個交易日（由舊到新）；任何一天超出涵蓋範圍就回傳 null */
export function tradingDaysEndingAt(cal: TradingCalendar | null | undefined, end: string, n: number): string[] | null {
  if (isTradingDay(cal, end) !== true) return null;
  const out: string[] = [];
  let d = end;
  for (let guard = 0; out.length < n && guard < n * 4 + 30; guard++) {
    const t = isTradingDay(cal, d);
    if (t === null) return null;
    if (t) out.unshift(d);
    d = addDays(d, -1);
  }
  return out.length === n ? out : null;
}

/** 三大法人（T86）當日資料公布並完成同步的時間（台北時間，分鐘）；在此之前「今天」的資料不算應到 */
export const INST_READY_MINUTES = 18 * 60 + 30;

/**
 * 依現在時間，最新「應該已經可以取得」法人資料的交易日。
 * 例：週三 19:00 → 週三；週三 10:00 → 週二；週六 → 週五（若週五非休市日）。
 */
export function requiredLatestInstDate(cal: TradingCalendar | null | undefined, nowMs: number): string | null {
  const today = taipeiDate(nowMs);
  const todayTrading = isTradingDay(cal, today);
  if (todayTrading === null) return null;
  if (todayTrading && taipeiMinutes(nowMs) >= INST_READY_MINUTES) return today;
  return lastTradingDayOnOrBefore(cal, addDays(today, -1));
}

/* ---------------- 官方休市日表解析 ---------------- */

/** 接受 1150101、115/01/01、2026-01-01、20260101 */
export function normalizeTwDate(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2,3})\/?(\d{2})\/?(\d{2})$/);
  if (m) return `${Number(m[1]) + 1911}-${m[2]}-${m[3]}`;
  return null;
}

/**
 * 證交所休市表的「說明」欄有些列其實是交易日（例如「春節前最後交易日」「春節後開始交易」），
 * 只有明確表示不交易的列才算休市日。
 */
export function isClosureDescription(name: string, desc: string): boolean {
  const text = `${name} ${desc}`;
  if (/無交易|休市|放假|停止交易|不交易/.test(text)) return true;
  if (/最後交易日|開始交易/.test(text)) return false;
  return true; // 其餘（國定假日名稱）視為休市
}

/**
 * 解析證交所休市日表。支援 OpenAPI（[{Name, Date, Weekday, Description}]）
 * 與 rwd 版（{ data: [[日期, 名稱, 星期, 說明], ...] }）。
 * years：此份資料涵蓋的西元年（休市表以年為單位公告）。
 */
export function parseTwseHolidaySchedule(payload: unknown, years: number[], source = 'TWSE holidaySchedule'): TradingCalendar | null {
  const rows: { date: string | null; name: string; desc: string }[] = [];
  if (Array.isArray(payload)) {
    for (const r of payload as Record<string, unknown>[]) {
      rows.push({ date: normalizeTwDate(r?.Date ?? r?.date), name: String(r?.Name ?? r?.name ?? ''), desc: String(r?.Description ?? r?.description ?? '') });
    }
  } else if (payload && Array.isArray((payload as { data?: unknown }).data)) {
    for (const r of (payload as { data: unknown[][] }).data) {
      rows.push({ date: normalizeTwDate(r?.[0]), name: String(r?.[1] ?? ''), desc: String(r?.[3] ?? r?.[2] ?? '') });
    }
  } else return null;
  const valid = rows.filter((r) => r.date);
  if (valid.length === 0 || years.length === 0) return null;
  const ys = [...years].sort();
  // 每個宣稱涵蓋的年份都必須至少有一列資料，否則視為該年未取得
  for (const y of ys) if (!valid.some((r) => r.date!.startsWith(`${y}-`))) return null;
  const holidays = new Set(valid.filter((r) => isClosureDescription(r.name, r.desc)).map((r) => r.date!));
  return { holidays, from: `${ys[0]}-01-01`, to: `${ys[ys.length - 1]}-12-31`, source: `${source} ${ys.join('/')}`, verified: true };
}

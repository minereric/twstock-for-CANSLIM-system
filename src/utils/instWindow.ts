/**
 * 三大法人「最近 N 個正式交易日」資料檢核（純函式，可單元測試）。
 *
 * 只有同時滿足下列條件，狀態才是 complete（可評分、可觸發正式警報）：
 *  1. 交易日曆來自可驗證的官方休市表，且涵蓋整個窗口
 *  2. 標的市場口徑與資料來源一致（TWSE T86 只涵蓋上市股票；上櫃／市場未知 → 無法確認）
 *  3. 最新資料不早於「現在應已公布」的交易日（未過期）
 *  4. 窗口內每個交易日恰好一筆（重複日期 → 不可信）
 *  5. 每筆的外資、投信皆非空（0 是真實的 0，會保留；null 代表缺值）
 *  6. 每筆都標有受信任的來源
 * 其他狀態都不得計分；partial 可展示「已取得的部分」，但只能標示為待核對。
 */
import type { InstRow } from './riskEngine';
import { lastTradingDayOnOrBefore, requiredLatestInstDate, taipeiDate, tradingDaysEndingAt, type TradingCalendar } from './tradingCalendar';

export type InstStatus =
  | 'complete' // 可評分
  | 'partial' // 有部分可用資料，可展示、不可評分
  | 'insufficient' // 完全沒有可用資料
  | 'stale' // 最新資料早於應到日期
  | 'duplicate' // 同一交易日出現多筆
  | 'unverified_source' // 來源或市場口徑無法確認
  | 'unverified_calendar' // 交易日曆無法確認
  | 'not_applicable'; // ETF 等不適用

export const TRUSTED_INST_SOURCES: Record<string, string[]> = {
  TWSE: ['TWSE_T86'], // 證交所三大法人買賣超日報（上市）
};

export interface InstWindowResult {
  status: InstStatus;
  ok: boolean; // status === 'complete'
  reason: string; // 給使用者看的原因（中文）
  days: string[]; // 窗口應有的交易日
  rows: InstRow[]; // 窗口內、通過檢核的列（每天至多一筆）
  missing: string[]; // 窗口內沒有資料的交易日
  duplicates: string[]; // 出現多筆的交易日
  nullDays: string[]; // 外資或投信為空的交易日
  untrusted: string[]; // 來源不受信任或未標記的交易日
  latest: string | null; // 資料中最新的交易日
  required: string | null; // 依現在時間應至少到達的交易日
  foreignSum: number | null; // 通過檢核列的外資合計（股）
  trustSum: number | null; // 通過檢核列的投信合計（股）
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const dateOf = (r: InstRow) => String(r.trade_date ?? '').slice(0, 10);

export interface InstWindowArgs {
  rows: InstRow[];
  calendar: TradingCalendar | null | undefined;
  market: string | null | undefined; // company_fundamentals.market：'TWSE' | 'TPEx' | null
  now: number; // epoch ms
  n?: number;
  isEtf?: boolean;
}

export function evaluateInstWindow(a: InstWindowArgs): InstWindowResult {
  const n = a.n ?? 10;
  const base: InstWindowResult = {
    status: 'insufficient', ok: false, reason: '', days: [], rows: [], missing: [], duplicates: [], nullDays: [], untrusted: [],
    latest: null, required: null, foreignSum: null, trustSum: null,
  };
  const out = (status: InstStatus, reason: string, extra: Partial<InstWindowResult> = {}): InstWindowResult => ({ ...base, ...extra, status, ok: status === 'complete', reason });

  if (a.isEtf) return out('not_applicable', 'ETF 不適用');
  if (!a.calendar || !a.calendar.verified) return out('unverified_calendar', '交易日曆無法確認（未取得官方休市表），法人資料不評分');

  const market = (a.market ?? '').trim();
  const trusted = TRUSTED_INST_SOURCES[market];
  if (!market) return out('unverified_source', '市場別未知，無法確認法人資料口徑');
  if (!trusted) return out('unverified_source', `${market === 'TPEx' ? '上櫃' : market}股票不在 TWSE T86 涵蓋範圍，尚無可信的法人資料來源`);

  const required = requiredLatestInstDate(a.calendar, a.now);
  if (!required) return out('unverified_calendar', '交易日曆未涵蓋目前日期，無法判斷應到日期');

  const all = a.rows.filter((r) => dateOf(r));
  if (all.length === 0) return out('insufficient', `近${n}個交易日沒有法人資料`, { required });

  const latestRaw = all.reduce((m, r) => (dateOf(r) > m ? dateOf(r) : m), '');
  // 終點：資料最新日與今天取小，再對齊到交易日（資料若標在非交易日，不會被當成新的一天）
  const cap = latestRaw < taipeiDate(a.now) ? latestRaw : taipeiDate(a.now);
  const end = lastTradingDayOnOrBefore(a.calendar, cap);
  if (!end) return out('unverified_calendar', '交易日曆未涵蓋資料日期', { required });
  if (end < required) {
    return out('stale', `法人資料過期：最新 ${end}，應至少到 ${required}`, { latest: end, required });
  }
  const days = tradingDaysEndingAt(a.calendar, end, n);
  if (!days) return out('unverified_calendar', `交易日曆未涵蓋近${n}個交易日`, { latest: end, required });

  const daySet = new Set(days);
  const byDay = new Map<string, InstRow[]>();
  for (const r of all) {
    const d = dateOf(r);
    if (!daySet.has(d)) continue;
    byDay.set(d, [...(byDay.get(d) ?? []), r]);
  }
  const duplicates = days.filter((d) => (byDay.get(d)?.length ?? 0) > 1);
  const missing = days.filter((d) => !byDay.has(d));
  const nullDays: string[] = [];
  const untrusted: string[] = [];
  const good: InstRow[] = [];
  for (const d of days) {
    const list = byDay.get(d);
    if (!list || list.length !== 1) continue;
    const r = list[0];
    const src = (r as InstRow & { source?: string | null }).source ?? null;
    if (!src || !trusted.includes(src)) { untrusted.push(d); continue; }
    if (num(r.foreign_net) === null || num(r.trust_net) === null) { nullDays.push(d); continue; }
    good.push(r);
  }
  const sums = good.length
    ? { foreignSum: good.reduce((s, r) => s + num(r.foreign_net)!, 0), trustSum: good.reduce((s, r) => s + num(r.trust_net)!, 0) }
    : { foreignSum: null, trustSum: null };
  const extra = { days, rows: good, missing, duplicates, nullDays, untrusted, latest: end, required, ...sums };

  if (duplicates.length) return out('duplicate', `同一交易日有多筆法人資料（${duplicates.join('、')}），無法判斷何者正確`, extra);
  if (untrusted.length) return out('unverified_source', `${untrusted.length} 個交易日的法人資料來源未標記或不受信任`, extra);
  if (missing.length === 0 && nullDays.length === 0) return out('complete', `近${n}個交易日法人資料完整（${days[0]}～${end}）`, extra);
  const parts: string[] = [];
  if (missing.length) parts.push(`缺 ${missing.length} 日`);
  if (nullDays.length) parts.push(`${nullDays.length} 日外資或投信為空`);
  if (good.length === 0) return out('insufficient', `近${n}個交易日法人資料不足（${parts.join('、')}）`, extra);
  return out('partial', `近${n}個交易日僅 ${good.length} 日完整（${parts.join('、')}），僅供參考`, extra);
}

export const INST_STATUS_LABEL: Record<InstStatus, string> = {
  complete: '已確認',
  partial: '待核對',
  insufficient: '資料不足',
  stale: '資料過期',
  duplicate: '待核對',
  unverified_source: '來源待確認',
  unverified_calendar: '日曆待確認',
  not_applicable: '不適用',
};

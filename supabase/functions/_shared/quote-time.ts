/**
 * 報價時間解析（純函式，Deno 與 Node 測試共用）。
 * 原則：報價時間只能來自上游揭示的欄位；上游沒有或格式無效 → null，
 *       由呼叫端標示 timeSource='none'，絕不以「抓取時間」冒充即時行情時間。
 */

/** TWSE MIS：d=YYYYMMDD、t=HH:MM:SS（台北時間）；退而求其次用 tlong（epoch ms） */
export function twseQuoteTime(d?: unknown, t?: unknown, tlong?: unknown): string | null {
  if (typeof d === 'string' && /^\d{8}$/.test(d) && typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(t)) {
    const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t}+08:00`;
    const ms = Date.parse(iso);
    // 防止 2026-02-31 之類被 Date 自動進位：回推日期必須一致
    if (Number.isFinite(ms) && new Date(ms + 8 * 3600e3).toISOString().slice(0, 10) === iso.slice(0, 10)) return iso;
  }
  const n = Number(tlong);
  if (Number.isFinite(n) && n > 1e12) return new Date(n).toISOString();
  return null;
}

/** Yahoo chart meta.regularMarketTime：epoch 秒 */
export function yahooQuoteTime(sec?: unknown): string | null {
  const n = Number(sec);
  if (sec === null || sec === undefined || sec === '' || !Number.isFinite(n) || n < 1e9) return null;
  return new Date(n * 1000).toISOString();
}

export interface TimedQuoteFields {
  asOf: string | null; // 上游報價時間
  timeSource: 'exchange' | 'none';
  fetchedAt: string; // 抓取時間（只供顯示）
}

export const timeFields = (asOf: string | null, fetchedAt: string): TimedQuoteFields => ({
  asOf,
  timeSource: asOf ? 'exchange' : 'none',
  fetchedAt,
});

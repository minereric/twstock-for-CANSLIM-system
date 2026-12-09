/** 安全時間工具：任何超出 Date 範圍（±8.64e15 ms）、NaN、非數值的時間戳都視為缺值，不丟 RangeError */
export const MAX_DATE_MS = 8.64e15;
const TPE_OFFSET = 8 * 3600e3;

export function validMs(ms: unknown): ms is number {
  return typeof ms === 'number' && Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS - TPE_OFFSET;
}
/** ISO 字串 → ms；無效或超出範圍為 NaN */
export function parseMs(v: unknown): number {
  if (typeof v !== 'string' || !v) return NaN;
  const t = Date.parse(v);
  return validMs(t) ? t : NaN;
}
export function safeIso(ms: unknown): string | null {
  return validMs(ms) ? new Date(ms).toISOString() : null;
}
/** 台北日期 YYYY-MM-DD；無效為 null */
export function safeTaipeiDate(ms: unknown): string | null {
  return validMs(ms) ? new Date(ms + TPE_OFFSET).toISOString().slice(0, 10) : null;
}
/** 顯示用（台北時間）；無效回傳 '—' */
export function fmtTaipei(v: unknown, opts: Intl.DateTimeFormatOptions = { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }): string {
  const t = typeof v === 'number' ? v : parseMs(v);
  if (!validMs(t)) return '—';
  return new Date(t).toLocaleString('zh-TW', { ...opts, timeZone: 'Asia/Taipei' });
}

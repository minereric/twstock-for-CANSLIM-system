/**
 * 觀測台走勢圖資料（純函式）
 *  - 只用「交易日 K 收盤」：先清理（無效值、重複日期、逆序、未來日期、當日盤中未收盤的 K）
 *  - 均線／布林通道一律用完整歷史計算，再切出近 3 個月的顯示區間（避免視窗開頭因切片而失真）
 *  - 歷史不足的點為 null（不填 0、不外插），並回傳每條線的資料是否足夠
 *  - 不吃即時報價：呼叫端應傳入歷史日 K（Stock.dailyCandles），而非套用即時價後的 candleHistory
 */
import type { Candle } from '../types';
import { taipeiDate, taipeiMinutes } from './tradingCalendar';

export const SESSION_CLOSE_MINUTES = 13 * 60 + 35;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDay(s: string): boolean {
  if (!ISO.test(s)) return false;
  const dt = new Date(s + 'T00:00:00Z');
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0, 10) === s;
}

export interface CleanReport {
  candles: Candle[];
  invalid: number; // 日期或收盤價無效
  duplicates: number; // 重複日期（保留最後一筆出現者）
  reordered: boolean; // 原始資料不是依日期遞增
  future: number; // 晚於今天（台北）
  unconfirmedToday: boolean; // 今天尚未收盤的 K 已排除
}

export function cleanDailyCandles(input: Candle[] | null | undefined, now: number = Date.now()): CleanReport {
  const today = safeTaipeiDate(now);
  const beforeClose = taipeiMinutes(now) < SESSION_CLOSE_MINUTES;
  let invalid = 0, future = 0, reordered = false, unconfirmedToday = false;
  const byDate = new Map<string, Candle>();
  let duplicates = 0;
  let prev = '';
  for (const c of input ?? []) {
    if (!c || typeof c.time !== 'string' || !isCalendarDay(c.time) || !Number.isFinite(c.close) || !(c.close > 0)) { invalid++; continue; }
    if (prev && c.time < prev) reordered = true;
    prev = c.time;
    if (today && c.time > today) { future++; continue; }
    if (today && c.time === today && beforeClose) { unconfirmedToday = true; continue; }
    if (byDate.has(c.time)) duplicates++;
    byDate.set(c.time, c);
  }
  const candles = [...byDate.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  return { candles, invalid, duplicates, reordered, future, unconfirmedToday };
}

function safeTaipeiDate(ms: number): string | null {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15 - 8 * 3600e3) return null;
  return taipeiDate(ms);
}

/** 簡單移動平均；不足 n 筆的位置為 null */
export function sma(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** 布林通道（母體標準差）；不足 n 筆為 null */
export function bollinger(values: number[], n = 20, k = 2): { mid: (number | null)[]; upper: (number | null)[]; lower: (number | null)[] } {
  const mid = sma(values, n);
  const upper: (number | null)[] = new Array(values.length).fill(null);
  const lower: (number | null)[] = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    const m = mid[i] as number;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (values[j] - m) ** 2;
    const sd = Math.sqrt(v / n);
    upper[i] = m + k * sd;
    lower[i] = m - k * sd;
  }
  return { mid, upper, lower };
}

export const OVERLAYS = [
  { key: 'ma5', n: 5, label: '週線 MA5', short: '週/5日', color: '#b45309', dash: '2 3' },
  { key: 'ma20', n: 20, label: '月線 MA20', short: '月/20日', color: '#1d4ed8', dash: '' },
  { key: 'ma60', n: 60, label: '季線 MA60', short: '季/60日', color: '#7c3aed', dash: '6 3' },
  { key: 'ma240', n: 240, label: '年線 MA240', short: '年/240日', color: '#0f766e', dash: '10 4 2 4' },
] as const;
export type OverlayKey = (typeof OVERLAYS)[number]['key'] | 'bb';
export const BB_STYLE = { label: '布林通道 BB(20,2)', short: 'BB(20,2)', color: '#64748b', dash: '1 3', n: 20 };

export interface ChartPoint {
  time: string; // YYYY-MM-DD
  close: number;
  ma5: number | null; ma20: number | null; ma60: number | null; ma240: number | null;
  bbUpper: number | null; bbLower: number | null; bbMid: number | null;
}

export interface Coverage { key: OverlayKey; need: number; status: 'full' | 'partial' | 'none'; firstDate: string | null }

export interface ChartSeries {
  points: ChartPoint[]; // 顯示區間
  totalDays: number; // 清理後可用的交易日數
  windowStart: string | null;
  windowEnd: string | null;
  coverage: Record<OverlayKey, Coverage>;
  report: CleanReport;
}

/** YYYY-MM-DD 往前 m 個月（日不存在時取月底） */
export function minusMonths(iso: string, m: number): string {
  const [y, mo, d] = iso.split('-').map(Number);
  const total = y * 12 + (mo - 1) - m;
  const ny = Math.floor(total / 12), nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

const r = (x: number | null) => (x === null ? null : Math.round(x * 100) / 100);

export function buildChartSeries(candles: Candle[] | null | undefined, now: number = Date.now(), months = 3): ChartSeries {
  const report = cleanDailyCandles(candles, now);
  const cs = report.candles;
  const closes = cs.map((c) => c.close);
  const ma = Object.fromEntries(OVERLAYS.map((o) => [o.key, sma(closes, o.n)])) as Record<string, (number | null)[]>;
  const bb = bollinger(closes, 20, 2);
  const end = cs.length ? cs[cs.length - 1].time : null;
  const start = end ? minusMonths(end, months) : null;
  const from = start ? cs.findIndex((c) => c.time > start) : -1;
  const points: ChartPoint[] = from < 0 ? [] : cs.slice(from).map((c, k) => {
    const i = from + k;
    return {
      time: c.time, close: c.close,
      ma5: r(ma.ma5[i]), ma20: r(ma.ma20[i]), ma60: r(ma.ma60[i]), ma240: r(ma.ma240[i]),
      bbUpper: r(bb.upper[i]), bbLower: r(bb.lower[i]), bbMid: r(bb.mid[i]),
    };
  });
  const cov = (key: OverlayKey, need: number, pick: (p: ChartPoint) => number | null): Coverage => {
    const have = points.filter((p) => pick(p) !== null);
    return {
      key, need,
      status: points.length === 0 || have.length === 0 ? 'none' : have.length === points.length ? 'full' : 'partial',
      firstDate: have[0]?.time ?? null,
    };
  };
  const coverage = {
    ma5: cov('ma5', 5, (p) => p.ma5), ma20: cov('ma20', 20, (p) => p.ma20), ma60: cov('ma60', 60, (p) => p.ma60),
    ma240: cov('ma240', 240, (p) => p.ma240), bb: cov('bb', 20, (p) => p.bbUpper),
  } as Record<OverlayKey, Coverage>;
  return { points, totalDays: cs.length, windowStart: points[0]?.time ?? null, windowEnd: end, coverage, report };
}

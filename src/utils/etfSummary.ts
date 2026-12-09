/**
 * ETF 摘要欄（純函式）：把兩個不同概念分開
 *  1) 折／溢價：現價相對「官方預估淨值」。沒有淨值或現價就是資料不足（不顯示 0%）。
 *  2) 當前位階：現價相對「近 20 個交易日日 K 收盤平均（月線 MA20）」乘上主推估值法的區間倍數。
 *     只用歷史日 K（不含即時報價）；不足 20 個交易日就是資料不足（不以現價代替均線）。
 * 兩者都是公式結果，不是買賣建議。
 */
import type { Stock } from '../types';
import { cleanDailyCandles } from './chartSeries';
import { quoteFreshness, sessionOpen, MAX_INTRADAY_QUOTE_AGE_MS, MAX_FUTURE_SKEW_MS, type QuoteTimeFields } from './freshness';
import { parseMs, safeTaipeiDate } from './safeTime';

function navTimeInTaipei(value: string | null): number {
  if (!value) return NaN;
  const t = value.trim().replace(/^(\d{4})(\d{2})(\d{2})(?=[ T])/, '$1-$2-$3');
  return parseMs(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(t) ? t.replace(' ', 'T') + '+08:00' : t);
}

export type ValuationMethod = 'yield' | 'pb' | 'pe' | 'dev';
export const METHOD_LABEL: Record<ValuationMethod, string> = { yield: '殖利率估值法', pb: '淨值比估值法', pe: '本益比估值法', dev: '均線乖離估值法' };
/** 各估值法相對 MA20 的「偏低上限／偏高下限」倍數（沿用原有公式） */
export const METHOD_BAND: Record<ValuationMethod, { low: number; high: number }> = {
  yield: { low: 0.93, high: 1.12 },
  pb: { low: 0.94, high: 1.10 },
  pe: { low: 0.91, high: 1.11 },
  dev: { low: 0.95, high: 1.07 },
};
export const POSITION_WINDOW = 20;

export function starredMethodFor(category: string | undefined): ValuationMethod {
  if (category === '高股息') return 'yield';
  if (category === '市值型' || !category) return 'pb';
  if (category === '槓桿型' || category === '反向型') return 'dev';
  return 'pe';
}

export interface PremiumSummary {
  ok: boolean;
  value: number | null; // %
  word: '溢價' | '折價' | '平價' | null;
  nav: number | null;
  asOf: string | null; // 淨值揭示時間（官方欄位原文）
  reason: string | null;
}

export function premiumSummary(s: QuoteTimeFields & Pick<Stock, 'etfDetails'>, now = Date.now()): PremiumSummary {
  const d = s.etfDetails;
  const nav = d?.estimatedNav;
  const v = d?.discountPremium;
  if (!d || !(typeof nav === 'number' && nav > 0)) return { ok: false, value: null, word: null, nav: null, asOf: d?.navUpdateTime ?? null, reason: '無官方預估淨值' };
  const asOf = d.navUpdateTime ?? null;
  const fresh = quoteFreshness(s, now);
  if (!fresh.fresh) return { ok: false, value: null, word: null, nav, asOf, reason: fresh.reason };
  const navMs = navTimeInTaipei(asOf);
  const quoteMs = parseMs(s.quoteAsOf);
  if (!Number.isFinite(navMs) || navMs > now + MAX_FUTURE_SKEW_MS ||
      safeTaipeiDate(navMs) !== safeTaipeiDate(quoteMs) ||
      (sessionOpen(now) && Math.abs(quoteMs - navMs) > MAX_INTRADAY_QUOTE_AGE_MS)) {
    return { ok: false, value: null, word: null, nav, asOf, reason: '淨值與報價時間未對齊或待查' };
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, value: null, word: null, nav, asOf: d.navUpdateTime ?? null, reason: '折溢價缺值' };
  return { ok: true, value: v, word: v > 0 ? '溢價' : v < 0 ? '折價' : '平價', nav, asOf: d.navUpdateTime ?? null, reason: null };
}

export interface PositionSummary {
  ok: boolean;
  method: ValuationMethod;
  ma20: number | null;
  low: number | null; // 偏低上限
  high: number | null; // 偏高下限
  band: '偏低' | '區間內' | '偏高' | null;
  windowStart: string | null;
  windowEnd: string | null; // 截至（最後一根已收盤日 K）
  days: number; // 可用交易日數
  reason: string | null;
}

export function positionSummary(s: QuoteTimeFields & Pick<Stock, 'dailyCandles' | 'etfDetails'>, now: number = Date.now()): PositionSummary {
  const method = starredMethodFor(s.etfDetails?.category);
  const { candles } = cleanDailyCandles(s.dailyCandles, now);
  const base = { method, ma20: null, low: null, high: null, band: null, windowStart: null, windowEnd: candles.at(-1)?.time ?? null, days: candles.length } as const;
  if (candles.length < POSITION_WINDOW) {
    return { ...base, ok: false, reason: `日 K 不足 ${POSITION_WINDOW} 個交易日（目前 ${candles.length}）` };
  }
  const win = candles.slice(-POSITION_WINDOW);
  const ma20 = win.reduce((a, c) => a + c.close, 0) / POSITION_WINDOW;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const low = r1(ma20 * METHOD_BAND[method].low);
  const high = r1(ma20 * METHOD_BAND[method].high);
  const fresh = quoteFreshness(s, now);
  if (!fresh.fresh) {
    return { ...base, ok: false, ma20: Math.round(ma20 * 100) / 100, low, high, windowStart: win[0].time, reason: fresh.reason };
  }
  const band = s.price <= low ? '偏低' : s.price >= high ? '偏高' : '區間內';
  return { ok: true, method, ma20: Math.round(ma20 * 100) / 100, low, high, band, windowStart: win[0].time, windowEnd: win.at(-1)!.time, days: candles.length, reason: null };
}

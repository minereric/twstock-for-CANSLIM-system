/**
 * 報價新鮮度（純函式）：決定一檔股票能不能進「排名」與「正式警報」。
 * 原則：非即時（stale）、載入中、錯誤、沒有報價時間、或報價時間太舊 → 一律不進排名、不觸發警報，只展示並標示原因。
 */
import type { Stock } from '../types';
import { isMarketOpen } from './marketHours';
import { lastTradingDayOnOrBefore, taipeiDate, type TradingCalendar } from './tradingCalendar';

/** 盤中報價超過此時間未更新即視為過期 */
export const MAX_INTRADAY_QUOTE_AGE_MS = 5 * 60_000;
/** 無交易日曆時，收盤後報價可接受的最長時間（涵蓋週末） */
export const MAX_OFFHOURS_QUOTE_AGE_MS = 4 * 24 * 3600_000;

export interface Freshness {
  fresh: boolean;
  reason: string | null; // 不新鮮的原因（中文）；新鮮時為 null
}

export function quoteFreshness(
  s: Pick<Stock, 'price' | 'quoteStatus' | 'quoteAsOf'>,
  now: number = Date.now(),
  calendar?: TradingCalendar | null,
): Freshness {
  if (!(s.price > 0)) return { fresh: false, reason: '無報價' };
  if (s.quoteStatus === 'loading') return { fresh: false, reason: '報價載入中' };
  if (s.quoteStatus === 'error') return { fresh: false, reason: '報價來源皆失敗' };
  if (s.quoteStatus !== 'live') return { fresh: false, reason: '報價非即時（沿用前次或日K收盤）' };
  const t = s.quoteAsOf ? Date.parse(s.quoteAsOf) : NaN;
  if (!Number.isFinite(t)) return { fresh: false, reason: '報價缺少時間戳記' };
  const age = now - t;
  if (isMarketOpen(now)) {
    return age <= MAX_INTRADAY_QUOTE_AGE_MS ? { fresh: true, reason: null } : { fresh: false, reason: `盤中報價已 ${Math.round(age / 60000)} 分鐘未更新` };
  }
  // 收盤後：報價日期必須是最近一個交易日（有官方日曆時嚴格比對；沒有時以時間長度保守判斷）
  const quoteDay = taipeiDate(t);
  const lastDay = calendar?.verified ? lastTradingDayOnOrBefore(calendar, taipeiDate(now)) : null;
  if (lastDay) return quoteDay >= lastDay ? { fresh: true, reason: null } : { fresh: false, reason: `報價日期 ${quoteDay} 早於最近交易日 ${lastDay}` };
  return age <= MAX_OFFHOURS_QUOTE_AGE_MS ? { fresh: true, reason: null } : { fresh: false, reason: `報價時間 ${quoteDay} 已過久` };
}

/** 可進排名：報價新鮮且 CAN SLIM 覆蓋度足夠 */
export function rankable(fresh: Freshness, reliable: boolean): { ok: boolean; reason: string | null } {
  if (!fresh.fresh) return { ok: false, reason: fresh.reason };
  if (!reliable) return { ok: false, reason: 'CAN SLIM 有資料的項目不足' };
  return { ok: true, reason: null };
}

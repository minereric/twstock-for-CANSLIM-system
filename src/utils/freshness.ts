/**
 * 報價新鮮度（純函式）：決定一檔股票能不能進「排名」與「正式警報」。
 * 原則：非即時（stale）、載入中、錯誤、沒有上游報價時間、時間無效或在未來、尚無成交、或報價時間太舊
 *       → 一律不進排名、不觸發警報，只展示並標示原因。
 * 抓取時間（quoteFetchedAt）與報價時間（quoteAsOf）分開：只有上游揭示的報價時間能證明「即時」。
 */
import type { Stock } from '../types';
import { parseMs } from './safeTime';
import { isMarketOpen } from './marketHours';
import { isTradingDay, lastTradingDayOnOrBefore, taipeiDate, taipeiMinutes, type TradingCalendar } from './tradingCalendar';

/** 盤中報價超過此時間未更新即視為過期 */
export const MAX_INTRADAY_QUOTE_AGE_MS = 5 * 60_000;
/** 無交易日曆時，收盤後報價可接受的最長時間（涵蓋週末） */
export const MAX_OFFHOURS_QUOTE_AGE_MS = 4 * 24 * 3600_000;
/** 上游與本機時鐘的容許誤差；報價時間超前現在超過此值即視為異常（不是「更新」） */
export const MAX_FUTURE_SKEW_MS = 30_000;
const OPEN_MINUTES = 9 * 60;

export interface Freshness {
  fresh: boolean;
  reason: string | null; // 不新鮮的原因（中文）；新鮮時為 null
}

export type QuoteTimeFields = Pick<Stock, 'price' | 'quoteStatus' | 'quoteAsOf'> &
  Partial<Pick<Stock, 'quoteTimeSource' | 'quotePriceBasis'>>;

/** 依交易日曆判斷「現在是否為盤中」：平日 09:00–13:35，且官方日曆未標為休市 */
export function sessionOpen(now: number, calendar?: TradingCalendar | null): boolean {
  if (!isMarketOpen(now)) return false;
  if (calendar?.verified && isTradingDay(calendar, taipeiDate(now)) === false) return false;
  return true;
}

/** 收盤後應對齊的交易日：開盤前取「昨天以前」最近交易日；收盤後取「今天以前（含）」最近交易日 */
function referenceTradingDay(now: number, calendar: TradingCalendar): string | null {
  const today = taipeiDate(now);
  const anchor = taipeiMinutes(now) < OPEN_MINUTES ? taipeiDate(now - 24 * 3600e3) : today;
  return lastTradingDayOnOrBefore(calendar, anchor);
}

const parseIso = parseMs; // 無效或超出 Date 範圍 → NaN（視為缺值，不丟 RangeError）

export function quoteFreshness(s: QuoteTimeFields, now: number = Date.now(), calendar?: TradingCalendar | null): Freshness {
  if (!(s.price > 0)) return { fresh: false, reason: '無報價' };
  if (s.quoteStatus === 'loading') return { fresh: false, reason: '報價載入中' };
  if (s.quoteStatus === 'error') return { fresh: false, reason: '報價來源皆失敗' };
  if (s.quoteStatus !== 'live') return { fresh: false, reason: '報價非即時（沿用前次或日K收盤）' };
  if (s.quoteTimeSource !== 'exchange') return { fresh: false, reason: '上游未提供報價時間（不以抓取時間代替）' };
  const t = parseIso(s.quoteAsOf);
  if (!Number.isFinite(t)) return { fresh: false, reason: '報價時間缺漏或無效' };
  if (t - now > MAX_FUTURE_SKEW_MS) {
    return { fresh: false, reason: `報價時間超前現在 ${Math.max(1, Math.round((t - now) / 60000))} 分鐘（來源或時鐘異常）` };
  }
  if (s.quotePriceBasis === 'reference') return { fresh: false, reason: '今日尚無成交（價格為參考價）' };

  const quoteDay = taipeiDate(t);
  if (sessionOpen(now, calendar)) {
    if (quoteDay !== taipeiDate(now)) return { fresh: false, reason: `盤中但報價日期為 ${quoteDay}` };
    const age = now - t;
    return age <= MAX_INTRADAY_QUOTE_AGE_MS
      ? { fresh: true, reason: null }
      : { fresh: false, reason: `盤中報價已 ${Math.round(age / 60000)} 分鐘未更新` };
  }
  // 收盤後／休市：報價日期必須是最近一個已開盤的交易日（有官方日曆時嚴格比對；沒有時以時間長度保守判斷）
  const refDay = calendar?.verified ? referenceTradingDay(now, calendar) : null;
  if (refDay) {
    return quoteDay >= refDay ? { fresh: true, reason: null } : { fresh: false, reason: `報價日期 ${quoteDay} 早於最近交易日 ${refDay}` };
  }
  return now - t <= MAX_OFFHOURS_QUOTE_AGE_MS ? { fresh: true, reason: null } : { fresh: false, reason: `報價時間 ${quoteDay} 已過久` };
}

/** 可進排名：報價新鮮且 CAN SLIM 覆蓋度足夠 */
export function rankable(fresh: Freshness, reliable: boolean): { ok: boolean; reason: string | null } {
  if (!fresh.fresh) return { ok: false, reason: fresh.reason };
  if (!reliable) return { ok: false, reason: 'CAN SLIM 有資料的項目不足' };
  return { ok: true, reason: null };
}

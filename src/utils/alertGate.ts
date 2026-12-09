/**
 * 價格／指標警報的觸發閘門：只有前後兩筆都有報價、且新報價新鮮（即時、時間戳記夠新）時才比較。
 * 過期、沿用前次、無報價 → 不觸發正式警報（畫面上以「待核對」呈現原因）。
 */
import type { Stock } from '../types';
import { quoteFreshness } from './freshness';
import type { TradingCalendar } from './tradingCalendar';

export function shouldEvaluateAlerts(
  prev: Pick<Stock, 'price'>,
  next: Pick<Stock, 'price' | 'quoteStatus' | 'quoteAsOf'>,
  now: number = Date.now(),
  calendar?: TradingCalendar | null,
): { ok: boolean; reason: string | null } {
  if (!(prev.price > 0)) return { ok: false, reason: '前一筆沒有報價' };
  const f = quoteFreshness(next, now, calendar);
  return f.fresh ? { ok: true, reason: null } : { ok: false, reason: f.reason };
}

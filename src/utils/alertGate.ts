/**
 * 價格／指標警報的觸發閘門（純函式）。
 * 正式警報只比較「連續的兩筆合格樣本」：
 *   - 前一筆在「它被收到的當下」必須合格（即時、有上游報價時間、非未來、有成交、夠新）；
 *   - 新一筆在現在必須合格；
 *   - 上游報價時間嚴格向前（同刻重複、逆序都不比較），同一交易日，且間隔不超過盤中新鮮門檻。
 * 樣本是否「中間沒漏一輪」由 alertBaseline 的輪次追蹤負責。
 */
import type { Stock } from '../types';
import { MAX_INTRADAY_QUOTE_AGE_MS, quoteFreshness, type QuoteTimeFields } from './freshness';
import { taipeiDate, type TradingCalendar } from './tradingCalendar';

/** 兩筆樣本的上游時間最多相隔多久仍視為連續 */
export const MAX_SAMPLE_GAP_MS = MAX_INTRADAY_QUOTE_AGE_MS;

export type AlertSample = QuoteTimeFields & Partial<Pick<Stock, 'quoteReceivedAt'>>;

export function shouldEvaluateAlerts(
  prev: AlertSample,
  next: AlertSample,
  now: number = Date.now(),
  calendar?: TradingCalendar | null,
): { ok: boolean; reason: string | null } {
  if (!(prev.price > 0)) return { ok: false, reason: '前一筆沒有報價' };
  const prevAt = prev.quoteReceivedAt;
  if (typeof prevAt !== 'number' || !Number.isFinite(prevAt)) return { ok: false, reason: '前一筆缺少接收時間，無法確認當時是否合格' };
  const pf = quoteFreshness(prev, prevAt, calendar);
  if (!pf.fresh) return { ok: false, reason: `前一筆不合格：${pf.reason}` };
  const nf = quoteFreshness(next, now, calendar);
  if (!nf.fresh) return { ok: false, reason: nf.reason };

  const tp = Date.parse(prev.quoteAsOf as string);
  const tn = Date.parse(next.quoteAsOf as string);
  if (tn === tp) return { ok: false, reason: '同刻重複報價' };
  if (tn < tp) return { ok: false, reason: '報價時間逆序' };
  if (taipeiDate(tp) !== taipeiDate(tn)) return { ok: false, reason: '兩筆跨交易日' };
  if (tn - tp > MAX_SAMPLE_GAP_MS) return { ok: false, reason: `兩筆相隔 ${Math.round((tn - tp) / 60000)} 分鐘，中間缺資料` };
  return { ok: true, reason: null };
}

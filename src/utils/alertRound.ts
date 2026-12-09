/**
 * 一輪報價輪詢的純函式整合（React App 的 syncStockPrices 直接呼叫）：
 *   1) 套用本輪報價（本輪沒回的個股降為「非即時」，不保留 live）
 *   2) 以 alertBaseline 判斷每檔能否與上一個合格樣本比較
 *   3) 只有可比較的才跑警報規則
 * 斷線（response=null）→ 全部降為非即時並清除所有比較基準，恢復後需重建基準，不會拿斷線前的舊價直接比。
 */
import type { AlertRule, Stock } from '../types';
import type { LiveQuote, QuotesResponse } from '../services/marketClient';
import { applyQuote } from './stockUtils';
import type { AlertTracker } from './alertBaseline';
import { evaluateRule } from './alertRules';
import type { TradingCalendar } from './tradingCalendar';

export interface RoundTrigger { rule: AlertRule; prev: Stock; next: Stock }
export interface RoundResult {
  stocks: Stock[];
  triggered: RoundTrigger[];
  skipped: Record<string, string>; // 代號 → 本輪不比較的原因
}

/** 把本輪回應套到單一股票（App 的 setStocks 與警報判斷共用，確保兩邊看到同一筆樣本） */
export function applyRoundQuote(s: Stock, response: QuotesResponse | null, receivedAt: number): Stock {
  const q: LiveQuote | undefined = response?.quotes[s.id];
  if (q) return applyQuote(s, { ...q, receivedAt });
  return s.quoteStatus === 'live' ? { ...s, quoteStatus: 'stale' } : s;
}

export function processQuoteRound(args: {
  tracker: AlertTracker;
  stocks: Stock[];
  response: QuotesResponse | null; // null＝整輪斷線
  rules: AlertRule[];
  now: number;
  calendar?: TradingCalendar | null;
}): RoundResult {
  const { tracker, stocks, response, rules, now, calendar } = args;
  tracker.beginRound();
  const next = stocks.map((s) => applyRoundQuote(s, response, now));
  const skipped: Record<string, string> = {};
  const triggered: RoundTrigger[] = [];
  if (!response) {
    tracker.breakAll();
    next.forEach((s) => { skipped[s.id] = '報價來源斷線'; });
    return { stocks: next, triggered, skipped };
  }
  for (const ns of next) {
    const obs = tracker.observe(ns.id, response.quotes[ns.id] ? ns : undefined, now, calendar);
    if (obs.evaluate === false) { skipped[ns.id] = obs.reason; continue; }
    for (const rule of rules) {
      if (rule.stockId === ns.id && rule.isActive && evaluateRule(rule, obs.prev, ns)) triggered.push({ rule, prev: obs.prev, next: ns });
    }
  }
  return { stocks: next, triggered, skipped };
}

/**
 * 警報比較基準（每檔一筆「上一個合格樣本」）＋輪詢輪次追蹤。
 * 規則：
 *   - 單檔本輪沒回、或回來但不合格 → 清除該檔基準（下次重新建立，不跨缺口比較）
 *   - 整輪斷線 → 清除全部基準
 *   - 基準不是上一輪留下的（中間缺一輪）→ 只重建基準、不比較
 *   - 同刻同價的重複報價 → 視為延續（基準輪次往前推），不比較；同刻不同價 → 清除
 *   - 逆序 → 清除
 *   - 歷史日 K 重新載入等「指標基礎改變」→ 由呼叫端 reset 該檔
 */
import type { Stock } from '../types';
import { quoteFreshness } from './freshness';
import { shouldEvaluateAlerts } from './alertGate';
import type { TradingCalendar } from './tradingCalendar';

export type Observation = { evaluate: true; prev: Stock } | { evaluate: false; reason: string };

export function createAlertTracker() {
  let round = 0;
  const base = new Map<string, { sample: Stock; round: number }>();

  return {
    get round() { return round; },
    beginRound(): number { return ++round; },
    breakAll(): void { base.clear(); },
    reset(ids: string[]): void { ids.forEach((id) => base.delete(id)); },
    hasBaseline(id: string): boolean { return base.has(id); },

    observe(id: string, next: Stock | undefined, now: number, calendar?: TradingCalendar | null): Observation {
      const b = base.get(id);
      if (!next) { base.delete(id); return { evaluate: false, reason: '本輪未回報價' }; }
      const nf = quoteFreshness(next, now, calendar);
      if (!nf.fresh) { base.delete(id); return { evaluate: false, reason: nf.reason ?? '報價不合格' }; }
      if (!b || b.round !== round - 1) {
        base.set(id, { sample: next, round });
        return { evaluate: false, reason: b ? '樣本不連續，重建比較基準' : '建立比較基準' };
      }
      const tp = Date.parse(b.sample.quoteAsOf as string);
      const tn = Date.parse(next.quoteAsOf as string);
      if (tn === tp) {
        if (next.price === b.sample.price) { b.round = round; return { evaluate: false, reason: '同刻重複報價' }; }
        base.delete(id);
        return { evaluate: false, reason: '同刻報價不一致' };
      }
      if (tn < tp) { base.delete(id); return { evaluate: false, reason: '報價時間逆序' }; }
      const g = shouldEvaluateAlerts(b.sample, next, now, calendar);
      base.set(id, { sample: next, round });
      return g.ok ? { evaluate: true, prev: b.sample } : { evaluate: false, reason: g.reason ?? '不比較' };
    },
  };
}
export type AlertTracker = ReturnType<typeof createAlertTracker>;

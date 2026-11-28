import assert from 'node:assert/strict';
import { pickTradingWindow } from '../src/utils/tradingWindow';
import { computeCanSlim, MIN_INST_DAYS } from '../src/utils/canslim';
import { computeRisks } from '../src/utils/riskEngine';
import type { Candle } from '../src/types';

// 產生連續平日（略過週末）的日 K，終點為 2026-11-27（週五）
function tradingCandles(n: number, endIso = '2026-11-27'): Candle[] {
  const days: string[] = [];
  const d = new Date(`${endIso}T00:00:00Z`);
  while (days.length < n) {
    if (![0, 6].includes(d.getUTCDay())) days.unshift(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return days.map((t, i) => ({ time: t, open: 100 + i * 0.1, high: 101 + i * 0.1, low: 99 + i * 0.1, close: 100 + i * 0.1, volume: 1_000_000 }));
}
const inst = (date: string, f = 100_000, t = 50_000) => ({ stock_id: '2330', trade_date: date, foreign_net: f, trust_net: t, dealer_net: 0 });

// 1) 缺日偵測：最近 10 個交易日只有 7 日有資料
const candles = tradingCandles(130);
const last10 = candles.slice(-10).map((c) => c.time);
const rows = [0, 1, 2, 3, 5, 7, 9].map((k) => inst(last10[k]));
let w = pickTradingWindow(rows, (r) => r.trade_date, candles, 10);
assert.equal(w.rows.length, 7);
assert.equal(w.expected, 10);
assert.deepEqual(w.missing, [last10[4], last10[6], last10[8]]);
assert.equal(w.lag, 0);

// 2) 「最後 N 列」會涵蓋更早日期；交易日窗口不會：舊資料（20 日前）不得被算進來
const old = inst(candles[candles.length - 25].time);
w = pickTradingWindow([old, ...rows], (r) => r.trade_date, candles, 10);
assert.equal(w.rows.length, 7, '窗口外的舊資料必須排除');

// 3) 當日法人尚未公布：窗口以最新法人日為終點，並回報落後天數
const lagRows = candles.slice(-12, -2).map((c) => inst(c.time)); // 最新資料落後最後一根 K 兩個交易日
w = pickTradingWindow(lagRows, (r) => r.trade_date, candles, 10);
assert.equal(w.lag, 2);
assert.equal(w.rows.length, 10);
assert.equal(w.missing.length, 0);

// 4) 空資料
assert.deepEqual(pickTradingWindow([], (r: any) => r.trade_date, candles, 10).rows, []);

// 5) CAN SLIM I：法人天數不足 → null（資料不足），足夠 → 計分並在備註說明缺日
let r = computeCanSlim({ stockId: '2330', candles, inst: rows.slice(-(MIN_INST_DAYS - 1)) }); // 含最新日、但天數不足
assert.equal(r.i, null);
assert.match(r.notes.i!, /資料不足/);
r = computeCanSlim({ stockId: '2330', candles, inst: rows });
assert.notEqual(r.i, null);
assert.match(r.notes.i!, /缺 3 日/);

// 5b) 最新法人資料落後日 K 太多個交易日 → 視為過期、不計分
r = computeCanSlim({ stockId: '2330', candles, inst: candles.slice(-16, -6).map((c) => inst(c.time)) }); // 10 日齊全，但最新一筆落後 5 個交易日
assert.equal(r.i, null);
assert.match(r.notes.i!, /過期/);

// 6) 相同筆數、但日期散落在 20 日前 → 不得被當成「近 10 日」
const scattered = Array.from({ length: 8 }, (_, k) => inst(candles[candles.length - 40 + k].time));
r = computeCanSlim({ stockId: '2330', candles, inst: scattered });
assert.equal(r.i, null);
assert.match(r.notes.i!, /過期/);

// 7) reliable：個股至少 5 項、ETF 至少 3 項
const r1 = computeCanSlim({ stockId: '2330', candles });
assert.equal(r1.reliable, false, '只有 N、S 等少數項目有資料時不可視為可靠');
const rEtf = computeCanSlim({ stockId: '0050', candles, marketCandles: candles });
assert.equal(rEtf.reliable, true, 'ETF：N、S、L、M 四項即足夠');

// 8) 風險引擎 ⑥ 只看最近 5 個交易日
const risks = computeRisks({ stockId: '2330', candles, inst: [old, ...candles.slice(-5).map((c) => inst(c.time, -200_000, -50_000))] });
const bh = risks.find((a) => a.key === 'big_holder')!;
assert.match(bh.detail ?? '', /近5個交易日/);

console.log('trading-window.test.ts: 全部通過');

/**
 * 走勢圖（近 3 個月）均線／布林通道 與 超出 Date 範圍時間戳 回歸測試（合成資料）
 */
import assert from 'node:assert/strict';
import { bollinger, buildChartSeries, cleanDailyCandles, minusMonths, sma } from '../src/utils/chartSeries';
import { applyQuote, makeSkeletonStock } from '../src/utils/stockUtils';
import { quoteFreshness } from '../src/utils/freshness';
import { fmtTaipei, parseMs, safeIso, safeTaipeiDate } from '../src/utils/safeTime';
import { normalizeLiveQuote } from '../src/services/marketClient';
import { safeIsoFromMs, twseQuoteTime, yahooQuoteTime } from '../supabase/functions/_shared/quote-time';
import { parseYahooChart } from '../supabase/functions/_shared/history';
import { premiumSummary, positionSummary } from '../src/utils/etfSummary';
import type { Candle } from '../src/types';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log('  ✓', name); };
const TPE = (s: string) => Date.parse(`${s}+08:00`);
const AFTER_CLOSE = TPE('2026-11-27T15:00:00'); // 週五收盤後

/** 由 end 往回產生 count 個平日（合成交易日） */
function weekdays(end: string, count: number): string[] {
  const out: string[] = [];
  let d = new Date(`${end}T00:00:00Z`);
  while (out.length < count) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) out.unshift(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() - 86400e3);
  }
  return out;
}
const mk = (dates: string[], f: (i: number) => number = (i) => 100 + i): Candle[] =>
  dates.map((time, i) => ({ time, open: f(i), high: f(i) + 1, low: f(i) - 1, close: f(i), volume: 1000 }));

console.log('A. 指標計算');
t('SMA：不足 n 筆為 null，之後為平均', () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5, 6], 5), [null, null, null, null, 3, 4]);
});
t('BB(20,2)：常數收盤 → 上下軌等於中軌；不足 20 筆為 null', () => {
  const b = bollinger(new Array(25).fill(50), 20, 2);
  assert.equal(b.upper[18], null);
  assert.equal(b.upper[19], 50);
  assert.equal(b.lower[24], 50);
});
t('BB(20,2)：用母體標準差', () => {
  const v = Array.from({ length: 20 }, (_, i) => (i % 2 ? 12 : 8)); // 平均 10、母體標準差 2
  const b = bollinger(v, 20, 2);
  assert.equal(b.upper[19], 14);
  assert.equal(b.lower[19], 6);
});
t('往前 3 個月：月底對齊', () => {
  assert.equal(minusMonths('2026-05-31', 3), '2026-02-28');
  assert.equal(minusMonths('2026-02-15', 3), '2025-11-15');
});

console.log('B. 滿 240 與不足');
t('330 個交易日：近 3 個月視窗內 MA240／MA60／MA20／MA5／BB 全段可算', () => {
  const s = buildChartSeries(mk(weekdays('2026-11-27', 330)), AFTER_CLOSE);
  assert.ok(s.points.length >= 60 && s.points.length <= 67, `視窗點數 ${s.points.length}`);
  for (const k of ['ma5', 'ma20', 'ma60', 'ma240', 'bb'] as const) assert.equal(s.coverage[k].status, 'full', k);
  // 先用完整歷史計算：視窗第一點的 MA240 = 前 240 筆收盤平均（不是只用視窗內資料）
  const first = s.points[0];
  const all = mk(weekdays('2026-11-27', 330));
  const idx = all.findIndex((c) => c.time === first.time);
  const expect = all.slice(idx - 239, idx + 1).reduce((a, c) => a + c.close, 0) / 240;
  assert.equal(first.ma240, Math.round(expect * 100) / 100);
});
t('剛好 240 個交易日：年線只有最後一天（部分），其他線完整', () => {
  const s = buildChartSeries(mk(weekdays('2026-11-27', 240)), AFTER_CLOSE);
  assert.equal(s.coverage.ma240.status, 'partial');
  assert.equal(s.coverage.ma240.firstDate, '2026-11-27');
  assert.equal(s.points.filter((p) => p.ma240 !== null).length, 1);
  assert.equal(s.coverage.ma60.status, 'full');
});
t('239 個交易日：年線資料不足（none），不填 0', () => {
  const s = buildChartSeries(mk(weekdays('2026-11-27', 239)), AFTER_CLOSE);
  assert.equal(s.coverage.ma240.status, 'none');
  assert.ok(s.points.every((p) => p.ma240 === null));
});
t('只有 15 個交易日：BB 與 MA20 皆不足、MA5 部分', () => {
  const s = buildChartSeries(mk(weekdays('2026-11-27', 15)), AFTER_CLOSE);
  assert.equal(s.coverage.bb.status, 'none');
  assert.equal(s.coverage.ma20.status, 'none');
  assert.equal(s.coverage.ma5.status, 'partial');
});
t('沒有日 K：空點、不丟錯', () => {
  const s = buildChartSeries(undefined, AFTER_CLOSE);
  assert.equal(s.points.length, 0);
  assert.equal(s.coverage.ma20.status, 'none');
});

console.log('C. 資料清理');
t('重複日期合併、逆序重排、無效值與未來日期略過', () => {
  const base = mk(weekdays('2026-11-27', 30));
  const messy = [...base.slice(10), ...base.slice(0, 10), { ...base[5], close: 999 },
    { time: '2026-11-xx', open: 1, high: 1, low: 1, close: 1, volume: 0 }, { ...base[3], time: '2026-11-04', close: 0 },
    { ...base[0], time: '2026-12-01', close: 50 }];
  const r = cleanDailyCandles(messy, AFTER_CLOSE);
  assert.equal(r.candles.length, 30);
  assert.equal(r.duplicates, 1);
  assert.equal(r.reordered, true);
  assert.equal(r.invalid, 2);
  assert.equal(r.future, 1);
  assert.ok(r.candles.every((c, i) => i === 0 || c.time > r.candles[i - 1].time));
  assert.equal(r.candles.find((c) => c.time === base[5].time)!.close, 999, '重複日期以後出現者為準');
});
t('盤中：今天的 K 未收盤 → 排除；收盤後 → 納入', () => {
  const c = mk(weekdays('2026-11-27', 30));
  assert.equal(cleanDailyCandles(c, TPE('2026-11-27T11:00:00')).candles.at(-1)!.time, '2026-11-26');
  assert.equal(cleanDailyCandles(c, TPE('2026-11-27T11:00:00')).unconfirmedToday, true);
  assert.equal(cleanDailyCandles(c, AFTER_CLOSE).candles.at(-1)!.time, '2026-11-27');
});
t('即時參考價不灌進走勢：applyQuote 只改 candleHistory，dailyCandles 不變', () => {
  const daily = mk(weekdays('2026-11-26', 30));
  const s0 = { ...makeSkeletonStock({ id: 'D1', name: '樣本' }), dailyCandles: daily, candleHistory: daily };
  const s1 = applyQuote(s0, { price: 500, changePercent: 1, prevClose: 129, volume: 1, isLive: true, asOf: '2026-11-27T10:00:00+08:00', timeSource: 'exchange', priceBasis: 'reference' });
  assert.equal(s1.candleHistory.length, 31);
  assert.equal(s1.dailyCandles, daily);
  assert.ok(buildChartSeries(s1.dailyCandles, TPE('2026-11-27T11:00:00')).points.every((p) => p.close !== 500));
});

console.log('D. 超出 Date 範圍的時間戳（RangeError）→ 視為缺值');
t('safeTime', () => {
  assert.equal(safeIso(1e20), null);
  assert.equal(safeIso(NaN), null);
  assert.equal(safeTaipeiDate(8.64e15), null, '+8 小時會溢位');
  assert.ok(Number.isNaN(parseMs('+275760-09-13T00:00:00.000Z')));
  assert.equal(fmtTaipei('+275760-09-13T00:00:00.000Z'), '—');
  assert.equal(fmtTaipei(1e20), '—');
});
t('market-data：tlong／regularMarketTime 超出範圍 → null', () => {
  assert.equal(twseQuoteTime(undefined, undefined, '1e20'), null);
  assert.equal(yahooQuoteTime(1e17), null);
  assert.equal(safeIsoFromMs(Infinity), null);
});
t('parseYahooChart：超出範圍或非數值的時間戳跳過，不丟 RangeError', () => {
  const sec = TPE('2026-11-27T09:00:00') / 1000;
  const out = parseYahooChart({ chart: { result: [{ timestamp: [1e17, NaN, 'x', sec], indicators: { quote: [{ open: [1, 1, 1, 10], high: [1, 1, 1, 11], low: [1, 1, 1, 9], close: [1, 1, 1, 10.5], volume: [1, 1, 1, 100] }] } }] } });
  assert.equal(out.length, 1);
  assert.equal(out[0].time, '2026-11-27');
});
t('前端：極端 asOf 不丟錯，視為缺少報價時間', () => {
  const q = normalizeLiveQuote({ price: 10, isLive: true, asOf: '+275760-09-13T00:00:00.000Z', timeSource: 'exchange' })!;
  assert.equal(q.timeSource, 'none');
  const s = applyQuote({ ...makeSkeletonStock({ id: 'D1', name: '樣本' }), candleHistory: mk(['2026-11-26']) },
    { price: 10, changePercent: 0, prevClose: 10, volume: 0, isLive: true, asOf: '+275760-09-13T00:00:00.000Z', timeSource: 'exchange' });
  assert.equal(s.quoteTimeSource, 'none');
  assert.equal(quoteFreshness({ price: 10, quoteStatus: 'live', quoteAsOf: '+275760-09-13T00:00:00.000Z', quoteTimeSource: 'exchange' }, TPE('2026-11-27T11:00:00')).fresh, false);
  assert.doesNotThrow(() => cleanDailyCandles(mk(['2026-11-26']), Infinity));
  assert.doesNotThrow(() => cleanDailyCandles(mk(['2026-11-26']), 1e20));
});


t('日 K 日期必須存在：排除 11/31、平年 2/29 及 2/30，閏年 2/29 可用', () => {
  const r = cleanDailyCandles(mk(['2026-11-31', '2025-02-29', '2024-02-30', '2024-02-29']), TPE('2026-12-09T11:00:00'));
  assert.deepEqual(r.candles.map(c => c.time), ['2024-02-29']);
  assert.equal(r.invalid, 3);
});

t('ETF 合格報價始可顯示位階；斷線或舊行情不得續顯當前位階及折溢價', () => {
  const now = TPE('2026-12-09T11:00:00');
  const nav = { ...makeSkeletonStock({ id: '0050', name: 'ETF' }).etfDetails!, estimatedNav: 99, discountPremium: 1.01, navUpdateTime: '2026-12-09 10:59:40' };
  const live = { price: 100, quoteStatus: 'live' as const, quoteAsOf: '2026-12-09T10:59:50+08:00', quoteTimeSource: 'exchange' as const,
    quotePriceBasis: 'trade' as const, dailyCandles: mk(weekdays('2026-12-08', 20), () => 100), etfDetails: nav };
  assert.equal(positionSummary(live, now).band, '區間內');
  assert.equal(premiumSummary(live, now).word, '溢價');
  for (const bad of [{ ...live, quoteStatus: 'stale' as const }, { ...live, quoteStatus: 'error' as const }, { ...live, quoteAsOf: '2026-12-08T13:30:00+08:00' }]) {
    assert.equal(positionSummary(bad, now).ok, false);
    assert.equal(positionSummary(bad, now).band, null);
    assert.equal(premiumSummary(bad, now).ok, false);
  }
  for (const navUpdateTime of ['2026-12-08 13:30:00', '2026-12-09 13:30:00', '2026-12-09 09:30:00', undefined]) {
    assert.equal(premiumSummary({ ...live, etfDetails: { ...nav, navUpdateTime } }, now).ok, false);
  }
});

console.log(`chart-series.test.ts: 全部通過（${n}）`);

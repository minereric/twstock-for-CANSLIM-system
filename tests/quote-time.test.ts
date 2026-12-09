/**
 * 報價時間、新鮮度與警報基準回歸測試（全部合成資料，不連網、不碰正式庫）
 *  A. quoteFreshness：未來時間、缺少／無效上游時間、參考價、盤中／盤後／開盤前／休市邊界
 *  B. market-data：上游時間解析；舊版回應（無 timeSource、asOf 可能是抓取時間）一律降級
 *  C. shouldEvaluateAlerts：兩筆皆合格、時間嚴格向前、同一交易日、間隔不過長
 *  D. React 輪詢整合（processQuoteRound + alertBaseline）：單股漏回、斷線恢復、重複／逆序同刻報價、
 *     舊樣本過期、日 K 重載；正常連續兩筆仍會觸發
 */
import assert from 'node:assert/strict';
import { quoteFreshness, MAX_FUTURE_SKEW_MS } from '../src/utils/freshness';
import { shouldEvaluateAlerts } from '../src/utils/alertGate';
import { createAlertTracker } from '../src/utils/alertBaseline';
import { processQuoteRound } from '../src/utils/alertRound';
import { createMarketClient, normalizeLiveQuote, type QuotesResponse } from '../src/services/marketClient';
import { applyQuote, makeSkeletonStock } from '../src/utils/stockUtils';
import { twseQuoteTime, yahooQuoteTime } from '../supabase/functions/_shared/quote-time';
import type { AlertRule, Stock } from '../src/types';
import type { TradingCalendar } from '../src/utils/tradingCalendar';

const TPE = (s: string) => Date.parse(`${s}+08:00`);
const iso = (ms: number) => new Date(ms).toISOString();
const NOW = TPE('2026-11-27T11:00:00'); // 2026-11-27 週五盤中

// 合成交易日曆：2026-11-25（週三）設為休市，用來測「休市平日」與「開盤前對齊前一交易日」
const CAL: TradingCalendar = { holidays: new Set(['2026-11-25']), from: '2026-01-01', to: '2026-12-31', source: '合成日曆（測試）', verified: true };

let n = 0;
const t = (name: string, fn: () => void | Promise<void>) => { const r = fn(); n++; console.log('  ✓', name); return r; };

type QF = Parameters<typeof quoteFreshness>[0] & Partial<Stock>;
const live = (at: number | undefined, extra: Partial<Stock> = {}): QF => ({
  price: 100, quoteStatus: 'live', quoteAsOf: at === undefined ? undefined : iso(at), quoteTimeSource: 'exchange', quotePriceBasis: 'trade', quoteReceivedAt: at, ...extra,
});

console.log('A. quoteFreshness');
t('【重現】盤中超前 10 分鐘的時間戳 → 非新鮮', () => {
  const f = quoteFreshness(live(NOW + 10 * 60_000), NOW, CAL);
  assert.equal(f.fresh, false);
  assert.match(f.reason!, /超前/);
});
t('時鐘誤差容許內（+20 秒）→ 新鮮；剛好超過容許 → 非新鮮', () => {
  assert.equal(quoteFreshness(live(NOW + 20_000), NOW, CAL).fresh, true);
  assert.equal(quoteFreshness(live(NOW + MAX_FUTURE_SKEW_MS + 1000), NOW, CAL).fresh, false);
});
t('盤中邊界：剛好 5 分鐘 → 新鮮；5 分 1 秒 → 過期', () => {
  assert.equal(quoteFreshness(live(NOW - 5 * 60_000), NOW, CAL).fresh, true);
  assert.equal(quoteFreshness(live(NOW - 5 * 60_000 - 1000), NOW, CAL).fresh, false);
});
t('缺少／無效上游時間 → 非新鮮', () => {
  assert.equal(quoteFreshness(live(undefined), NOW, CAL).fresh, false);
  assert.equal(quoteFreshness({ ...live(NOW), quoteAsOf: 'not-a-time' }, NOW, CAL).fresh, false);
  assert.equal(quoteFreshness({ ...live(NOW), quoteAsOf: '' }, NOW, CAL).fresh, false);
});
t('時間來源不是上游（抓取時間代替）→ 非新鮮，即使時間看起來剛好', () => {
  assert.equal(quoteFreshness(live(NOW - 1000, { quoteTimeSource: 'none' }), NOW, CAL).fresh, false);
  const { quoteTimeSource, ...legacy } = live(NOW - 1000);
  assert.equal(quoteFreshness(legacy as QF, NOW, CAL).fresh, false, '舊格式沒有時間來源欄位');
});
t('今日尚無成交（參考價）→ 非新鮮', () => {
  assert.equal(quoteFreshness(live(NOW - 1000, { quotePriceBasis: 'reference' }), NOW, CAL).fresh, false);
});
t('盤中但報價是昨天收盤 → 非新鮮', () => {
  assert.equal(quoteFreshness(live(TPE('2026-11-26T13:30:00')), NOW, CAL).fresh, false);
});
t('盤後 14:00：今天 13:30 收盤價 → 新鮮；昨天 → 過期；未來 14:20 → 非新鮮', () => {
  const at = TPE('2026-11-27T14:00:00');
  assert.equal(quoteFreshness(live(TPE('2026-11-27T13:30:00')), at, CAL).fresh, true);
  assert.equal(quoteFreshness(live(TPE('2026-11-26T13:30:00')), at, CAL).fresh, false);
  assert.equal(quoteFreshness(live(TPE('2026-11-27T14:20:00')), at, CAL).fresh, false);
});
t('盤中收盤緩衝 13:35 仍算盤中；13:36 起算盤後', () => {
  assert.equal(quoteFreshness(live(TPE('2026-11-27T13:30:00')), TPE('2026-11-27T13:35:30'), CAL).fresh, false, '13:35:30 仍在盤中緩衝、已逾 5 分鐘');
  assert.equal(quoteFreshness(live(TPE('2026-11-27T13:30:00')), TPE('2026-11-27T13:36:00'), CAL).fresh, true);
});
t('開盤前 08:30：前一交易日收盤 → 新鮮；更早 → 過期', () => {
  const at = TPE('2026-11-27T08:30:00');
  assert.equal(quoteFreshness(live(TPE('2026-11-26T13:30:00')), at, CAL).fresh, true);
  assert.equal(quoteFreshness(live(TPE('2026-11-24T13:30:00')), at, CAL).fresh, false);
  // 週四 11/26 開盤前：前一交易日是 11/24（11/25 休市）
  assert.equal(quoteFreshness(live(TPE('2026-11-24T13:30:00')), TPE('2026-11-26T08:30:00'), CAL).fresh, true);
});
t('週一開盤前：上週五收盤 → 新鮮', () => {
  assert.equal(quoteFreshness(live(TPE('2026-11-27T13:30:00')), TPE('2026-11-30T08:30:00'), CAL).fresh, true);
});
t('官方休市的平日 11:00：視為非盤中，前一交易日收盤 → 新鮮；無日曆則依盤中規則 → 過期', () => {
  const at = TPE('2026-11-25T11:00:00');
  assert.equal(quoteFreshness(live(TPE('2026-11-24T13:30:00')), at, CAL).fresh, true);
  assert.equal(quoteFreshness(live(TPE('2026-11-24T13:30:00')), at, null).fresh, false);
});

console.log('B. market-data 報價時間');
t('TWSE d/t → 台北時間；缺漏、無效日期或時間 → null；tlong 備援', () => {
  assert.equal(twseQuoteTime('20261127', '10:59:55'), '2026-11-27T10:59:55+08:00');
  assert.equal(twseQuoteTime(undefined, '10:59:55'), null);
  assert.equal(twseQuoteTime('20261127', undefined), null);
  assert.equal(twseQuoteTime('20260231', '10:00:00'), null);
  assert.equal(twseQuoteTime('20261127', '25:00:00'), null);
  assert.equal(twseQuoteTime('-', '-'), null);
  assert.equal(twseQuoteTime('', '', String(NOW)), iso(NOW));
});
t('Yahoo regularMarketTime 缺漏或無效 → null', () => {
  assert.equal(yahooQuoteTime(undefined), null);
  assert.equal(yahooQuoteTime(null), null);
  assert.equal(yahooQuoteTime('x'), null);
  assert.equal(yahooQuoteTime(NOW / 1000), iso(NOW));
});
t('前端正規化：舊版回應（沒有 timeSource，asOf 是抓取時間）→ asOf=null、timeSource=none', () => {
  const fetchedAt = iso(NOW);
  const legacy = normalizeLiveQuote({ symbol: 'D1', price: 100, isLive: true, source: 'TWSE', asOf: fetchedAt }, fetchedAt)!;
  assert.equal(legacy.asOf, null);
  assert.equal(legacy.timeSource, 'none');
  assert.equal(legacy.fetchedAt, fetchedAt, '抓取時間另存，不混入報價時間');
  const bad = normalizeLiveQuote({ price: 100, isLive: true, asOf: 'nope', timeSource: 'exchange' })!;
  assert.equal(bad.timeSource, 'none');
  const ok = normalizeLiveQuote({ price: 100, isLive: true, asOf: iso(NOW - 5000), timeSource: 'exchange', priceBasis: 'reference' })!;
  assert.equal(ok.timeSource, 'exchange');
  assert.equal(ok.priceBasis, 'reference');
  assert.equal(normalizeLiveQuote({ price: 0 }), null);
});
await t('marketClient 實際路徑：舊版函式回應 → 套用後不新鮮、不改動日 K', async () => {
  const fetchedAt = iso(NOW);
  const client = createMarketClient({
    baseUrl: 'https://example.invalid',
    fetcher: async () => new Response(JSON.stringify({
      success: true, source: 'TWSE', liveCount: 1, totalCount: 1, fetchedAt, indices: {},
      quotes: { D1: { symbol: 'D1', price: 101, change: 1, changePercent: 1, prevClose: 100, volume: 1, isLive: true, source: 'TWSE', asOf: fetchedAt } },
    })),
  });
  const r = await client.fetchQuotes(['D1']);
  const candles = [{ time: '2026-11-26', open: 99, high: 100, low: 98, close: 100, volume: 1 }];
  const s = applyQuote({ ...makeSkeletonStock({ id: 'D1', name: '樣本' }), candleHistory: candles }, { ...r.quotes.D1, receivedAt: NOW });
  assert.equal(s.quoteTimeSource, 'none');
  assert.equal(s.quoteAsOf, undefined);
  assert.equal(s.quoteFetchedAt, fetchedAt);
  assert.equal(quoteFreshness(s, NOW, CAL).fresh, false);
  assert.equal(s.candleHistory.length, 1, '沒有上游時間就不新增日 K');
});

console.log('C. shouldEvaluateAlerts');
const prevOk = live(NOW - 12_000, { price: 99, quoteReceivedAt: NOW - 10_000 });
const nextOk = live(NOW - 2_000, { price: 101, quoteReceivedAt: NOW });
t('【重現】前一筆 stale、前一天、有價格；新一筆新鮮 → 不比較', () => {
  const prev = live(TPE('2026-11-26T13:30:00'), { price: 98, quoteStatus: 'stale' });
  const g = shouldEvaluateAlerts(prev, nextOk, NOW, CAL);
  assert.equal(g.ok, false);
  assert.match(g.reason!, /前一筆不合格/);
});
t('正常連續兩筆 → 可比較', () => {
  assert.deepEqual(shouldEvaluateAlerts(prevOk, nextOk, NOW, CAL), { ok: true, reason: null });
});
t('前一筆當時合格但在前一天 → 跨交易日不比較', () => {
  const prev = live(TPE('2026-11-26T13:30:00'), { price: 98, quoteReceivedAt: TPE('2026-11-26T13:30:05') });
  assert.equal(shouldEvaluateAlerts(prev, nextOk, NOW, CAL).ok, false);
});
t('同刻重複、逆序、相隔過久、缺接收時間、前一筆無上游時間 → 不比較', () => {
  assert.match(shouldEvaluateAlerts({ ...prevOk, quoteAsOf: nextOk.quoteAsOf }, nextOk, NOW, CAL).reason!, /同刻/);
  assert.match(shouldEvaluateAlerts({ ...prevOk, quoteAsOf: iso(NOW - 1000) }, nextOk, NOW, CAL).reason!, /逆序/);
  assert.equal(shouldEvaluateAlerts(live(NOW - 6.5 * 60_000, { price: 99, quoteReceivedAt: NOW - 6 * 60_000 }), nextOk, NOW, CAL).ok, false);
  assert.equal(shouldEvaluateAlerts({ ...prevOk, quoteReceivedAt: undefined }, nextOk, NOW, CAL).ok, false);
  assert.equal(shouldEvaluateAlerts({ ...prevOk, quoteTimeSource: 'none' }, nextOk, NOW, CAL).ok, false);
});
t('新一筆超前 10 分鐘 → 不比較', () => {
  assert.equal(shouldEvaluateAlerts(prevOk, live(NOW + 10 * 60_000, { price: 101 }), NOW, CAL).ok, false);
});

console.log('D. 輪詢整合（processQuoteRound）');
const RULE: AlertRule = { id: 'r1', stockId: 'D1', stockName: '樣本', indicator: 'price', condition: 'gt', value: 100, isActive: true, createdAt: '' };
const base = (): Stock[] => [makeSkeletonStock({ id: 'D1', name: '樣本' }), makeSkeletonStock({ id: 'D2', name: '樣本二' })];
type Tick = Record<string, { price: number; asOfDelta?: number; asOf?: number; timeSource?: 'exchange' | 'none' } | undefined> | null;

/** 依序跑多輪（每輪 10 秒），回傳每輪觸發次數 */
function run(ticks: Tick[], opts: { start?: Stock[]; between?: (k: number, tr: ReturnType<typeof createAlertTracker>) => void } = {}) {
  const tracker = createAlertTracker();
  let stocks = opts.start ?? base();
  const fired: number[] = [];
  ticks.forEach((tick, k) => {
    const now = NOW + k * 10_000;
    opts.between?.(k, tracker);
    let response: QuotesResponse | null = null;
    if (tick) {
      const quotes: QuotesResponse['quotes'] = {};
      for (const [id, v] of Object.entries(tick)) {
        if (!v) continue;
        const at = v.asOf ?? now - 2000 + (v.asOfDelta ?? 0);
        quotes[id] = { symbol: id, price: v.price, change: 0, changePercent: 0, prevClose: 100, volume: 1, isLive: true, source: '合成',
          asOf: v.timeSource === 'none' ? null : iso(at), timeSource: v.timeSource ?? 'exchange', priceBasis: 'trade', fetchedAt: iso(now) };
      }
      response = { quotes, indices: {}, source: '合成', liveCount: Object.keys(quotes).length, totalCount: 2, fetchedAt: iso(now) };
    }
    const r = processQuoteRound({ tracker, stocks, response, rules: [RULE], now, calendar: CAL });
    stocks = r.stocks;
    fired.push(r.triggered.length);
  });
  return { fired, stocks };
}
const P = (price: number, more: object = {}) => ({ D1: { price, ...more }, D2: { price: 50 } });

t('正常：99 → 101 連續兩筆新鮮 → 觸發一次', () => {
  assert.deepEqual(run([P(99), P(101)]).fired, [0, 1]);
});
t('正常：之後持續在 100 之上不重複觸發；回落再突破會再觸發', () => {
  assert.deepEqual(run([P(99), P(101), P(102), P(99), P(101)]).fired, [0, 1, 0, 0, 1]);
});
t('【單股漏回】99 → (D1 未回) → 101 → 不觸發；且漏回時狀態降為非即時', () => {
  const r = run([P(99), { D1: undefined, D2: { price: 50 } }, P(101)]);
  assert.deepEqual(r.fired, [0, 0, 0]);
  const r2 = run([P(99), { D2: { price: 50 } }]);
  assert.equal(r2.stocks.find((s) => s.id === 'D1')!.quoteStatus, 'stale');
});
t('【斷線恢復】99 → 斷線 → 101 → 不觸發；恢復後 99 → 101 正常觸發', () => {
  assert.deepEqual(run([P(99), null, P(101)]).fired, [0, 0, 0]);
  assert.deepEqual(run([P(99), null, P(99), P(101)]).fired, [0, 0, 0, 1]);
});
t('【同刻不同價】99@t → 101@t → 不觸發', () => {
  const at = NOW - 2000;
  assert.deepEqual(run([P(99, { asOf: at }), P(101, { asOf: at })]).fired, [0, 0]);
});
t('【同刻同價重複】視為延續：99@t → 99@t → 101@t+20s → 觸發', () => {
  const at = NOW - 2000;
  assert.deepEqual(run([P(99, { asOf: at }), P(99, { asOf: at }), P(101, { asOf: at + 20_000 })]).fired, [0, 0, 1]);
});
t('【逆序】99@t → 101@t−10s → 不觸發；下一筆只重建基準、不觸發', () => {
  const at = NOW;
  assert.deepEqual(run([P(99, { asOf: at }), P(101, { asOf: at - 10_000 }), P(102, { asOf: at + 20_000 })]).fired, [0, 0, 0]);
});
t('【舊樣本過期】起始為前一天的 stale 價 98 → 第一筆新鮮 101 不觸發', () => {
  const start = base().map((s) => s.id === 'D1'
    ? { ...s, price: 98, quoteStatus: 'stale' as const, quoteAsOf: iso(TPE('2026-11-26T13:30:00')), quoteTimeSource: 'exchange' as const }
    : s);
  assert.deepEqual(run([P(101)], { start }).fired, [0]);
});
t('【未來時間戳】99 → 101（超前 10 分鐘）→ 不觸發', () => {
  assert.deepEqual(run([P(99), P(101, { asOfDelta: 10 * 60_000 })]).fired, [0, 0]);
});
t('【無上游時間】兩筆都沒有交易所時間 → 不觸發', () => {
  assert.deepEqual(run([P(99, { timeSource: 'none' }), P(101, { timeSource: 'none' })]).fired, [0, 0]);
});
t('【日 K 重載】兩輪之間重設該檔基準 → 不觸發', () => {
  assert.deepEqual(run([P(99), P(101)], { between: (k, tr) => { if (k === 1) tr.reset(['D1']); } }).fired, [0, 0]);
});
t('【中間缺一輪】基準不是上一輪留下的（分頁隱藏）→ 不觸發', () => {
  assert.deepEqual(run([P(99), P(101)], { between: (k, tr) => { if (k === 1) tr.breakAll(); } }).fired, [0, 0]);
});

console.log(`quote-time.test.ts: 全部通過（${n}）`);

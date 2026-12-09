/**
 * 法人 I 資料可靠性回歸測試（全部為合成資料，不連網路、不碰任何資料庫）。
 * 涵蓋：10/10 含真 0、7/10、重複日期、null、過期、日 K 缺日、休市日、日曆／來源／市場無法確認。
 */
import assert from 'node:assert/strict';
import { evaluateInstWindow } from '../src/utils/instWindow';
import { computeCanSlim, INST_WINDOW_DAYS } from '../src/utils/canslim';
import { computeRisks, riskCount, pendingCount } from '../src/utils/riskEngine';
import {
  isTradingDay, lastTradingDayOnOrBefore, parseTwseHolidaySchedule, requiredLatestInstDate, tradingDaysEndingAt,
  type TradingCalendar,
} from '../src/utils/tradingCalendar';
import type { Candle } from '../src/types';
import type { InstRow } from '../src/utils/riskEngine';

// 合成官方日曆：2026 全年，11/20（週五）設為休市日
const CAL: TradingCalendar = { holidays: new Set(['2026-11-20']), from: '2026-01-01', to: '2026-12-31', source: '測試用合成日曆', verified: true };
// 現在：台北 2026-11-27（週五）20:00 → 當日法人應已公布
const NOW = Date.parse('2026-11-27T12:00:00Z');

const days10 = tradingDaysEndingAt(CAL, '2026-11-27', 10)!;
assert.equal(days10.length, 10);
assert.ok(!days10.includes('2026-11-20'), '休市日不得出現在窗口內');
assert.equal(days10[0], '2026-11-13');

function candlesOn(days: string[]): Candle[] {
  return days.map((t, i) => ({ time: t, open: 100 + i * 0.1, high: 101 + i * 0.1, low: 99 + i * 0.1, close: 100 + i * 0.1, volume: 1_000_000 }));
}
// 130 根日 K（依合成日曆的交易日）
const allDays = tradingDaysEndingAt(CAL, '2026-11-27', 130)!;
const candles = candlesOn(allDays);
const row = (d: string, f: number | null = 100_000, t: number | null = 50_000, source: string | null = 'TWSE_T86'): InstRow =>
  ({ stock_id: '2330', trade_date: d, foreign_net: f, trust_net: t, dealer_net: 0, source });
const base = { calendar: CAL, market: 'TWSE', now: NOW };

// ---------- 交易日曆 ----------
assert.equal(isTradingDay(CAL, '2026-11-20'), false);
assert.equal(isTradingDay(CAL, '2026-11-21'), false, '週六');
assert.equal(isTradingDay(CAL, '2027-01-04'), null, '超出涵蓋範圍 → 未知，不是猜測');
assert.equal(lastTradingDayOnOrBefore(CAL, '2026-11-22'), '2026-11-19', '週日→週六→休市日 11/20→週四');
assert.equal(requiredLatestInstDate(CAL, Date.parse('2026-11-27T02:00:00Z')), '2026-11-26', '盤中（10:00）當日法人尚未公布 → 應到前一交易日');
assert.equal(requiredLatestInstDate(CAL, NOW), '2026-11-27');
assert.equal(requiredLatestInstDate(CAL, Date.parse('2026-11-28T04:00:00Z')), '2026-11-27', '週六 → 週五');

// ---------- 1) 10/10 完整，含真 0 ----------
{
  const rows = days10.map((d, k) => row(d, k === 0 ? 0 : 100_000, k < 3 ? 0 : 50_000));
  const r = evaluateInstWindow({ ...base, rows });
  assert.equal(r.status, 'complete', r.reason);
  assert.equal(r.rows.length, 10);
  const zero = evaluateInstWindow({ ...base, rows: days10.map((d) => row(d, 0, 0)) });
  assert.equal(zero.status, 'complete', '全部為 0 仍是完整資料');
  assert.equal(zero.foreignSum, 0, '真 0 必須保留為 0，不是 null');
  assert.equal(zero.trustSum, 0);
  const cs = computeCanSlim({ stockId: '2330', candles, inst: days10.map((d) => row(d, 0, 0)), ...base });
  assert.notEqual(cs.i, null, '10/10 且全為 0 → 可評分');
  assert.equal(cs.i, 50, '淨買賣超 0 → 中性 50 分');
  assert.equal(cs.instCheck.status, 'complete');
}

// ---------- 2) 7/10 → 部分，可展示、不可評分 ----------
{
  const rows = days10.filter((_, k) => ![2, 5, 8].includes(k)).map((d) => row(d));
  const r = evaluateInstWindow({ ...base, rows });
  assert.equal(r.status, 'partial');
  assert.deepEqual(r.missing, [days10[2], days10[5], days10[8]]);
  assert.equal(r.foreignSum, 700_000, '部分資料仍可展示已取得的合計');
  const cs = computeCanSlim({ stockId: '2330', candles, inst: rows, ...base });
  assert.equal(cs.i, null, '7/10 不得評分');
  assert.match(cs.notes.i!, /僅 7 日完整/);
  assert.match(cs.notes.i!, /不計分/);
}

// ---------- 3) 重複日期 ----------
{
  const rows = days10.map((d) => row(d));
  rows.push(row(days10[4], -999_000));
  const r = evaluateInstWindow({ ...base, rows });
  assert.equal(r.status, 'duplicate');
  assert.deepEqual(r.duplicates, [days10[4]]);
  assert.equal(computeCanSlim({ stockId: '2330', candles, inst: rows, ...base }).i, null);
}

// ---------- 4) null（外資或投信缺值）----------
{
  const rows = days10.map((d, k) => row(d, 100_000, k === 6 ? null : 50_000));
  const r = evaluateInstWindow({ ...base, rows });
  assert.equal(r.status, 'partial');
  assert.deepEqual(r.nullDays, [days10[6]]);
  assert.equal(computeCanSlim({ stockId: '2330', candles, inst: rows, ...base }).i, null, 'null 不得當成 0');
  const allNull = evaluateInstWindow({ ...base, rows: days10.map((d) => row(d, null, null)) });
  assert.equal(allNull.status, 'insufficient');
  assert.equal(allNull.foreignSum, null, '全部缺值 → 合計為 null（顯示資料不足），不是 0');
}

// ---------- 5) 過期 ----------
{
  const old = tradingDaysEndingAt(CAL, '2026-11-24', 10)!; // 最新只到 11/24，但 11/27 已應公布
  const r = evaluateInstWindow({ ...base, rows: old.map((d) => row(d)) });
  assert.equal(r.status, 'stale');
  assert.match(r.reason, /過期/);
  const cs = computeCanSlim({ stockId: '2330', candles, inst: old.map((d) => row(d)), ...base });
  assert.equal(cs.i, null);
  // 同一份資料在 11/24 晚上看就是完整的
  const r2 = evaluateInstWindow({ ...base, now: Date.parse('2026-11-24T12:00:00Z'), rows: old.map((d) => row(d)) });
  assert.equal(r2.status, 'complete');
}

// ---------- 6) 日 K 缺日不得推定休市 ----------
{
  // 個股日 K 少了 11/18、11/25 兩天（停牌或來源漏抓），但官方日曆說這兩天有開市
  const gapCandles = candles.filter((c) => c.time !== '2026-11-18' && c.time !== '2026-11-25');
  // 法人資料也正好缺這兩天 → 舊邏輯（以日 K 為日曆）會誤判為完整；新邏輯必須判為缺日
  const rows = days10.filter((d) => d !== '2026-11-18' && d !== '2026-11-25').map((d) => row(d));
  const cs = computeCanSlim({ stockId: '2330', candles: gapCandles, inst: rows, ...base });
  assert.equal(cs.instCheck.status, 'partial', '日 K 缺日不是休市');
  assert.deepEqual(cs.instCheck.missing, ['2026-11-18', '2026-11-25']);
  assert.equal(cs.i, null);
  // 反之：法人 10 日完整、日 K 缺日 → 法人仍是完整（日曆不看日 K）
  const full = computeCanSlim({ stockId: '2330', candles: gapCandles, inst: days10.map((d) => row(d)), ...base });
  assert.equal(full.instCheck.status, 'complete');
}

// ---------- 7) 日曆／來源／市場無法確認 → 降級 ----------
{
  const rows = days10.map((d) => row(d));
  assert.equal(evaluateInstWindow({ ...base, calendar: null, rows }).status, 'unverified_calendar');
  assert.equal(evaluateInstWindow({ ...base, calendar: { ...CAL, verified: false }, rows }).status, 'unverified_calendar');
  assert.equal(evaluateInstWindow({ ...base, now: Date.parse('2027-01-05T12:00:00Z'), rows }).status, 'unverified_calendar', '日曆未涵蓋今天');
  assert.equal(evaluateInstWindow({ ...base, market: null, rows }).status, 'unverified_source');
  const tpex = evaluateInstWindow({ ...base, market: 'TPEx', rows });
  assert.equal(tpex.status, 'unverified_source');
  assert.match(tpex.reason, /上櫃/);
  const noSrc = evaluateInstWindow({ ...base, rows: days10.map((d) => row(d, 1, 1, null)) });
  assert.equal(noSrc.status, 'unverified_source', '舊資料未標記來源 → 無法確認');
  const other = evaluateInstWindow({ ...base, rows: days10.map((d) => row(d, 1, 1, 'SOME_SCRAPER')) });
  assert.equal(other.status, 'unverified_source');
  const cs = computeCanSlim({ stockId: '2330', candles, inst: rows }); // 沒給日曆
  assert.equal(cs.i, null);
  assert.match(cs.notes.i!, /日曆/);
  // 市場別可由 fundamental 帶入
  const viaFund = computeCanSlim({ stockId: '2330', candles, inst: rows, calendar: CAL, now: NOW, fundamental: { stock_id: '2330', market: 'TWSE' } });
  assert.equal(viaFund.instCheck.status, 'complete');
  // ETF 不適用
  assert.equal(computeCanSlim({ stockId: '0050', candles, inst: rows, ...base }).instCheck.status, 'not_applicable');
}

// ---------- 8) 窗口外舊資料不得湊數 ----------
{
  const scattered = tradingDaysEndingAt(CAL, '2026-10-30', 10)!.map((d) => row(d));
  const r = evaluateInstWindow({ ...base, rows: scattered });
  assert.equal(r.status, 'stale');
}
assert.equal(INST_WINDOW_DAYS, 10);

// ---------- 9) 風險引擎：待核對的法人資料不得觸發正式警報 ----------
{
  const chip = [
    { stock_id: '2330', data_date: '2026-11-13', big_holder_pct: 60 },
    { stock_id: '2330', data_date: '2026-11-20', big_holder_pct: 59 }, // 週減 1 點 → 觸發
  ];
  const days5 = tradingDaysEndingAt(CAL, '2026-11-27', 5)!;
  const sell = days5.map((d) => row(d, -2_000_000, -100_000));
  // 完整 → 兩項同時轉弱 → high，已確認
  let bh = computeRisks({ stockId: '2330', candles, chip, inst: sell, ...base }).find((a) => a.key === 'big_holder')!;
  assert.equal(bh.level, 'high');
  assert.equal(bh.confirmation, 'confirmed');
  // 法人缺 1 天 → 只算集保那一項（medium），且整項標為待核對、不計入正式警報
  const partial = sell.filter((r) => r.trade_date !== days5[2]);
  const risks = computeRisks({ stockId: '2330', candles, chip, inst: partial, ...base });
  bh = risks.find((a) => a.key === 'big_holder')!;
  assert.equal(bh.level, 'medium');
  assert.equal(bh.confirmation, 'pending');
  assert.match(bh.reason ?? '', /缺 1 日/);
  assert.match(bh.detail ?? '', /待核對/);
  assert.equal(riskCount(risks.filter((a) => a.key === 'big_holder')), 0, '待核對不算正式警報');
  assert.equal(pendingCount(risks.filter((a) => a.key === 'big_holder')), 1);
  // 報價非即時 → 價格類警報只能待核對
  const stale = computeRisks({ stockId: '2330', candles, ...base, priceStaleReason: '報價非即時' });
  assert.equal(stale.find((a) => a.key === 'chase')!.confirmation, 'pending');
  // 資料不足 → nodata
  assert.equal(computeRisks({ stockId: '2330', candles: [] }).find((a) => a.key === 'ma_trend')!.confirmation, 'nodata');
}

// ---------- 10) 官方休市表解析 ----------
{
  const openapi = [
    { Name: '中華民國開國紀念日', Date: '1150101', Weekday: '四', Description: '依規定放假1日。' },
    { Name: '農曆春節前最後交易日', Date: '1150211', Weekday: '三', Description: '' },
    { Name: '市場無交易，僅辦理結算交割作業', Date: '1150212', Weekday: '四', Description: '' },
    { Name: '農曆春節後開始交易日', Date: '1150223', Weekday: '一', Description: '' },
  ];
  const cal = parseTwseHolidaySchedule(openapi, [2026])!;
  assert.ok(cal.verified);
  assert.ok(cal.holidays.has('2026-01-01'));
  assert.ok(cal.holidays.has('2026-02-12'));
  assert.ok(!cal.holidays.has('2026-02-11'), '「最後交易日」是交易日');
  assert.ok(!cal.holidays.has('2026-02-23'), '「開始交易日」是交易日');
  const rwd = { data: [['2026-10-09', '國慶日', '五', '放假']] };
  assert.ok(parseTwseHolidaySchedule(rwd, [2026])!.holidays.has('2026-10-09'));
  assert.equal(parseTwseHolidaySchedule(openapi, [2025, 2026]), null, '宣稱涵蓋 2025 卻沒有該年資料 → 不可信');
  assert.equal(parseTwseHolidaySchedule({ foo: 1 }, [2026]), null);
  assert.equal(parseTwseHolidaySchedule([], [2026]), null);
}

console.log('inst-window.test.ts: 全部通過');

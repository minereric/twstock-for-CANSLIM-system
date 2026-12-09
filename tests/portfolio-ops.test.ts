/**
 * 觀察／庫存資料獨立、複製結果誠實回報、ETF 摘要欄 回歸測試（合成資料）
 */
import assert from 'node:assert/strict';
import { applyOp, countsTowardValue, dedupe, describeRemoval, restoreEntry, validateHolding } from '../src/utils/portfolioOps';
import { copyText } from '../src/utils/clipboard';
import { positionSummary, premiumSummary } from '../src/utils/etfSummary';
import { makeSkeletonStock } from '../src/utils/stockUtils';
import { holdingsForExport } from '../src/utils/exportPortfolio';
import { DIVIDEND_EXAMPLE_GROUPS } from '../src/data/etfDividendExamples';
import type { Candle, Stock } from '../src/types';

let n = 0;
const t = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log('  ✓', name); };
const mk = (id: string, o: Partial<Stock> = {}): Stock => ({ ...makeSkeletonStock({ id, name: `樣本${id}` }), isObserved: false, isHolding: false, ...o });
const W = (id: string) => mk(id, { isObserved: true });
const H = (id: string, shares = 1000, cost = 10) => mk(id, { isHolding: true, shares, cost });
const B = (id: string) => mk(id, { isObserved: true, isHolding: true, shares: 2000, cost: 20 });
const get = (l: Stock[], id: string) => l.find((s) => s.id === id);

console.log('A. 觀察與庫存互相獨立');
await t('加入觀察不建立庫存', () => {
  const l = applyOp([], { type: 'watch_add', id: 'd107', stock: mk('D107') });
  assert.equal(get(l, 'D107')!.isObserved, true);
  assert.equal(get(l, 'D107')!.isHolding, false);
  assert.equal(get(l, 'D107')!.shares, 0);
});
await t('新增庫存不建立觀察', () => {
  const l = applyOp([], { type: 'holding_upsert', id: 'D107', shares: 1000, cost: 118.5, stock: mk('D107', { isObserved: true }) });
  assert.equal(get(l, 'D107')!.isHolding, true);
  assert.equal(get(l, 'D107')!.isObserved, false, '即使傳入的骨架預設為觀察，也不建立觀察');
});
await t('既有觀察者新增庫存：保留觀察', () => {
  const l = applyOp([W('D1')], { type: 'holding_upsert', id: 'D1', shares: 5, cost: 1 });
  assert.deepEqual([get(l, 'D1')!.isObserved, get(l, 'D1')!.isHolding], [true, true]);
});
await t('雙身分：移除觀察保留庫存；刪除庫存保留觀察', () => {
  const a = applyOp([B('D1')], { type: 'watch_remove', id: 'D1' });
  assert.deepEqual([get(a, 'D1')!.isObserved, get(a, 'D1')!.isHolding, get(a, 'D1')!.shares], [false, true, 2000]);
  const b = applyOp([B('D1')], { type: 'holding_remove', id: 'D1' });
  assert.deepEqual([get(b, 'D1')!.isObserved, get(b, 'D1')!.isHolding, get(b, 'D1')!.shares], [true, false, 0]);
});
await t('刪除唯一身分後沒有幽靈列', () => {
  assert.equal(applyOp([W('D1'), H('D2')], { type: 'watch_remove', id: 'D1' }).some((s) => s.id === 'D1'), false);
  assert.equal(applyOp([W('D1'), H('D2')], { type: 'holding_remove', id: 'D2' }).some((s) => s.id === 'D2'), false);
});
await t('清空股數：保留庫存列、不計市值、不匯出', async () => {
  const l = applyOp([H('D1'), H('D2', 300, 5)], { type: 'holding_clear', id: 'D1' });
  const d1 = get(l, 'D1')!;
  assert.deepEqual([d1.isHolding, d1.shares, d1.cost], [true, 0, 0]);
  assert.equal(countsTowardValue(d1), false);
  assert.equal(countsTowardValue(get(l, 'D2')!), true);
  assert.deepEqual(holdingsForExport([...l, W('D3')]).map((s) => s.id), ['D2'], '清空列與純觀察都不匯出');
});
await t('清空只對庫存有效；觀察-only 不受影響', () => {
  const l = applyOp([W('D1')], { type: 'holding_clear', id: 'D1' });
  assert.deepEqual([get(l, 'D1')!.isHolding, get(l, 'D1')!.isObserved], [false, true]);
});
await t('去重：重複加入觀察不產生第二列；同代號兩列合併', () => {
  const l = applyOp([W('D1')], { type: 'watch_add', id: 'd1', stock: mk('D1') });
  assert.equal(l.filter((s) => s.id === 'D1').length, 1);
  const m = dedupe([W('D1'), H('D1', 7, 3)]);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].isObserved, m[0].isHolding, m[0].shares], [true, true, 7]);
});

console.log('B. 輸入驗證');
await t('股數正整數、成本有限非負', () => {
  assert.equal(validateHolding('1000', '12.5').ok, true);
  assert.equal(validateHolding('1,000', '0').ok, true, '成本可為 0、可含千分位');
  for (const bad of ['0', '-5', '1.5', '', 'abc', 'Infinity', '1e11']) assert.equal(validateHolding(bad, '1').ok, false, `股數 ${bad}`);
  for (const bad of ['-0.1', '', 'NaN', 'Infinity', '1e9']) assert.equal(validateHolding('10', bad).ok, false, `成本 ${bad}`);
  assert.throws(() => applyOp([H('D1')], { type: 'holding_upsert', id: 'D1', shares: 1.5, cost: 1 }));
  assert.throws(() => applyOp([H('D1')], { type: 'holding_upsert', id: 'D1', shares: 10, cost: -1 }));
});

console.log('C. 失敗回復');
await t('restoreEntry 只還原該列，保留期間其他變更；新增失敗不留幽靈列', () => {
  const snap = [W('D1'), H('D2')];
  const after = applyOp(snap, { type: 'watch_remove', id: 'D1' }).map((s) => (s.id === 'D2' ? { ...s, price: 99 } : s));
  const back = restoreEntry(after, snap, 'D1');
  assert.equal(get(back, 'D1')!.isObserved, true);
  assert.equal(get(back, 'D2')!.price, 99, '其他列的期間變更保留');
  const added = applyOp(snap, { type: 'watch_add', id: 'D9', stock: mk('D9') });
  assert.equal(restoreEntry(added, snap, 'D9').some((s) => s.id === 'D9'), false);
});
await t('刪除說明文字：明確說出保留哪個身分', () => {
  assert.match(describeRemoval(B('D1'), 'watch_remove'), /庫存列.*保留/);
  assert.match(describeRemoval(B('D1'), 'holding_remove'), /觀察清單保留/);
  assert.match(describeRemoval(W('D1'), 'watch_remove'), /不再出現/);
  assert.match(describeRemoval(H('D1'), 'holding_clear'), /保留在庫存明細/);
});

console.log('D. 複製：不成功不得回報成功');
await t('clipboard 成功 → ok', async () => {
  const r = await copyText('x', { clipboard: { writeText: async () => {} }, execCopy: () => false });
  assert.deepEqual(r, { ok: true, method: 'clipboard' });
});
await t('clipboard 被拒且 execCommand 失敗 → ok=false 並附原因', async () => {
  const r = await copyText('x', { clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } }, execCopy: () => false });
  assert.equal(r.ok, false);
  assert.match(r.reason!, /NotAllowedError/);
});
await t('沒有 clipboard API、execCommand 成功 → ok（備援）', async () => {
  assert.equal((await copyText('x', { clipboard: null, execCopy: () => true })).ok, true);
});
await t('沒有 clipboard API、execCommand 回傳 false → ok=false', async () => {
  assert.equal((await copyText('x', { clipboard: null, execCopy: () => false })).ok, false);
});
await t('空內容 → ok=false', async () => {
  assert.equal((await copyText('', { clipboard: { writeText: async () => {} } })).ok, false);
});

console.log('E. ETF 摘要欄：折溢價與位階分開');
const days = (k: number, end = '2026-11-27'): Candle[] => {
  const out: Candle[] = []; let d = new Date(`${end}T00:00:00Z`);
  while (out.length < k) { const w = d.getUTCDay(); if (w && w !== 6) out.unshift({ time: d.toISOString().slice(0, 10), open: 50, high: 51, low: 49, close: 50, volume: 1 }); d = new Date(d.getTime() - 864e5); }
  return out;
};
const NOW = Date.parse('2026-11-27T15:00:00+08:00');
const etf = (o: Partial<Stock> = {}): Stock => mk('00000', { price: 50, quoteStatus: 'live', quoteAsOf: '2026-11-27T13:30:00+08:00', quoteTimeSource: 'exchange', quotePriceBasis: 'trade', etfDetails: { category: '市值型', fundSize: 0, shareholders: 0, distributionFreq: '季配', annualizedYield: 0, constituents: [], dividends: [], estimatedNav: 49.9, discountPremium: 0.2, navUpdateTime: '20261127 13:30:00' }, ...o });
await t('無淨值 → 折溢價資料不足（不顯示 0%）', () => {
  const s = etf(); s.etfDetails!.estimatedNav = 0; s.etfDetails!.discountPremium = 0;
  const p = premiumSummary(s, NOW);
  assert.equal(p.ok, false);
  assert.equal(p.value, null);
});
await t('有淨值 → 溢價 +0.20%，附截至時間', () => {
  const p = premiumSummary(etf(), NOW);
  assert.deepEqual([p.ok, p.word, p.value, p.asOf], [true, '溢價', 0.2, '20261127 13:30:00']);
});
await t('位階：不足 20 個交易日 → 資料不足（不以現價代替均線）', () => {
  const r = positionSummary(etf({ dailyCandles: days(19) }), NOW);
  assert.equal(r.ok, false);
  assert.equal(r.ma20, null);
  assert.match(r.reason!, /不足 20/);
});
await t('位階：20 日 MA=50、淨值比法 0.94/1.10 → 偏低 ≤47、偏高 ≥55；現價 50 → 區間內', () => {
  const r = positionSummary(etf({ dailyCandles: days(30) }), NOW);
  assert.deepEqual([r.ok, r.ma20, r.low, r.high, r.band, r.windowEnd], [true, 50, 47, 55, '區間內', '2026-11-27']);
  assert.equal(positionSummary(etf({ price: 46, dailyCandles: days(30) }), NOW).band, '偏低');
  assert.equal(positionSummary(etf({ price: 56, dailyCandles: days(30) }), NOW).band, '偏高');
});

console.log('F. 配息月份示例資料');
await t('季配錯峰三檔月份互不重疊且涵蓋 12 個月；月配兩檔標示為機制示例', () => {
  const q = DIVIDEND_EXAMPLE_GROUPS.find((g) => g.kind === 'stagger')!;
  assert.deepEqual(q.items.map((i) => i.id), ['0056', '00878', '00919']);
  assert.deepEqual(q.items.map((i) => i.payMonths), [[2, 5, 8, 11], [3, 6, 9, 12], [1, 4, 7, 10]]);
  assert.deepEqual(q.items.flatMap((i) => i.payMonths).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const m = DIVIDEND_EXAMPLE_GROUPS.find((g) => g.kind === 'mechanism')!;
  assert.deepEqual(m.items.map((i) => i.id), ['00946', '00985B']);
  assert.match(m.summary, /不是日期錯峰/);
});
await t('未取得官方明細時，日期與金額一律為 null，不填推估值', () => {
  for (const g of DIVIDEND_EXAMPLE_GROUPS) for (const i of g.items) {
    for (const f of [i.sample2026.exDate, i.sample2026.payDate, i.sample2026.amount]) {
      assert.equal(f.value, null);
      assert.equal(f.status, 'not_fetched');
    }
    assert.match(i.source.url, /^https:\/\/www\.(twse\.com\.tw|capitalfund\.com\.tw)\//);
  }
});

console.log(`portfolio-ops.test.ts: 全部通過（${n}）`);

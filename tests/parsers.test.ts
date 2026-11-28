import assert from 'node:assert/strict';
import { aggregateTdcc, parseT86 } from '../supabase/functions/_shared/official-parsers';

// ---- 集保 CSV（欄位：資料日期, 證券代號, 持股分級, 人數, 股數, 占集保庫存數比例%）----
const hdr = '資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%';
const tiers = (id: string, p: Record<number, number>, cnt15 = 321, total = 1_000_000) =>
  [
    ...Object.entries(p).map(([lv, pct]) => `20261127,${id},${lv},10,1000,${pct}`),
    `20261127,${id},15,${cnt15},1000,${p[15] ?? 0}`,
    `20261127,${id},17,${total},9999,100.00`,
  ].join('\n');

const csv = [
  hdr,
  tiers('2330  ', { 1: 0.5, 12: 1.2, 13: 0.8, 14: 0.5, 15: 70.1 }), // 代號以空白補滿
  // 2317 缺級距 13 → big400 應為 null，但 1000 張大戶仍可用
  [`20261127,2317,12,5,100,2.0`, `20261127,2317,14,5,100,1.0`, `20261127,2317,15,77,100,40.5`].join('\n'),
  tiers('9999', { 12: 1, 13: 1, 14: 1, 15: 1 }), // 不在追蹤清單
].join('\r\n');

const out = aggregateTdcc(csv, new Set(['2330', '2317']));
assert.equal(out.length, 2);
const a = out.find((r) => r.stock_id === '2330')!;
assert.equal(a.data_date, '2026-11-27');
assert.equal(a.big_holder_pct, 70.1);
assert.equal(a.big400_pct, 72.6, '400 張以上 = 級距 12~15 合計');
assert.equal(a.big_holder_cnt, 321);
assert.equal(a.total_holders, 1_000_000);
const b = out.find((r) => r.stock_id === '2317')!;
assert.equal(b.big400_pct, null, '任一級距缺漏就不可湊數');
assert.equal(b.big_holder_pct, 40.5);
assert.equal(aggregateTdcc(hdr + '\n', new Set(['2330'])).length, 0);

// ---- T86 ----
const fields = ['證券代號', '證券名稱', '外陸資買進股數(不含外資自營商)', '外陸資買賣超股數(不含外資自營商)', '投信買賣超股數', '自營商買賣超股數', '三大法人買賣超股數'];
const t86 = {
  stat: 'OK',
  fields,
  data: [
    ['2330', '台積電', '1', '1,234,000', '-56,000', '7,000', '1'],
    ['2317', '鴻海', '1', '-3,000', '0', '-', '1'],
    ['1101', '台泥', '1', '1', '1', '1', '1'],
  ],
};
const rows = parseT86(t86, new Set(['2330', '2317']), '20261127')!;
assert.equal(rows.length, 2);
assert.deepEqual(rows[0], { stock_id: '2330', trade_date: '2026-11-27', foreign_net: 1234000, trust_net: -56000, dealer_net: 7000 });
assert.equal(rows[1].dealer_net, null, '"-" 視為缺值，不是 0');
assert.equal(parseT86({ stat: '很抱歉，沒有符合條件的資料!' }, new Set(['2330']), '20261128'), null);
assert.throws(() => parseT86({ ...t86, fields: ['證券代號', '改名了'] }, new Set(['2330']), '20261127'), /欄位異動/);

console.log('parsers.test.ts: 全部通過');

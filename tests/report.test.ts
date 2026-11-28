import assert from 'node:assert/strict';
import { generateV32ReportMarkdown, generateV32MasterPromptWithJson, recentNewsWithin } from '../src/utils/aiDecisionEngine';

const market: any = { index: 0, change: 0, changePercent: 0, volume: 0, status: 'CLOSED', simulationSpeed: 'paused' };

// 寫死過的內容不得再出現（這些曾是固定數字或固定評語，與實際資料無關）
const forbidden = ['22,750', '23,100', '186.50', '31.85', '5430.2', '17520.1', '3,850', '3,500 億', '荷莫茲', '2nm 試產良率', '開高震盪 (+0.8%)', '帶量突破 (+1.6%)'];

for (const type of ['morning', 'afternoon', 'closing'] as const) {
  const md = generateV32ReportMarkdown(type, [], market, {}, '2026/11/29');
  for (const f of forbidden) assert.ok(!md.includes(f), `${type} 報告仍含寫死內容：${f}`);
  if (type === 'morning') {
    assert.match(md, /近3日無重大新增消息/);
    assert.match(md, /資料不足/);
    assert.match(md, /固定示例內容/, '產業輪動／景氣循環區塊必須標明為示例');
  }
}

// 指數缺資料時顯示「資料不足」，而非編造價格
const morning = generateV32ReportMarkdown('morning', [], market, {}, '2026/11/29');
assert.match(morning, /費城半導體 \(\^SOX\)\*\* \| 資料不足/);
// 有資料時照實顯示並依漲跌幅判斷狀態
const withIdx = generateV32ReportMarkdown('morning', [], market, { '^SOX': { symbol: '^SOX', name: 'SOX', price: 100, change: -2, changePercent: -2, prevClose: 102 } as any }, '2026/11/29');
assert.match(withIdx, /\^SOX\)\*\* \| 100 \| -2% \| 🔴 下跌/);

// AI 提示詞：缺指標不得偽裝成 50 / 0，新聞不得含舊聞
const prompt = generateV32MasterPromptWithJson([], market, {});
assert.match(prompt, /"recent_3day_news": \[\]/);
assert.ok(!prompt.includes('sector_rotation_radar": ['), '固定示例的產業雷達不得進 AI 提示詞');
assert.match(prompt, /data_gaps/);

// 近 3 日新聞過濾（以台北日期；含今天、昨天、前天）
const now = new Date('2026-11-29T01:00:00Z'); // 台北 11/29 09:00
const mk = (date: string) => ({ id: date, date, title: 't', source: 's', impact: 'i', favoredSectors: [], unfavoredSectors: [], affectedStocks: [], isMidterm: false });
const kept = recentNewsWithin([mk('2026-11-29'), mk('2026-11-28'), mk('2026-11-27'), mk('2026-11-26'), mk('2026-08-22'), mk('2026-11-30')], 3, now).map((n) => n.date);
assert.deepEqual(kept, ['2026-11-29', '2026-11-28', '2026-11-27']);
// UTC 與台北跨日：UTC 11/28 17:00 = 台北 11/29 01:00
assert.equal(recentNewsWithin([mk('2026-11-29')], 3, new Date('2026-11-28T17:00:00Z')).length, 1);

console.log('report.test.ts: 全部通過');

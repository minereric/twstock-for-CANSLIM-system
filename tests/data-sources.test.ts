/**
 * 報價入口與資料新鮮度回歸測試（全部離線、合成資料）。
 *  A. Express GET /api/stocks：上游各自斷線時不得產生任何模擬價格／指數
 *  B. React 前端實際入口：Supabase Edge Function market-data（不是 /api/stocks）；斷線時回報失敗、不補假值
 *  C. 過期報價不進排名、不觸發警報
 *  D. 預覽模式開關：預設正式模式、只有明確設定才啟用
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildStocksResponse, type StocksDeps } from '../server/stocksApi';
import { createMarketClient } from '../src/services/marketClient';
import { quoteFreshness, rankable } from '../src/utils/freshness';
import { resolveDataMode } from '../src/services/mode';
import { shouldEvaluateAlerts } from '../src/utils/alertGate';
import { generateV32ReportMarkdown } from '../src/utils/aiDecisionEngine';
import { makeSkeletonStock } from '../src/utils/stockUtils';

const down = async () => { throw new Error('connection refused'); };
const twseRows = [
  { c: '2330', z: '1000', y: '990', o: '995', v: '20000' },
  { c: 't00', z: '22000', y: '21900' },
];
const yahooRows = [
  { symbol: '2317.TW', regularMarketPrice: 200, regularMarketPreviousClose: 198, regularMarketVolume: 5000 },
  { symbol: '^GSPC', regularMarketPrice: 5000, regularMarketPreviousClose: 4990 },
];
const deps = (o: Partial<StocksDeps>): StocksDeps => ({ fetchTwseQuotes: down, fetchYahooQuotes: down, fetchEtfIndicators: down, now: () => 0, ...o });

// ---------- A. Express /api/stocks ----------
{
  // 兩個來源（加上 ETF 揭示）全部斷線：沒有任何價格、沒有任何指數
  const a = await buildStocksResponse(['2330', '2317', '0050'], deps({}));
  const b = await buildStocksResponse(['2330', '2317', '0050'], deps({}));
  assert.equal(a.success, false);
  assert.equal(a.source, '無資料');
  assert.deepEqual(a.data, { '2330': null, '2317': null, '0050': null });
  assert.deepEqual(a.indices, {}, '指數不得以模擬值補齊');
  assert.deepEqual(a.missing, ['2330', '2317', '0050']);
  assert.deepEqual(a, b, '兩次呼叫結果相同 → 沒有隨機值');

  // 只有 TWSE 斷線：Yahoo 補上，沒拿到的仍是 null
  const c = await buildStocksResponse(['2330', '2317'], deps({ fetchYahooQuotes: async () => yahooRows }));
  assert.equal(c.data['2317']!.price, 200);
  assert.equal(c.data['2317']!.source, 'Yahoo');
  assert.equal(c.data['2330'], null);
  assert.ok(c.indices['^GSPC']);
  assert.ok(!c.indices['^TWII'], 'TWSE 斷線時加權指數不得被模擬');
  assert.equal(c.source, 'Yahoo Finance');

  // 只有 Yahoo 斷線：TWSE 照常，國際指數缺就缺
  const d = await buildStocksResponse(['2330', '2317'], deps({ fetchTwseQuotes: async () => twseRows }));
  assert.equal(d.data['2330']!.price, 1000);
  assert.equal(d.data['2330']!.volume, 20_000_000);
  assert.equal(d.data['2317'], null);
  assert.deepEqual(Object.keys(d.indices), ['^TWII']);

  // ETF 只有揭示資料時：有價格但成交量是 null（不再寫死 35000）
  const e = await buildStocksResponse(['0050'], deps({ fetchEtfIndicators: async () => [{ id: '0050', name: 'x', price: 150, nav: 149, navSpread: 1, discountPremium: 0.6, prevNav: 148, navChange: 1, navChangePercent: 0.6, date: '', time: '', sourceUrl: '' }] }));
  assert.equal(e.data['0050']!.price, 150);
  assert.equal(e.data['0050']!.volume, null);

  // 原始碼不得再有 Math.random 或寫死的預設回應價格
  const src = readFileSync('server.ts', 'utf8') + readFileSync('server/stocksApi.ts', 'utf8');
  assert.ok(!src.includes('Math.random'), 'server 不得再使用 Math.random');
  assert.ok(!/price:\s*100,/.test(src), '不得以 100 當預設價格');
}

// ---------- B. React 前端的行情入口：Supabase market-data ----------
{
  const seen: string[] = [];
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
  const client = createMarketClient({
    baseUrl: 'https://example.supabase.co/',
    fetcher: async (u) => {
      seen.push(u);
      return ok({ success: true, quotes: { '2330': { symbol: '2330', price: 1000, change: 10, changePercent: 1, prevClose: 990, volume: 1, isLive: true, source: 'TWSE' } }, indices: {}, source: 'TWSE', liveCount: 1, totalCount: 1, fetchedAt: '' });
    },
  });
  const r = await client.fetchQuotes(['2330']);
  assert.equal(r.quotes['2330'].price, 1000);
  assert.ok(seen[0].startsWith('https://example.supabase.co/functions/v1/market-data?type=quotes'), seen[0]);

  // market-data 斷線：報價丟出錯誤（畫面顯示失敗與「—」），日 K 回報失敗清單，日曆回傳 null（降級）
  const broken = createMarketClient({ baseUrl: 'https://example.supabase.co', fetcher: down as any });
  await assert.rejects(() => broken.fetchQuotes(['2330']));
  assert.deepEqual(await broken.fetchHistory(['2330', '2317']), { data: {}, failed: ['2330', '2317'] });
  assert.equal(await broken.fetchCalendar([2026]), null);
  const http503 = createMarketClient({ baseUrl: 'https://x', fetcher: async () => ({ ok: false, status: 503, json: async () => ({}) }) as Response });
  await assert.rejects(() => http503.fetchQuotes(['2330']), /503/);
  // 函式尚未支援 type=calendar（回 400）→ 日曆 null
  assert.equal(await http503.fetchCalendar([2026]), null);

  // 前端原始碼沒有任何地方呼叫 Express /api/stocks
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const offenders = walk('src').filter((f) => /\.(ts|tsx)$/.test(f) && /['"`]\/api\//.test(code(f)));
  assert.deepEqual(offenders, [], 'React 不得走 Express /api/stocks');
  const dataTs = readFileSync('src/services/data.ts', 'utf8');
  assert.match(dataTs, /createMarketClient/);
  // React 輪詢實際走 processQuoteRound（兩筆合格、連續樣本）；不再以「前一次 render 的 stocks」直接比較
  const app = code('src/App.tsx');
  assert.match(app, /processQuoteRound\(/);
  assert.match(app, /alertTrackerRef\.current\.reset\(/, '日 K 重載需重建基準');
  assert.match(app, /alertTrackerRef\.current\.breakAll\(/, '分頁隱藏需重建基準');
  assert.doesNotMatch(app, /prevStocksRef/);
  // market-data 不再以抓取時間代替報價時間
  const qs = code('supabase/functions/_shared/quotes.ts');
  assert.doesNotMatch(qs, /\?\?\s*nowIso/);
  assert.doesNotMatch(qs, /asOf\s*[:=][^,\n]*new Date\(\)/, 'asOf 不得取自現在時間');
}

// ---------- C. 過期資料不進排名／警報 ----------
{
  const now = Date.parse('2026-11-27T03:00:00Z'); // 台北 11:00 盤中
  const fresh = { price: 100, quoteStatus: 'live' as const, quoteAsOf: new Date(now - 30_000).toISOString(), quoteTimeSource: 'exchange' as const, quoteReceivedAt: now - 29_000 };
  assert.equal(quoteFreshness(fresh, now).fresh, true);
  assert.equal(quoteFreshness({ ...fresh, quoteStatus: 'stale' }, now).fresh, false);
  assert.equal(quoteFreshness({ ...fresh, quoteAsOf: new Date(now - 20 * 60_000).toISOString() }, now).fresh, false, '盤中 20 分鐘未更新');
  assert.equal(quoteFreshness({ ...fresh, quoteAsOf: undefined }, now).fresh, false);
  assert.equal(quoteFreshness({ ...fresh, price: 0 }, now).reason, '無報價');
  assert.equal(rankable(quoteFreshness({ ...fresh, quoteStatus: 'stale' }, now), true).ok, false);
  assert.equal(rankable(quoteFreshness(fresh, now), false).ok, false, '資料不足也不排名');

  // 警報：新舊兩筆都合格、時間嚴格向前才比較（完整案例見 tests/quote-time.test.ts）
  const prevOk = { ...fresh, price: 99, quoteAsOf: new Date(now - 40_000).toISOString(), quoteReceivedAt: now - 39_000 };
  assert.equal(shouldEvaluateAlerts(prevOk, fresh, now).ok, true);
  assert.equal(shouldEvaluateAlerts({ price: 99 }, fresh, now).ok, false, '前一筆沒有合格資訊不得比較');
  assert.equal(shouldEvaluateAlerts(prevOk, { ...fresh, quoteStatus: 'stale' }, now).ok, false);
  assert.equal(shouldEvaluateAlerts({ ...prevOk, price: 0 }, fresh, now).ok, false);

  // 報告：報價過期的標的不進排名，並列出原因
  const st = { ...makeSkeletonStock({ id: '9999', name: '過期股' }), price: 50, prevClose: 50, quoteStatus: 'stale' as const };
  const md = generateV32ReportMarkdown('morning', [st], { index: 0, change: 0, changePercent: 0, volume: 0, status: 'CLOSED', simulationSpeed: 'paused' } as any, {}, '2026/11/27');
  assert.match(md, /未納入排名（報價過期或資料不足）：過期股\(9999\)/);
}

// ---------- D. 預覽模式開關 ----------
{
  assert.equal(resolveDataMode(undefined, true, false), 'live', '正式建置預設不啟用樣本');
  assert.equal(resolveDataMode('', true, true), 'live', '已設定 Supabase 時忽略分頁旗標');
  assert.equal(resolveDataMode(undefined, false, false), 'live');
  assert.equal(resolveDataMode(undefined, false, true), 'preview', '未設定 Supabase 且使用者按下預覽');
  assert.equal(resolveDataMode('preview', true, false), 'preview', '明確的 VITE_DATA_MODE=preview');
  // 預覽資料模組不得引用 Supabase 或 apiFetch
  const pv = readFileSync('src/preview/previewData.ts', 'utf8');
  assert.ok(!/supabase|apiFetch|fetch\(/.test(pv.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), '預覽資料不得連線');
  const pd = await import('../src/preview/previewData');
  const q = await pd.fetchQuotes(['D101', 'NOPE']);
  assert.ok(q.quotes['D101'].price > 0);
  assert.equal(q.quotes['NOPE'], undefined, '不存在的代號沒有報價（不補假值）');
  const off = await pd.loadOfficial(['D101', 'D102', 'D103', 'D104']);
  assert.ok(off.inst.some((r) => r.stock_id === 'D102' && r.foreign_net === 0), '樣本含真 0');
  // 預覽資料寫入只在記憶體
  await pd.saveWatch([{ stock_id: 'D999', custom_name: null, note: null }]);
  assert.ok((await pd.loadPortfolio()).watch.some((w) => w.stock_id === 'D999'));
}

console.log('data-sources.test.ts: 全部通過');

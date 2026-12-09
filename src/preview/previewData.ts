/**
 * 合成資料預覽（只在 preview 模式被動態載入；正式模式不會載入此檔）。
 *
 * - 所有代號、名稱、價格、股數、法人資料皆為「程式產生的樣本」，與任何真實帳戶或市場資料無關。
 *   個股代號刻意使用 D 開頭（台股不存在此格式），ETF 用 00000／00001；0050 只作為大盤代理的合成走勢。
 * - 不建立 Supabase 連線、不呼叫 Edge Function、不讀寫正式庫；所有「寫入」只存在記憶體，重新整理即還原。
 * - 情境（scenario）可在畫面上的預覽列切換，或以網址 ?scenario=normal|empty|stale|quote_down|history_down 指定。
 */
import type { Candle } from '../types';
import type { ChipRow, Fundamental, InstRow, RiskTag, RiskTagKind } from '../utils/riskEngine';
import { lastTradingDayOnOrBefore, requiredLatestInstDate, taipeiDate, tradingDaysEndingAt, type TradingCalendar } from '../utils/tradingCalendar';
import type { EtfListItem, QuotesResponse, StockInfo } from '../services/marketClient';

import { currentScenario } from './scenarios';
export { currentScenario, PREVIEW_SCENARIOS, PREVIEW_SCENARIO_KEY, type PreviewScenario } from './scenarios';

/* ---------------- 合成標的 ---------------- */
interface Spec { id: string; name: string; market: 'TWSE' | 'TPEx' | null; base: number; drift: number; etf?: boolean; industry?: string; days?: number }
/** 預設合成日 K 長度：足夠讓近 3 個月視窗內的年線 MA240 全段可算 */
const DEFAULT_DAYS = 330;
const SPECS: Spec[] = [
  { id: 'D101', name: '樣本晶圓', market: 'TWSE', base: 820, drift: 0.0012, industry: '半導體業' },
  { id: 'D102', name: '樣本電子', market: 'TWSE', base: 145, drift: 0.0004, industry: '其他電子業' },
  { id: 'D103', name: '樣本面板', market: 'TWSE', base: 21.4, drift: -0.0011, industry: '光電業' },
  { id: 'D104', name: '樣本航運', market: 'TWSE', base: 63.2, drift: 0.0002, industry: '航運業' },
  { id: 'D105', name: '樣本金控', market: 'TWSE', base: 31.8, drift: 0.0003, industry: '金融保險業' },
  { id: 'D106', name: '樣本記憶體', market: 'TWSE', base: 48.6, drift: -0.0004, industry: '半導體業' },
  { id: 'D201', name: '樣本櫃買', market: 'TPEx', base: 112, drift: 0.0006, industry: '電子零組件業', days: 240 }, // 剛好 240 個交易日：年線只有最後一天
  { id: 'D202', name: '樣本未知市場', market: null, base: 77.5, drift: 0.0001, industry: '其他業', days: 120 }, // 歷史不足：年線資料不足
  { id: '00000', name: '樣本市值型ETF', market: 'TWSE', base: 52.3, drift: 0.0005, etf: true },
  { id: '00001', name: '樣本高息ETF', market: 'TWSE', base: 18.9, drift: 0.0001, etf: true },
  // 下列兩檔一開始不在觀察也不在庫存，用來測試「加入觀察」「新增庫存」
  { id: 'D107', name: '樣本電信', market: 'TWSE', base: 118, drift: 0.0002, industry: '通信網路業' },
  { id: '00002', name: '樣本債券ETF', market: 'TWSE', base: 34.6, drift: -0.0001, etf: true },
];
const MARKET_PROXY: Spec = { id: '0050', name: '大盤代理（合成）', market: 'TWSE', base: 160, drift: 0.0005, etf: true };

/** 法人資料情境：用來在畫面上看到「已確認／待核對／資料不足」的不同結果 */
const INST_CASE: Record<string, 'complete' | 'zero' | 'seven' | 'duplicate' | 'null' | 'none'> = {
  D101: 'complete', D102: 'zero', D103: 'seven', D104: 'duplicate', D105: 'null', D106: 'complete', D201: 'complete', D202: 'complete',
};

const START_WATCH = ['D101', 'D102', 'D103', 'D104', 'D105', 'D106', 'D201', 'D202', '00000', '00001'];
const START_HOLD: { stock_id: string; shares: number; cost: number }[] = [
  { stock_id: 'D101', shares: 1000, cost: 790 },
  { stock_id: 'D103', shares: 5000, cost: 24.1 },
  { stock_id: 'D105', shares: 3000, cost: 29.5 },
  { stock_id: '00000', shares: 2000, cost: 50.2 },
];

/* ---------------- 決定性亂數（不使用 Math.random，畫面可重現） ---------------- */
function prng(seedStr: string) {
  let h = 2166136261;
  for (const ch of seedStr) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- 合成交易日曆 ---------------- */
export function previewCalendar(now = Date.now()): TradingCalendar {
  const y = Number(taipeiDate(now).slice(0, 4));
  return { holidays: new Set(), from: `${y - 2}-01-01`, to: `${y + 1}-12-31`, source: '合成交易日曆（預覽，非官方）', verified: true };
}

const r2 = (x: number) => Math.round(x * 100) / 100;

function candlesFor(spec: Spec, now: number): Candle[] {
  const cal = previewCalendar(now);
  const end = lastTradingDayOnOrBefore(cal, taipeiDate(now))!;
  // spec.days 指「已收盤確認」的交易日數；今日 13:35 前的盤中 K 會被圖表排除，所以多產生一根
  const tpe = new Date(now + 8 * 3600_000);
  const intraday = end === taipeiDate(now) && tpe.getUTCHours() * 60 + tpe.getUTCMinutes() < 13 * 60 + 35;
  const n = (spec.days ?? DEFAULT_DAYS) + (intraday ? 1 : 0);
  const days = tradingDaysEndingAt(cal, end, n)!;
  const rnd = prng(spec.id);
  let px = spec.base / Math.exp(spec.drift * n);
  return days.map((time) => {
    const open = px;
    const ret = spec.drift + (rnd() - 0.5) * 0.03;
    const close = Math.max(0.5, open * (1 + ret));
    const high = Math.max(open, close) * (1 + rnd() * 0.01);
    const low = Math.min(open, close) * (1 - rnd() * 0.01);
    px = close;
    return { time, open: r2(open), high: r2(high), low: r2(low), close: r2(close), volume: Math.round((2000 + rnd() * 8000) * 1000) };
  });
}

/* ---------------- 記憶體內的「資料庫」 ---------------- */
interface Mem { watch: { stock_id: string; custom_name: string | null; note: string | null }[]; holdings: { stock_id: string; shares: number; cost: number }[]; tags: RiskTag[] }
let mem: Mem | null = null;
function db(): Mem {
  if (!mem) {
    const empty = currentScenario() === 'empty';
    mem = {
      watch: empty ? [] : START_WATCH.map((id) => ({ stock_id: id, custom_name: specOf(id)?.name ?? null, note: null })),
      holdings: empty ? [] : START_HOLD.map((h) => ({ ...h })),
      tags: [
        { stock_id: 'D103', tag: 'china_expansion', enabled: true, note: '樣本標籤：產能競爭', user_id: null },
        { stock_id: 'D106', tag: 'china_expansion', enabled: true, note: '樣本標籤：記憶體擴產', user_id: null },
      ],
    };
  }
  return mem;
}
const specOf = (id: string) => SPECS.find((s) => s.id === id) ?? (id === MARKET_PROXY.id ? MARKET_PROXY : null);
const delay = (ms = 120) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 與 services/data.ts 相同介面 ---------------- */
export async function fetchQuotes(symbols: string[]): Promise<QuotesResponse> {
  await delay();
  const sc = currentScenario();
  if (sc === 'quote_down') throw new Error('報價服務回應 503（預覽：模擬 market-data 斷線）');
  const now = Date.now();
  const stale = sc === 'stale';
  const asOf = new Date(stale ? now - 3 * 24 * 3600e3 : now).toISOString();
  const quoteTaipei = new Date(Date.parse(asOf) + 8 * 3600e3).toISOString();
  const quotes: QuotesResponse['quotes'] = {};
  for (const id of symbols) {
    const spec = specOf(id);
    if (!spec) continue;
    const c = candlesFor(spec, now);
    const last = c[c.length - 1], prev = c[c.length - 2];
    quotes[id] = {
      symbol: id, price: last.close, change: r2(last.close - prev.close), changePercent: r2(((last.close - prev.close) / prev.close) * 100),
      prevClose: prev.close, volume: last.volume, open: last.open, high: last.high, low: last.low,
      isLive: !stale, source: stale ? '合成（沿用前次）' : '合成資料', asOf, timeSource: 'exchange', priceBasis: 'trade', fetchedAt: new Date(now).toISOString(),
      etf: spec.etf ? { kind: 'standard', nav: r2(last.close * 0.998), prevNav: r2(prev.close * 0.998), navChange: r2((last.close - prev.close) * 0.998), navChangePercent: r2(((last.close - prev.close) / prev.close) * 100), navSpread: r2(last.close * 0.002), discountPremium: 0.2, date: quoteTaipei.slice(0, 10), time: quoteTaipei.slice(11, 19) } : undefined,
    };
  }
  const twPrev = 21850.4, twNow = stale ? twPrev : 21992.7;
  return {
    quotes,
    indices: {
      '^TWII': { symbol: '^TWII', name: '台灣加權指數（合成）', price: twNow, change: r2(twNow - twPrev), changePercent: r2(((twNow - twPrev) / twPrev) * 100), prevClose: twPrev, volume: 0, isLive: !stale },
      '^GSPC': { symbol: '^GSPC', name: '美股標普 500（合成）', price: 5012.3, change: -18.4, changePercent: -0.37, prevClose: 5030.7, volume: 0, isLive: !stale },
      '^SOX': { symbol: '^SOX', name: '費城半導體（合成）', price: 4810.2, change: 41.9, changePercent: 0.88, prevClose: 4768.3, volume: 0, isLive: !stale },
    },
    source: stale ? '合成資料（過期情境）' : '合成資料', liveCount: stale ? 0 : Object.keys(quotes).length, totalCount: symbols.length, fetchedAt: new Date(now).toISOString(),
  };
}

export async function fetchHistory(symbols: string[]): Promise<{ data: Record<string, Candle[]>; failed: string[] }> {
  await delay(200);
  if (currentScenario() === 'history_down') return { data: {}, failed: symbols };
  const now = Date.now();
  const data: Record<string, Candle[]> = {};
  const failed: string[] = [];
  for (const id of symbols) {
    const s = specOf(id);
    if (!s) { failed.push(id); continue; }
    let c = candlesFor(s, now);
    // D106 的日 K 刻意缺兩天：證明系統不會把「個股日 K 缺日」當成休市
    if (id === 'D106') c = c.filter((_, k) => k !== c.length - 3 && k !== c.length - 6);
    data[id] = c;
  }
  return { data, failed };
}

export async function fetchInfo(symbol: string): Promise<StockInfo | null> {
  await delay(60);
  const s = specOf(symbol.toUpperCase());
  if (!s) return null;
  const c = candlesFor(s, Date.now());
  return { id: s.id, name: s.name, fullName: `${s.name}（合成樣本）`, market: s.etf ? 'ETF' : s.market === 'TPEx' ? '上櫃' : '上市', isEtf: !!s.etf, price: c[c.length - 1].close, prevClose: c[c.length - 2].close };
}

export async function fetchEtfList(): Promise<EtfListItem[]> {
  await delay();
  const now = Date.now();
  return SPECS.filter((s) => s.etf).map((s) => {
    const c = candlesFor(s, now);
    const last = c[c.length - 1].close, prev = c[c.length - 2].close;
    return { id: s.id, name: s.name, kind: 'standard', price: last, nav: r2(last * 0.998), navSpread: r2(last * 0.002), discountPremium: 0.2, prevNav: r2(prev * 0.998), navChange: r2((last - prev) * 0.998), navChangePercent: r2(((last - prev) / prev) * 100), date: taipeiDate(now), time: '13:30:00', sourceUrl: '' };
  });
}

export async function fetchCalendar(): Promise<TradingCalendar | null> {
  return previewCalendar();
}

export async function loadPortfolio() {
  await delay();
  const d = db();
  return { watch: d.watch.map((w) => ({ ...w })), holdings: d.holdings.map((h) => ({ ...h })) };
}
/** write_fail 情境：所有寫入都失敗（測試對話框的失敗回復），記憶體不變 */
async function writeGate() {
  await delay(250);
  if (currentScenario() === 'write_fail') throw new Error('預覽：模擬儲存失敗');
}
export async function saveWatch(rows: Mem['watch']) {
  await writeGate();
  const d = db();
  for (const r of rows) d.watch = [...d.watch.filter((w) => w.stock_id !== r.stock_id), r];
}
export async function removeWatch(stockId: string) { await writeGate(); db().watch = db().watch.filter((w) => w.stock_id !== stockId); }
export async function saveHoldings(rows: Mem['holdings']) {
  await writeGate();
  const d = db();
  for (const r of rows) d.holdings = [...d.holdings.filter((h) => h.stock_id !== r.stock_id), r];
}
export async function removeHolding(stockId: string) { await writeGate(); db().holdings = db().holdings.filter((h) => h.stock_id !== stockId); }

function instRowsFor(id: string, now: number): InstRow[] {
  const kind = INST_CASE[id] ?? 'none';
  if (kind === 'none') return [];
  const cal = previewCalendar(now);
  const stale = currentScenario() === 'stale';
  const req = requiredLatestInstDate(cal, now)!;
  const end = stale ? tradingDaysEndingAt(cal, req, 4)![0] : req; // 過期情境：最新只到 3 個交易日前
  const days = tradingDaysEndingAt(cal, end, 12)!;
  const rnd = prng(`inst-${id}`);
  let rows: InstRow[] = days.map((d) => ({
    stock_id: id, trade_date: d, source: 'TWSE_T86',
    foreign_net: kind === 'zero' ? 0 : Math.round((rnd() - 0.45) * 4_000_000),
    trust_net: kind === 'zero' ? 0 : Math.round((rnd() - 0.45) * 800_000),
    dealer_net: 0,
  }));
  if (kind === 'seven') { const last10 = days.slice(-10); rows = rows.filter((r) => ![last10[2], last10[5], last10[8]].includes(r.trade_date)); }
  if (kind === 'duplicate') rows.push({ ...rows[rows.length - 2], foreign_net: 123_000 });
  if (kind === 'null') rows[rows.length - 4] = { ...rows[rows.length - 4], trust_net: null };
  return rows;
}

export async function loadOfficial(ids: string[]) {
  await delay();
  const now = Date.now();
  const list = [...new Set(ids)];
  const fundamentals: Fundamental[] = list.map((id) => specOf(id)).filter((s): s is Spec => !!s && !s.etf).map((s, k) => ({
    stock_id: s.id, name: s.name, market: s.market, industry: s.industry ?? null,
    insider_hold_pct: [18.2, 6.1, 3.4, 22.5, 11.0, 8.8, 14.2, 9.6][k % 8],
    revenue_yoy: [32.1, 4.5, -12.3, 8.8, 2.1, -3.4, 15.5, 0][k % 8], revenue_mom: 1.2, revenue_month: taipeiDate(now).slice(0, 7),
  }));
  const chip: ChipRow[] = list.flatMap((id) => {
    const s = specOf(id);
    if (!s || s.etf) return [];
    const cal = previewCalendar(now);
    const end = lastTradingDayOnOrBefore(cal, taipeiDate(now))!;
    const d1 = tradingDaysEndingAt(cal, end, 6)![0];
    const d0 = tradingDaysEndingAt(cal, d1, 6)![0];
    const drop = id === 'D103' ? -0.8 : 0.2;
    return [
      { stock_id: id, data_date: d0, big_holder_pct: 55.1 },
      { stock_id: id, data_date: d1, big_holder_pct: r2(55.1 + drop) },
    ];
  });
  return { fundamentals, chip, inst: list.flatMap((id) => instRowsFor(id, now)), tags: db().tags };
}

export async function loadSyncStatus() {
  const t = new Date(Date.now() - 3600e3).toISOString();
  return [{ dataset: 'inst', ran_at: t, ok: true }, { dataset: 'chip', ran_at: t, ok: true }, { dataset: 'fundamentals', ran_at: t, ok: true }];
}
export async function setUserTag(stockId: string, tag: RiskTagKind, enabled: boolean, note?: string) {
  const d = db();
  d.tags = [...d.tags.filter((t) => !(t.user_id && t.stock_id === stockId && t.tag === tag)), { stock_id: stockId, tag, enabled, note: note ?? null, user_id: 'preview' }];
}
export async function deleteUserTag(stockId: string, tag: RiskTagKind) {
  db().tags = db().tags.filter((t) => !(t.user_id && t.stock_id === stockId && t.tag === tag));
}

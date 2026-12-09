/**
 * Express GET /api/stocks 的組裝邏輯（可注入上游，方便離線測試）。
 *
 * 來源順序：TWSE MIS → Yahoo（只補 TWSE 缺的）→ TWSE ETF 揭示（僅 ETF 市價）。
 * 所有來源都失敗時：該代號「不給報價」（data[sym] = null）、指數「不給值」，source 標示為「無資料」。
 * ※ 不再產生任何隨機模擬價格、模擬成交量或模擬指數。
 */

export interface EtfIndicatorItem {
  id: string; name: string; price: number; nav: number; navSpread: number; discountPremium: number;
  prevNav: number; navChange: number; navChangePercent: number; date: string; time: string; sourceUrl: string;
}

export interface StocksDeps {
  fetchTwseQuotes: (symbols: string[]) => Promise<any[]>;
  fetchYahooQuotes: (symbols: string[]) => Promise<any[]>;
  fetchEtfIndicators: () => Promise<EtfIndicatorItem[]>;
  now?: () => number;
  log?: (msg: string, err?: unknown) => void;
}

export interface StockQuoteOut {
  price: number;
  change: number;
  changePercent: number;
  prevClose: number;
  volume: number | null; // null = 上游沒有提供成交量（不以假數值補）
  isLive: true;
  source: 'TWSE' | 'Yahoo' | 'TWSE ETF';
  etfIndicator?: Record<string, number | string>;
}
export interface IndexOut { symbol: string; name: string; price: number; change: number; changePercent: number; prevClose: number; volume: number | null }

export interface StocksResponse {
  success: boolean;
  source: string; // 實際使用到的來源；皆失敗時為「無資料」
  data: Record<string, StockQuoteOut | null>; // null = 所有來源皆無此代號報價
  indices: Record<string, IndexOut>; // 只含成功取得的指數
  missing: string[]; // 沒有報價的代號
  fetchedAt: string;
}

export const INDEX_SYMBOLS = ['^TWII', '^GSPC', '^IXIC', '^SOX', '^DJI'];
export const INDEX_NAMES: Record<string, string> = {
  '^TWII': '台灣加權指數', '^GSPC': '美股標普 500', '^IXIC': '美股那斯達克', '^SOX': '美股費城半導體', '^DJI': '美股道瓊工業',
};

const parseVal = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '-' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const etfOut = (e: EtfIndicatorItem | undefined) => e ? {
  nav: e.nav, discountPremium: e.discountPremium, navSpread: e.navSpread, prevNav: e.prevNav,
  navChange: e.navChange, navChangePercent: e.navChangePercent, time: e.time,
} : undefined;

export async function buildStocksResponse(allSymbols: string[], deps: StocksDeps): Promise<StocksResponse> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? Date.now;
  const quotes: Record<string, StockQuoteOut> = {};
  const indices: Record<string, IndexOut> = {};
  const used: string[] = [];

  // 1) TWSE
  try {
    const rows = await deps.fetchTwseQuotes(allSymbols);
    let any = false;
    for (const item of rows ?? []) {
      if (item?.c === 't00') {
        const y = parseVal(item.y), z = parseVal(item.z);
        const price = z ?? y;
        if (price === null || price <= 0) continue;
        const prev = y ?? price;
        indices['^TWII'] = { symbol: '^TWII', name: INDEX_NAMES['^TWII'], price, change: price - prev, changePercent: prev > 0 ? ((price - prev) / prev) * 100 : 0, prevClose: prev, volume: null };
        any = true;
        continue;
      }
      const sym = item?.c;
      if (!sym || !allSymbols.includes(sym)) continue;
      const z = parseVal(item.z), o = parseVal(item.o), y = parseVal(item.y), v = parseVal(item.v);
      const price = z ?? o ?? y;
      if (price === null || price <= 0) continue;
      const prev = y ?? price;
      const volume = v === null ? null : v * 1000; // MIS 的 v 單位是「張」
      const cur = quotes[sym];
      if (cur && (cur.volume ?? 0) >= (volume ?? 0)) continue; // tse / otc 兩個頻道只取有量的一筆
      quotes[sym] = { price, change: price - prev, changePercent: prev > 0 ? ((price - prev) / prev) * 100 : 0, prevClose: prev, volume, isLive: true, source: 'TWSE' };
      any = true;
    }
    if (any) used.push('TWSE Real-time API');
  } catch (err) {
    log('[TWSE API] 失敗', err);
  }

  // 2) Yahoo：只補 TWSE 沒有的代號與國際指數
  try {
    const missing = allSymbols.filter((s) => !quotes[s]);
    const wanted = [...missing.flatMap((s) => [`${s}.TW`, `${s}.TWO`]), ...INDEX_SYMBOLS.filter((i) => !indices[i])];
    if (wanted.length) {
      const rows = await deps.fetchYahooQuotes(wanted);
      let any = false;
      for (const item of rows ?? []) {
        const full = String(item?.symbol ?? '');
        const price = parseVal(item?.regularMarketPrice);
        if (price === null || price <= 0) continue;
        if (INDEX_SYMBOLS.includes(full)) {
          if (indices[full]) continue;
          const prev = parseVal(item.regularMarketPreviousClose) ?? price;
          indices[full] = { symbol: full, name: INDEX_NAMES[full] ?? full, price, change: parseVal(item.regularMarketChange) ?? price - prev, changePercent: parseVal(item.regularMarketChangePercent) ?? (prev > 0 ? ((price - prev) / prev) * 100 : 0), prevClose: prev, volume: parseVal(item.regularMarketVolume) };
          any = true;
          continue;
        }
        const sym = full.replace(/\.TWO$|\.TW$/, '');
        if (quotes[sym] || !allSymbols.includes(sym)) continue;
        const prev = parseVal(item.regularMarketPreviousClose) ?? price;
        quotes[sym] = { price, change: parseVal(item.regularMarketChange) ?? price - prev, changePercent: parseVal(item.regularMarketChangePercent) ?? (prev > 0 ? ((price - prev) / prev) * 100 : 0), prevClose: prev, volume: parseVal(item.regularMarketVolume), isLive: true, source: 'Yahoo' };
        any = true;
      }
      if (any) used.push('Yahoo Finance');
    }
  } catch (err) {
    log('[Yahoo Finance] 失敗', err);
  }

  // 3) ETF 官方揭示：補 ETF 市價與淨值（不含成交量，因此 volume = null）
  let etfMap: Record<string, EtfIndicatorItem> = {};
  try {
    for (const e of await deps.fetchEtfIndicators()) etfMap[e.id] = e;
  } catch (err) {
    log('[TWSE ETF] 失敗', err);
    etfMap = {};
  }

  const data: Record<string, StockQuoteOut | null> = {};
  const missingOut: string[] = [];
  let usedEtf = false;
  for (const sym of allSymbols) {
    const q = quotes[sym];
    const e = etfMap[sym];
    if (q) { data[sym] = { ...q, etfIndicator: etfOut(e) }; continue; }
    if (e && e.price > 0) {
      const prev = e.prevNav > 0 ? e.prevNav : e.price;
      data[sym] = { price: e.price, change: e.price - prev, changePercent: prev > 0 ? ((e.price - prev) / prev) * 100 : 0, prevClose: prev, volume: null, isLive: true, source: 'TWSE ETF', etfIndicator: etfOut(e) };
      usedEtf = true;
      continue;
    }
    data[sym] = null; // 所有來源皆失敗：顯示無資料，不再模擬
    missingOut.push(sym);
  }
  if (usedEtf) used.push('TWSE ETF');

  return {
    success: used.length > 0,
    source: used.length ? used.join(' + ') : '無資料',
    data,
    indices,
    missing: missingOut,
    fetchedAt: new Date(now()).toISOString(),
  };
}

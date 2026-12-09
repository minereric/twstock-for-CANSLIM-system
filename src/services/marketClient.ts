/**
 * React 前端的「唯一」行情入口：Supabase Edge Function `market-data`（以及 `etf-list`）。
 * 不經過 Express /api/stocks。fetcher 可注入，方便離線測試斷線情境。
 */
import type { Candle } from '../types';
import { parseMs } from '../utils/safeTime';
import { parseTwseHolidaySchedule, type TradingCalendar } from '../utils/tradingCalendar';

export interface EtfIndicator {
  kind: 'standard' | 'leveraged' | 'inverse' | 'active';
  nav: number; prevNav: number; navChange: number; navChangePercent: number;
  navSpread: number; discountPremium: number; date: string; time: string;
}
export interface LiveQuote {
  symbol: string; price: number; change: number; changePercent: number; prevClose: number;
  volume: number; open?: number; high?: number; low?: number;
  isLive: boolean; source: string;
  /** 上游揭示的報價時間；上游沒給或格式無效時為 null（不以抓取時間代替） */
  asOf: string | null;
  /** exchange＝asOf 來自上游；none＝無可用報價時間 */
  timeSource: 'exchange' | 'none';
  /** trade＝成交價；reference＝尚無成交（開盤／昨收等參考價） */
  priceBasis: 'trade' | 'reference';
  /** 後端抓取時間（只供顯示） */
  fetchedAt?: string;
  etf?: EtfIndicator;
}

/**
 * 正規化 market-data 回傳的單筆報價：
 *   - 只有後端明確標示 timeSource='exchange' 且時間可解析，asOf 才保留；
 *     舊版函式（未標示來源、可能以抓取時間代替）一律視為「無報價時間」→ 前端降級，不當成即時。
 *   - priceBasis 缺漏時視為成交價（舊版函式本就會被 timeSource 擋下）。
 */
export function normalizeLiveQuote(raw: any, fetchedAt?: string): LiveQuote | null {
  if (!raw || typeof raw !== 'object') return null;
  const price = Number(raw.price);
  if (!(price > 0)) return null;
  const t = parseMs(raw.asOf); // 無效或超出 Date 範圍 → NaN
  const exchange = raw.timeSource === 'exchange' && Number.isFinite(t);
  return {
    ...raw,
    price,
    isLive: raw.isLive === true,
    asOf: exchange ? raw.asOf : null,
    timeSource: exchange ? 'exchange' : 'none',
    priceBasis: raw.priceBasis === 'reference' ? 'reference' : 'trade',
    fetchedAt: typeof raw.fetchedAt === 'string' ? raw.fetchedAt : fetchedAt,
  } as LiveQuote;
}
export interface IndexQuote {
  symbol: string; name: string; price: number; change: number; changePercent: number; prevClose: number; volume: number; isLive: boolean;
}
export interface QuotesResponse {
  quotes: Record<string, LiveQuote>;
  indices: Record<string, IndexQuote>;
  source: string; liveCount: number; totalCount: number; fetchedAt: string;
}
export interface StockInfo { id: string; name: string; fullName: string; market: string; isEtf: boolean; price: number; prevClose: number }
export interface EtfListItem {
  id: string; name: string; kind: EtfIndicator['kind']; price: number; nav: number; navSpread: number; discountPremium: number;
  prevNav: number; navChange: number; navChangePercent: number; date: string; time: string; sourceUrl: string;
}

export type Fetcher = (url: string) => Promise<Response>;

export function createMarketClient(opts: { baseUrl: string; fetcher: Fetcher }) {
  const base = opts.baseUrl.replace(/\/$/, '');
  const fn = (qs: string) => `${base}/functions/v1/market-data?${qs}`;
  const get = opts.fetcher;

  async function fetchQuotes(symbols: string[]): Promise<QuotesResponse> {
    const uniq = [...new Set(symbols.filter(Boolean))];
    const chunks: string[][] = [];
    for (let i = 0; i < uniq.length; i += 80) chunks.push(uniq.slice(i, i + 80));
    const parts = await Promise.all(
      chunks.map(async (c) => {
        const res = await get(fn(`type=quotes&symbols=${encodeURIComponent(c.join(','))}`));
        if (!res.ok) throw new Error(`報價服務回應 ${res.status}`);
        const j = (await res.json()) as QuotesResponse & { success: boolean };
        const quotes: Record<string, LiveQuote> = {};
        for (const [k, v] of Object.entries(j.quotes ?? {})) {
          const nq = normalizeLiveQuote(v, j.fetchedAt);
          if (nq) quotes[k] = nq;
        }
        return { ...j, quotes };
      }),
    );
    return parts.reduce((acc, p) => ({
      quotes: { ...acc.quotes, ...(p.quotes ?? {}) },
      indices: { ...acc.indices, ...(p.indices ?? {}) },
      source: p.source, liveCount: acc.liveCount + (p.liveCount ?? 0), totalCount: acc.totalCount + (p.totalCount ?? 0), fetchedAt: p.fetchedAt,
    }), { quotes: {}, indices: {}, source: '', liveCount: 0, totalCount: 0, fetchedAt: '' } as QuotesResponse);
  }

  async function fetchHistory(symbols: string[]): Promise<{ data: Record<string, Candle[]>; failed: string[] }> {
    const uniq = [...new Set(symbols.filter(Boolean))];
    const chunks: string[][] = [];
    for (let i = 0; i < uniq.length; i += 20) chunks.push(uniq.slice(i, i + 20));
    const parts = await Promise.all(
      chunks.map(async (c) => {
        try {
          const res = await get(fn(`type=history&symbols=${encodeURIComponent(c.join(','))}`));
          if (!res.ok) return { data: {} as Record<string, Candle[]>, failed: c };
          const j = await res.json();
          return { data: (j.data ?? {}) as Record<string, Candle[]>, failed: (j.failed ?? []) as string[] };
        } catch {
          return { data: {} as Record<string, Candle[]>, failed: c };
        }
      }),
    );
    return { data: Object.assign({}, ...parts.map((p) => p.data)), failed: parts.flatMap((p) => p.failed) };
  }

  async function fetchInfo(symbol: string): Promise<StockInfo | null> {
    const res = await get(fn(`type=info&symbol=${encodeURIComponent(symbol)}`));
    if (!res.ok) return null;
    const j = await res.json();
    return j.success ? (j.info as StockInfo) : null;
  }

  async function fetchEtfList(): Promise<EtfListItem[]> {
    const res = await get(`${base}/functions/v1/etf-list`);
    if (!res.ok) throw new Error(`ETF 淨值服務回應 ${res.status}`);
    const j = await res.json();
    if (!j.success) throw new Error(j.error || 'ETF 淨值取得失敗');
    return j.data as EtfListItem[];
  }

  /**
   * 官方交易日曆（證交所休市日表，經 market-data 代理）。
   * 任何失敗（函式尚未部署此類型、上游斷線、格式不符）都回傳 null → 呼叫端將法人資料降級為「日曆待確認」。
   */
  async function fetchCalendar(years: number[]): Promise<TradingCalendar | null> {
    try {
      const res = await get(fn(`type=calendar&years=${years.join(',')}`));
      if (!res.ok) return null;
      const j = await res.json();
      if (!j?.success || !Array.isArray(j.rows) || !Array.isArray(j.years)) return null;
      return parseTwseHolidaySchedule(j.rows, j.years.map(Number), j.source || 'TWSE holidaySchedule');
    } catch {
      return null;
    }
  }

  return { fetchQuotes, fetchHistory, fetchInfo, fetchEtfList, fetchCalendar };
}
export type MarketClient = ReturnType<typeof createMarketClient>;

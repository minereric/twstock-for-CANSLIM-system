/**
 * 資料服務層：
 *  - 報價／歷史 K 線／標的查詢／交易日曆 → Supabase Edge Function `market-data`（React 唯一的行情入口，不走 Express /api/stocks）
 *  - 觀察清單、庫存、風險標籤、官方基本面／籌碼 → Supabase Postgres（RLS：只能讀寫自己的資料）
 *  - 預覽模式（services/mode.ts）：全部改由 preview/previewData.ts 的合成資料提供，完全不連 Supabase。
 */
import { supabase } from '../lib/supabase';
import { apiFetch } from '../api/http';
import type { Candle } from '../types';
import type { ChipRow, Fundamental, InstRow, RiskTag, RiskTagKind } from '../utils/riskEngine';
import type { TradingCalendar } from '../utils/tradingCalendar';
import { createMarketClient, type EtfListItem, type QuotesResponse, type StockInfo } from './marketClient';
import { isPreviewMode } from './mode';

export type { EtfIndicator, LiveQuote, IndexQuote, QuotesResponse, StockInfo, EtfListItem } from './marketClient';

const preview = () => import('../preview/previewData');
const market = () =>
  createMarketClient({ baseUrl: String(import.meta.env.VITE_SUPABASE_URL ?? ''), fetcher: (u) => apiFetch(u) });
const db = () => {
  if (isPreviewMode()) throw new Error('預覽模式不連線正式資料庫');
  if (!supabase) throw new Error('尚未設定 Supabase');
  return supabase;
};

/* ---------------- 市場資料 ---------------- */
export async function fetchQuotes(symbols: string[]): Promise<QuotesResponse> {
  return isPreviewMode() ? (await preview()).fetchQuotes(symbols) : market().fetchQuotes(symbols);
}
export async function fetchHistory(symbols: string[]): Promise<{ data: Record<string, Candle[]>; failed: string[] }> {
  return isPreviewMode() ? (await preview()).fetchHistory(symbols) : market().fetchHistory(symbols);
}
export async function fetchInfo(symbol: string): Promise<StockInfo | null> {
  return isPreviewMode() ? (await preview()).fetchInfo(symbol) : market().fetchInfo(symbol);
}
/** 全市場 ETF 官方即時預估淨值與折溢價（TWSE 揭示，約 360 檔） */
export async function fetchEtfList(): Promise<EtfListItem[]> {
  return isPreviewMode() ? (await preview()).fetchEtfList() : market().fetchEtfList();
}
/** 官方交易日曆；取不到時為 null（法人資料將降級為「日曆待確認」） */
export async function fetchTradingCalendar(now = Date.now()): Promise<TradingCalendar | null> {
  if (isPreviewMode()) return (await preview()).fetchCalendar();
  const y = Number(new Date(now + 8 * 3600e3).toISOString().slice(0, 4));
  return market().fetchCalendar([y - 1, y]);
}

/* ---------------- 觀察清單／庫存 ---------------- */
export interface WatchRow { stock_id: string; custom_name: string | null; note: string | null }
export interface HoldingRow { stock_id: string; shares: number; cost: number }

export async function loadPortfolio(): Promise<{ watch: WatchRow[]; holdings: HoldingRow[] }> {
  if (isPreviewMode()) return (await preview()).loadPortfolio();
  const [w, h] = await Promise.all([
    db().from('watchlist').select('stock_id,custom_name,note').order('created_at'),
    db().from('holdings').select('stock_id,shares,cost'),
  ]);
  if (w.error) throw w.error;
  if (h.error) throw h.error;
  return {
    watch: (w.data ?? []) as WatchRow[],
    holdings: (h.data ?? []).map((r: any) => ({ stock_id: r.stock_id, shares: Number(r.shares), cost: Number(r.cost) })),
  };
}
export async function saveWatch(rows: WatchRow[]) {
  if (isPreviewMode()) return (await preview()).saveWatch(rows);
  if (!rows.length) return;
  const { error } = await db().from('watchlist').upsert(rows, { onConflict: 'user_id,stock_id' });
  if (error) throw error;
}
export async function removeWatch(stockId: string) {
  if (isPreviewMode()) return (await preview()).removeWatch(stockId);
  const { error } = await db().from('watchlist').delete().eq('stock_id', stockId);
  if (error) throw error;
}
export async function saveHoldings(rows: HoldingRow[]) {
  if (isPreviewMode()) return (await preview()).saveHoldings(rows);
  if (!rows.length) return;
  const { error } = await db().from('holdings').upsert(
    rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })),
    { onConflict: 'user_id,stock_id' },
  );
  if (error) throw error;
}
export async function removeHolding(stockId: string) {
  if (isPreviewMode()) return (await preview()).removeHolding(stockId);
  const { error } = await db().from('holdings').delete().eq('stock_id', stockId);
  if (error) throw error;
}

/* ---------------- 官方資料與風險標籤 ---------------- */
export async function loadOfficial(ids: string[]) {
  if (isPreviewMode()) return (await preview()).loadOfficial(ids);
  const list = [...new Set(ids)];
  const [f, c, i, t] = await Promise.all([
    db().from('company_fundamentals').select('*').in('stock_id', list),
    db().from('chip_weekly').select('*').in('stock_id', list).order('data_date', { ascending: false }).limit(list.length * 8),
    db().from('institutional_daily').select('*').in('stock_id', list).order('trade_date', { ascending: false }).limit(list.length * 12),
    db().from('risk_tags').select('stock_id,tag,enabled,note,user_id'),
  ]);
  for (const r of [f, c, i, t]) if (r.error) throw r.error;
  return {
    fundamentals: (f.data ?? []) as Fundamental[],
    chip: (c.data ?? []) as ChipRow[],
    inst: (i.data ?? []) as InstRow[],
    tags: (t.data ?? []) as RiskTag[],
  };
}
export async function loadSyncStatus(): Promise<{ dataset: string; ran_at: string; ok: boolean }[]> {
  if (isPreviewMode()) return (await preview()).loadSyncStatus();
  const { data, error } = await db().from('sync_log').select('dataset,ran_at,ok').eq('ok', true).order('ran_at', { ascending: false }).limit(30);
  if (error) throw error;
  const seen = new Set<string>();
  return (data ?? []).filter((r: any) => (seen.has(r.dataset) ? false : (seen.add(r.dataset), true)));
}
/** 使用者自己的標籤：新增／修改／關閉預設（enabled=false） */
export async function setUserTag(stockId: string, tag: RiskTagKind, enabled: boolean, note?: string) {
  if (isPreviewMode()) return (await preview()).setUserTag(stockId, tag, enabled, note);
  const { data: u } = await db().auth.getUser();
  const uid = u.user?.id;
  if (!uid) throw new Error('尚未登入');
  const { data: ex } = await db().from('risk_tags').select('id').eq('user_id', uid).eq('stock_id', stockId).eq('tag', tag).maybeSingle();
  const row = { stock_id: stockId, tag, enabled, note: note ?? null };
  const res = ex
    ? await db().from('risk_tags').update(row).eq('id', ex.id)
    : await db().from('risk_tags').insert({ ...row, user_id: uid });
  if (res.error) throw res.error;
}
export async function deleteUserTag(stockId: string, tag: RiskTagKind) {
  if (isPreviewMode()) return (await preview()).deleteUserTag(stockId, tag);
  const { error } = await db().from('risk_tags').delete().eq('stock_id', stockId).eq('tag', tag).not('user_id', 'is', null);
  if (error) throw error;
}

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { computeIndicators, applyQuote, makeSkeletonStock, DEFAULT_PORTFOLIO } from './utils/stockUtils';
import type { RiskTagKind } from './utils/riskEngine';
import { fetchQuotes, fetchHistory, fetchInfo, loadPortfolio, saveWatch, removeWatch, saveHoldings, removeHolding, loadOfficial, loadSyncStatus, setUserTag, deleteUserTag, fetchTradingCalendar } from './services/data';
import { setOfficialData, setMarketCandles, setTradingCalendar, getTradingCalendar } from './utils/officialStore';
import type { TradingCalendar } from './utils/tradingCalendar';
import { createAlertTracker } from './utils/alertBaseline';
import { applyRoundQuote, processQuoteRound } from './utils/alertRound';
import { getIndicatorValue } from './utils/alertRules';
import { MAX_FUTURE_SKEW_MS } from './utils/freshness';
import { isPreviewMode } from './services/mode';
import MarketStatusBar from './components/MarketStatusBar';
import AlertDigest from './components/AlertDigest';
import HoldingsRiskList from './components/HoldingsRiskList';
import PortfolioActionDialog, { type ActionRequest, type ActionPayload, type ActionResult } from './components/PortfolioActionDialog';
import { applyOp, restoreEntry, normId, type PortfolioOp } from './utils/portfolioOps';
import PreviewBar from './components/PreviewBar';
import { isMarketOpen } from './utils/marketHours';
import { exportPortfolioXlsx } from './utils/exportPortfolio';
import { Stock, Candle, AlertRule, AlertLog, MarketState, IndicatorType, AlertCondition, GlobalIndex } from './types';
import PortfolioStats from './components/PortfolioStats';
import StockList from './components/StockList';
import StockDetailSidebar from './components/StockDetailSidebar';
import AlertManager from './components/AlertManager';
import ReportGenerator from './components/ReportGenerator';
import NotificationCenter, { playAlertSound, triggerBrowserNotification } from './components/NotificationCenter';
import { Sparkles, TrendingUp, TrendingDown, ArrowUpRight, Zap, Bell, Check, Info, Activity, LayoutDashboard, Briefcase, Trash2, Edit3, Save, Search, Plus, X, ChevronRight, CheckCircle2, RotateCcw } from 'lucide-react';
import EtfAnalysis from './components/EtfAnalysis';
import { TAIWAN_STOCKS_DATABASE, searchTaiwanStocks } from './data/taiwanStocks';


// Pre-populate some standard Taiwan stock monitoring rules
const defaultRules = (stocks: Stock[]): AlertRule[] => {
  if (isPreviewMode()) return []; // 預覽不建立指向真實代號的預設規則
  const tsmc = stocks.find(s => s.id === '2330');
  const qunchuang = stocks.find(s => s.id === '3481');
  const foxconn = stocks.find(s => s.id === '2317');
  
  return [
    {
      id: 'rule-1',
      stockId: '3481',
      stockName: '群創',
      indicator: 'price',
      condition: 'lt',
      value: 65.0,
      isActive: true,
      createdAt: new Date().toISOString()
    },
    {
      id: 'rule-2',
      stockId: '2330',
      stockName: '台積電',
      indicator: 'price',
      condition: 'gt',
      value: 2450,
      isActive: true,
      createdAt: new Date().toISOString()
    },
    {
      id: 'rule-3',
      stockId: '2317',
      stockName: '鴻海',
      indicator: 'rsi',
      condition: 'gt',
      value: 70,
      isActive: true,
      createdAt: new Date().toISOString()
    },
    {
      id: 'rule-4',
      stockId: '0050',
      stockName: '元大台灣50',
      indicator: 'ma_cross',
      condition: 'cross_up',
      value: 0,
      isActive: true,
      createdAt: new Date().toISOString()
    }
  ];
};

/** 兩段式確認按鈕：第一次點擊進入「確定？」狀態，3 秒內再點一次才執行（避免誤觸；不使用會被瀏覽器阻擋的 confirm()） */
function ConfirmButton({ label, confirmLabel, onConfirm, danger, title }: { label: string; confirmLabel: string; onConfirm: () => void; danger?: boolean; title?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      title={title}
      onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}
      className={`font-bold text-[10px] px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 border ${
        armed
          ? 'bg-rose-600 text-white border-rose-600'
          : danger
            ? 'text-rose-700 hover:bg-rose-50 border-rose-200'
            : 'text-amber-700 hover:bg-amber-50 border-amber-200'
      }`}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}

/** 瀏覽器暫存：預覽模式完全不讀寫（避免讀到真實庫存快取，也不把樣本寫進正式快取） */
const PREVIEW = isPreviewMode();
const store = {
  get: (k: string) => (PREVIEW ? null : localStorage.getItem(k)),
  set: (k: string, v: string) => { if (!PREVIEW) localStorage.setItem(k, v); },
  remove: (k: string) => { if (!PREVIEW) localStorage.removeItem(k); },
};

export default function App() {
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [selectedStockId, setSelectedStockId] = useState<string>('2330'); // Default to TSMC
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [logs, setLogs] = useState<AlertLog[]>([]);
  // 大盤資訊一律來自 TWSE/Yahoo 即時指數（^TWII），不再有任何模擬值
  const [market, setMarket] = useState<MarketState>({
    index: 0,
    change: 0,
    changePercent: 0,
    volume: 0,
    status: 'OPEN',
    simulationSpeed: 'paused'
  });
  const [toast, setToast] = useState<{ id: string; message: string; type: 'buy' | 'sell' | 'neutral' } | null>(null);

  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncSource, setSyncSource] = useState<string>("尚未連線");
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [globalIndices, setGlobalIndices] = useState<Record<string, GlobalIndex>>({});
  const [quoteMeta, setQuoteMeta] = useState({ liveCount: 0, totalCount: 0, stale: false });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [bootState, setBootState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bootError, setBootError] = useState<string>('');
  const [officialStatus, setOfficialStatus] = useState<{ dataset: string; ran_at: string }[]>([]);
  const [officialVersion, setOfficialVersion] = useState(0);
  const [calendar, setCalendar] = useState<TradingCalendar | null>(null);
  const [quoteAsOf, setQuoteAsOf] = useState<string | null>(null);
  const [homeTab, setHomeTab] = useState<'holdings' | 'watch'>('holdings'); // 官方資料或歷史 K 線更新時遞增，觸發風險／CAN SLIM 重算

  const stocksRef = useRef<Stock[]>([]);
  stocksRef.current = stocks;
  const rulesRef = useRef<AlertRule[]>([]);
  rulesRef.current = rules;
  const syncInFlight = useRef(false);
  // 警報比較基準：每檔只保留「上一輪的合格樣本」，斷線、漏回、逆序、重複都會重建，避免假穿越
  const alertTrackerRef = useRef(createAlertTracker());
  const [quoteFetchedAt, setQuoteFetchedAt] = useState<string | null>(null);

  const notify = (message: string, type: 'buy' | 'sell' | 'neutral' = 'neutral') =>
    setToast({ id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, message, type });

  /** 取得最新報價並合併進各股（同一天更新最後一根 K，新交易日新增一根）。自動輪詢與「更新報價」按鈕共用。 */
  const syncStockPrices = async (idsOverride?: string[]) => {
    if (syncInFlight.current) return;
    const ids = (idsOverride ?? stocksRef.current.map(s => s.id)).filter(Boolean);
    if (ids.length === 0) return;
    syncInFlight.current = true;
    setIsSyncing(true);
    try {
      const r = await fetchQuotes(ids);
      const now = Date.now();
      setSyncSource(r.source || 'TWSE');
      // 報價時間（上游揭示）與抓取時間分開：只取有上游時間、且不在未來的最大值
      const times = Object.values(r.quotes)
        .filter(q => q.timeSource === 'exchange' && q.asOf && Date.parse(q.asOf) - now <= MAX_FUTURE_SKEW_MS)
        .map(q => q.asOf as string)
        .sort((a, b) => Date.parse(a) - Date.parse(b));
      setQuoteAsOf(times.length ? times[times.length - 1] : null);
      setQuoteFetchedAt(r.fetchedAt || null);
      setLastSyncTime(new Date(now).toLocaleTimeString('zh-TW', { hour12: false }));
      setQuoteMeta({ liveCount: r.liveCount, totalCount: r.totalCount, stale: r.liveCount < r.totalCount });
      setSyncError(null);

      const idx = r.indices as Record<string, GlobalIndex & { isLive?: boolean }>;
      setGlobalIndices(idx);
      const twii = idx['^TWII'];
      if (twii && twii.price > 0) {
        setMarket(prev => ({ ...prev, index: twii.price, change: twii.change, changePercent: twii.changePercent }));
      }
      const round = processQuoteRound({
        tracker: alertTrackerRef.current, stocks: stocksRef.current, response: r,
        rules: rulesRef.current, now, calendar: getTradingCalendar(),
      });
      setStocks(cur => cur.map(s => applyRoundQuote(s, r, now)));
      fireTriggers(round.triggered);
    } catch (err) {
      console.error('Failed to sync quotes:', err);
      setSyncError(err instanceof Error ? err.message : '報價更新失敗');
      // 報價來源斷線：既有報價一律降為「非即時」，並清除所有警報比較基準（恢復後重建，不跨斷線比較）
      processQuoteRound({ tracker: alertTrackerRef.current, stocks: stocksRef.current, response: null, rules: [], now: Date.now() });
      setStocks(cur => cur.map(s => applyRoundQuote(s, null, Date.now())));
      setQuoteMeta(m => ({ ...m, stale: true }));
    } finally {
      syncInFlight.current = false;
      setIsSyncing(false);
    }
  };

  /** 載入 1 年日 K（Yahoo），並套用到各股。可針對部分代號（例如剛新增的標的）。 */
  const loadHistoryFor = async (ids: string[]) => {
    if (ids.length === 0) return;
    const { data } = await fetchHistory(ids);
    // 日 K 重新載入會改變指標基礎：這些代號的警報基準重建，避免把「資料更新」當成穿越
    alertTrackerRef.current.reset(Object.keys(data));
    if (data['0050']) setMarketCandles(data['0050']);
    setStocks(cur => cur.map(s => {
      const candles = data[s.id];
      if (!candles || candles.length === 0) return s.quoteStatus === 'loading' ? { ...s, quoteStatus: 'error' } : s;
      const base: Stock = { ...s, dailyCandles: candles, candleHistory: candles, history: candles.map(c => c.close), indicators: computeIndicators(candles) };
      if (s.price > 0) {
        return applyQuote(base, { price: s.price, changePercent: s.change, prevClose: s.prevClose, volume: s.volume, isLive: s.quoteStatus === 'live', asOf: s.quoteAsOf, timeSource: s.quoteTimeSource, priceBasis: s.quotePriceBasis, fetchedAt: s.quoteFetchedAt, receivedAt: s.quoteReceivedAt });
      }
      const last = candles[candles.length - 1];
      const prev = candles.length > 1 ? candles[candles.length - 2].close : last.close;
      return { ...base, price: last.close, prevClose: prev, change: prev > 0 ? Number((((last.close - prev) / prev) * 100).toFixed(2)) : 0, volume: last.volume, quoteStatus: 'stale' };
    }));
    setOfficialVersion(v => v + 1);
  };

  /** 載入官方基本面／集保／三大法人／風險標籤（Supabase 資料表） */
  const refreshOfficial = async (ids: string[]) => {
    try {
      const [o, st] = await Promise.all([loadOfficial(ids), loadSyncStatus().catch(() => [])]);
      setOfficialData({ fundamentals: o.fundamentals, chip: o.chip, inst: o.inst, tags: o.tags });
      setOfficialStatus(st);
      setOfficialVersion(v => v + 1);
    } catch (e) {
      console.warn('官方資料載入失敗：', e);
    }
  };

  /** 首次登入且資料庫完全沒有資料時，匯入本機舊資料或內建預設清單（只做一次） */
  const seedPortfolio = async () => {
    let watch: { stock_id: string; custom_name: string | null; note: string | null }[] = [];
    let holdings: { stock_id: string; shares: number; cost: number }[] = [];
    try {
      const raw = store.get('tw_stock_obs_stocks');
      const names: Record<string, string> = JSON.parse(store.get('tw_stock_custom_names') || '{}');
      if (raw) {
        const old: Stock[] = JSON.parse(raw);
        watch = old.filter(o => o.isObserved !== false || o.shares > 0).map(o => ({ stock_id: o.id, custom_name: names[o.id] ?? o.customName ?? null, note: null }));
        holdings = old.filter(o => o.shares > 0).map(o => ({ stock_id: o.id, shares: o.shares, cost: o.cost }));
      }
    } catch { /* 無舊資料 */ }
    if (watch.length === 0) {
      watch = DEFAULT_PORTFOLIO.map(d => ({ stock_id: d.id, custom_name: null, note: null }));
      holdings = DEFAULT_PORTFOLIO.filter(d => d.shares > 0).map(d => ({ stock_id: d.id, shares: d.shares, cost: d.cost }));
    }
    await saveWatch(watch);
    await saveHoldings(holdings);
    return { watch, holdings };
  };

  // 啟動：先用瀏覽器暫存的「精簡清單」立刻畫出畫面，再向 Supabase 取得正式資料 → 報價 → 歷史 K 線（平行載入）
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rawRules = store.get('tw_stock_obs_rules');
        const rawLogs = store.get('tw_stock_obs_logs');
        let nameMap: Record<string, string> = {};
        try {
          const slim = store.get('tw_stock_obs_slim');
          if (slim) {
            const arr = JSON.parse(slim) as { id: string; name: string; shares: number; cost: number; isHolding: boolean; isObserved: boolean; customName?: string }[];
            if (arr.length) setStocks(arr.map(a => makeSkeletonStock(a)));
          }
        } catch { /* ignore */ }

        let { watch, holdings } = await loadPortfolio();
        // 預覽模式的空清單就是空清單：不匯入內建預設持股，也不讀瀏覽器舊資料
        if (watch.length === 0 && holdings.length === 0 && !PREVIEW) {
          ({ watch, holdings } = await seedPortfolio());
          notify('已將你的觀察清單與庫存匯入資料庫（之後以資料庫為準，可跨裝置使用）。', 'buy');
        }
        store.set('tw_stock_obs_dbsynced', '1');
        store.remove('tw_stock_obs_stocks');
        if (cancelled) return;

        const ids = Array.from(new Set([...watch.map(w => w.stock_id), ...holdings.map(h => h.stock_id)]));
        nameMap = Object.fromEntries(DEFAULT_PORTFOLIO.map(d => [d.id, d.name]));
        const initial = ids.map(id => {
          const w = watch.find(x => x.stock_id === id);
          const h = holdings.find(x => x.stock_id === id);
          const prevName = stocksRef.current.find(x => x.id === id)?.name;
          return makeSkeletonStock({
            id,
            name: prevName || TAIWAN_STOCKS_DATABASE.find(t => t.id === id)?.name || nameMap[id] || id,
            customName: w?.custom_name,
            shares: h?.shares ?? 0,
            cost: h?.cost ?? 0,
            isHolding: !!h,
            isObserved: !!w,
          });
        });
        setStocks(initial);
        setRules(rawRules ? JSON.parse(rawRules) : defaultRules(initial));
        setLogs(rawLogs ? JSON.parse(rawLogs) : []);

        const histIds = Array.from(new Set([...ids, '0050']));
        const histPromise = loadHistoryFor(histIds).catch(e => console.warn('歷史 K 線載入失敗：', e));
        refreshOfficial(ids);
        // 官方交易日曆（法人十日檢核用）；取不到就維持 null → 法人分數降級為「日曆待確認」
        fetchTradingCalendar().then(c => { setTradingCalendar(c); setCalendar(c); setOfficialVersion(v => v + 1); }).catch(() => setTradingCalendar(null));
        // 報價最快：先出價格，歷史 K 線稍後補上
        await new Promise(r => setTimeout(r, 0));
        stocksRef.current = initial; // 讓首次報價請求一定帶到完整清單（state 尚未重繪）
        if (!initial.some(x => x.id === selectedStockId) && initial.length) setSelectedStockId((initial.find(x => x.isHolding) ?? initial[0]).id);
        await syncStockPrices(ids);
        if (cancelled) return;
        setBootState('ready');
        await histPromise;
      } catch (e) {
        console.error('啟動失敗：', e);
        if (!cancelled) {
          setBootError(e instanceof Error ? e.message : String(e));
          setBootState('error');
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 精簡清單快取（只存代號／股數／成本，不存 K 線，避免 localStorage 過大造成載入緩慢）
  useEffect(() => {
    if (stocks.length === 0) return;
    try {
      store.set('tw_stock_obs_slim', JSON.stringify(stocks.map(s => ({
        id: s.id, name: s.name, shares: s.shares, cost: s.cost, isHolding: !!s.isHolding, isObserved: s.isObserved !== false, customName: s.customName,
      }))));
    } catch { /* ignore */ }
  }, [stocks]);

  useEffect(() => { if (bootState === 'ready') store.set('tw_stock_obs_rules', JSON.stringify(rules)); }, [rules, bootState]);
  useEffect(() => { if (bootState === 'ready') store.set('tw_stock_obs_logs', JSON.stringify(logs)); }, [logs, bootState]);

  // 自動更新：盤中每 10 秒、休市每 5 分鐘；分頁隱藏時暫停，回到分頁立即更新一次
  useEffect(() => {
    if (bootState !== 'ready') return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(async () => {
        if (!document.hidden) await syncStockPrices();
        schedule();
      }, isMarketOpen() ? 10_000 : 300_000);
    };
    schedule();
    const onVisible = () => {
      if (document.hidden) alertTrackerRef.current.breakAll(); // 分頁隱藏期間沒有輪詢：回來後重建基準
      else syncStockPrices();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [bootState]);

  // 價格／指標警示：由 syncStockPrices 的 processQuoteRound 判斷（兩筆皆合格、時間嚴格向前、連續樣本）後才通知
  const fireTriggers = (list: { rule: AlertRule; next: Stock }[]) => {
    if (list.length === 0) return;
    const triggered: AlertLog[] = list.map(({ rule, next: ns }) => ({
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      stockId: ns.id, stockName: ns.name, indicator: rule.indicator, condition: rule.condition,
      triggerValue: rule.value, currentValue: Number(getIndicatorValue(ns, rule.indicator).toFixed(2)),
      timestamp: new Date().toLocaleTimeString('zh-TW', { hour12: false }), isRead: false,
    }));
    const t = triggered[0];
    setLogs(l => [...triggered, ...l]);
    const up = t.condition === 'gt' || t.condition === 'cross_up';
    if (!PREVIEW) playAlertSound(up ? 'buy' : 'sell'); // 預覽模式不發出音效與瀏覽器通知
    if (!PREVIEW) triggerBrowserNotification('台灣股市觀察警示', `台股警報: ${t.stockName}(${t.stockId}) 已${up ? '向上突破' : '跌破'}設定值！當前數值: ${t.currentValue}`);
    notify(`${t.stockName} (${t.stockId}) 觸發指標警示！`, up ? 'buy' : 'sell');
  };

  // Clean toast after timeout
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // Rule operations
  const handleAddRule = (newRule: Omit<AlertRule, 'id' | 'createdAt'>) => {
    const rule: AlertRule = {
      ...newRule,
      id: `rule-${Date.now()}`,
      createdAt: new Date().toISOString()
    };
    setRules(prev => [rule, ...prev]);
  };

  const handleToggleRule = (id: string) => {
    setRules(prev => prev.map(r => r.id === id ? { ...r, isActive: !r.isActive } : r));
  };

  const handleDeleteRule = (id: string) => {
    setRules(prev => prev.filter(r => r.id !== id));
  };

  // Log operations
  const handleMarkAsRead = (id: string) => {
    setLogs(prev => prev.map(l => l.id === id ? { ...l, isRead: true } : l));
  };

  const handleMarkAllAsRead = () => {
    setLogs(prev => prev.map(l => ({ ...l, isRead: true })));
  };

  const handleClearLogs = () => {
    setLogs([]);
  };

  /* ---------- 觀察／庫存：共用操作（樂觀更新 → 等待結果 → 失敗只回復該列） ---------- */
  const [actionReq, setActionReq] = useState<ActionRequest | null>(null);

  const persistOp = async (op: PortfolioOp) => {
    const id = normId(op.id);
    switch (op.type) {
      case 'watch_add': {
        const cur = stocksRef.current.find(s => s.id === id);
        return saveWatch([{ stock_id: id, custom_name: cur?.customName ?? null, note: null }]);
      }
      case 'watch_remove': return removeWatch(id);
      case 'holding_upsert': return saveHoldings([{ stock_id: id, shares: op.shares, cost: op.cost }]);
      case 'holding_clear': return saveHoldings([{ stock_id: id, shares: 0, cost: 0 }]);
      case 'holding_remove': return removeHolding(id);
    }
  };

  const runOp = async (op: PortfolioOp): Promise<ActionResult> => {
    const snapshot = stocksRef.current;
    let next: Stock[];
    try { next = applyOp(snapshot, op); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : '輸入無效' }; }
    stocksRef.current = next;
    setStocks(cur => applyOp(cur, op));
    try {
      await persistOp(op);
      return { ok: true };
    } catch (e) {
      console.error(e);
      setStocks(cur => restoreEntry(cur, snapshot, op.id));
      stocksRef.current = restoreEntry(stocksRef.current, snapshot, op.id);
      return { ok: false, error: e instanceof Error ? e.message : '資料庫錯誤' };
    }
  };

  const afterRemoval = (id: string) => {
    if (selectedStockId === id && !stocksRef.current.some(s => s.id === id)) {
      const first = stocksRef.current[0];
      if (first) setSelectedStockId(first.id);
    }
  };

  const handleAction = async (req: ActionRequest, p: ActionPayload): Promise<ActionResult> => {
    if (req.kind === 'watch_remove' || req.kind === 'holding_remove' || req.kind === 'holding_clear') {
      const st = stocksRef.current.find(s => s.id === normId(req.id));
      const r = await runOp({ type: req.kind, id: req.id });
      if (r.ok) {
        setActionReq(null);
        afterRemoval(normId(req.id));
        notify(req.kind === 'watch_remove' ? `已移除觀察：${st?.name ?? req.id}` : req.kind === 'holding_remove' ? `已刪除庫存：${st?.name ?? req.id}` : `已清空股數（保留列）：${st?.name ?? req.id}`);
      }
      return r;
    }
    if (req.kind === 'holding_add' || req.kind === 'holding_edit') {
      const id = normId(p.id ?? '');
      const existing = stocksRef.current.find(s => s.id === id);
      let stock: Stock | undefined;
      if (!existing) {
        const built = await buildStock(id, p.names?.[id] ?? '', { isObserved: false, isHolding: true });
        if (!built) return { ok: false, error: `查無代號「${id}」` };
        stock = built;
      }
      const r = await runOp({ type: 'holding_upsert', id, shares: p.shares ?? NaN, cost: p.cost ?? NaN, stock });
      if (r.ok) {
        setActionReq(null);
        notify(`${req.kind === 'holding_edit' ? '已更新庫存' : existing?.isHolding ? '已更新庫存' : '已新增庫存'}：${(existing ?? stock)!.name}（${id}）${(p.shares ?? 0).toLocaleString('zh-TW')} 股`, 'buy');
        if (stock) refreshOfficial([...stocksRef.current.map(s => s.id), id]);
      }
      return r;
    }
    // watch_add（可多檔）
    const ids = p.ids ?? [];
    const failed: string[] = [];
    let added = 0;
    for (const id of ids) {
      const existing = stocksRef.current.find(s => s.id === id);
      let stock: Stock | undefined;
      if (!existing) {
        const built = await buildStock(id, p.names?.[id] ?? '', { isObserved: true, isHolding: false });
        if (!built) { failed.push(`${id}（查無代號）`); continue; }
        if (req.etfOnly && !built.etfDetails) { failed.push(`${id}（不是 ETF）`); continue; }
        stock = built;
      }
      const r = await runOp({ type: 'watch_add', id, stock });
      if (r.ok) added++; else failed.push(`${id}（${r.error}）`);
    }
    if (added > 0) refreshOfficial(stocksRef.current.map(s => s.id));
    if (failed.length === 0) {
      setActionReq(null);
      notify(`已加入觀察 ${added} 檔`);
      return { ok: true };
    }
    if (added > 0) notify(`已加入觀察 ${added} 檔；未加入：${failed.join('、')}`, 'sell');
    return { ok: false, error: `未加入：${failed.join('、')}` };
  };

  /** 明細側欄的持股編輯：股數 0 視為清空（保留列）；其他一律驗證後寫入 */
  const handleUpdatePortfolio = async (id: string, shares: number, cost: number) => {
    const r = shares === 0 ? await runOp({ type: 'holding_clear', id }) : await runOp({ type: 'holding_upsert', id, shares, cost });
    notify(r.ok ? '已更新庫存。' : `儲存失敗：${r.error}`, r.ok ? 'neutral' : 'sell');
  };

  const handleExportHoldings = async () => {
    const r = await exportPortfolioXlsx(stocks);
    notify(r ? `已匯出 ${r.count} 檔持股（不含股數為 0）：${r.fileName}` : '目前沒有股數大於 0 的持股可匯出。', r ? 'buy' : 'neutral');
  };

  const [currentView, setCurrentView] = useState<'dashboard' | 'inventory' | 'etf'>('dashboard');

  const [editingStockId, setEditingStockId] = useState<string | null>(null);
  const [editShares, setEditShares] = useState<number>(0);
  const [editCost, setEditCost] = useState<number>(0);

  // Enhanced Inventory Holding Input & Auto-matching state
  const [invInputMode, setInvInputMode] = useState<'input' | 'select'>('input');
  const [invInputQuery, setInvInputQuery] = useState('');
  const [invMatchedInfo, setInvMatchedInfo] = useState<{ id: string; name: string; price: number; category?: string; market?: string } | null>(null);
  const [isSearchingInvOnline, setIsSearchingInvOnline] = useState(false);
  const [invSelectId, setInvSelectId] = useState('');
  const [invShares, setInvShares] = useState('');
  const [invCost, setInvCost] = useState('');
  const [isSubmittingInventory, setIsSubmittingInventory] = useState(false);
  const [invDropdownOpen, setInvDropdownOpen] = useState(false);
  const [lastAddedHolding, setLastAddedHolding] = useState<{ id: string; name: string; shares: number; cost: number } | null>(null);

  // 輸入代號或名稱時自動比對（名稱與現價皆來自 TWSE 即時查詢，不使用任何預設價）
  useEffect(() => {
    const q = invInputQuery.trim();
    if (!q) {
      setInvMatchedInfo(null);
      setIsSearchingInvOnline(false);
      return;
    }
    const codeMatch = q.match(/^([0-9A-Za-z.]+)\s*(.*)$/);
    const parsedCode = codeMatch ? codeMatch[1].toUpperCase() : '';
    const parsedName = codeMatch && codeMatch[2] ? codeMatch[2].trim() : '';

    const inStocks = stocks.find(s =>
      (parsedCode && s.id.toUpperCase() === parsedCode) || s.id.toUpperCase() === q.toUpperCase() ||
      s.name === q || (parsedName && s.name === parsedName)
    );
    if (inStocks) {
      setInvMatchedInfo({
        id: inStocks.id, name: inStocks.name, price: inStocks.price,
        category: inStocks.etfDetails?.category || '個股', market: inStocks.etfDetails ? 'ETF' : '台股'
      });
      if ((!invCost || invCost === '0') && (inStocks.cost > 0 || inStocks.price > 0)) {
        setInvCost((inStocks.cost > 0 ? inStocks.cost : inStocks.price).toString());
      }
      return;
    }

    const localMatch = TAIWAN_STOCKS_DATABASE.find(s =>
      (parsedCode && s.id.toUpperCase() === parsedCode) || s.id.toUpperCase() === q.toUpperCase() ||
      s.name === q || (parsedName && s.name === parsedName) || s.name.includes(q)
    );
    const targetLookup = localMatch ? localMatch.id : (parsedCode || q.toUpperCase());
    if (localMatch) {
      setInvMatchedInfo({ id: localMatch.id, name: localMatch.name, price: 0, category: localMatch.category, market: localMatch.market });
    }
    if (/^[A-Z0-9.]+$/i.test(targetLookup) && targetLookup.length >= 3) {
      let alive = true;
      setIsSearchingInvOnline(true);
      const timer = setTimeout(async () => {
        try {
          const info = await fetchInfo(targetLookup);
          if (!alive) return;
          if (info) {
            setInvMatchedInfo({ id: info.id, name: info.name, price: info.price || 0, category: info.isEtf ? 'ETF' : '個股', market: info.market });
            if ((!invCost || invCost === '0') && info.price > 0) setInvCost(info.price.toString());
          } else if (!localMatch) {
            setInvMatchedInfo(null);
          }
        } catch { /* ignore */ }
        finally { if (alive) setIsSearchingInvOnline(false); }
      }, 250);
      return () => { alive = false; clearTimeout(timer); };
    }
    if (!localMatch) setInvMatchedInfo(null);
  }, [invInputQuery, stocks]);

  /** 建立一檔新標的：同時查名稱、1 年日 K、即時報價；查無代號時回傳 null（不再用隨機價格充數） */
  const buildStock = async (id: string, nameHint: string, extra: { shares?: number; cost?: number; isHolding?: boolean; isObserved?: boolean; customName?: string | null }): Promise<Stock | null> => {
    const [info, hist, qs] = await Promise.all([
      fetchInfo(id).catch(() => null),
      fetchHistory([id]).catch(() => ({ data: {} as Record<string, import('./types').Candle[]>, failed: [id] })),
      fetchQuotes([id]).catch(() => null),
    ]);
    const candles = hist.data[id] ?? [];
    const quote = qs?.quotes[id];
    if (!info && candles.length === 0 && !(quote && quote.price > 0)) return null;
    let st = makeSkeletonStock({ id, name: info?.name || nameHint || id, ...extra });
    if (candles.length > 0) st = { ...st, dailyCandles: candles, candleHistory: candles, history: candles.map(c => c.close), indicators: computeIndicators(candles) };
    if (quote && quote.price > 0) st = applyQuote(st, { ...quote, receivedAt: Date.now() });
    else if (candles.length > 0) {
      const last = candles[candles.length - 1];
      const prev = candles.length > 1 ? candles[candles.length - 2].close : last.close;
      st = { ...st, price: last.close, prevClose: prev, change: prev > 0 ? Number((((last.close - prev) / prev) * 100).toFixed(2)) : 0, volume: last.volume, quoteStatus: 'stale' };
    } else if (info && info.price > 0) {
      st = { ...st, price: info.price, prevClose: info.prevClose, quoteStatus: 'stale' };
    }
    return st;
  };

  const parseCodeFromQuery = (raw: string) => {
    const t = raw.trim();
    const m = t.match(/^([0-9A-Za-z.]+)/);
    const code = m ? m[1].toUpperCase() : '';
    const local = TAIWAN_STOCKS_DATABASE.find(s => (code && s.id.toUpperCase() === code) || s.id.toUpperCase() === t.toUpperCase() || s.name === t);
    return { id: local ? local.id : (code || t.toUpperCase()), local };
  };

  const handleSetTag = async (stockId: string, tag: RiskTagKind, enabled: boolean) => {
    try {
      if (enabled) await setUserTag(stockId, tag, true);
      else await setUserTag(stockId, tag, false); // 以 enabled=false 覆寫系統預設，亦可關閉預設標籤
      await refreshOfficial(stocksRef.current.map(x => x.id));
    } catch (e) { notify(`標籤更新失敗：${e instanceof Error ? e.message : '資料庫錯誤'}`, 'sell'); }
  };

  const handleUpdateStockName = async (id: string, newName: string) => {
    const cleanId = id.trim().toUpperCase();
    const cleanName = newName.trim();
    if (!cleanName) return;
    const cur = stocksRef.current.find(s => s.id === cleanId);
    try {
      if (cur && cur.isObserved !== false) await saveWatch([{ stock_id: cleanId, custom_name: cleanName, note: null }]);
    } catch (e) { notify(`儲存失敗：${e instanceof Error ? e.message : '資料庫錯誤'}`, 'sell'); return; }
    setStocks(prev => prev.map(s => s.id === cleanId ? { ...s, name: cleanName, customName: cleanName } : s));
    setRules(prev => prev.map(r => r.stockId === cleanId ? { ...r, stockName: cleanName } : r));
    notify(`已更新代號 ${cleanId} 名稱為「${cleanName}」`);
  };

  const handleResetStockName = async (id: string) => {
    const cleanId = id.trim().toUpperCase();
    const info = await fetchInfo(cleanId).catch(() => null);
    const defaultName = info?.name || TAIWAN_STOCKS_DATABASE.find(s => s.id.toUpperCase() === cleanId)?.name || cleanId;
    const cur = stocksRef.current.find(s => s.id === cleanId);
    try {
      if (cur && cur.isObserved !== false) await saveWatch([{ stock_id: cleanId, custom_name: null, note: null }]);
    } catch (e) { notify(`儲存失敗：${e instanceof Error ? e.message : '資料庫錯誤'}`, 'sell'); return; }
    setStocks(prev => prev.map(s => { if (s.id !== cleanId) return s; const u = { ...s, name: defaultName }; delete u.customName; return u; }));
    setRules(prev => prev.map(r => r.stockId === cleanId ? { ...r, stockName: defaultName } : r));
    notify(`已重設代號 ${cleanId} 名稱為預設「${defaultName}」`);
  };

  // Map active rules count per stock ID to show on the stock list table
  const rulesCountMap = rules.reduce((acc, rule) => {
    if (rule.isActive) {
      acc[rule.stockId] = (acc[rule.stockId] || 0) + 1;
    }
    return acc;
  }, {} as Record<string, number>);

  const selectedStock = stocks.find(s => s.id === selectedStockId);

  if (bootState !== 'ready') {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50">
        {PREVIEW && <PreviewBar />}
        <div className="flex-1 flex items-center justify-center p-6 text-center">
        {bootState === 'loading' ? (
          <span role="status" className="text-sm text-slate-600">正在載入觀察清單與庫存…</span>
        ) : (
          <div className="max-w-sm space-y-3">
            <p className="text-sm font-bold text-rose-600">資料載入失敗</p>
            <p className="text-xs text-slate-500 break-words">{bootError}</p>
            <p className="text-[11px] text-slate-400">免費版 Supabase 專案閒置會自動暫停，請至 Supabase 後台 Restore 後重試。</p>
            <button onClick={() => window.location.reload()} className="px-4 py-2 bg-indigo-600 text-white text-xs font-black rounded-xl cursor-pointer">重新載入</button>
          </div>
        )}
        </div>
      </div>
    );
  }

  const holdingCount = stocks.filter(s => s.isHolding).length;
  const watchCount = stocks.filter(s => s.isObserved !== false).length;
  const selectFromHome = (id: string) => {
    setSelectedStockId(id);
    const st = stocksRef.current.find(x => x.id === id);
    if (st) setHomeTab(st.isHolding ? 'holdings' : 'watch');
    // 手機：選取後捲到明細
    if (window.innerWidth < 1024) setTimeout(() => document.getElementById('detail-sec')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const NAV: { id: typeof currentView; label: string; icon: React.ReactNode }[] = [
    { id: 'dashboard', label: '觀測台', icon: <LayoutDashboard className="w-4 h-4" aria-hidden="true" /> },
    { id: 'inventory', label: '庫存管理', icon: <Briefcase className="w-4 h-4" aria-hidden="true" /> },
    { id: 'etf', label: 'ETF', icon: <TrendingUp className="w-4 h-4" aria-hidden="true" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans antialiased pb-12 selection:bg-indigo-100 selection:text-indigo-900">
      {PREVIEW && <PreviewBar />}

      {/* 頁首：名稱、導覽、通知 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center gap-3 sm:gap-6">
          <h1 className="text-base font-bold text-slate-900 whitespace-nowrap">
            交易觀測台<span className="hidden sm:inline text-xs font-normal text-slate-500 ml-2">台股觀察與警報</span>
          </h1>
          <nav aria-label="主要頁面" className="flex-1 min-w-0">
            <ul className="flex gap-1">
              {NAV.map(n => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => setCurrentView(n.id)}
                    aria-current={currentView === n.id ? 'page' : undefined}
                    className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer ${
                      currentView === n.id ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <span className="hidden sm:inline">{n.icon}</span>{n.label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <NotificationCenter
            logs={logs}
            onMarkAsRead={handleMarkAsRead}
            onMarkAllAsRead={handleMarkAllAsRead}
            onClearLogs={handleClearLogs}
          />
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 flex flex-col gap-4 sm:gap-6 w-full flex-1 min-w-0">

        {/* 提示訊息 */}
        {toast && (
          <div role="status" aria-live="polite" className="fixed top-16 right-4 left-4 sm:left-auto z-50 sm:max-w-sm bg-white border border-slate-300 rounded-xl p-3 shadow-lg flex items-start gap-3">
            <Bell className="w-4 h-4 mt-0.5 text-indigo-700 shrink-0" aria-hidden="true" />
            <p className="text-sm text-slate-800">{toast.message}</p>
          </div>
        )}

        {/* ======================================= */}
        {/* VIEW 1: 觀測台                          */}
        {/* ======================================= */}
        {currentView === 'dashboard' && (
          <div className="space-y-4 sm:space-y-6">
            {/* 1. 市場狀態、來源與資料截至時間 */}
            <MarketStatusBar
              indices={globalIndices}
              source={syncSource}
              quoteAsOf={quoteAsOf}
              fetchedAt={quoteFetchedAt}
              liveCount={quoteMeta.liveCount}
              totalCount={quoteMeta.totalCount}
              syncError={syncError}
              isSyncing={isSyncing}
              onRefresh={() => syncStockPrices()}
              calendar={calendar}
              officialStatus={officialStatus}
            />

            {/* 2. 警報重點 */}
            <AlertDigest stocks={stocks} version={officialVersion} logs={logs} onSelect={selectFromHome} />

            {/* 3. 庫存風險 ／ 自選觀察（分開呈現，可切換）＋ 明細 */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 items-start w-full">
              <div className="lg:col-span-2 flex flex-col gap-3 min-w-0">
                <div role="tablist" aria-label="清單切換" className="inline-flex self-start bg-slate-100 border border-slate-200 rounded-xl p-1">
                  {([['holdings', `庫存風險（${holdingCount}）`], ['watch', `自選觀察（${watchCount}）`]] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      id={`tab-${id}`}
                      aria-selected={homeTab === id}
                      aria-controls={`panel-${id}`}
                      onClick={() => setHomeTab(id)}
                      className={`px-4 py-2 rounded-lg text-sm font-bold cursor-pointer ${homeTab === id ? 'bg-white text-slate-900 border border-slate-300' : 'text-slate-600 hover:text-slate-900'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div role="tabpanel" id="panel-holdings" aria-labelledby="tab-holdings" hidden={homeTab !== 'holdings'}>
                  <HoldingsRiskList
                    stocks={stocks}
                    version={officialVersion}
                    selectedStockId={selectedStockId}
                    onSelect={selectFromHome}
                    onManage={() => setCurrentView('inventory')}
                  />
                </div>
                <div role="tabpanel" id="panel-watch" aria-labelledby="tab-watch" hidden={homeTab !== 'watch'}>
                  <StockList
                    stocks={stocks.filter(s => s.isObserved !== false)}
                    selectedStockId={selectedStockId}
                    onSelectStock={selectFromHome}
                    rulesCountMap={rulesCountMap}
                    onRequestAdd={() => setActionReq({ kind: 'watch_add' })}
                    onRemoveStock={(id) => setActionReq({ kind: 'watch_remove', id })}
                    onUpdateStockName={handleUpdateStockName}
                    onResetStockName={handleResetStockName}
                    officialVersion={officialVersion}
                    onSetTag={handleSetTag}
                  />
                </div>
              </div>

              <div id="detail-sec" className="lg:col-span-1 flex flex-col min-w-0 scroll-mt-16">
                {selectedStock ? (
                  <StockDetailSidebar
                    stock={selectedStock}
                    stocks={stocks}
                    onUpdatePortfolio={handleUpdatePortfolio}
                    onUpdateStockName={handleUpdateStockName}
                    onResetStockName={handleResetStockName}
                  />
                ) : (
                  <div className="min-h-[200px] flex items-center justify-center bg-white rounded-2xl border border-slate-200 p-6 text-center">
                    <span className="text-slate-600 text-sm">{stocks.length === 0 ? '清單是空的：請在「自選觀察」搜尋加入，或到「庫存管理」新增持股。' : '請點選清單中的標的以檢視明細與圖表'}</span>
                  </div>
                )}
              </div>
            </section>

            {/* 4. 提醒設定 */}
            <section id="alert-settings-sec" className="w-full">
              <AlertManager
                stocks={stocks}
                rules={rules}
                onAddRule={handleAddRule}
                onToggleRule={handleToggleRule}
                onDeleteRule={handleDeleteRule}
              />
            </section>
          </div>
        )}

        {/* ======================================= */}
        {/* VIEW 2: PORTFOLIO INVENTORY             */}
        {/* ======================================= */}
        {currentView === 'inventory' && (
          <div className="space-y-6 animate-fade-in">
            {/* Newly Added Holding Success Banner with Direct Jump to Dashboard */}
            {lastAddedHolding && (
              <div className="bg-indigo-50 border border-indigo-200/80 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fade-in shadow-xs">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <Sparkles className="w-5 h-5 text-amber-300" />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-slate-900 flex items-center gap-2">
                      <span>持股新增成功：{lastAddedHolding.name} ({lastAddedHolding.id})</span>
                      <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full font-mono font-bold">
                        已同步登錄 {lastAddedHolding.shares.toLocaleString()} 股 · 成本 NT$ {lastAddedHolding.cost}
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      儀表板已同步自動增加該標的之即時行情、走勢圖、均線/KD/RSI 技術指標與 CAN SLIM 報告！
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => {
                      setSelectedStockId(lastAddedHolding.id);
                      setCurrentView('dashboard');
                    }}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs px-3.5 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    <span>前往儀表板檢視資訊</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setLastAddedHolding(null)}
                    className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
                    title="關閉提示"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Portfolio Stats Section */}
            <section id="portfolio-stats-sec">
              <PortfolioStats
                stocks={stocks}
                market={market}
                dataStatus={{
                  source: syncSource, liveCount: quoteMeta.liveCount, totalCount: quoteMeta.totalCount,
                  lastSync: lastSyncTime, stale: quoteMeta.stale || !!syncError, marketOpen: isMarketOpen(), official: officialStatus,
                }}
                onNavigateToDashboard={(id) => {
                  setSelectedStockId(id);
                  setCurrentView('dashboard');
                }}
                onSelectStock={(id) => {
                  setSelectedStockId(id);
                  setCurrentView('dashboard');
                }}
              />
            </section>

            {/* 新增庫存持股功能 (可自行輸入股票代碼，如新增3293鈊象，並予以對應) */}
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-900 text-sm">庫存管理</h3>
                <p className="text-xs text-slate-600 mt-0.5">新增庫存只建立庫存列，不會加入觀察清單；股數須為正整數，成本為 0 以上的數字。</p>
              </div>
              <button type="button" onClick={() => setActionReq({ kind: 'holding_add' })} data-testid="btn-holding-add"
                className="min-h-10 px-4 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                <Plus aria-hidden="true" className="w-4 h-4" /> 新增庫存
              </button>
            </section>

            {/* Portfolio detail list card */}
            <section className="bg-white border border-slate-200/80 rounded-2xl shadow-sm p-4 sm:p-5 space-y-4">
              <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
                <div>
                  <h3 className="font-black text-slate-900 text-sm font-display flex items-center gap-2">
                    <Briefcase className="w-4 h-4 text-indigo-600" />
                    <span>庫存持股明細</span>
                    <button
                      onClick={handleExportHoldings}
                      className="ml-2 text-[10px] font-black px-2.5 py-1 rounded-lg border border-emerald-200 text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                      title="匯出為 Excel (.xlsx)，不含股數為 0 的股票"
                    >
                      匯出 .xlsx
                    </button>
                  </h3>
                  <p className="text-xs text-slate-500">管理目前持股與平均成本，表頭依序為：今餘股數、現價、平均成本、未實現損益與損益率。</p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-400 text-[10px] font-black uppercase tracking-wider bg-slate-50/50">
                      <th className="py-3 px-4">股名與代號</th>
                      <th className="py-3 px-4">今餘股數</th>
                      <th className="py-3 px-4">現價</th>
                      <th className="py-3 px-4">平均成本</th>
                      <th className="py-3 px-4">未實現損益</th>
                      <th className="py-3 px-4">未實現損益率</th>
                      <th className="py-3 px-4 text-center">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stocks.filter(s => s.isHolding).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-slate-400 font-medium text-xs">
                          目前無任何庫存持股。請在上方「新增庫存持股」輸入股票代碼 (如 3293 鈊象) 進行新增，或在儀表板點選個股設定持股部位。
                        </td>
                      </tr>
                    ) : (
                      stocks.filter(s => s.isHolding).map(stock => {
                        const isEditing = editingStockId === stock.id;
                        const pnl = (stock.price - stock.cost) * stock.shares;
                        const pnlPct = stock.cost > 0 ? ((stock.price - stock.cost) / stock.cost) * 100 : 0;

                        return (
                          <tr key={stock.id} className="border-b border-slate-100 hover:bg-slate-50 transition-colors text-xs">
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900">{stock.name}</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">{stock.id}</div>
                            </td>
                            <td className="py-3 px-4">
                              {isEditing ? (
                                <input
                                  type="number"
                                  value={editShares}
                                  onChange={(e) => setEditShares(Number(e.target.value))}
                                  className="w-24 px-2 py-1 border border-slate-200 rounded-lg font-bold text-slate-700 font-mono text-xs focus:outline-none focus:border-indigo-500"
                                />
                              ) : (
                                <span className="font-mono font-bold text-slate-800">{stock.shares.toLocaleString()} 股</span>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono font-bold text-slate-800">
                              NT$ {stock.price.toFixed(2)}
                            </td>
                            <td className="py-3 px-4 font-mono">
                              {isEditing ? (
                                <input
                                  type="number"
                                  step="0.1"
                                  value={editCost}
                                  onChange={(e) => setEditCost(Number(e.target.value))}
                                  className="w-24 px-2 py-1 border border-slate-200 rounded-lg font-bold text-slate-700 font-mono text-xs focus:outline-none focus:border-indigo-500"
                                />
                              ) : (
                                <span className="font-bold text-slate-600">NT$ {stock.cost.toFixed(2)}</span>
                              )}
                            </td>
                            <td className={`py-3 px-4 font-mono font-bold ${pnl >= 0 ? 'text-up' : 'text-down'}`}>
                              {pnl >= 0 ? '+' : ''}{Math.round(pnl).toLocaleString()}
                            </td>
                            <td className={`py-3 px-4 font-mono font-bold ${pnlPct >= 0 ? 'text-up' : 'text-down'}`}>
                              {pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}%
                            </td>
                            <td className="py-3 px-4 text-center">
                              <div className="flex flex-wrap justify-center items-center gap-1.5">
                                <button type="button" onClick={() => { setSelectedStockId(stock.id); setCurrentView('dashboard'); }}
                                  className="min-h-9 text-slate-700 hover:bg-slate-50 font-bold text-[11px] px-2.5 rounded-md border border-slate-300 cursor-pointer inline-flex items-center gap-1">
                                  <LayoutDashboard aria-hidden="true" className="w-3 h-3" /> 明細
                                </button>
                                <button type="button" onClick={() => setActionReq({ kind: 'holding_edit', id: stock.id })}
                                  className="min-h-9 text-indigo-700 hover:bg-indigo-50 font-bold text-[11px] px-2.5 rounded-md border border-indigo-200 cursor-pointer inline-flex items-center gap-1">
                                  <Edit3 aria-hidden="true" className="w-3 h-3" /> 編輯庫存
                                </button>
                                <button type="button" disabled={stock.shares === 0} onClick={() => setActionReq({ kind: 'holding_clear', id: stock.id })}
                                  className="min-h-9 text-slate-700 hover:bg-slate-50 font-bold text-[11px] px-2.5 rounded-md border border-slate-300 cursor-pointer disabled:opacity-40">
                                  清空股數（保留列）
                                </button>
                                <button type="button" onClick={() => setActionReq({ kind: 'holding_remove', id: stock.id })}
                                  className="min-h-9 text-up hover:bg-up-soft font-bold text-[11px] px-2.5 rounded-md border border-up/40 cursor-pointer">
                                  刪除庫存
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Dynamic CAN SLIM Multi-Period Report Generator (移至庫存股分析畫面下方) */}
            <section id="report-generator-sec">
              <ReportGenerator
                stocks={stocks}
                market={market}
                globalIndices={globalIndices}
              />
            </section>
          </div>
        )}

        {/* ======================================= */}
        {/* VIEW 3: ETF ANALYSIS                   */}
        {/* ======================================= */}
        {currentView === 'etf' && (
          <div className="animate-fade-in">
            <EtfAnalysis 
              stocks={stocks} 
              onRequestAction={(r) => setActionReq(r)}
              onUpdateStockName={handleUpdateStockName}
              onResetStockName={handleResetStockName}
            />
          </div>
        )}

        <PortfolioActionDialog request={actionReq} stocks={stocks} onCancel={() => setActionReq(null)} onSubmit={handleAction} />

        <footer className="py-6 text-xs text-slate-600 border-t border-slate-200 mt-4">
          <p>資料來源：證交所／櫃買中心／集保開放資料與 Yahoo（報價）。無報價顯示「—」；資料過期或不完整時只標示「待核對」，不進排名、不觸發正式警報。本系統僅供觀察，非投資建議。</p>
        </footer>
      </main>
    </div>
  );
}

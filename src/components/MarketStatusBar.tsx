import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { GlobalIndex } from '../types';
import { isMarketOpen } from '../utils/marketHours';
import { isTradingDay, taipeiDate, type TradingCalendar } from '../utils/tradingCalendar';
import { dirClass, dirWord, fmtNum, fmtSigned } from '../utils/assess';

interface Props {
  indices: Record<string, GlobalIndex & { isLive?: boolean }>;
  source: string;
  quoteAsOf: string | null; // 最新一筆「上游揭示」的報價時間（ISO）；上游沒給就是 null
  fetchedAt?: string | null; // 後端抓取時間（只供參考，不代表報價即時）
  liveCount: number;
  totalCount: number;
  syncError: string | null;
  isSyncing: boolean;
  onRefresh: () => void;
  calendar: TradingCalendar | null;
  officialStatus: { dataset: string; ran_at: string }[];
}

const DATASET_LABEL: Record<string, string> = { inst: '法人', chip: '集保', fundamentals: '基本面' };
const fmtTime = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  return new Date(t).toLocaleString('zh-TW', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Taipei' });
};

/** 首頁第一區：市場狀態、加權指數、資料來源與「資料截至」時間 */
export default function MarketStatusBar(p: Props) {
  const now = Date.now();
  const tradingToday = isTradingDay(p.calendar, taipeiDate(now));
  const status = tradingToday === false ? '休市' : isMarketOpen(now) ? '盤中' : '收盤';
  const twii = p.indices['^TWII'];
  const hasTwii = !!twii && twii.price > 0;
  const others = ['^GSPC', '^IXIC', '^SOX', '^DJI'].map((k) => p.indices[k]).filter((x): x is GlobalIndex => !!x && x.price > 0);
  const quotesOk = !p.syncError && p.totalCount > 0 && p.liveCount === p.totalCount;
  const quotesNone = !!p.syncError || p.liveCount === 0;

  return (
    <section aria-labelledby="mkt-title" className="bg-white border border-slate-200 rounded-2xl">
      <h2 id="mkt-title" className="sr-only">市場狀態與資料來源</h2>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)] divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* 市場狀態＋加權指數 */}
        <div className="p-4 flex items-center gap-4 min-w-0">
          <div className="shrink-0">
            <p className="text-xs text-slate-500">市場狀態</p>
            <p className={`mt-0.5 inline-flex items-center gap-1.5 text-sm font-bold ${status === '盤中' ? 'text-indigo-700' : 'text-slate-800'}`}>
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${status === '盤中' ? 'bg-indigo-600' : 'bg-slate-400'}`} />
              {status}
            </p>
            {tradingToday === null && <p className="text-[11px] text-pending mt-0.5">交易日曆未確認</p>}
          </div>
          <div className="min-w-0">
            <p className="text-xs text-slate-500">加權指數</p>
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
              <span className="text-2xl font-bold text-slate-900 num">{hasTwii ? fmtNum(twii.price, 2) : '—'}</span>
              {hasTwii && (
                <span className={`text-sm font-bold num ${dirClass(twii.change)}`}>
                  {dirWord(twii.change)} {fmtSigned(twii.change)}（{fmtSigned(twii.changePercent, 2, '%')}）
                </span>
              )}
            </p>
            {!hasTwii && <p className="text-[11px] text-slate-500">無指數資料</p>}
          </div>
        </div>

        {/* 來源與資料時間 */}
        <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 text-xs min-w-0">
          <div className="min-w-0">
            <p className="text-slate-500">報價來源</p>
            <p className={`mt-0.5 font-bold truncate ${quotesNone ? 'text-up' : quotesOk ? 'text-slate-900' : 'text-pending'}`} title={p.source}>
              {quotesNone ? '無報價' : p.source || '—'}
            </p>
            <p className="text-[11px] text-slate-500 num">{p.syncError ? p.syncError : `即時 ${p.liveCount}/${p.totalCount} 檔`}</p>
          </div>
          <div className="min-w-0">
            <p className="text-slate-500">報價資料截至</p>
            <p className="mt-0.5 font-bold text-slate-900 num">{fmtTime(p.quoteAsOf)}</p>
            <p className="text-[11px] text-slate-500 num">抓取 {fmtTime(p.fetchedAt ?? null)}</p>
            <button
              type="button"
              onClick={p.onRefresh}
              disabled={p.isSyncing}
              className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:underline disabled:text-slate-400 cursor-pointer"
            >
              <RefreshCw aria-hidden="true" className={`w-3 h-3 ${p.isSyncing ? 'animate-spin' : ''}`} />
              {p.isSyncing ? '更新中…' : '更新報價'}
            </button>
          </div>
          <div className="min-w-0">
            <p className="text-slate-500">官方資料同步</p>
            {p.officialStatus.length === 0 ? (
              <p className="mt-0.5 font-bold text-slate-500">—</p>
            ) : (
              <ul className="mt-0.5 space-y-0.5">
                {p.officialStatus.slice(0, 3).map((o) => (
                  <li key={o.dataset} className="num text-slate-800"><span className="text-slate-500">{DATASET_LABEL[o.dataset] ?? o.dataset}</span> {fmtTime(o.ran_at)}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-slate-500">交易日曆</p>
            <p className={`mt-0.5 font-bold truncate ${p.calendar?.verified ? 'text-slate-900' : 'text-pending'}`} title={p.calendar?.source}>
              {p.calendar?.verified ? p.calendar.source : '待確認'}
            </p>
            {!p.calendar?.verified && <p className="text-[11px] text-slate-500">法人分數暫不計</p>}
          </div>
        </div>
      </div>

      {others.length > 0 && (
        <div className="border-t border-slate-200 px-4 py-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
          <span className="text-slate-500">國際</span>
          {others.map((x) => (
            <span key={x.symbol} className="num whitespace-nowrap">
              <span className="text-slate-600">{x.name}</span>{' '}
              <span className="text-slate-900 font-bold">{fmtNum(x.price, 2)}</span>{' '}
              <span className={dirClass(x.changePercent)}>{dirWord(x.changePercent)} {fmtSigned(x.changePercent, 2, '%')}</span>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

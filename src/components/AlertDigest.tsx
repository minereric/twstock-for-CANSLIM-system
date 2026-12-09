import React, { useMemo } from 'react';
import type { AlertLog, Stock } from '../types';
import { assessStock } from '../utils/assess';
import type { Confirmation } from '../utils/riskEngine';
import StatusBadge from './StatusBadge';

interface Item { stock: Stock; status: Confirmation; title: string; text: string; reason?: string; holding: boolean; weight: number }

interface Props {
  stocks: Stock[];
  version: number;
  logs: AlertLog[];
  onSelect: (id: string) => void;
}

/** 首頁「警報重點」：已確認／待核對／資料不足，各附原因；庫存優先 */
export default function AlertDigest({ stocks, version, logs, onSelect }: Props) {
  const items = useMemo(() => {
    const out: Item[] = [];
    for (const s of stocks) {
      const holding = !!s.isHolding && s.shares > 0;
      const ev = assessStock(s);
      for (const a of ev.confirmed.filter((x) => x.level === 'high' || x.level === 'medium')) {
        out.push({ stock: s, status: 'confirmed', title: a.title, text: a.summary, holding, weight: a.level === 'high' ? 3 : 2 });
      }
      for (const a of ev.pending.filter((x) => x.level === 'high' || x.level === 'medium')) {
        out.push({ stock: s, status: 'pending', title: a.title, text: a.summary, reason: a.reason, holding, weight: 1 });
      }
      if (!ev.fresh.fresh) {
        out.push({ stock: s, status: s.price > 0 ? 'pending' : 'nodata', title: '報價', text: s.price > 0 ? '報價非即時，價格警示暫停' : '無報價', reason: ev.fresh.reason ?? undefined, holding, weight: 0.5 });
      }
    }
    const rank: Record<Confirmation, number> = { confirmed: 0, pending: 1, nodata: 2 };
    // 同一標的、同一可信度的多項警報合併成一列（避免同一檔重複佔版面）
    const grouped = new Map<string, Item & { n: number; reasons: string[] }>();
    for (const it of out) {
      const key = `${it.stock.id}|${it.status}`;
      const g = grouped.get(key);
      if (!g) grouped.set(key, { ...it, n: 1, reasons: it.reason ? [it.reason] : [] });
      else {
        g.n++; g.title = `${g.title}、${it.title}`; g.weight = Math.max(g.weight, it.weight);
        g.text = g.n === 2 ? `${g.text.split('：')[0]}…` : g.text;
        if (it.reason && !g.reasons.includes(it.reason)) g.reasons.push(it.reason);
      }
    }
    return [...grouped.values()]
      .map((g) => ({ ...g, text: g.n > 1 ? `${g.n} 項` : g.text, reason: g.reasons.join('；') || undefined }))
      .sort((a, b) => rank[a.status] - rank[b.status] || Number(b.holding) - Number(a.holding) || b.weight - a.weight);
  }, [stocks, version]);

  const count = (st: Confirmation) => items.filter((i) => i.status === st).reduce((a, i) => a + ((i as { n?: number }).n ?? 1), 0);
  const unread = logs.filter((l) => !l.isRead);
  const shown = items.slice(0, 8);

  return (
    <section aria-labelledby="alert-title" className="bg-white border border-slate-200 rounded-2xl">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <h2 id="alert-title" className="text-base font-bold text-slate-900">警報重點</h2>
        <dl className="flex flex-wrap gap-3 text-xs">
          {(['confirmed', 'pending', 'nodata'] as Confirmation[]).map((st) => (
            <div key={st} className="flex items-center gap-1.5">
              <dt><StatusBadge status={st} /></dt>
              <dd className="font-bold num text-slate-900">{count(st)}</dd>
            </div>
          ))}
          <div className="flex items-center gap-1.5">
            <dt className="text-slate-600">價格警示（未讀）</dt>
            <dd className="font-bold num text-slate-900">{unread.length}</dd>
          </div>
        </dl>
      </div>
      {shown.length === 0 && unread.length === 0 ? (
        <p className="px-4 py-4 text-sm text-slate-600">目前沒有需要注意的警報。</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {unread.slice(0, 2).map((l) => (
            <li key={l.id}>
              <button type="button" onClick={() => onSelect(l.stockId)} className="w-full text-left px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 hover:bg-slate-50 cursor-pointer">
                <StatusBadge status="confirmed" />
                <span className="text-sm font-bold text-slate-900">{l.stockName} <span className="text-slate-500 font-normal num">{l.stockId}</span></span>
                <span className="text-xs text-slate-700">價格警示觸發：目前 <span className="num">{l.currentValue}</span>（門檻 <span className="num">{l.triggerValue}</span>）</span>
                <span className="text-[11px] text-slate-500 num ml-auto">{l.timestamp}</span>
              </button>
            </li>
          ))}
          {shown.map((it, k) => (
            <li key={`${it.stock.id}-${it.status}`} className={k >= 4 ? 'hidden md:block' : ''}>
              <button type="button" onClick={() => onSelect(it.stock.id)} className="w-full text-left px-4 py-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 items-start hover:bg-slate-50 cursor-pointer">
                <StatusBadge status={it.status} />
                <span className="min-w-0">
                  <span className="text-sm font-bold text-slate-900">{it.stock.name} <span className="text-slate-500 font-normal num">{it.stock.id}</span></span>
                  {it.holding && <span className="ml-2 text-[11px] font-bold text-indigo-700 border border-indigo-200 rounded px-1">庫存</span>}
                  <span className="block text-xs text-slate-700">{it.title}{(it as { n?: number }).n && (it as { n?: number }).n! > 1 ? '' : `：${it.text}`}</span>
                  {it.reason && it.status !== 'confirmed' && <span className="block text-[11px] text-pending">原因：{it.reason}</span>}
                </span>
              </button>
            </li>
          ))}
          {items.length > 4 && <li className="px-4 py-2 text-xs text-slate-600">共 {items.length} 檔有提醒；其餘請於下方清單或明細查看。</li>}
        </ul>
      )}
    </section>
  );
}

import React, { useMemo } from 'react';
import type { Stock } from '../types';
import { assessStock, dirClass, dirWord, fmtNum, fmtPx, fmtSigned } from '../utils/assess';
import StatusBadge from './StatusBadge';

interface Props {
  stocks: Stock[];
  version: number;
  selectedStockId: string;
  onSelect: (id: string) => void;
  onManage: () => void; // 前往庫存管理（編輯、匯出）
}

/** 實際庫存的風險總覽（只列 holdings 中的標的）；無報價者市值與損益顯示「—」且不計入合計 */
export default function HoldingsRiskList({ stocks, version, selectedStockId, onSelect, onManage }: Props) {
  const rows = useMemo(
    () => stocks.filter((s) => s.isHolding).map((s) => {
      const ev = assessStock(s);
      const priced = s.price > 0 && s.shares > 0;
      const mv = priced ? s.price * s.shares : null;
      const pnl = priced && s.cost > 0 ? (s.price - s.cost) * s.shares : null;
      const pnlPct = priced && s.cost > 0 ? ((s.price - s.cost) / s.cost) * 100 : null;
      return { s, ev, mv, pnl, pnlPct };
    }),
    [stocks, version],
  );
  const priced = rows.filter((r) => r.mv !== null);
  const totalMv = priced.reduce((a, r) => a + r.mv!, 0);
  const totalPnl = priced.filter((r) => r.pnl !== null).reduce((a, r) => a + r.pnl!, 0);
  const unpriced = rows.filter((r) => r.s.shares > 0 && r.mv === null).length;

  const riskCell = (ev: ReturnType<typeof assessStock>) => {
    const conf = ev.confirmed.filter((a) => a.level === 'high' || a.level === 'medium');
    const pend = ev.pending.filter((a) => a.level === 'high' || a.level === 'medium');
    if (conf.length === 0 && pend.length === 0) {
      return ev.fresh.fresh ? <span className="text-xs text-slate-600">未見風險</span> : <StatusBadge status={ev.fresh.reason === '無報價' ? 'nodata' : 'pending'} title={ev.fresh.reason ?? ''} />;
    }
    return (
      <span className="flex flex-wrap gap-1">
        {conf.length > 0 && <span title={conf.map((a) => a.title).join('、')} className="inline-flex items-start"><StatusBadge status="confirmed" /><span className="ml-1 text-xs text-slate-800">{conf.map((a) => a.title).join('、')}</span></span>}
        {pend.length > 0 && <span title={pend.map((a) => `${a.title}：${a.reason ?? ''}`).join('\n')} className="inline-flex items-start"><StatusBadge status="pending" /><span className="ml-1 text-xs text-slate-700">{pend.map((a) => a.title).join('、')}</span></span>}
      </span>
    );
  };

  return (
    <section aria-labelledby="hold-title" className="bg-white border border-slate-200 rounded-2xl">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="hold-title" className="text-base font-bold text-slate-900">庫存風險</h2>
          <p className="text-xs text-slate-600">實際持有的部位；點選查看明細與圖表</p>
        </div>
        <dl className="flex gap-5 text-xs">
          <div><dt className="text-slate-500">參考市值</dt><dd className="text-sm font-bold text-slate-900 num">{priced.length ? fmtNum(totalMv, 0) : '—'}</dd></div>
          <div><dt className="text-slate-500">未實現損益</dt><dd className={`text-sm font-bold num ${dirClass(totalPnl)}`}>{priced.length ? `${dirWord(totalPnl)} ${fmtSigned(totalPnl, 0)}` : '—'}</dd></div>
        </dl>
      </div>
      {unpriced > 0 && <p className="px-4 pt-2 text-[11px] text-pending">{unpriced} 檔無報價，未計入市值與損益合計。</p>}

      {rows.length === 0 ? (
        <div className="px-4 py-6 text-sm text-slate-600">
          尚無庫存。
          <button type="button" onClick={onManage} className="ml-2 font-bold text-indigo-700 hover:underline cursor-pointer">前往庫存管理新增</button>
        </div>
      ) : (
        <>
          {/* 桌面：表格 */}
          <table className="hidden md:table w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                <th scope="col" className="py-2 px-4 font-medium">標的</th>
                <th scope="col" className="py-2 px-3 font-medium text-right">現價</th>
                <th scope="col" className="py-2 px-3 font-medium text-right">漲跌幅</th>
                <th scope="col" className="py-2 px-3 font-medium text-right">股數</th>
                <th scope="col" className="py-2 px-3 font-medium text-right">均價</th>
                <th scope="col" className="py-2 px-3 font-medium text-right whitespace-nowrap">未實現損益</th>
                <th scope="col" className="py-2 px-4 font-medium">風險</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, ev, pnl, pnlPct }) => (
                <tr
                  key={s.id}
                  onClick={() => onSelect(s.id)}
                  className={`border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${s.id === selectedStockId ? 'bg-indigo-50/60' : ''}`}
                >
                  <td className="py-2.5 px-4">
                    <button type="button" onClick={(e) => { e.stopPropagation(); onSelect(s.id); }} className="text-left cursor-pointer">
                      <span className="font-bold text-slate-900">{s.name}</span> <span className="text-xs text-slate-500 num">{s.id}</span>
                    </button>
                  </td>
                  <td className="py-2.5 px-3 text-right num font-bold text-slate-900">{fmtPx(s)}</td>
                  <td className={`py-2.5 px-3 text-right num ${s.price > 0 ? dirClass(s.change) : 'text-slate-400'}`}>{s.price > 0 ? `${dirWord(s.change)} ${fmtSigned(s.change, 2, '%')}` : '—'}</td>
                  <td className="py-2.5 px-3 text-right num text-slate-800">{s.shares.toLocaleString('zh-TW')}</td>
                  <td className="py-2.5 px-3 text-right num text-slate-800">{s.cost > 0 ? fmtNum(s.cost) : '—'}</td>
                  <td className={`py-2.5 px-3 text-right num font-bold ${dirClass(pnl)}`}>{pnl === null ? '—' : <>{fmtSigned(pnl, 0)}<span className="block text-[11px] font-normal">{fmtSigned(pnlPct, 2, '%')}</span></>}</td>
                  <td className="py-2.5 px-4">{riskCell(ev)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* 手機：卡片 */}
          <ul className="md:hidden divide-y divide-slate-100">
            {rows.map(({ s, ev, pnl, pnlPct }) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onSelect(s.id)}
                  className={`w-full text-left px-4 py-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 cursor-pointer ${s.id === selectedStockId ? 'bg-indigo-50/60' : ''}`}
                >
                  <span className="min-w-0">
                    <span className="font-bold text-slate-900">{s.name}</span> <span className="text-xs text-slate-500 num">{s.id}</span>
                    <span className="block text-xs text-slate-600 num">{s.shares.toLocaleString('zh-TW')} 股｜均價 {s.cost > 0 ? fmtNum(s.cost) : '—'}</span>
                  </span>
                  <span className="text-right">
                    <span className="block font-bold text-slate-900 num">{fmtPx(s)}</span>
                    <span className={`block text-xs num ${s.price > 0 ? dirClass(s.change) : 'text-slate-400'}`}>{s.price > 0 ? `${dirWord(s.change)} ${fmtSigned(s.change, 2, '%')}` : '—'}</span>
                  </span>
                  <span className="min-w-0">{riskCell(ev)}</span>
                  <span className={`text-right text-xs font-bold num ${dirClass(pnl)}`}>{pnl === null ? '損益 —' : `損益 ${fmtSigned(pnl, 0)}（${fmtSigned(pnlPct, 1, '%')}）`}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="px-4 py-2 border-t border-slate-200 text-right">
        <button type="button" onClick={onManage} className="text-xs font-bold text-indigo-700 hover:underline cursor-pointer">編輯持股／匯出 Excel →</button>
      </div>
    </section>
  );
}

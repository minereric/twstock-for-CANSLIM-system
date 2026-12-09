/** ETF 摘要欄：折／溢價（現價相對淨值）與當前位階（相對月線區間）分欄呈現，各自註明定義、時間窗、截至時間或資料不足 */
import React from 'react';
import type { Stock } from '../types';
import { fmtTaipei } from '../utils/safeTime';
import { METHOD_LABEL, POSITION_WINDOW, positionSummary, premiumSummary } from '../utils/etfSummary';

export default function EtfSummaryColumns({ stock }: { stock: Stock }) {
  const pr = premiumSummary(stock);
  const pos = positionSummary(stock);
  return (
    <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px]" data-testid={`etf-summary-${stock.id}`}>
      <div className="border border-slate-200 rounded-lg p-2 min-w-0">
        <dt className="font-bold text-slate-500">折／溢價</dt>
        <dd className="mt-0.5">
          {pr.ok ? (
            <span className={`font-black num ${pr.word === '溢價' ? 'text-up' : pr.word === '折價' ? 'text-down' : 'text-slate-800'}`}>
              {pr.word} {pr.value! > 0 ? '+' : pr.value! < 0 ? '−' : '±'}{Math.abs(pr.value!).toFixed(2)}%
            </span>
          ) : (
            <span className="font-black text-pending">資料不足</span>
          )}
        </dd>
        <dd className="text-[10px] text-slate-500 leading-snug">
          報價相對官方預估淨值{pr.nav ? `（淨值 ${pr.nav.toFixed(2)}）` : ''}
          <br />淨值截至：{pr.asOf || '—'}
          {!pr.ok && pr.reason && <><br /><span className="text-pending">{pr.reason}</span></>}
        </dd>
      </div>
      <div className="border border-slate-200 rounded-lg p-2 min-w-0">
        <dt className="font-bold text-slate-500">當前位階</dt>
        <dd className="mt-0.5">
          {pos.ok ? (
            <span className="font-black text-slate-900">{pos.band}</span>
          ) : (
            <span className="font-black text-pending">資料不足</span>
          )}
        </dd>
        <dd className="text-[10px] text-slate-500 leading-snug">
          現價相對月線 MA{POSITION_WINDOW} × {METHOD_LABEL[pos.method]}區間
          {pos.low !== null && pos.high !== null && <>（偏低 ≤ {pos.low}、偏高 ≥ {pos.high}）</>}
          <br />時間窗：近 {POSITION_WINDOW} 個交易日日 K{pos.windowStart ? `（${pos.windowStart}～${pos.windowEnd}）` : ''}
          <br />報價截至：{fmtTaipei(stock.quoteAsOf)}
          {!pos.ok && pos.reason && <><br /><span className="text-pending">{pos.reason}</span></>}
        </dd>
      </div>
    </dl>
  );
}

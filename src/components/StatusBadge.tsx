import React from 'react';
import type { Confirmation } from '../utils/riskEngine';

/** 警報可信度徽章：已確認（墨藍實心）／待核對（琥珀）／資料不足（灰）；一律附文字，不只靠顏色 */
const STYLE: Record<Confirmation, { label: string; cls: string; mark: string }> = {
  confirmed: { label: '已確認', cls: 'bg-confirmed text-white border-confirmed', mark: '●' },
  pending: { label: '待核對', cls: 'bg-pending-soft text-pending border-amber-300', mark: '◐' },
  nodata: { label: '資料不足', cls: 'bg-slate-100 text-slate-600 border-slate-200', mark: '○' },
};

export default function StatusBadge({ status, title }: { status: Confirmation; title?: string }) {
  const s = STYLE[status];
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap border rounded px-1.5 py-0.5 text-[11px] font-bold leading-none ${s.cls}`}>
      <span aria-hidden="true">{s.mark}</span>
      {s.label}
    </span>
  );
}

/**
 * 股價走勢圖（近 3 個月）＋可獨立切換的均線與布林通道
 * - 只用歷史日 K 收盤（Stock.dailyCandles），不含未確認的即時報價
 * - 指標用完整歷史先算再切視窗；不足處留空並以文字註明「資料不足」
 * - 每條線同時以顏色＋線型＋文字標籤區分；切換鈕為原生 button（可 Tab／Enter／Space），aria-pressed 表示狀態
 */
import React, { useMemo, useState } from 'react';
import { ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Activity } from 'lucide-react';
import type { Candle } from '../types';
import { BB_STYLE, OVERLAYS, buildChartSeries, type OverlayKey } from '../utils/chartSeries';

const CLOSE_STYLE = { color: '#1e293b', label: '收盤價' };

function Swatch({ color, dash, double }: { color: string; dash: string; double?: boolean }) {
  return (
    <svg width="22" height="10" aria-hidden="true" className="shrink-0">
      {double ? (
        <>
          <line x1="1" y1="2" x2="21" y2="2" stroke={color} strokeWidth="2" strokeDasharray={dash} />
          <line x1="1" y1="8" x2="21" y2="8" stroke={color} strokeWidth="2" strokeDasharray={dash} />
        </>
      ) : (
        <line x1="1" y1="5" x2="21" y2="5" stroke={color} strokeWidth="2.5" strokeDasharray={dash} />
      )}
    </svg>
  );
}

export default function PriceTrendChart({ candles, stockName, now = Date.now() }: { candles: Candle[] | undefined; stockName: string; now?: number }) {
  const [on, setOn] = useState<Record<OverlayKey, boolean>>({ ma5: false, ma20: true, ma60: false, ma240: false, bb: false });
  const series = useMemo(() => buildChartSeries(candles, now, 3), [candles, now]);
  const { points, coverage, report, totalDays } = series;
  const toggle = (k: OverlayKey) => setOn((o) => ({ ...o, [k]: !o[k] }));

  const items: { key: OverlayKey; label: string; short: string; color: string; dash: string; need: number; double?: boolean }[] = [
    ...OVERLAYS.map((o) => ({ key: o.key as OverlayKey, label: o.label, short: o.short, color: o.color, dash: o.dash, need: o.n })),
    { key: 'bb', label: BB_STYLE.label, short: BB_STYLE.short, color: BB_STYLE.color, dash: BB_STYLE.dash, need: 20, double: true },
  ];

  const notes: string[] = [];
  for (const it of items) {
    if (!on[it.key]) continue;
    const c = coverage[it.key];
    if (c.status === 'none') notes.push(`${it.label}：資料不足（需 ${it.need} 個交易日，目前 ${totalDays} 個），不顯示。`);
    else if (c.status === 'partial') notes.push(`${it.label}：${c.firstDate} 起才有足夠歷史，之前留空。`);
  }
  const dataNotes: string[] = [];
  if (report.unconfirmedToday) dataNotes.push('今日尚未收盤，盤中 K 未計入');
  if (report.duplicates > 0) dataNotes.push(`重複日期 ${report.duplicates} 筆已合併`);
  if (report.reordered) dataNotes.push('來源日期順序錯亂，已重新排序');
  if (report.invalid > 0) dataNotes.push(`無效 K ${report.invalid} 筆已略過`);
  if (report.future > 0) dataNotes.push(`未來日期 ${report.future} 筆已略過`);

  const last = points[points.length - 1];
  const summary = last
    ? `${stockName} 近三個月日 K 收盤走勢，${series.windowStart} 至 ${series.windowEnd}，最新收盤 ${last.close}。`
    : `${stockName} 沒有可用的日 K 資料。`;

  return (
    <section className="flex flex-col gap-1.5" aria-labelledby="trend-title">
      <h4 id="trend-title" className="text-[11px] font-black text-slate-500 tracking-wider flex items-center gap-1">
        <Activity aria-hidden="true" className="w-3.5 h-3.5 text-indigo-600" />
        <span>股價走勢圖（近 3 個月，日 K 收盤）</span>
      </h4>

      <div role="group" aria-label="切換均線與布林通道" className="flex flex-wrap gap-1.5">
        {items.map((it) => {
          const pressed = on[it.key];
          const none = coverage[it.key].status === 'none';
          return (
            <button
              key={it.key}
              type="button"
              aria-pressed={pressed}
              onClick={() => toggle(it.key)}
              title={it.label + (none ? '（資料不足）' : '')}
              className={`inline-flex items-center gap-1.5 min-h-8 px-2 py-1 rounded-md border text-[11px] font-bold cursor-pointer ${
                pressed ? 'bg-indigo-50 border-indigo-300 text-slate-900' : 'bg-white border-slate-200 text-slate-500'
              }`}
            >
              <Swatch color={pressed ? it.color : '#cbd5e1'} dash={it.dash} double={it.double} />
              <span>{it.short}</span>
              <span className="sr-only">{pressed ? '（已顯示）' : '（未顯示）'}</span>
              {none && <span className="text-[10px] font-bold text-pending">不足</span>}
            </button>
          );
        })}
      </div>

      {points.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded-md">日 K 資料不足或來源未回應，無法繪製走勢（不以 0 或推估值補齊）。</p>
      ) : (
        <div className="h-48 w-full min-w-0" role="img" aria-label={summary}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={points} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ece9e4" />
              <XAxis dataKey="time" tickFormatter={(t: string) => t.slice(5)} tick={{ fontSize: 9, fill: '#6b6a66' }} axisLine={false} tickLine={false} minTickGap={24} />
              <YAxis domain={['auto', 'auto']} tick={{ fontSize: 9, fill: '#6b6a66' }} axisLine={false} tickLine={false} width={48} />
              <Tooltip
                contentStyle={{ background: '#ffffff', border: '1px solid #ddd9d2', borderRadius: '6px', fontSize: '11px' }}
                formatter={(v: unknown, name: string) => [v === null || v === undefined ? '資料不足' : Number(v).toFixed(2), name]}
              />
              <Line type="linear" dataKey="close" name={CLOSE_STYLE.label} stroke={CLOSE_STYLE.color} strokeWidth={1.8} dot={false} isAnimationActive={false} />
              {OVERLAYS.map((o) => on[o.key] && (
                <Line key={o.key} type="linear" dataKey={o.key} name={o.label} stroke={o.color} strokeWidth={1.4} strokeDasharray={o.dash} dot={false} connectNulls={false} isAnimationActive={false} />
              ))}
              {on.bb && <Line type="linear" dataKey="bbUpper" name="布林上軌" stroke={BB_STYLE.color} strokeWidth={1.2} strokeDasharray={BB_STYLE.dash} dot={false} connectNulls={false} isAnimationActive={false} />}
              {on.bb && <Line type="linear" dataKey="bbLower" name="布林下軌" stroke={BB_STYLE.color} strokeWidth={1.2} strokeDasharray={BB_STYLE.dash} dot={false} connectNulls={false} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      <p className="sr-only">{summary}</p>
      <div className="text-[11px] text-slate-500 space-y-0.5" aria-live="polite">
        {on.bb && coverage.bb.status !== 'none' && <p>布林中軌即月線 MA20；上下軌為 ±2 個標準差。</p>}
        {notes.map((n) => <p key={n} className="text-pending">{n}</p>)}
        {dataNotes.length > 0 && <p>資料處理：{dataNotes.join('；')}。</p>}
      </div>
    </section>
  );
}

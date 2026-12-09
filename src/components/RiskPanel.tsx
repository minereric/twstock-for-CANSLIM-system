import React, { useMemo, useState } from 'react';
import { ShieldAlert, ShieldCheck, HelpCircle, Settings2 } from 'lucide-react';
import type { Stock } from '../types';
import { mergeTags, DEFAULT_RISK_SETTINGS, type RiskLevel, type RiskSettings, type RiskTagKind } from '../utils/riskEngine';
import { getAllTags, getChipRows, getFundamental } from '../utils/officialStore';
import { assessStock } from '../utils/assess';
import StatusBadge from './StatusBadge';

const SETTINGS_KEY = 'tw_risk_settings';
export function loadRiskSettings(): RiskSettings {
  try {
    return { ...DEFAULT_RISK_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')) };
  } catch {
    return DEFAULT_RISK_SETTINGS;
  }
}

const LEVEL_STYLE: Record<RiskLevel, { box: string; chip: string; label: string }> = {
  // 琥珀色保留給「待核對」，風險等級改用墨色深淺＋文字
  high: { box: 'border-slate-300 bg-white border-l-4 border-l-rose-800', chip: 'bg-rose-800 text-white', label: '高風險' },
  medium: { box: 'border-slate-300 bg-white border-l-4 border-l-slate-700', chip: 'bg-slate-700 text-white', label: '注意' },
  low: { box: 'border-slate-200 bg-white', chip: 'bg-slate-200 text-slate-800', label: '留意' },
  ok: { box: 'border-slate-200 bg-white', chip: 'bg-slate-100 text-slate-600', label: '正常' },
  nodata: { box: 'border-dashed border-slate-300 bg-slate-50', chip: 'hidden', label: '' },
};

const fmtSheets = (shares: number | null | undefined) => (shares == null ? '—' : Math.round(shares / 1000).toLocaleString());

interface Props {
  stock: Stock;
  version: number; // 官方資料／K 線更新時遞增
  onSetTag: (stockId: string, tag: RiskTagKind, enabled: boolean) => void | Promise<void>;
}

export default function RiskPanel({ stock, version, onSetTag }: Props) {
  const [settings, setSettings] = useState<RiskSettings>(loadRiskSettings);
  const [showSettings, setShowSettings] = useState(false);

  const fundamental = getFundamental(stock.id);
  const chip = getChipRows(stock.id);
  const tags = useMemo(() => mergeTags(getAllTags()).filter((t) => t.stock_id === stock.id), [stock.id, version]);

  // 風險、CAN SLIM、法人 5 日檢核皆套用官方交易日曆與報價新鮮度（見 utils/assess.ts）
  const ev = useMemo(() => assessStock(stock, settings), [stock, version, settings]);
  const alerts = ev.risks;
  const cs = ev.canSlim;
  const inst5 = ev.inst5;

  const setNum = (k: keyof RiskSettings, v: string) => {
    const next = { ...settings, [k]: Number(v) };
    setSettings(next);
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };

  const hasTag = (k: RiskTagKind) => tags.some((t) => t.tag === k);
  // 法人合計：只加總通過檢核的列（null 不當 0）；未完整時標示待核對／資料不足
  const instLabel = inst5.ok ? '' : inst5.status === 'partial' ? '（待核對）' : '';
  const instVal = (v: number | null) => (inst5.ok || inst5.status === 'partial' ? fmtSheets(v) : '—');
  const chipSorted = [...chip].sort((a, b) => a.data_date.localeCompare(b.data_date));
  const lastChip = chipSorted[chipSorted.length - 1];

  const letters: [keyof typeof cs.notes & string, string, number | null][] = [
    ['c', 'C 當季盈餘', cs.c], ['a', 'A 年度盈餘', cs.a], ['n', 'N 創新高', cs.n], ['s', 'S 供需', cs.s],
    ['l', 'L 領導股', cs.l], ['i', 'I 法人認同', cs.i], ['m', 'M 大盤方向', cs.m],
  ];

  return (
    <div className="space-y-4 text-slate-700">
      {/* 六大風險提醒 */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <h4 className="text-[11px] font-black text-slate-800 flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-rose-600" /> 風險提醒（六項）
          </h4>
          <button onClick={() => setShowSettings((v) => !v)} className="text-[10px] text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer">
            <Settings2 className="w-3 h-3" /> 門檻設定
          </button>
        </div>

        {showSettings && (
          <div className="grid grid-cols-2 gap-2 p-2.5 mb-2 bg-slate-50 border border-slate-200 rounded-xl text-[10px]">
            {([
              ['insiderLowPct', '董監持股低於 (%)'], ['insiderVeryLowPct', '董監持股極低 (%)'],
              ['chaseGain5', '5日漲幅 ≥ (%)'], ['chaseGain20', '20日漲幅 ≥ (%)'],
              ['chaseDeviationMa20', '乖離月線 ≥ (%)'], ['chaseRsi', 'RSI ≥'], ['bigHolderDropPct', '千張大戶週減 ≥ (點)'],
            ] as [keyof RiskSettings, string][]).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{label}</span>
                <input type="number" step="0.1" value={settings[k]} onChange={(e) => setNum(k, e.target.value)}
                  className="w-16 px-1.5 py-0.5 border border-slate-200 rounded font-mono text-right" />
              </label>
            ))}
            <button onClick={() => { setSettings(DEFAULT_RISK_SETTINGS); localStorage.removeItem(SETTINGS_KEY); }}
              className="col-span-2 text-[10px] text-indigo-600 hover:underline cursor-pointer text-left">還原預設門檻</button>
          </div>
        )}

        <div className="space-y-1.5">
          {alerts.map((a) => {
            const st = LEVEL_STYLE[a.level];
            return (
              <div key={a.key} className={`border rounded-xl p-2 ${st.box}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">{a.title}</span>
                  <span className="flex items-center gap-1">
                    <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${st.chip}`}>{st.label}</span>
                    <StatusBadge status={a.confirmation} />
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5 leading-snug">{a.summary}</p>
                {a.reason && a.confirmation !== 'confirmed' && <p className="text-[11px] text-pending mt-0.5 leading-snug">原因：{a.reason}</p>}
                {a.detail && <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{a.detail}</p>}
                <p className="text-[10px] text-slate-400 mt-0.5">來源：{a.source}</p>
              </div>
            );
          })}
        </div>

        {/* 產業標籤（主觀判斷，可自行開關） */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="text-slate-400">產業標籤（主觀判斷，可自行調整）：</span>
          {([['china_expansion', '陸廠擴產競爭'], ['demographic', '少子化／人口結構']] as [RiskTagKind, string][]).map(([k, label]) => (
            <button key={k} onClick={() => onSetTag(stock.id, k, !hasTag(k))}
              className={`px-2 py-0.5 rounded-full border font-bold cursor-pointer ${hasTag(k) ? 'bg-amber-100 border-amber-300 text-amber-800' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
              {hasTag(k) ? '✓ ' : '+ '}{label}
            </button>
          ))}
        </div>
      </div>

      {/* CAN SLIM */}
      <div>
        <h4 className="text-[11px] font-black text-slate-800 flex items-center gap-1.5 mb-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" /> CAN SLIM® 七項（笑傲股市）
          <span className="ml-auto text-[10px] font-mono text-slate-500">總分 {cs.coverage > 0 ? cs.total : '—'}（{cs.coverage}/7 項有資料{cs.reliable === false ? '，資料不足僅供參考' : ''}）</span>
        </h4>
        <div className="grid grid-cols-2 gap-1.5">
          {letters.map(([k, label, v]) => (
            <div key={k} className="bg-slate-50 border border-slate-200/70 rounded-lg p-2" title={cs.notes[k as 'c']}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-600">{label}</span>
                <span className={`text-sm font-bold num ${v == null ? 'text-slate-400' : 'text-slate-900'}`}>{v ?? '—'}</span>
              </div>
              <div className="h-1 bg-slate-200 rounded mt-1"><div className="h-1 rounded bg-indigo-500" style={{ width: `${v ?? 0}%` }} /></div>
              <p className="text-[9px] text-slate-400 mt-1 leading-snug line-clamp-3">{cs.notes[k as 'c'] ?? ''}</p>
            </div>
          ))}
        </div>
        <p className="text-[9px] text-slate-400 mt-1.5 leading-snug flex gap-1">
          <HelpCircle className="w-3 h-3 shrink-0" />
          計分只使用真實資料，缺資料的項目不計分（不猜測）。C 以最新月營收年增率作為代理（官方開放資料沒有單季 EPS 年增率）；A 因缺歷年 EPS 暫無資料。分數為輔助判讀，非投資建議。
        </p>
      </div>

      {/* 官方籌碼與基本面 */}
      <div>
        <h4 className="text-[11px] font-black text-slate-800 mb-1.5">官方籌碼與基本面</h4>
        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <Cell label="產業別" value={fundamental?.industry ?? '—'} />
          <Cell label="董監持股合計" value={fundamental?.insider_hold_pct != null ? `${Number(fundamental.insider_hold_pct)}%` : '—'} />
          <Cell label={`月營收年增（${fundamental?.revenue_month ?? '—'}）`} value={fundamental?.revenue_yoy != null ? `${Number(fundamental.revenue_yoy)}%` : '—'} />
          <Cell label="月營收月增" value={fundamental?.revenue_mom != null ? `${Number(fundamental.revenue_mom)}%` : '—'} />
          <Cell label={`千張大戶持股${lastChip ? `（${lastChip.data_date}）` : ''}`} value={lastChip ? `${Number(lastChip.big_holder_pct)}%` : '—'} />
          <Cell label="集保股東人數" value={lastChip?.total_holders != null ? Number(lastChip.total_holders).toLocaleString() : '—'} />
          <Cell label={`外資近5日(張)${instLabel}`} value={instVal(inst5.foreignSum)} />
          <Cell label={`投信近5日(張)${instLabel}`} value={instVal(inst5.trustSum)} />
        </div>
        {!inst5.ok && inst5.status !== 'not_applicable' && <p className="text-[11px] text-pending mt-1">法人：{inst5.reason}</p>}
        <p className="text-[9px] text-slate-300 mt-1">資料：TWSE/TPEx 開放資料、公開資訊觀測站、集保結算所；僅在官方公布後更新。</p>
      </div>
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-2 py-1.5 flex items-center justify-between gap-2">
      <span className="text-slate-500 truncate">{label}</span>
      <span className="font-mono font-bold text-slate-800 shrink-0">{value}</span>
    </div>
  );
}

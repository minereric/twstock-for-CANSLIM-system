import React from 'react';
import { FlaskConical } from 'lucide-react';
import { currentScenario, PREVIEW_SCENARIO_KEY, PREVIEW_SCENARIOS, type PreviewScenario } from '../preview/scenarios';
import { PREVIEW_OPTIN_KEY } from '../services/mode';

/** 預覽模式提示列：清楚標示「合成資料」，並可切換測試情境（重新整理後生效，資料只在記憶體） */
export default function PreviewBar() {
  const sc = currentScenario();
  const change = (v: PreviewScenario) => {
    try { sessionStorage.setItem(PREVIEW_SCENARIO_KEY, v); } catch { /* ignore */ }
    const u = new URL(location.href);
    u.searchParams.delete('scenario');
    location.replace(u.toString());
  };
  const optedIn = (() => { try { return sessionStorage.getItem(PREVIEW_OPTIN_KEY) === '1'; } catch { return false; } })();
  return (
    <div role="status" className="bg-pending-soft border-b border-amber-300 text-pending">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5 font-bold">
          <FlaskConical aria-hidden="true" className="w-4 h-4" /> 預覽／合成資料
        </span>
        <span className="text-slate-700">所有代號與數字皆為樣本；不連正式資料庫、不送通知、不讀取真實庫存。</span>
        <label className="inline-flex items-center gap-1.5 ml-auto">
          <span className="text-slate-700">情境</span>
          <select
            value={sc}
            onChange={(e) => change(e.target.value as PreviewScenario)}
            className="bg-white border border-amber-300 rounded px-2 py-1 text-xs text-slate-900"
          >
            {PREVIEW_SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        {optedIn && (
          <button
            type="button"
            onClick={() => { try { sessionStorage.removeItem(PREVIEW_OPTIN_KEY); sessionStorage.removeItem(PREVIEW_SCENARIO_KEY); } catch { /* ignore */ } location.reload(); }}
            className="font-bold underline cursor-pointer"
          >
            離開預覽
          </button>
        )}
      </div>
    </div>
  );
}

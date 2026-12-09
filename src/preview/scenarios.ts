/** 預覽情境（輕量，可被畫面直接引用；合成資料本體在 previewData.ts，只在預覽模式動態載入） */
export type PreviewScenario = 'normal' | 'empty' | 'stale' | 'quote_down' | 'history_down';
export const PREVIEW_SCENARIOS: { id: PreviewScenario; label: string }[] = [
  { id: 'normal', label: '正常載入' },
  { id: 'empty', label: '空清單' },
  { id: 'stale', label: '報價／法人過期' },
  { id: 'quote_down', label: '報價來源斷線' },
  { id: 'history_down', label: '日K來源斷線' },
];
export const PREVIEW_SCENARIO_KEY = 'tw_preview_scenario';

export function currentScenario(): PreviewScenario {
  try {
    const q = new URLSearchParams(location.search).get('scenario');
    const s = (q || sessionStorage.getItem(PREVIEW_SCENARIO_KEY) || 'normal') as PreviewScenario;
    return PREVIEW_SCENARIOS.some((x) => x.id === s) ? s : 'normal';
  } catch {
    return 'normal';
  }
}


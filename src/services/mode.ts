/**
 * 資料模式：live（正式，Supabase）或 preview（合成資料預覽）。
 *
 * 啟用預覽只有兩種明確方式，正式建置預設一律為 live：
 *  1. 建置／啟動時設定環境變數 VITE_DATA_MODE=preview（npm run dev:preview、npm run build:preview）
 *  2. 「未設定 Supabase」時，在設定提示畫面按「以合成資料預覽」（僅存在本分頁 sessionStorage）
 *     ── 已設定 Supabase 的正式建置不提供此按鈕，也不讀取這個旗標。
 *
 * 預覽模式下：不建立任何 Supabase 連線、不呼叫 Edge Function、不讀寫正式庫、
 * 不讀取瀏覽器中既有的庫存暫存、不發送瀏覽器通知或音效。
 */
export const PREVIEW_OPTIN_KEY = 'tw_preview_optin';

export type DataMode = 'live' | 'preview';

/** 純函式：依建置變數與（僅限未設定 Supabase 時的）分頁旗標決定模式 */
export function resolveDataMode(envMode: string | undefined, supabaseConfigured: boolean, sessionOptIn: boolean): DataMode {
  if ((envMode ?? '').trim().toLowerCase() === 'preview') return 'preview';
  if (!supabaseConfigured && sessionOptIn) return 'preview';
  return 'live';
}

const env = (): Record<string, string | undefined> => {
  try {
    return ((import.meta as unknown as { env?: Record<string, string> }).env ?? {}) as Record<string, string | undefined>;
  } catch {
    return {};
  }
};

const readOptIn = (): boolean => {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(PREVIEW_OPTIN_KEY) === '1';
  } catch {
    return false;
  }
};

const supabaseConfigured = (): boolean => {
  const e = env();
  return Boolean(e.VITE_SUPABASE_URL && e.VITE_SUPABASE_ANON_KEY && !String(e.VITE_SUPABASE_URL).includes('YOUR-PROJECT'));
};

let cached: DataMode | null = null;
export function dataMode(): DataMode {
  if (!cached) cached = resolveDataMode(env().VITE_DATA_MODE, supabaseConfigured(), readOptIn());
  return cached;
}
export const isPreviewMode = () => dataMode() === 'preview';

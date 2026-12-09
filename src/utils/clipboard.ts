/**
 * 複製文字到剪貼簿：只複製、不送出任何地方。
 * 只有在瀏覽器明確回報成功時才回傳 ok=true（navigator.clipboard 成功，或 execCommand('copy') 回傳 true）；
 * 權限被拒、不支援、非安全來源、例外 → ok=false 並附原因，呼叫端不得提示成功。
 */
export interface CopyResult { ok: boolean; method?: 'clipboard' | 'execCommand'; reason?: string }

export interface ClipboardEnv {
  clipboard?: { writeText(text: string): Promise<void> } | null;
  execCopy?: (text: string) => boolean; // 測試注入；預設使用隱藏 textarea + execCommand
}

function defaultExecCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  ta.style.top = '0';
  document.body.appendChild(ta);
  const active = document.activeElement as HTMLElement | null;
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy') === true; } catch { ok = false; }
  document.body.removeChild(ta);
  active?.focus?.(); // 複製後焦點回到原按鈕
  return ok;
}

export async function copyText(text: string, env?: ClipboardEnv): Promise<CopyResult> {
  if (!text) return { ok: false, reason: '沒有可複製的內容' };
  const clip = env ? env.clipboard : (typeof navigator !== 'undefined' ? navigator.clipboard : null);
  let firstError = '';
  if (clip && typeof clip.writeText === 'function') {
    try {
      await clip.writeText(text);
      return { ok: true, method: 'clipboard' };
    } catch (e) {
      firstError = e instanceof Error && e.message ? e.message : '剪貼簿權限被拒';
    }
  }
  const exec = env?.execCopy ?? defaultExecCopy;
  if (exec(text)) return { ok: true, method: 'execCommand' };
  return { ok: false, reason: firstError ? `瀏覽器拒絕寫入剪貼簿（${firstError}）` : '此瀏覽器不支援自動複製' };
}

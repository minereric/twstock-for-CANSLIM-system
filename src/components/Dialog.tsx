/**
 * 可及性對話框／抽屜
 * - variant="drawer"：桌面右側側欄、手機底部抽屜；variant="center"：置中對話框
 * - role="dialog" + aria-modal + aria-labelledby；Escape 關閉；Tab 焦點留在框內
 * - 開啟時背景不捲動（不改變捲動位置，不跳 scroll；補捲軸寬度避免版面位移）；關閉後焦點回到開啟它的元素
 * - 以 portal 疊在最上層，不推移下方版面
 */
import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

let lockCount = 0;
let saved: { overflow: string; paddingRight: string } | null = null;
function lockScroll() {
  if (lockCount++ > 0) return;
  const html = document.documentElement;
  const sbw = window.innerWidth - html.clientWidth;
  saved = { overflow: html.style.overflow, paddingRight: document.body.style.paddingRight };
  html.style.overflow = 'hidden';
  if (sbw > 0) document.body.style.paddingRight = `${sbw}px`;
}
function unlockScroll() {
  if (--lockCount > 0 || !saved) return;
  document.documentElement.style.overflow = saved.overflow;
  document.body.style.paddingRight = saved.paddingRight;
  saved = null;
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  variant?: 'drawer' | 'center';
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** 關閉時要回焦的元素；預設為開啟當下的 document.activeElement */
  returnFocusTo?: HTMLElement | null;
  /** 執行中（例如等待儲存結果）時禁止以 Escape／背景點擊關閉 */
  busy?: boolean;
  testId?: string;
}

export default function Dialog({ open, onClose, title, description, variant = 'drawer', children, footer, returnFocusTo, busy, testId }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;
    opener.current = returnFocusTo ?? (document.activeElement as HTMLElement | null);
    lockScroll();
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
    first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = (Array.prototype.slice.call(panel.querySelectorAll(FOCUSABLE)) as HTMLElement[]).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) { e.preventDefault(); panel.focus({ preventScroll: true }); return; }
      const firstEl = items[0], lastEl = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === firstEl || document.activeElement === panel)) { e.preventDefault(); lastEl.focus({ preventScroll: true }); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus({ preventScroll: true }); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      unlockScroll();
      const back = opener.current;
      if (back && document.contains(back)) back.focus({ preventScroll: true });
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const panelCls = variant === 'drawer'
    ? 'fixed inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl sm:inset-x-auto sm:bottom-0 sm:top-0 sm:right-0 sm:h-full sm:max-h-none sm:w-[440px] sm:rounded-none sm:rounded-l-xl'
    : 'fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(28rem,calc(100vw-2rem))] max-h-[85dvh] rounded-xl';

  return createPortal(
    <div className="fixed inset-0 z-[60]" data-testid={testId}>
      <div className="absolute inset-0 bg-slate-950/40" aria-hidden="true" onClick={() => { if (!busy) onClose(); }} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={`${panelCls} bg-white border border-slate-200 flex flex-col outline-none`}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-slate-200">
          <div className="min-w-0">
            <h2 id={titleId} className="text-sm font-black text-slate-900">{title}</h2>
            {description && <p id={descId} className="mt-0.5 text-xs text-slate-500">{description}</p>}
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="關閉" className="shrink-0 inline-flex items-center justify-center w-10 h-10 -mr-2 -mt-1 rounded-md text-slate-500 hover:bg-slate-100 disabled:opacity-40 cursor-pointer">
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3">{children}</div>
        {footer && <div className="px-4 py-3 border-t border-slate-200">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

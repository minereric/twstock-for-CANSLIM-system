/**
 * 觀察／庫存共用的增刪對話框（自選觀察、庫存管理、ETF 觀察皆使用）
 * - 動作名稱明確：加入觀察／移除觀察／新增庫存／編輯庫存／刪除庫存／清空股數（保留列）
 * - 可取消；執行中鎖定（不可重複送出、不可關閉）；失敗時留在對話框並顯示原因（資料已由呼叫端回復）
 * - 去重：已在清單者不重複加入
 */
import React, { useEffect, useMemo, useState } from 'react';
import Dialog from './Dialog';
import StockSearchAutocomplete from './StockSearchAutocomplete';
import type { Stock } from '../types';
import { describeRemoval, isHolding, isObserved, isValidId, normId, validateHolding } from '../utils/portfolioOps';

export type ActionRequest =
  | { kind: 'watch_add'; etfOnly?: boolean; presetIds?: string[] }
  | { kind: 'holding_add' }
  | { kind: 'holding_edit'; id: string }
  | { kind: 'watch_remove'; id: string }
  | { kind: 'holding_remove'; id: string }
  | { kind: 'holding_clear'; id: string };

export interface ActionPayload { ids?: string[]; names?: Record<string, string>; id?: string; shares?: number; cost?: number }
export interface ActionResult { ok: boolean; error?: string; message?: string }

const TITLE: Record<ActionRequest['kind'], string> = {
  watch_add: '加入觀察', holding_add: '新增庫存', holding_edit: '編輯庫存',
  watch_remove: '移除觀察', holding_remove: '刪除庫存', holding_clear: '清空股數（保留列）',
};

export default function PortfolioActionDialog({ request, stocks, onCancel, onSubmit }: {
  request: ActionRequest | null;
  stocks: Stock[];
  onCancel: () => void;
  onSubmit: (req: ActionRequest, payload: ActionPayload) => Promise<ActionResult>;
}) {
  const [codes, setCodes] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [shares, setShares] = useState('');
  const [cost, setCost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const target = request && 'id' in request ? stocks.find((s) => s.id === normId(request.id)) : undefined;

  useEffect(() => {
    if (!request) return;
    setError(null); setBusy(false); setTouched(false); setNames({});
    if (request.kind === 'holding_edit' && target) { setCodes(target.id); setShares(String(target.shares || '')); setCost(String(target.cost ?? '')); }
    else { setCodes(request.kind === 'watch_add' ? (request.presetIds ?? []).join(' ') : ''); setShares(''); setCost(''); }
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps

  const isAdd = request?.kind === 'watch_add' || request?.kind === 'holding_add' || request?.kind === 'holding_edit';
  const needsAmounts = request?.kind === 'holding_add' || request?.kind === 'holding_edit';
  const multi = request?.kind === 'watch_add';

  const parsed = useMemo(() => {
    const ids: string[] = Array.from(new Set<string>(codes.split(/[\s,，、;；]+/).map(normId).filter(Boolean)));
    return ids.map((id) => {
      const s = stocks.find((x) => x.id === id);
      let status: 'new' | 'dup' | 'bad' | 'update' = 'new';
      if (!isValidId(id)) status = 'bad';
      else if (request?.kind === 'watch_add' && s && isObserved(s)) status = 'dup';
      else if (request?.kind === 'holding_add' && s && isHolding(s)) status = 'update';
      return { id, status, existing: s };
    });
  }, [codes, stocks, request]);

  const v = validateHolding(shares, cost);
  const actionable = parsed.filter((p) => p.status === 'new' || p.status === 'update');
  const canSubmit = !busy && (isAdd
    ? actionable.length > 0 && (multi || parsed.length === 1) && (!needsAmounts || v.ok)
    : !!target);

  if (!request) return null;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!canSubmit) return;
    setBusy(true); setError(null);
    const payload: ActionPayload = isAdd
      ? { ids: actionable.map((p) => p.id), names, id: actionable[0]?.id, shares: needsAmounts ? v.shares : undefined, cost: needsAmounts ? v.cost : undefined }
      : { id: target!.id };
    let r: ActionResult;
    try { r = await onSubmit(request, payload); } catch (err) { r = { ok: false, error: err instanceof Error ? err.message : '未知錯誤' }; }
    setBusy(false);
    if (!r.ok) setError(r.error ?? '操作失敗');
  };

  const confirmLabel = busy ? '處理中…' : TITLE[request.kind];
  const danger = request.kind === 'watch_remove' || request.kind === 'holding_remove';

  return (
    <Dialog
      open
      variant="center"
      busy={busy}
      onClose={onCancel}
      title={TITLE[request.kind] + (target ? `：${target.name}（${target.id}）` : '')}
      description={
        request.kind === 'watch_add' ? '只加入觀察，不會建立庫存。' :
        request.kind === 'holding_add' ? '只新增庫存，不會加入觀察清單。' :
        request.kind === 'holding_edit' ? '修改股數與平均成本。' : undefined
      }
      testId="portfolio-action-dialog"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="min-h-10 px-4 rounded-md border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer">取消</button>
          <button type="submit" form="portfolio-action-form" disabled={!canSubmit} aria-busy={busy}
            className={`min-h-10 px-4 rounded-md text-sm font-bold text-white disabled:opacity-50 cursor-pointer ${danger ? 'bg-up hover:opacity-90' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
            {confirmLabel}
          </button>
        </div>
      }
    >
      <form id="portfolio-action-form" onSubmit={submit} className="space-y-3 text-sm" noValidate>
        {isAdd ? (
          <>
            {request.kind !== 'holding_edit' && (
              <div className="space-y-1">
                <span className="block text-xs font-bold text-slate-600">搜尋選取</span>
                <StockSearchAutocomplete
                  observedIds={stocks.filter((s) => (request.kind === 'watch_add' ? isObserved(s) : isHolding(s))).map((s) => s.id)}
                  onSelectStock={(id, name) => {
                    const nid = normId(id);
                    setNames((n) => ({ ...n, [nid]: name }));
                    setCodes((c) => (multi ? Array.from(new Set<string>([...c.split(/[\s,，、;；]+/).filter(Boolean).map(normId), nid])).join(' ') : nid));
                  }}
                  placeholder={request.kind === 'watch_add' && request.etfOnly ? '搜尋 ETF 代號或名稱' : '搜尋代號或名稱'}
                />
              </div>
            )}
            <label className="block space-y-1">
              <span className="block text-xs font-bold text-slate-600">{multi ? '代號（可一次輸入多個，以空白或逗號分隔）' : '代號'}</span>
              <input
                data-autofocus
                value={codes}
                onChange={(e) => setCodes(e.target.value)}
                readOnly={request.kind === 'holding_edit'}
                inputMode="text"
                autoComplete="off"
                className="w-full min-h-10 px-3 rounded-md border border-slate-300 font-mono read-only:bg-slate-50"
                aria-describedby="code-status"
              />
            </label>
            <ul id="code-status" className="text-xs space-y-0.5" aria-live="polite">
              {parsed.map((p) => (
                <li key={p.id} className={p.status === 'bad' ? 'text-up' : p.status === 'dup' ? 'text-slate-500' : p.status === 'update' ? 'text-pending' : 'text-slate-700'}>
                  <span className="font-mono font-bold">{p.id}</span>{' '}
                  {p.status === 'bad' ? '代號格式不符（4–6 碼英數）' :
                   p.status === 'dup' ? '已在觀察清單，不重複加入' :
                   p.status === 'update' ? `已有庫存 ${p.existing!.shares.toLocaleString('zh-TW')} 股，確認後改為新股數與成本` :
                   request.kind === 'holding_edit' ? '' : (p.existing ? '將加入' : '將查詢並加入')}
                </li>
              ))}
              {!multi && parsed.length > 1 && <li className="text-up">一次只能新增一檔庫存</li>}
            </ul>
            {needsAmounts && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="block text-xs font-bold text-slate-600">股數（正整數）</span>
                  <input value={shares} onChange={(e) => setShares(e.target.value)} onBlur={() => setTouched(true)} inputMode="numeric" className="w-full min-h-10 px-3 rounded-md border border-slate-300 font-mono" aria-invalid={touched && !!v.errors.shares} aria-describedby="shares-err" />
                  {touched && v.errors.shares && <span id="shares-err" className="block text-xs text-up">{v.errors.shares}</span>}
                </label>
                <label className="block space-y-1">
                  <span className="block text-xs font-bold text-slate-600">平均成本（元，≥ 0）</span>
                  <input value={cost} onChange={(e) => setCost(e.target.value)} onBlur={() => setTouched(true)} inputMode="decimal" className="w-full min-h-10 px-3 rounded-md border border-slate-300 font-mono" aria-invalid={touched && !!v.errors.cost} aria-describedby="cost-err" />
                  {touched && v.errors.cost && <span id="cost-err" className="block text-xs text-up">{v.errors.cost}</span>}
                </label>
              </div>
            )}
          </>
        ) : (
          <p className="text-slate-700">{describeRemoval(target, request.kind as 'watch_remove' | 'holding_remove' | 'holding_clear')}</p>
        )}
        {error && <p role="alert" className="text-xs font-bold text-up bg-up-soft rounded-md px-3 py-2">失敗：{error}。資料已回復為操作前的狀態，可再試一次或取消。</p>}
      </form>
    </Dialog>
  );
}

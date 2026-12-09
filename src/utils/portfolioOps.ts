/**
 * 觀察清單與庫存的資料操作（純函式）
 * 兩種身分互相獨立：
 *   - 觀察（isObserved）：只影響自選／ETF 觀察
 *   - 庫存（isHolding）：只影響庫存明細；shares=0 代表「清空股數但保留列」，不計市值、不匯出
 * 規則：
 *   - 加入觀察不建立庫存；新增庫存不建立觀察
 *   - 刪除其中一種身分，另一種保留
 *   - 兩種身分都沒有 → 從清單移除（不留幽靈列）
 *   - 同代號只會有一列（去重）
 *   - 股數必須是正整數；成本必須是有限且非負的數字（清空時兩者為 0）
 */
import type { Stock } from '../types';

export type PortfolioOp =
  | { type: 'watch_add'; id: string; stock?: Stock }
  | { type: 'watch_remove'; id: string }
  | { type: 'holding_upsert'; id: string; shares: number; cost: number; stock?: Stock }
  | { type: 'holding_clear'; id: string }
  | { type: 'holding_remove'; id: string };

export const MAX_SHARES = 1e10;
export const MAX_COST = 1e7;

export const normId = (raw: string) => raw.trim().toUpperCase();
export const isValidId = (id: string) => /^[0-9A-Z]{4,6}$/.test(id);

export interface HoldingInput { ok: boolean; shares: number; cost: number; errors: { shares?: string; cost?: string } }

/** 驗證庫存輸入（字串或數字）：股數正整數、成本有限非負 */
export function validateHolding(sharesRaw: unknown, costRaw: unknown): HoldingInput {
  const errors: HoldingInput['errors'] = {};
  const sStr = typeof sharesRaw === 'string' ? sharesRaw.trim().replace(/,/g, '') : sharesRaw;
  const cStr = typeof costRaw === 'string' ? costRaw.trim().replace(/,/g, '') : costRaw;
  const shares = sStr === '' || sStr === null || sStr === undefined ? NaN : Number(sStr);
  const cost = cStr === '' || cStr === null || cStr === undefined ? NaN : Number(cStr);
  if (!Number.isFinite(shares)) errors.shares = '請輸入股數';
  else if (!Number.isInteger(shares)) errors.shares = '股數必須是整數';
  else if (shares <= 0) errors.shares = '股數必須大於 0（要歸零請用「清空股數（保留列）」）';
  else if (shares > MAX_SHARES) errors.shares = '股數過大';
  if (!Number.isFinite(cost)) errors.cost = '請輸入有效的平均成本';
  else if (cost < 0) errors.cost = '成本不可為負數';
  else if (cost > MAX_COST) errors.cost = '成本過大';
  return { ok: !errors.shares && !errors.cost, shares, cost, errors };
}

export const isObserved = (s: Pick<Stock, 'isObserved'>) => s.isObserved === true;
export const isHolding = (s: Pick<Stock, 'isHolding'>) => s.isHolding === true;
/** 計入市值／匯出：庫存且股數 > 0 */
export const countsTowardValue = (s: Pick<Stock, 'isHolding' | 'shares'>) => s.isHolding === true && s.shares > 0;

/** 去重：同代號只留一列（後出現的身分以聯集合併，股數成本取有庫存者） */
export function dedupe(stocks: Stock[]): Stock[] {
  const out: Stock[] = [];
  const at = new Map<string, number>();
  for (const s of stocks) {
    const i = at.get(s.id);
    if (i === undefined) { at.set(s.id, out.length); out.push(s); continue; }
    const a = out[i];
    out[i] = {
      ...a,
      isObserved: isObserved(a) || isObserved(s),
      isHolding: isHolding(a) || isHolding(s),
      shares: isHolding(a) ? a.shares : s.shares,
      cost: isHolding(a) ? a.cost : s.cost,
    };
  }
  return out;
}

const prune = (list: Stock[]) => list.filter((s) => isObserved(s) || isHolding(s));

export function applyOp(stocks: Stock[], op: PortfolioOp): Stock[] {
  const id = normId(op.id);
  const list = dedupe(stocks);
  const idx = list.findIndex((s) => s.id === id);
  const cur = idx >= 0 ? list[idx] : undefined;
  const put = (next: Stock) => (idx >= 0 ? list.map((s, k) => (k === idx ? next : s)) : [next, ...list]);

  switch (op.type) {
    case 'watch_add': {
      if (cur) return prune(put({ ...cur, isObserved: true }));
      if (!op.stock) return list;
      return prune(put({ ...op.stock, id, isObserved: true, isHolding: false, shares: 0, cost: 0 }));
    }
    case 'watch_remove':
      return cur ? prune(put({ ...cur, isObserved: false })) : list;
    case 'holding_upsert': {
      const v = validateHolding(op.shares, op.cost);
      if (!v.ok) throw new Error(v.errors.shares ?? v.errors.cost);
      if (cur) return prune(put({ ...cur, isHolding: true, shares: v.shares, cost: v.cost }));
      if (!op.stock) return list;
      return prune(put({ ...op.stock, id, isHolding: true, isObserved: false, shares: v.shares, cost: v.cost }));
    }
    case 'holding_clear':
      return cur && isHolding(cur) ? put({ ...cur, shares: 0, cost: 0 }) : list;
    case 'holding_remove':
      return cur ? prune(put({ ...cur, isHolding: false, shares: 0, cost: 0 })) : list;
  }
}

/** 失敗回復：只把 id 這一列還原成 snapshot 的狀態（期間其他變更保留） */
export function restoreEntry(current: Stock[], snapshot: Stock[], id: string): Stock[] {
  const key = normId(id);
  const before = snapshot.find((s) => s.id === key);
  const without = current.filter((s) => s.id !== key);
  if (!before) return without;
  const pos = snapshot.findIndex((s) => s.id === key);
  const out = without.slice();
  out.splice(Math.min(pos, out.length), 0, before);
  return out;
}

/** 對話框要顯示的「刪除後會發生什麼」 */
export function describeRemoval(s: Stock | undefined, type: 'watch_remove' | 'holding_remove' | 'holding_clear'): string {
  if (!s) return '找不到這個標的。';
  if (type === 'holding_clear') return `股數與成本歸 0，「${s.name}」仍保留在庫存明細，但不計入市值、不匯出。${isObserved(s) ? '觀察清單不受影響。' : ''}`;
  if (type === 'watch_remove') return isHolding(s) ? `只移除觀察；庫存列（${s.shares.toLocaleString('zh-TW')} 股）保留。` : `「${s.name}」沒有庫存，移除觀察後將不再出現在任何清單。`;
  return isObserved(s) ? '只刪除庫存列；觀察清單保留。' : `「${s.name}」不在觀察清單，刪除庫存後將不再出現在任何清單。`;
}

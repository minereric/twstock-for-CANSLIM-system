/**
 * 單檔標的的綜合評估（畫面共用）：風險六項＋CAN SLIM＋報價新鮮度，皆套用官方交易日曆與市場口徑。
 * 由 officialStore 讀取官方資料，結果只用於展示；是否可觸發正式警報看 confirmation。
 */
import type { Stock } from '../types';
import { computeCanSlim, type CanSlimResult } from './canslim';
import { quoteFreshness, type Freshness } from './freshness';
import { evaluateInstWindow, type InstWindowResult } from './instWindow';
import { getAllTags, getChipRows, getFundamental, getInstRows, getMarketCandles, getTradingCalendar } from './officialStore';
import { computeRisks, isEtfId, LEVEL_ORDER, mergeTags, type RiskAlert, type RiskSettings } from './riskEngine';

export interface Assessment {
  risks: RiskAlert[];
  canSlim: CanSlimResult;
  fresh: Freshness;
  inst5: InstWindowResult; // 近 5 個正式交易日（明細用）
  confirmed: RiskAlert[]; // 已確認且有風險（low 以上）
  pending: RiskAlert[]; // 待核對且有風險
  nodata: RiskAlert[]; // 資料不足
}

export function assessStock(stock: Stock, settings?: Partial<RiskSettings>, now: number = Date.now()): Assessment {
  const calendar = getTradingCalendar();
  const fundamental = getFundamental(stock.id);
  const chip = getChipRows(stock.id);
  const inst = getInstRows(stock.id);
  const tags = mergeTags(getAllTags()).filter((t) => t.stock_id === stock.id);
  const fresh = quoteFreshness(stock, now, calendar);
  const ctx = { calendar, market: fundamental?.market ?? null, now };
  const risks = computeRisks({ stockId: stock.id, candles: stock.candleHistory, fundamental, chip, inst, tags, settings, ...ctx, priceStaleReason: fresh.fresh ? null : fresh.reason });
  const canSlim = computeCanSlim({ stockId: stock.id, candles: stock.candleHistory, fundamental, chip, inst, marketCandles: getMarketCandles(), ...ctx });
  const inst5 = evaluateInstWindow({ rows: inst, n: 5, isEtf: isEtfId(stock.id), ...ctx });
  const hasRisk = (a: RiskAlert) => LEVEL_ORDER[a.level] >= 1;
  return {
    risks, canSlim, fresh, inst5,
    confirmed: risks.filter((a) => a.confirmation === 'confirmed' && hasRisk(a)),
    pending: risks.filter((a) => a.confirmation === 'pending' && hasRisk(a)),
    nodata: risks.filter((a) => a.confirmation === 'nodata'),
  };
}

/** 價格／數字格式：無報價一律顯示「—」，不顯示 0 */
export const fmtNum = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const fmtPx = (s: Pick<Stock, 'price'>) => (s.price > 0 ? fmtNum(s.price) : '—');
export const fmtSigned = (v: number | null | undefined, digits = 2, suffix = '') =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })}${suffix}`;
/** 漲跌文字（台股：漲紅跌綠，另附文字，不只靠顏色） */
export const dirWord = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v > 0 ? '漲' : v < 0 ? '跌' : '平');
export const dirClass = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) || v === 0 ? 'text-slate-600' : v > 0 ? 'text-up' : 'text-down');

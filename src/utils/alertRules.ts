/** 價格／指標警報規則判斷（純函式，自 App 抽出以便測試）：只看前後兩筆樣本，是否構成「穿越」由呼叫端先以 alertGate 把關 */
import type { AlertRule, IndicatorType, Stock } from '../types';

export function evaluateRule(rule: AlertRule, oldStock: Stock, newStock: Stock): boolean {
  const oldValue = getIndicatorValue(oldStock, rule.indicator);
  const newValue = getIndicatorValue(newStock, rule.indicator);

  switch (rule.condition) {
    case 'gt':
      return oldValue <= rule.value && newValue > rule.value;
    case 'lt':
      return oldValue >= rule.value && newValue < rule.value;
    case 'cross_up':
      // Crossovers evaluate binary indicators or golden cross formulas
      if (rule.indicator === 'macd_cross') {
        // DIF crossovers DEM from below
        const oldDif = oldStock.indicators.macd.dif;
        const oldDem = oldStock.indicators.macd.dem;
        const newDif = newStock.indicators.macd.dif;
        const newDem = newStock.indicators.macd.dem;
        return oldDif <= oldDem && newDif > newDem;
      }
      if (rule.indicator === 'kd_cross') {
        // K crossovers D from below
        const oldK = oldStock.indicators.kd.k;
        const oldD = oldStock.indicators.kd.d;
        const newK = newStock.indicators.kd.k;
        const newD = newStock.indicators.kd.d;
        return oldK <= oldD && newK > newD;
      }
      if (rule.indicator === 'ma_cross') {
        // 5MA crossovers 20MA from below
        const old5 = oldStock.indicators.ma.ma5;
        const old20 = oldStock.indicators.ma.ma20;
        const new5 = newStock.indicators.ma.ma5;
        const new20 = newStock.indicators.ma.ma20;
        return old5 <= old20 && new5 > new20;
      }
      return false;

    case 'cross_down':
      if (rule.indicator === 'macd_cross') {
        // DIF crosses below DEM
        const oldDif = oldStock.indicators.macd.dif;
        const oldDem = oldStock.indicators.macd.dem;
        const newDif = newStock.indicators.macd.dif;
        const newDem = newStock.indicators.macd.dem;
        return oldDif >= oldDem && newDif < newDem;
      }
      if (rule.indicator === 'kd_cross') {
        // K crosses below D
        const oldK = oldStock.indicators.kd.k;
        const oldD = oldStock.indicators.kd.d;
        const newK = newStock.indicators.kd.k;
        const newD = newStock.indicators.kd.d;
        return oldK >= oldD && newK < newD;
      }
      if (rule.indicator === 'ma_cross') {
        // 5MA crosses below 20MA
        const old5 = oldStock.indicators.ma.ma5;
        const old20 = oldStock.indicators.ma.ma20;
        const new5 = newStock.indicators.ma.ma5;
        const new20 = newStock.indicators.ma.ma20;
        return old5 >= old20 && new5 < new20;
      }
      return false;
  }
  return false;
}

export function getIndicatorValue(stock: Stock, type: IndicatorType): number {
  switch (type) {
    case 'price': return stock.price;
    case 'change_pct': return stock.change;
    case 'rsi': return stock.indicators.rsi;
    case 'kd_k': return stock.indicators.kd.k;
    case 'kd_d': return stock.indicators.kd.d;
    case 'macd_hist': return stock.indicators.macd.hist;
    default: return 0; // crossovers don't have single numeric value
  }
}

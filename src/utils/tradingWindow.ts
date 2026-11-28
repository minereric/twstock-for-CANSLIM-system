/**
 * 「最近 N 個交易日」窗口（純函式）。
 * 法人統計必須用交易日，不能用「最後 N 列」或日曆日：資料若缺日，最後 N 列會悄悄涵蓋更早的日期。
 * 交易日曆以日 K 的日期代替（休市日不會有 K 棒）。
 */
export interface TradingWindow<T> {
  rows: T[]; // 落在窗口內、依日期排序
  expected: number; // 窗口應有的交易日數
  missing: string[]; // 窗口內沒有資料的交易日
  lag: number; // 最新法人資料之後，日 K 又走了幾個交易日（資料落後）
}

export function pickTradingWindow<T>(
  rows: T[],
  dateOf: (r: T) => string,
  candles: { time: string }[],
  n: number,
): TradingWindow<T> {
  if (rows.length === 0) return { rows: [], expected: 0, missing: [], lag: 0 };
  if (candles.length === 0) {
    // 沒有日 K 就無從得知交易日曆：退而以「資料本身最近 N 個不同日期」計算，無法偵測缺日
    const dates = [...new Set(rows.map(dateOf))].sort().slice(-n);
    const set = new Set(dates);
    return { rows: rows.filter((r) => set.has(dateOf(r))).sort((a, b) => dateOf(a).localeCompare(dateOf(b))), expected: dates.length, missing: [], lag: 0 };
  }
  // 盤中或剛收盤時，當日法人資料尚未公布；窗口以「最新有法人資料的交易日」為終點，並另外回報落後天數
  const latest = rows.reduce((m, r) => (dateOf(r) > m ? dateOf(r) : m), '');
  const upto = candles.filter((c) => c.time <= latest);
  const days = upto.slice(-n).map((c) => c.time);
  const lag = candles.length - upto.length;
  const set = new Set(days);
  const picked = rows.filter((r) => set.has(dateOf(r))).sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  const have = new Set(picked.map(dateOf));
  return { rows: picked, expected: days.length, missing: days.filter((d) => !have.has(d)), lag };
}

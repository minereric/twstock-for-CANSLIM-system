/**
 * 官方資料解析（純函式，不依賴 Deno，可在 Node 下單元測試）
 *   - aggregateTdcc：集保戶股權分散表（全市場 CSV）→ 每檔的大戶比例
 *   - parseT86：證交所 T86 三大法人買賣超（上市）
 */
const num = (v: unknown): number | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s === '' || s === '-') return null;
  const n = Number(s.replace(/[,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

export interface ChipAgg {
  stock_id: string;
  data_date: string; // YYYY-MM-DD
  big_holder_pct: number; // 持股 1,000 張以上（級距 15）占集保庫存 %
  big400_pct: number | null; // 持股 400 張以上（級距 12~15 合計）；任一級距缺漏則為 null
  big_holder_cnt: number | null;
  total_holders: number | null;
}

/**
 * 集保 CSV 欄位：資料日期, 證券代號, 持股分級, 人數, 股數, 占集保庫存數比例%
 * 級距 12~15 = 400,001 股以上（> 400 張）；15 = 1,000,001 股以上；17 = 合計。
 * 注意：集保全市場檔只保留「當週」，沒有在當週存下來的資料之後無法補抓。
 */
export function aggregateTdcc(text: string, symbols: Set<string>): ChipAgg[] {
  const acc = new Map<string, { date: string; big?: number; cnt?: number; total?: number; tiers: Map<number, number> }>();
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].replace(/\r$/, '').split(',');
    if (c.length < 6) continue;
    const id = c[1].trim(); // 代號可能以空白補滿
    if (!symbols.has(id)) continue;
    const level = Number(c[2].trim());
    const a = acc.get(id) ?? { date: c[0].trim(), tiers: new Map<number, number>() };
    const pct = num(c[5]);
    if (level >= 12 && level <= 15 && pct !== null) a.tiers.set(level, pct);
    if (level === 15) {
      a.big = pct ?? undefined;
      a.cnt = num(c[3]) ?? undefined;
    }
    if (level === 17) a.total = num(c[3]) ?? undefined;
    acc.set(id, a);
  }
  const r2 = (n: number) => Number(n.toFixed(2));
  const out: ChipAgg[] = [];
  for (const [id, a] of acc) {
    if (a.big === undefined || a.date.length !== 8) continue;
    const all4 = [12, 13, 14, 15].every((l) => a.tiers.has(l));
    out.push({
      stock_id: id,
      data_date: `${a.date.slice(0, 4)}-${a.date.slice(4, 6)}-${a.date.slice(6, 8)}`,
      big_holder_pct: a.big,
      big400_pct: all4 ? r2([12, 13, 14, 15].reduce((s, l) => s + a.tiers.get(l)!, 0)) : null,
      big_holder_cnt: a.cnt ?? null,
      total_holders: a.total ?? null,
    });
  }
  return out;
}

export interface InstRowOut {
  stock_id: string;
  trade_date: string;
  foreign_net: number | null;
  trust_net: number | null;
  dealer_net: number | null;
}

/** 回傳 null = 該日無資料（休市或尚未公布）；欄位名稱變動時丟出「欄位異動」錯誤，避免寫入錯欄。 */
export function parseT86(j: any, symbols: Set<string>, dateYmd: string): InstRowOut[] | null {
  if (!j || j.stat !== 'OK' || !Array.isArray(j.data)) return null;
  const f: string[] = j.fields ?? [];
  const iId = f.indexOf('證券代號');
  const iF = f.findIndex((x) => x.startsWith('外陸資買賣超股數(不含外資自營商)'));
  const iT = f.indexOf('投信買賣超股數');
  const iD = f.indexOf('自營商買賣超股數');
  if (iId < 0 || iF < 0 || iT < 0 || iD < 0) throw new Error(`T86 欄位異動: ${f.join('|')}`);
  const date = `${dateYmd.slice(0, 4)}-${dateYmd.slice(4, 6)}-${dateYmd.slice(6, 8)}`;
  const out: InstRowOut[] = [];
  for (const r of j.data as string[][]) {
    const id = String(r[iId]).trim();
    if (!symbols.has(id)) continue;
    out.push({ stock_id: id, trade_date: date, foreign_net: num(r[iF]), trust_net: num(r[iT]), dealer_net: num(r[iD]) });
  }
  return out;
}

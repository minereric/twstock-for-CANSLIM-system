/**
 * 證交所休市日表代理（market-data ?type=calendar&years=2025,2026）。
 * 回傳統一格式 rows: [{ Date, Name, Description }]，只列出「確實取得」的年份；
 * 判斷哪些列是休市由前端 parseTwseHolidaySchedule 處理（同一份規則、有單元測試）。
 * 取不到任何一年就回傳 success=false，前端會把法人資料降級為「日曆待確認」，不做推定。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export interface HolidayRow { Date: string; Name: string; Description: string }

async function getJson(url: string): Promise<any> {
  const r = await globalThis.fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const cache = new Map<number, { at: number; rows: HolidayRow[] }>();
const TTL = 12 * 3600e3;

async function yearRows(year: number): Promise<HolidayRow[] | null> {
  const c = cache.get(year);
  if (c && Date.now() - c.at < TTL) return c.rows;
  const roc = year - 1911;
  // rwd 版可查指定年份；格式 { stat, data: [[日期, 名稱, 星期, 說明]] }
  try {
    const j = await getJson(`https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?queryYear=${roc}&response=json`);
    if (Array.isArray(j?.data) && j.data.length) {
      const rows = (j.data as unknown[][]).map((r) => ({ Date: String(r[0] ?? ''), Name: String(r[1] ?? ''), Description: String(r[3] ?? r[2] ?? '') }));
      cache.set(year, { at: Date.now(), rows });
      return rows;
    }
  } catch { /* 改試 OpenAPI */ }
  // OpenAPI 只提供當年度
  try {
    const j = await getJson('https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule');
    if (Array.isArray(j)) {
      const rows = (j as Record<string, string>[]).map((r) => ({ Date: String(r.Date ?? ''), Name: String(r.Name ?? ''), Description: String(r.Description ?? '') }));
      const prefix = String(roc);
      const mine = rows.filter((r) => r.Date.startsWith(prefix) || r.Date.startsWith(`${year}`));
      if (mine.length) {
        cache.set(year, { at: Date.now(), rows: mine });
        return mine;
      }
    }
  } catch { /* 皆失敗 */ }
  return null;
}

export async function getCalendar(years: number[]) {
  const want = [...new Set(years.filter((y) => y >= 2000 && y <= 2100))].sort().slice(-3);
  const got: number[] = [];
  const rows: HolidayRow[] = [];
  for (const y of want) {
    const r = await yearRows(y);
    if (r) { got.push(y); rows.push(...r); }
  }
  // 只回傳連續年份中包含最新一年的那段，避免中間缺年被誤當成「整段都已涵蓋」
  const latest = got[got.length - 1];
  const contiguous: number[] = [];
  for (let y = latest; got.includes(y); y--) contiguous.unshift(y);
  const keep = rows.filter((r) => contiguous.some((y) => r.Date.startsWith(String(y - 1911)) || r.Date.startsWith(String(y))));
  return { success: contiguous.length > 0, years: contiguous, rows: keep, source: 'TWSE holidaySchedule' };
}

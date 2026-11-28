/**
 * sync-official：把「官方開放資料」同步到 Postgres（TWSE/TPEx OpenAPI、集保 TDCC、TWSE T86）
 * ?job=fundamentals  公司基本面：產業別、月營收年增率、EPS、董監持股比例（每日）
 * ?job=chip          集保戶股權分散：千張大戶持股比例（每週，保存歷史快照以比較週變化）
 * ?job=inst          三大法人買賣超（每日，TWSE T86）
 * 節流：同一 job 在 MIN_GAP 內重複呼叫會直接略過（避免被濫用）。
 * 寫入使用平台自動注入的 SUPABASE_SERVICE_ROLE_KEY（只存在於 Edge Function 環境，不在前端／repo）。
 */
import { aggregateTdcc, parseT86 } from '../_shared/official-parsers.ts';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const MIN_GAP_MS: Record<string, number> = { fundamentals: 30 * 60e3, chip: 30 * 60e3, inst: 20 * 60e3 };

const DEFAULT_SYMBOLS = [
  '2356', '2885', '3481', '1432', '2330', '2317', '2382', '2303', '6770', '2344', '2313', '1605', '2481',
  '3416', '3711', '2618', '2610', '2603', '2609', '2882', '2501',
];

const sbHeaders = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'content-type': 'application/json' };

async function sbGet(path: string) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: sbHeaders });
  if (!r.ok) throw new Error(`DB read ${path}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function sbUpsert(table: string, rows: unknown[], onConflict: string) {
  for (let i = 0; i < rows.length; i += 500) {
    const r = await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
      method: 'POST',
      headers: { ...sbHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
    if (!r.ok) throw new Error(`DB upsert ${table}: ${r.status} ${await r.text()}`);
  }
}
async function logRun(dataset: string, ok: boolean, rows: number, detail: string) {
  await fetch(`${SB_URL}/rest/v1/sync_log`, {
    method: 'POST',
    headers: { ...sbHeaders, Prefer: 'return=minimal' },
    body: JSON.stringify({ dataset, ok, rows, detail: detail.slice(0, 500) }),
  }).catch(() => {});
}

async function getText(url: string, ms = 40000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}
async function getJson(url: string) {
  const t = await getText(url);
  const j = JSON.parse(t);
  if (!Array.isArray(j)) throw new Error(`${url} 回傳非陣列`);
  return j as Record<string, string>[];
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur.replace(/\r$/, '')); rows.push(row); }
  return rows;
}

const num = (v: unknown): number | null => {
  if (v === undefined || v === null) return null;
  const n = Number(String(v).replace(/[,%\s]/g, ''));
  return Number.isFinite(n) && String(v).trim() !== '' && String(v).trim() !== '-' ? n : null;
};
const findKey = (obj: Record<string, unknown>, part: string) => Object.keys(obj).find((k) => k.includes(part));
const r2 = (n: number | null) => (n === null ? null : Number(n.toFixed(2)));

async function relevantSymbols(): Promise<string[]> {
  const set = new Set<string>(DEFAULT_SYMBOLS);
  for (const t of ['watchlist', 'holdings', 'risk_tags']) {
    try {
      for (const r of (await sbGet(`${t}?select=stock_id`)) as { stock_id: string }[]) if (r.stock_id) set.add(r.stock_id);
    } catch { /* 表不存在或無資料時略過 */ }
  }
  return [...set];
}

/* ---------------- fundamentals ---------------- */
async function jobFundamentals() {
  const settle = async <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const [basicL, basicO, revL, revO, epsL, insL, insO] = await Promise.all([
    settle(getJson('https://openapi.twse.com.tw/v1/opendata/t187ap03_L')),
    settle(getJson('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O')),
    settle(getJson('https://openapi.twse.com.tw/v1/opendata/t187ap05_L')),
    settle(getJson('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O')),
    settle(getJson('https://openapi.twse.com.tw/v1/opendata/t187ap14_L')),
    settle(getJson('https://openapi.twse.com.tw/v1/opendata/t187ap11_L')),
    settle(getJson('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap11_O')),
  ]);

  type F = Record<string, any>;
  const map = new Map<string, F>();
  const get = (id: string, market: string) => {
    if (!map.has(id)) map.set(id, { stock_id: id, market, source: {} });
    return map.get(id)!;
  };
  const shares = new Map<string, number>();
  const used: string[] = [];

  for (const [rows, mk] of [[basicL, 'TWSE'], [basicO, 'TPEx']] as const) {
    if (!rows) continue;
    used.push(`basic_${mk}`);
    for (const r of rows) {
      const id = (r['公司代號'] ?? r['SecuritiesCompanyCode'])?.trim();
      if (!id) continue;
      const f = get(id, mk);
      f.name = r['公司簡稱'] || r['CompanyAbbreviation'] || r['公司名稱'] || f.name;
      const k = findKey(r, '已發行普通股數') ?? (r['IssueShares'] !== undefined ? 'IssueShares' : undefined);
      const s = k ? num(r[k]) : null;
      if (s) shares.set(id, s);
    }
  }
  for (const [rows, mk] of [[revL, 'TWSE'], [revO, 'TPEx']] as const) {
    if (!rows) continue;
    used.push(`revenue_${mk}`);
    for (const r of rows) {
      const id = r['公司代號']?.trim();
      if (!id) continue;
      const f = get(id, mk);
      f.industry = r['產業別'] || f.industry;
      f.revenue_yoy = r2(num(r['營業收入-去年同月增減(%)']));
      f.revenue_mom = r2(num(r['營業收入-上月比較增減(%)']));
      f.revenue_month = r['資料年月'] || null;
      f.name = f.name || r['公司名稱'];
    }
  }
  if (epsL) {
    used.push('eps_TWSE');
    for (const r of epsL) {
      const id = r['公司代號']?.trim();
      if (!id) continue;
      const f = get(id, 'TWSE');
      const k = findKey(r, '基本每股盈餘');
      f.eps_latest = k ? num(r[k]) : null;
      f.eps_period = r['年度'] && r['季別'] ? `${Number(r['年度']) + 1911}Q${r['季別']}` : null;
    }
  }
  // 董監持股：同一公司所有「目前持股」加總 ÷ 已發行普通股數
  const insider = new Map<string, number>();
  for (const [rows, mk] of [[insL, 'TWSE'], [insO, 'TPEx']] as const) {
    if (!rows) continue;
    used.push(`insider_${mk}`);
    for (const r of rows) {
      const id = r['公司代號']?.trim(); const v = num(r['目前持股']);
      if (id && v !== null) insider.set(id, (insider.get(id) ?? 0) + v);
    }
  }
  for (const [id, sum] of insider) {
    const s = shares.get(id);
    if (!s) continue;
    const f = get(id, map.get(id)?.market ?? 'TWSE');
    f.insider_hold_pct = r2(Math.min(100, (sum / s) * 100));
  }

  const now = new Date().toISOString();
  const rows = [...map.values()]
    .filter((f) => f.name)
    .map((f) => ({
      stock_id: f.stock_id, name: f.name, market: f.market, industry: f.industry ?? null,
      insider_hold_pct: f.insider_hold_pct ?? null, eps_latest: f.eps_latest ?? null, eps_period: f.eps_period ?? null,
      eps_yoy: null, revenue_yoy: f.revenue_yoy ?? null, revenue_mom: f.revenue_mom ?? null, revenue_month: f.revenue_month ?? null,
      source: { datasets: used, note: '董監持股=董監事個人「目前持股」加總÷已發行普通股數；EPS 為官方彙總表最新一期' },
      updated_at: now,
    }));
  if (rows.length === 0) throw new Error('所有來源皆失敗');
  await sbUpsert('company_fundamentals', rows, 'stock_id');
  return { rows: rows.length, detail: used.join(',') };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 寫入含「血統欄位」（source / fetched_at / big400_pct）的資料。
 * 若 migration 20261129000000 尚未套用（欄位不存在），退回舊欄位寫入並回傳警告文字，
 * 這樣「先部署函式、後套 migration」不會讓既有排程中斷。
 */
async function upsertWithLineage(table: string, rows: Record<string, unknown>[], onConflict: string, extraCols: string[]): Promise<string> {
  try {
    await sbUpsert(table, rows, onConflict);
    return '';
  } catch (e) {
    if (!/PGRST204|column|schema cache/i.test(String((e as Error).message))) throw e;
    const legacy = rows.map((r) => {
      const c = { ...r };
      for (const k of extraCols) delete c[k];
      return c;
    });
    await sbUpsert(table, legacy, onConflict);
    return '；⚠ migration 20261129 尚未套用，已略過 ' + extraCols.join('/');
  }
}

/* ---------------- chip (TDCC) ---------------- */
async function jobChip() {
  const symbols = new Set(await relevantSymbols());
  const text = await getText('https://smart.tdcc.com.tw/opendata/getOD.ashx?id=1-5', 100000);
  const found = aggregateTdcc(text, symbols);
  if (found.length === 0) throw new Error(`集保資料無符合標的 len=${text.length} lines=${text.split('\n').length} symbols=${symbols.size} l1=${text.split('\n')[1]?.slice(0, 60)}`);
  const now = new Date().toISOString();
  const rows = found.map((r) => ({ ...r, source: 'TDCC_1-5', fetched_at: now }));
  const warn = await upsertWithLineage('chip_weekly', rows, 'stock_id,data_date', ['big400_pct', 'source', 'fetched_at']);
  return { rows: rows.length, detail: `date=${rows[0].data_date}${warn}` };
}

/* ---------------- institutional (T86) ---------------- */
async function jobInst() {
  const symbols = new Set(await relevantSymbols());
  const dates: string[] = [];
  for (let d = 0; d < 16; d++) {
    const t = new Date(Date.now() + 8 * 3600e3 - d * 86400e3);
    if ([0, 6].includes(t.getUTCDay())) continue;
    dates.push(t.toISOString().slice(0, 10).replace(/-/g, ''));
  }
  const out: Record<string, unknown>[] = [];
  const stats = { ok: 0, no_data: 0, error: 0 };
  const errors: string[] = [];
  const deadline = Date.now() + 100_000; // Edge Function 時限內收尾，不讓單次呼叫被硬中斷
  const fetchedAt = new Date().toISOString();

  for (const date of dates) {
    if (stats.ok >= 10) break;
    if (Date.now() > deadline) { stats.error++; errors.push(`逾時，${date} 之前未查`); break; }
    try {
      const j = JSON.parse(await getText(`https://www.twse.com.tw/rwd/zh/fund/T86?date=${date}&selectType=ALLBUT0999&response=json`, 15000));
      const rows = parseT86(j, symbols, date);
      if (rows === null) stats.no_data++; // 休市日或尚未公布
      else {
        stats.ok++;
        for (const r of rows) out.push({ ...r, source: 'TWSE_T86', fetched_at: fetchedAt });
      }
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (msg.includes('欄位異動')) throw e;
      stats.error++; // 連線失敗／逾時／被限流：與「休市」分開記，不再悄悄吞掉
      errors.push(`${date}: ${msg.slice(0, 80)}`);
    }
    await sleep(1700); // 證交所對頻繁請求會封鎖（社群回報約每 5 秒 3 次），保守間隔
  }
  const detail = `days_ok=${stats.ok} no_data=${stats.no_data} error=${stats.error}`;
  if (out.length === 0) throw new Error(`T86 無資料 ${detail} ${errors.slice(0, 3).join(' | ')}`);
  const warn = await upsertWithLineage('institutional_daily', out, 'stock_id,trade_date', ['source', 'fetched_at']);
  // 有日期因連線錯誤而缺漏 → 已寫入取得的部分，但整體標記失敗，讓 sync_log 看得到、下次排程會重跑
  if (stats.error > 0) throw new Error(`T86 部分日期失敗（已寫入 ${out.length} 筆）：${detail}；${errors.slice(0, 3).join(' | ')}`);
  return { rows: out.length, detail: detail + warn };
}

const JOBS: Record<string, () => Promise<{ rows: number; detail: string }>> = {
  fundamentals: jobFundamentals, chip: jobChip, inst: jobInst,
};

Deno.serve(async (req: Request) => {
  const job = new URL(req.url).searchParams.get('job') ?? '';
  const headers = { 'content-type': 'application/json; charset=utf-8' };
  if (!JOBS[job]) return new Response(JSON.stringify({ ok: false, error: 'job 必須為 fundamentals | chip | inst' }), { status: 400, headers });
  try {
    const last = (await sbGet(`sync_log?select=ran_at&dataset=eq.${job}&ok=eq.true&order=ran_at.desc&limit=1`))[0];
    if (last && Date.now() - new Date(last.ran_at).getTime() < MIN_GAP_MS[job]) {
      return new Response(JSON.stringify({ ok: true, skipped: true, lastRun: last.ran_at }), { headers });
    }
    const res = await JOBS[job]();
    await logRun(job, true, res.rows, res.detail);
    return new Response(JSON.stringify({ ok: true, job, ...res }), { headers });
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    await logRun(job, false, 0, msg);
    return new Response(JSON.stringify({ ok: false, job, error: msg }), { status: 500, headers });
  }
});

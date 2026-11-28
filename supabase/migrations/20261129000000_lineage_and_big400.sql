-- 資料血統欄位與集保 400 張大戶比例
-- 為什麼現在就加：集保全市場 CSV 只保留當週，沒有存下來的週別之後無法補抓；
--                法人資料也需要記錄來源與抓取時間，才能日後與其他來源對帳。
-- 先套用本 migration，再部署 sync-official（若順序相反，函式會自動略過新欄位並在 sync_log 留下警告）。
alter table public.institutional_daily
  add column if not exists source     text,
  add column if not exists fetched_at timestamptz;

alter table public.chip_weekly
  add column if not exists big400_pct numeric,   -- 持股 400 張以上占集保庫存 %（級距 12~15 合計）
  add column if not exists source     text,
  add column if not exists fetched_at timestamptz;

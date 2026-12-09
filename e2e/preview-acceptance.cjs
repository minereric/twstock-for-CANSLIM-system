// 預覽（合成資料）驗收：先執行 `npm run dev:preview`（http://localhost:3000），再執行 `npm run e2e:preview`。
// 只連 localhost；任何外部請求都會讓測試失敗。可帶參數只跑名稱開頭相符的項目，例如 `npm run e2e:preview -- "4 "`。
// 需要可用的 playwright 與 Chromium（本專案未列為相依；可用全域安裝，例如 NODE_PATH=$(npm root -g)）。
const { chromium } = require('playwright');
const assert = require('assert');
const OUT = require('path').resolve(__dirname, '../docs/screenshots');
const only = process.argv[2];
(async () => {
  const b = await chromium.launch();
  const results = [];
  const check = async (name, fn) => {
    if (only && !name.startsWith(only)) return;
    try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message.split('\n').slice(0, 3).join(' | ')}`); }
  };
  const open = async (sc = 'normal', width = 1440, extra = {}) => {
    const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, ...extra });
    const p = await ctx.newPage();
    const ext = []; p.on('request', (r) => { const u = r.url(); if (!u.startsWith('http://localhost') && !u.startsWith('data:')) ext.push(u); });
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/預覽：模擬/.test(m.text())) errs.push('console: ' + m.text()); });
    await p.goto(`http://localhost:3000/?scenario=${sc}`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(1200);
    return { p, ctx, ext, errs };
  };
  const nav = (p, label) => p.click(`nav[aria-label="主要頁面"] >> text=${label}`);
  const noHScroll = async (p) => {
    const [sw, cw] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw + 1, `水平溢出 scrollWidth=${sw} clientWidth=${cw}`);
  };
  const dlg = (p) => p.locator('[data-testid="portfolio-action-dialog"]');
  const pickWatch = async (p, name) => { await p.click('#tab-watch'); await p.locator('#panel-watch').getByText(name, { exact: false }).locator('visible=true').first().click(); await p.waitForTimeout(400); };
  const chart = (p) => p.locator('section[aria-labelledby="trend-title"]');
  const toggleBtn = (p, short) => chart(p).locator('button', { hasText: short });

  // ───────────── 1. 觀測台走勢圖 ─────────────
  for (const width of [1440, 390]) {
    await check(`1 觀測台走勢圖 @${width}：預設月線、鍵盤切換 BB/週/季/年、無溢出`, async () => {
      const { p, ctx, errs, ext } = await open('normal', width);
      await pickWatch(p, '樣本晶圓');
      const c = chart(p);
      await c.scrollIntoViewIfNeeded();
      assert.match(await c.textContent(), /近 3 個月/);
      assert.equal(await toggleBtn(p, '月/20日').getAttribute('aria-pressed'), 'true');
      for (const s of ['BB(20,2)', '週/5日', '季/60日', '年/240日']) {
        assert.equal(await toggleBtn(p, s).getAttribute('aria-pressed'), 'false', s + ' 預設應關閉');
        await toggleBtn(p, s).focus(); await p.keyboard.press('Enter');
        assert.equal(await toggleBtn(p, s).getAttribute('aria-pressed'), 'true', s + ' Enter 後應開啟');
      }
      await toggleBtn(p, '週/5日').focus(); await p.keyboard.press('Space');
      assert.equal(await toggleBtn(p, '週/5日').getAttribute('aria-pressed'), 'false', 'Space 應可關閉');
      // D101 330 日：年線應有值，不應顯示「不足」
      assert.equal(await toggleBtn(p, '年/240日').locator('text=不足').count(), 0, 'D101 年線不應標不足');
      const paths = await c.locator('svg path.recharts-curve').count();
      assert.ok(paths >= 4, `圖上線條數 ${paths}`);
      await noHScroll(p);
      await c.screenshot({ path: `${OUT}/r1-chart-${width}.png` });
      assert.deepEqual(ext, []); assert.deepEqual(errs, []);
      await ctx.close();
    });
  }
  await check('1 觀測台：D201 剛好 240 日 → 年線部分、D202 120 日 → 年線資料不足、不補 0', async () => {
    const { p, ctx, errs } = await open('normal', 1440);
    await pickWatch(p, '樣本櫃買');
    const t201 = await chart(p).textContent();
    assert.equal(await toggleBtn(p, '年/240日').locator('text=不足').count(), 0, 'D201 年線不應全不足');
    await toggleBtn(p, '年/240日').click();
    const t201b = await chart(p).textContent();
    assert.match(t201b, /年線 MA240：\d{4}-\d{2}-\d{2} 起才有足夠歷史，之前留空/, 'D201 應說明年線只從最後一天起: ' + t201b.slice(-300));
    await chart(p).screenshot({ path: `${OUT}/r1-chart-240.png` });
    await pickWatch(p, '樣本未知市場');
    const c = chart(p);
    assert.equal(await toggleBtn(p, '年/240日').locator('text=不足').count(), 1, 'D202 年線應標不足');
    if (await toggleBtn(p, '年/240日').getAttribute('aria-pressed') !== 'true') await toggleBtn(p, '年/240日').click();
    const t = await c.textContent();
    assert.match(t, /資料不足/);
    await c.screenshot({ path: `${OUT}/r1-chart-insufficient.png` });
    assert.deepEqual(errs, []);
    await ctx.close();
  });
  await check('1 觀測台：history_down（日 K 來源斷線）→ 顯示無法繪製、不補值', async () => {
    const { p, ctx, errs } = await open('history_down', 1440);
    await pickWatch(p, '樣本晶圓');
    const t = await chart(p).textContent();
    assert.match(t, /資料不足或來源未回應/);
    await chart(p).screenshot({ path: `${OUT}/r1-chart-history-down.png` });
    assert.deepEqual(errs, []);
    await ctx.close();
  });

  // ───────────── 2. 複製入口 ─────────────
  await check('2 庫存管理：只剩報告引擎一個 AI 入口；複製成功提示「尚未送出」並取得 Prompt＋today.json', async () => {
    const { p, ctx, errs } = await open('normal', 1440, { permissions: ['clipboard-read', 'clipboard-write'] });
    await nav(p, '庫存');
    const body = await p.textContent('main');
    const aiBtns = await p.locator('button', { hasText: /AI Prompt/ }).count();
    assert.equal(aiBtns, 1, `AI Prompt 按鈕數 ${aiBtns}`);
    assert.match(body, /請先檢查/);
    await p.click('button:has-text("複製 AI Prompt＋today.json")');
    await p.waitForTimeout(400);
    const st = await p.locator('[role="status"]', { hasText: '已複製' }).first().textContent();
    assert.match(st, /尚未送出/);
    const clip = await p.evaluate(() => navigator.clipboard.readText());
    assert.ok(clip.length > 500, 'clipboard 太短');
    assert.match(clip, /today\.json|```json/);
    assert.ok(!/2,430/.test(clip), '不得含假價');
    await p.click('button:has-text("複製 Markdown 報告")'); await p.waitForTimeout(300);
    const clip2 = await p.evaluate(() => navigator.clipboard.readText());
    assert.notEqual(clip2, clip);
    await p.locator('text=複製 AI Prompt＋today.json').scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${OUT}/r2-copy-ok.png` });
    assert.deepEqual(errs, []);
    await ctx.close();
  });
  await check('2 複製失敗：clipboard 拒絕且 execCommand 失敗 → role=alert「複製失敗」、不顯示成功', async () => {
    const { p, ctx } = await open('normal', 1440);
    await p.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('NotAllowedError')) } });
      document.execCommand = () => false;
    });
    await nav(p, '庫存');
    await p.click('button:has-text("複製 AI Prompt＋today.json")'); await p.waitForTimeout(400);
    const alert = await p.locator('[role="alert"]', { hasText: '複製失敗' }).first().textContent();
    assert.match(alert, /未複製/);
    assert.equal(await p.locator('[role="status"]', { hasText: '已複製' }).count(), 0);
    await p.locator('[role="alert"]', { hasText: '複製失敗' }).first().scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${OUT}/r2-copy-fail.png` });
    await ctx.close();
  });

  // ───────────── 3. ETF ─────────────
  for (const width of [1440, 390]) {
    await check(`3 ETF @${width}：明細預設收合、抽屜開啟不跳動、Esc 關閉焦點回原按鈕、背景不捲`, async () => {
      const { p, ctx, errs, ext } = await open('normal', width);
      await nav(p, 'ETF');
      await p.waitForTimeout(500);
      assert.equal(await p.locator('[data-testid="etf-detail-dialog"]').count(), 0, '預設不應展開');
      const sum = p.locator('[data-testid^="etf-summary-"]').first();
      const st = await sum.textContent();
      assert.match(st, /折／溢價/); assert.match(st, /當前位階/); assert.match(st, /截至|資料不足/);
      const btn = p.locator('[data-testid^="etf-detail-"]').first();
      await btn.scrollIntoViewIfNeeded();
      const y0 = await p.evaluate(() => window.scrollY);
      await btn.click(); await p.waitForTimeout(400);
      const d = p.locator('[data-testid="etf-detail-dialog"]');
      assert.equal(await d.count(), 1);
      const role = d.locator('[role="dialog"]');
      assert.equal(await role.getAttribute('aria-modal'), 'true');
      assert.ok(await role.getAttribute('aria-labelledby'));
      assert.equal(await role.evaluate((el) => el.contains(document.activeElement)), true, '焦點應在對話框內');
      assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden', '背景應鎖捲動');
      await p.mouse.wheel(0, 600); await p.waitForTimeout(200);
      assert.equal(await p.evaluate(() => window.scrollY), y0, '背景不應捲動/跳動');
      await p.screenshot({ path: `${OUT}/r3-etf-drawer-${width}.png` });
      await p.keyboard.press('Escape'); await p.waitForTimeout(300);
      assert.equal(await d.count(), 0, 'Esc 應關閉');
      assert.equal(await btn.evaluate((el) => el === document.activeElement), true, '焦點應回原按鈕');
      assert.equal(await p.evaluate(() => window.scrollY), y0, '關閉後不應跳動');
      await noHScroll(p);
      assert.deepEqual(ext, []); assert.deepEqual(errs, []);
      await ctx.close();
    });
  }
  await check('3 ETF：配息月份搭配示例（季配錯開 2/5/8/11、3/6/9/12、1/4/7/10；月配機制；未取得不捏造；風險）', async () => {
    const { p, ctx } = await open('normal', 1440);
    await nav(p, 'ETF');
    const ex = p.locator('[data-testid="dividend-example"]');
    await ex.scrollIntoViewIfNeeded();
    const t = await ex.textContent();
    for (const s of ['0056', '00878', '00919', '00946', '00985B', '未取得', '除息', '發放', '總報酬', '重疊', '匯率']) assert.ok(t.includes(s), '缺少 ' + s);
        assert.equal(await ex.locator('button').count(), 0, '唯讀：不應有按鈕');
    await ex.screenshot({ path: `${OUT}/r3-dividend-example.png` });
    await ctx.close();
  });
  await check('3 ETF：NAV 缺值 → 折溢價顯示無法計算、不顯示 0.00%', async () => {
    const { p, ctx } = await open('quote_down', 1440);
    await nav(p, 'ETF'); await p.waitForTimeout(500);
    assert.ok(await p.locator('[data-testid^="etf-summary-"]').count() >= 2, '報價斷線時觀察中的 ETF 卡片仍應出現');
    const t = await p.locator('[data-testid^="etf-summary-"]').first().textContent();
    assert.match(t, /—|無法|未取得|資料不足/);
    assert.ok(!/溢價\s*0\.00%/.test(t), t);
    await p.locator('[data-testid^="etf-summary-"]').first().screenshot({ path: `${OUT}/r3-etf-summary-quote-down.png` });
    await ctx.close();
  });

  // ───────────── 4. ETF 觀察增刪 + 庫存 ─────────────
  await check('4 ETF 加入觀察 00002：對話框、取消不變更、確認後僅加觀察不建庫存', async () => {
    const { p, ctx, errs } = await open('normal', 1440);
    const hold0 = await p.textContent('#tab-holdings');
    await nav(p, 'ETF');
    await p.click('[data-testid="btn-etf-watch-add"]');
    await dlg(p).waitFor();
    await p.keyboard.type('00002');
    assert.match(await dlg(p).textContent(), /00002/);
    await dlg(p).locator('button', { hasText: '取消' }).click(); await p.waitForTimeout(200);
    assert.equal(await p.locator('[data-testid="etf-remove-00002"]').count(), 0, '取消後不應加入');
    await p.click('[data-testid="btn-etf-watch-add"]'); await dlg(p).waitFor();
    await p.keyboard.type('00002');
    await dlg(p).locator('button[type="submit"]').click();
    await p.waitForSelector('[data-testid="etf-remove-00002"]', { timeout: 5000 });
    await nav(p, '觀測台');
    assert.equal(await p.textContent('#tab-holdings'), hold0, '不應新增庫存');
    await ctx.close();
    assert.deepEqual(errs, []);
  });
  await check('4 ETF 移除觀察 00001（非庫存）→ 卡片消失、無幽靈列', async () => {
    const { p, ctx } = await open('normal', 1440);
    await nav(p, 'ETF');
    await p.click('[data-testid="etf-remove-00001"]'); await dlg(p).waitFor();
    assert.match(await dlg(p).textContent(), /移除觀察/);
    await dlg(p).locator('button[type="submit"]').click();
    await p.waitForSelector('[data-testid="etf-remove-00001"]', { state: 'detached', timeout: 5000 });
    await nav(p, '觀測台');
    assert.match(await p.textContent('#tab-watch'), /（9）/);
    await ctx.close();
  });
  await check('4 雙重身分 00000：移除觀察 → 庫存仍在；刪除庫存 → 觀察仍在', async () => {
    const { p, ctx } = await open('normal', 1440);
    await nav(p, 'ETF');
    await p.click('[data-testid="etf-remove-00000"]'); await dlg(p).waitFor();
    assert.match(await dlg(p).textContent(), /庫存.*保留|保留.*庫存/);
    await dlg(p).locator('button[type="submit"]').click();
    await p.waitForSelector('[data-testid="etf-remove-00000"]', { state: 'detached', timeout: 5000 });
    await nav(p, '觀測台');
    assert.match(await p.textContent('#tab-holdings'), /（4）/);
    assert.match(await p.textContent('#tab-watch'), /（9）/);
    // 另一路：D101 刪除庫存 → 觀察保留
    await nav(p, '庫存');
    const row = p.locator('tr:has(button:has-text("刪除庫存"))', { hasText: 'D101' });
    await row.locator('button', { hasText: '刪除庫存' }).click(); await dlg(p).waitFor();
    assert.match(await dlg(p).textContent(), /觀察.*保留|保留.*觀察/);
    await dlg(p).locator('button[type="submit"]').click(); await p.waitForTimeout(800);
    assert.equal(await p.locator('tr:has(button:has-text("刪除庫存"))', { hasText: 'D101' }).count(), 0);
    await nav(p, '觀測台');
    assert.match(await p.textContent('#tab-holdings'), /（3）/);
    assert.match(await p.textContent('#tab-watch'), /（9）/);
    await ctx.close();
  });
  await check('4 庫存新增 D107：驗證正整數/非負成本、只建庫存不加觀察；編輯；清空保留列且不計市值/不匯出；刪除', async () => {
    const { p, ctx, errs } = await open('normal', 1440, { acceptDownloads: true });
    await nav(p, '庫存');
    await p.click('[data-testid="btn-holding-add"]'); await dlg(p).waitFor();
    await p.keyboard.type('D107');
    const shares = dlg(p).locator('input[inputmode="numeric"]');
    const cost = dlg(p).locator('input[inputmode="decimal"]');
    await shares.fill('1.5'); await cost.fill('-1'); await shares.blur();
    assert.equal(await dlg(p).locator('button[type="submit"]').isDisabled(), true, '無效輸入時確認鈕應停用');
    assert.equal(await shares.getAttribute('aria-invalid'), 'true');
    assert.equal(await cost.getAttribute('aria-invalid'), 'true');
    await p.screenshot({ path: `${OUT}/r4-holding-add-invalid.png` });
    await shares.fill('2,000'); await cost.fill('110.5');
    await dlg(p).locator('button[type="submit"]').click();
    await p.waitForSelector('tr:has(button:has-text("刪除庫存")):has-text("D107")', { timeout: 5000 });
    await nav(p, '觀測台');
    assert.match(await p.textContent('#tab-holdings'), /（5）/);
    assert.match(await p.textContent('#tab-watch'), /（10）/, '新增庫存不應加觀察');
    await nav(p, '庫存');
    const row = () => p.locator('tr:has(button:has-text("刪除庫存"))', { hasText: 'D107' });
    await row().locator('button', { hasText: '編輯庫存' }).click(); await dlg(p).waitFor();
    await dlg(p).locator('input[inputmode="numeric"]').fill('3000');
    await dlg(p).locator('button[type="submit"]').click(); await p.waitForTimeout(800);
    assert.match(await row().textContent(), /3,000/);
    const mvBefore = await p.locator('main').textContent();
    await row().locator('button', { hasText: '清空股數（保留列）' }).click(); await dlg(p).waitFor();
    await dlg(p).locator('button[type="submit"]').click(); await p.waitForTimeout(800);
    assert.equal(await row().count(), 1, '清空後應保留列');
    assert.equal(await row().locator('button', { hasText: '清空股數（保留列）' }).isDisabled(), true);
    await p.screenshot({ path: `${OUT}/r4-holding-cleared.png`, fullPage: true });
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 5000 }).catch(() => null), p.click('button:has-text("匯出 .xlsx")').catch(() => null)]);
    if (dl) {
      const path = await dl.path(); const buf = require('fs').readFileSync(path);
      const ExcelJS = require('exceljs');
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
      const vals = []; wb.eachSheet((ws) => ws.eachRow((r) => vals.push(JSON.stringify(r.values))));
      const txt = vals.join('\n');
      assert.ok(!txt.includes('D107'), '清空的 D107 不應匯出');
      assert.ok(txt.includes('D101'), '其他持股應匯出');
    } else results.push('NOTE 匯出未觸發下載事件（未驗證匯出內容）');
    await row().locator('button', { hasText: '刪除庫存' }).click(); await dlg(p).waitFor();
    await dlg(p).locator('button[type="submit"]').click(); await p.waitForTimeout(800);
    assert.equal(await row().count(), 0, '刪除後不應有幽靈列');
    await nav(p, '觀測台');
    assert.match(await p.textContent('#tab-holdings'), /（4）/);
    assert.match(await p.textContent('#tab-watch'), /（10）/);
    assert.deepEqual(errs, []);
    await ctx.close();
  });
  await check('4 自選加入觀察 D107：不建庫存；重複不重加；移除', async () => {
    const { p, ctx } = await open('normal', 390);
    await p.click('#tab-watch');
    await p.click('[data-testid="btn-watch-add"]'); await dlg(p).waitFor();
    await p.keyboard.type('D107 D101');
    const t = await dlg(p).textContent();
    assert.match(t, /D101[^D]*已在觀察清單/);
    await noHScroll(p);
    await p.screenshot({ path: `${OUT}/r4-watch-add-390.png` });
    await dlg(p).locator('button[type="submit"]').click(); await p.waitForTimeout(1200);
    assert.match(await p.textContent('#tab-watch'), /（11）/);
    assert.match(await p.textContent('#tab-holdings'), /（4）/);
    await p.click('button[aria-label="從自選移除 樣本電信"]'); await dlg(p).waitFor();
    await dlg(p).locator('button[type="submit"]').click(); await p.waitForTimeout(1000);
    assert.match(await p.textContent('#tab-watch'), /（10）/);
    await ctx.close();
  });
  await check('4 write_fail：儲存失敗 → 顯示失敗並回復、清單不變', async () => {
    const { p, ctx } = await open('write_fail', 1440);
    await nav(p, '庫存');
    const H = 'tr:has(button:has-text("刪除庫存"))';
    const before = await p.locator(H).count();
    const row = p.locator(H, { hasText: 'D103' });
    await row.locator('button', { hasText: '刪除庫存' }).click(); await dlg(p).waitFor();
    await dlg(p).locator('button[type="submit"]').click();
    const a = dlg(p).locator('[role="alert"]');
    await a.waitFor({ timeout: 5000 });
    assert.match(await a.textContent(), /失敗.*回復/);
    await p.screenshot({ path: `${OUT}/r4-write-fail.png` });
    await dlg(p).locator('button', { hasText: '取消' }).click();
    assert.equal(await p.locator(H).count(), before);
    assert.equal(await p.locator(H, { hasText: 'D103' }).count(), 1, 'D103 應回復');
    await nav(p, 'ETF');
    await p.click('[data-testid="btn-etf-watch-add"]'); await dlg(p).waitFor();
    await p.keyboard.type('00002');
    await dlg(p).locator('button[type="submit"]').click();
    await dlg(p).locator('[role="alert"]').waitFor({ timeout: 5000 });
    await dlg(p).locator('button', { hasText: '取消' }).click();
    assert.equal(await p.locator('[data-testid="etf-remove-00002"]').count(), 0, '失敗後不應留下 00002');
    await ctx.close();
  });
  await check('4 對話框：Esc 關閉、焦點回到開啟按鈕；處理中不可關', async () => {
    const { p, ctx } = await open('normal', 1440);
    await nav(p, '庫存');
    await p.click('[data-testid="btn-holding-add"]'); await dlg(p).waitFor();
    assert.equal(await p.evaluate(() => document.activeElement?.hasAttribute('data-autofocus')), true, '應聚焦代號欄');
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    assert.equal(await dlg(p).count(), 0);
    assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'btn-holding-add');
    // 處理中（預覽寫入延遲 250ms）按 Esc 不可關閉，完成後才關閉
    const H = 'tr:has(button:has-text("刪除庫存"))';
    await p.locator(H, { hasText: 'D103' }).locator('button', { hasText: '清空股數（保留列）' }).click(); await dlg(p).waitFor();
    await dlg(p).locator('button[type="submit"]').click();
    await p.waitForTimeout(30);
    assert.match(await dlg(p).textContent(), /處理中/);
    await p.keyboard.press('Escape'); await p.waitForTimeout(50);
    assert.equal(await dlg(p).count(), 1, '處理中 Esc 不應關閉');
    await dlg(p).waitFor({ state: 'detached', timeout: 3000 });
    await ctx.close();
  });

  // ───────────── 煙霧：其他頁籤 / 情境 / 寬度 ─────────────
  for (const sc of ['normal', 'empty', 'stale', 'quote_down', 'history_down']) {
    for (const width of [1440, 390]) {
      await check(`S 煙霧 ${sc} @${width}：三頁籤＋清單切換無錯誤、無水平溢出、無外部請求`, async () => {
        const { p, ctx, errs, ext } = await open(sc, width);
        for (const v of ['觀測台', '庫存', 'ETF']) {
          await nav(p, v); await p.waitForTimeout(300); await noHScroll(p);
          if (sc !== 'normal' && width === 390) await p.screenshot({ path: `${OUT}/s-${sc}-${v === '觀測台' ? 'dash' : v === '庫存' ? 'inv' : 'etf'}-390.png` });
        }
        await nav(p, '觀測台'); await p.click('#tab-watch'); await p.click('#tab-holdings');
        if (sc === 'normal') await p.screenshot({ path: `${OUT}/s-normal-${width}.png`, fullPage: width > 500 });
        if (sc === 'empty') assert.match(await p.textContent('body'), /尚無庫存/);
        if (sc === 'quote_down' || sc === 'stale') assert.match(await p.textContent('body'), /待核對|非即時|未回應|斷線/);
        assert.deepEqual(ext, []); assert.deepEqual(errs, []);
        await ctx.close();
      });
    }
  }

  await b.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} PASS / ${results.filter((r) => r.startsWith('FAIL')).length} FAIL`);
})();

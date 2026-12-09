const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const { test } = require('node:test');
const { chromium, devices } = require('playwright');
const { startBrowserServer, attachGasBridge } = require('./test-browser-server.cjs');
const { createScenario, requestId, sampleReview } = require('./scenario.cjs');
const { pdfInput } = require('./fixtures.cjs');

test('教師手機後臺可核發登入代碼、更換 PDF、評分、確認獎項及匯出 CSV', async () => {
  const scenario = createScenario();
  scenario.enroll();
  const submissions = scenario.submitWorks();
  const work = submissions[0].work;

  const server = await startBrowserServer({rpc:scenario.rpc});
  let browser;
  try {
    const executablePath = process.env.BROWSER_EXECUTABLE ||
      ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(path => fsSync.existsSync(path));
    browser = await chromium.launch({headless:true, ...(executablePath ? {executablePath} : {}), args:['--no-sandbox']});
    const context = await browser.newContext({...devices['iPhone 13'], defaultBrowserType:'chromium', acceptDownloads:true});
    await attachGasBridge(context);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.locator('a[href="#teacher"]').first().click();
    await page.getByPlaceholder('教師管理代碼').fill(scenario.teacherCode);
    await page.getByRole('button', {name:'登入', exact:true}).click();

    const tabs = page.getByRole('navigation', {name:'教師後臺功能'});
    const go = name => tabs.getByRole('button', {name, exact:true}).click();
    await page.getByRole('heading', {name:'全體評量完成率'}).waitFor();
    assert.ok(await page.getByRole('link', {name:'開啟 Google 試算表'}).isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    await go('學生進度');
    const firstStudent = scenario.classroom[0].source.members[0].name;
    await page.getByRole('searchbox', {name:'姓名'}).fill(firstStudent);
    const rosterRows = page.getByRole('table').first().getByRole('row');
    assert.equal(await rosterRows.count(), 2);
    assert.match(await rosterRows.last().textContent(), new RegExp(firstStudent));
    await page.getByRole('button', {name:'核發個人登入代碼'}).click();
    const codeDialog = page.getByRole('dialog', {name:'核發個人登入代碼'});
    await codeDialog.getByLabel('班級', {exact:true}).fill('測試班');
    await codeDialog.getByLabel('結束座號').fill('2');
    await codeDialog.getByRole('button', {name:'產生代碼'}).click();
    await codeDialog.getByRole('heading', {name:'本次核發 2 組代碼'}).waitFor();
    const issued = await codeDialog.getByLabel('本次核發代碼').inputValue();
    assert.equal(issued.split('\n').length, 2);
    await codeDialog.getByRole('button', {name:'關閉'}).click();

    await go('作品管理');
    const workRow = page.getByRole('row').filter({hasText:work.code});
    await workRow.getByRole('button', {name:'編輯'}).click();
    const workDialog = page.getByRole('dialog', {name:'編輯作品'});
    await workDialog.getByRole('button', {name:'檢查 Drive 檔案'}).click();
    await workDialog.getByText('檔案存在，格式與大小符合記錄。').waitFor();
    await workDialog.getByLabel('繪本名稱').fill('教師修正後的繪本');
    await workDialog.getByRole('button', {name:'儲存作品'}).click();
    await workDialog.waitFor({state:'hidden'});
    await workRow.getByText('教師修正後的繪本').waitFor();

    await go('活動設定');
    await page.getByRole('radio', {name:/展示與評量/}).check();
    await page.getByRole('button', {name:'套用活動階段'}).click();
    await page.getByRole('dialog', {name:'請確認操作'}).getByRole('button', {name:'確定', exact:true}).click();
    await page.getByText('活動已切換至「展示與評量」。').waitFor();
    assert.equal(scenario.call('admin', {}, scenario.teacher).settings.phase, 2);
    const peer = scenario.classroom[1].members[0];
    for (const target of [work, submissions[1].work]) {
      scenario.call('saveReview', {workId:target.id, requestId:requestId(), ratings:sampleReview.peer, feedback:'內容容易理解'}, peer.token);
    }

    await go('總覽');
    await page.getByRole('button', {name:'重新整理', exact:true}).click();
    await page.getByText('已收到 2／42 份評量').waitFor();
    await go('作品管理');
    await workRow.getByRole('button', {name:'編輯'}).click();
    const replacement = pdfInput('教師更新的繪本.pdf', {pages:[[720, 420], [320, 450], [320, 450]]});
    await workDialog.locator('input[type="file"]').setInputFiles(replacement);
    await workDialog.getByRole('img', {name:'從 PDF 第一頁擷取的封面'}).waitFor();
    await workDialog.getByRole('button', {name:'儲存作品'}).click();
    const replaceConfirm = page.getByRole('dialog', {name:'請確認操作'});
    await replaceConfirm.getByText('此作品已有評量，換檔後會保留既有評量。確定更換 PDF？').waitFor();
    await replaceConfirm.getByRole('button', {name:'確定', exact:true}).click();
    await workDialog.waitFor({state:'hidden'});
    const replaced = scenario.call('admin', {}, scenario.teacher).works.find(entry => entry.id === work.id);
    assert.equal(replaced.version, 2);
    assert.equal(replaced.pages, 3);
    assert.equal(replaced.originalName, replacement.name);
    assert.equal(replaced.hasCover, true);
    assert.equal(replaced.peer.count, 1);

    await go('評量與成績');
    await page.getByRole('row').filter({hasText:work.code}).getByRole('button', {name:'教師評分'}).click();
    const scoreDialog = page.getByRole('dialog', {name:/教師評分/});
    for (const [index, value] of sampleReview.teacher.entries()) {
      await scoreDialog.locator(`input[name="rating${index}"][value="${value}"]`).check();
    }
    await scoreDialog.getByLabel('教師意見（選填）').fill('圖文搭配清楚');
    await scoreDialog.getByRole('button', {name:'儲存教師評分'}).click();
    await scoreDialog.waitFor({state:'hidden'});
    const found = scenario.call('admin', {}, scenario.teacher).works.find(entry => entry.id === work.id);
    assert.equal(found.teacherScore.feedback, '圖文搭配清楚');
    assert.equal(Number(found.teacherScore.total), 88);
    assert.equal(found.weightedScore, null);

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', {name:'匯出作品統計 CSV'}).click();
    const download = await downloading;
    const content = await fs.readFile(await download.path());
    assert.deepEqual([...content.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.match(content.toString('utf8'), /教師修正後的繪本/);

    scenario.call('setSettings', {minimumPeer:1}, scenario.teacher);
    await go('活動設定');
    await page.getByRole('radio', {name:/評量結算/}).check();
    await page.getByRole('button', {name:'套用活動階段'}).click();
    await page.getByRole('dialog', {name:'請確認操作'}).getByRole('button', {name:'確定', exact:true}).click();
    await page.getByText('活動已切換至「評量結算」。').waitFor();
    await go('獎項公布');
    const award = page.locator('.teacher-award').filter({hasText:'最佳繪本獎'});
    await award.getByRole('checkbox', {name:'最佳繪本獎'}).check();
    await award.getByRole('checkbox', {name:new RegExp(submissions[1].work.code)}).uncheck();
    await page.getByRole('button', {name:'儲存獎項選擇'}).click();
    await page.getByText('獎項選擇已儲存。').waitFor();
    assert.deepEqual(Array.from(scenario.call('admin', {}, scenario.teacher).settings.publication.winnerIds.overall), [work.id]);
    assert.equal(scenario.call('bootstrap', {}).awards.length, 0);
    await go('活動設定');
    await page.getByRole('radio', {name:/成果公布/}).check();
    await page.getByRole('button', {name:'套用活動階段'}).click();
    await page.getByRole('dialog', {name:'請確認操作'}).getByRole('button', {name:'確定', exact:true}).click();
    await page.getByText('活動已切換至「成果公布」。').waitFor();
    const publicAwards = scenario.call('bootstrap', {}).awards;
    assert.equal(publicAwards.length, 1);
    assert.equal(publicAwards[0].winners[0].code, work.code);
    assert.equal(publicAwards[0].winners[0].creators, undefined);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

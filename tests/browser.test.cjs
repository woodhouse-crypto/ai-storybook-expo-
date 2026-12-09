const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { chromium } = require('playwright');
const { createScenario } = require('./scenario.cjs');
const { pdfInput } = require('./fixtures.cjs');
const { startBrowserServer, attachGasBridge } = require('./test-browser-server.cjs');

const systemChrome = '/usr/bin/chromium';

function launchBrowser() {
  const executablePath = process.env.EXPO_CHROMIUM || (existsSync(systemChrome) ? systemChrome : undefined);
  return chromium.launch({ executablePath, headless: true });
}

async function assertFits(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2),
    'The app must fit the device width without page-wide horizontal scrolling');
}
const nav = (page, name) => page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name, exact: true });
const main = (page) => page.getByRole('main');

async function studentLogin(page, url, code) {
  await page.goto(url);
  await page.getByRole('link', { name: '學生登入', exact: true }).click();
  await page.getByPlaceholder('個人登入代碼').fill(code);
  await main(page).getByRole('button', { name: '登入', exact: true }).click();
  await page.getByRole('button', { name: '登出', exact: true }).waitFor();
}

test('Chromium phone, tablet and desktop upload PDFs, retain drafts and read both page orientations', { timeout: 60000 }, async (t) => {
  const scenario = createScenario();
  const { call, rpc, teacher, enroll, classroom } = scenario;
  enroll();

  let failNextReview = false;
  const harness = await startBrowserServer({
    rpc,
    beforeRpc(action) {
      if (failNextReview && action === 'saveReview') {
        failNextReview = false;
        return false;
      }
    },
  });
  t.after(() => harness.close());
  const browser = await launchBrowser();
  t.after(() => browser.close());

  const sizes = [
    { width: 390, height: 844, mobile: true },
    { width: 768, height: 1024, mobile: true },
    { width: 1440, height: 900, mobile: false },
  ];
  const pages = await Promise.all(sizes.map(async ({ width, height, mobile }) => {
    const context = await browser.newContext({
      viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await attachGasBridge(context);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    return page;
  }));

  const titles = ['測試手機繪本', '測試平板繪本', '測試電腦繪本'];
  await Promise.all(pages.map(async (page, index) => {
    await studentLogin(page, harness.url, classroom[index].members[0].code);
    await nav(page, '作品登錄').click();
    await main(page).getByLabel('繪本名稱').fill(titles[index]);
    await main(page).getByRole('combobox', { name: '數位素養主題' }).selectOption('網路交友');
    await main(page).getByRole('combobox', { name: '預計閱讀對象' }).selectOption('國小低年級');
    await main(page).getByRole('checkbox').first().check();
    await main(page).getByLabel('PDF 繪本檔案').setInputFiles(pdfInput('測試原始姓名-' + index + '.pdf'));
    const cover = main(page).getByRole('img', { name: 'PDF 第一頁預覽' });
    await cover.waitFor();
    assert.match(await cover.getAttribute('src'), /^data:image\/jpeg;base64,/);
    await main(page).getByText('2 頁', { exact: false }).waitFor();
    await assertFits(page);
    await main(page).getByRole('button', { name: '上傳並登錄作品' }).click();
    await main(page).getByText(titles[index], { exact: false }).waitFor();
  }));

  const admin = call('admin', {}, teacher);
  assert.equal(admin.works.length, 3);
  assert.equal(admin.works.filter((work) => work.hasCover && work.pages === 2 && work.bytes > 0).length, 3);
  call('setSettings', { phase: 2 }, teacher);

  await Promise.all(pages.map(async (page, index) => {
    await page.reload();
    await page.getByRole('button', { name: '登出', exact: true }).waitFor();
    await nav(page, '線上繪本展覽館').click();
    const card = main(page).locator('article').filter({ hasText: titles[(index + 1) % 3] });
    await card.getByRole('button', { name: '閱讀繪本' }).click();
    const first = page.getByRole('img', { name: '繪本第 1 頁' });
    await first.waitFor();
    assert.ok(await first.evaluate((canvas) => canvas.width < canvas.height), 'Page one is portrait');
    await page.getByRole('button', { name: '下一頁', exact: true }).click();
    const second = page.getByRole('img', { name: '繪本第 2 頁' });
    await second.waitFor();
    assert.ok(await second.evaluate((canvas) => canvas.width > canvas.height), 'Page two is landscape');
    assert.equal(await page.getByLabel('跳至指定頁碼').inputValue(), '2');
    assert.ok(!(await main(page).innerText()).includes('測試原始姓名'));
    await assertFits(page);
  }));

  const phone = pages[0];
  await phone.getByRole('button', { name: '開始評量', exact: true }).click();
  const scoreGroups = main(phone).locator('fieldset.score-item');
  await scoreGroups.first().waitFor();
  assert.equal(await scoreGroups.count(), 5);
  assert.equal(await scoreGroups.locator('input:checked').count(), 0);
  await main(phone).getByRole('button', { name: '送出評量', exact: true }).click();
  await main(phone).getByRole('alert').filter({ hasText: '請完成所有必填評分' }).waitFor();
  for (let index = 0; index < 5; index++) await scoreGroups.nth(index).locator('label').nth(index).click();
  await main(phone).getByRole('button', { name: '返回繪本' }).click();
  await phone.getByRole('img', { name: '繪本第 2 頁' }).waitFor();
  await phone.getByRole('button', { name: '開始評量', exact: true }).click();
  await scoreGroups.first().waitFor();
  assert.equal(await scoreGroups.locator('input:checked').count(), 5);

  failNextReview = true;
  const submit = main(phone).getByRole('button', { name: '送出評量', exact: true });
  await submit.click();
  await main(phone).getByRole('alert').filter({ hasText: '網路連線或服務異常' }).waitFor();
  assert.equal(await main(phone).getByText('已完成這件作品的評量。', { exact: true }).count(), 0);
  assert.equal(await scoreGroups.locator('input:checked').count(), 5);
  await submit.click();
  await main(phone).getByText('已完成這件作品的評量。', { exact: true }).waitFor();
  await phone.reload();
  await phone.getByRole('button', { name: '登出', exact: true }).waitFor();
  await nav(phone, '我的評量任務').click();
  await main(phone).getByText('已完成 1／3 件作品評量', { exact: true }).waitFor();
  await assertFits(phone);

  const teacherPage = await (await browser.newContext({ viewport: sizes[2] })).newPage();
  await attachGasBridge(teacherPage.context());
  await teacherPage.goto(harness.url);
  await main(teacherPage).getByRole('link', { name: /教師管理後臺/ }).click();
  await teacherPage.getByPlaceholder('教師管理代碼').fill(scenario.teacherCode);
  await main(teacherPage).getByRole('button', { name: '登入', exact: true }).click();
  await main(teacherPage).getByRole('button', { name: '學生進度', exact: true }).click();
  await main(teacherPage).getByText(classroom[0].members[0].name, { exact: true }).waitFor();
  await assertFits(teacherPage);
});

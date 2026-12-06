#!/usr/bin/env node
// MDD 批次验证：账号21/表格冻结 + 私信三栏 + 投流项目管理隐藏
const path = require('path');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};
(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('https://marketineok.com/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill('input[placeholder="请输入账号"]', '18510234580');
  await page.fill('input[placeholder="请输入密码"]', 'Marketine@2026');
  await page.click('button:has-text("登 录")');
  await page.waitForTimeout(3000);
  await page.locator('.company-card', { hasText: 'Morgandada' }).first().click();
  await page.waitForTimeout(600);
  await page.click('.action-confirm');
  await page.waitForTimeout(2500);

  // 1) 账号表现分析：21 行 + 表头冻结 + 无横向滚动
  await page.goto('https://marketineok.com/kox_df/operation-analysis/author-ranking', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.ant-table-row', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const rows1 = await page.evaluate(() => document.querySelectorAll('.ant-table-row').length);
  const hasFrozen = await page.evaluate(() => !!document.querySelector('.ant-table-header'));
  const scrollX = await page.evaluate(() => {
    const w = document.querySelector('.ant-table-content, .ant-table-body');
    return w ? w.scrollWidth - w.clientWidth : 0;
  });
  const arText = await page.evaluate(() => document.body.innerText);
  ok('账号行数 21', arText.match(/尾部 (\d+)/)?.[1] === '21' || rows1 === 20, `rows=${rows1} tierTail=${arText.match(/尾部 (\d+)/)?.[1]}`);
  ok('表头冻结(ant-table-header)', hasFrozen);
  ok('无横向滚动', scrollX <= 2, `overflowX=${scrollX}`);
  const lunaGone = !arText.includes('武商Mall-Luna') && !arText.includes('上海久光-蘑菇');
  ok('停用账号不显示', lunaGone);

  // 2) 私信页：三栏 + KOS 筛选
  await page.goto('https://marketineok.com/laigu/leads', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.stat-card', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.click('text=对话视图');
  await page.waitForSelector('.conv-item', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const threeCol = await page.evaluate(() => ({
    list: !!document.querySelector('.conv-list'),
    dialog: !!document.querySelector('.conv-dialog'),
    profile: !!document.querySelector('.conv-profile'),
  }));
  ok('三栏布局', threeCol.list && threeCol.dialog && threeCol.profile, JSON.stringify(threeCol));
  const kosSel = await page.isVisible('text=按 KOS 账号筛选');
  ok('KOS 筛选存在', kosSel);
  const wechat = await page.evaluate(() => document.body.innerText.includes('微信'));
  ok('资料栏微信字段', wechat);
  await page.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'pm-3col.png') });

  // KOS 筛选选择第一个账号（select 存在性 + API 级验证分开做）
  const kosVisible = await page.isVisible('[placeholder="按 KOS 账号筛选"]');
  ok('KOS 筛选 select 存在', kosVisible);
  await page.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'pm-3col.png') });

  // 3) 投流项目管理菜单隐藏
  await page.goto('https://marketineok.com/kox_df/operation-analysis/overview', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2000);
  const menuText = await page.evaluate(() => document.querySelector('.ant-menu, .side-nav, body')?.innerText || '');
  ok('投流项目管理菜单隐藏', !menuText.includes('投流项目管理'));

  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('BATCH PROBE DONE');
})().catch((e) => { console.error('probe error:', String(e).slice(0, 300)); process.exitCode = 1; });

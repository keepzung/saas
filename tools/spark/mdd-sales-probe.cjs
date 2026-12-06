#!/usr/bin/env node
// MDD 销售看板：菜单项 + 页面渲染 + 空态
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
  await page.goto('https://marketineok.com/kox_df/sales/board', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.stat-grid', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  const t = await page.evaluate(() => document.body.innerText);
  ok('页面标题', t.includes('销售看板') && t.includes('小红书渠道销售'));
  ok('三卡渲染', t.includes('总线索数') && t.includes('总销量') && t.includes('总转化率'));
  ok('双图渲染', t.includes('月度销量趋势') && t.includes('品系销量排行'));
  ok('明细表', t.includes('门店品系销量明细'));
  ok('空态提示', t.includes('暂无销售数据'));
  const menuVisible = await page.evaluate(() => document.body.innerText.includes('销售看板') && document.body.innerText.split('销售看板').length >= 2);
  ok('菜单项存在', menuVisible);
  await page.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'sales-board.png'), fullPage: true });
  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('SALES BOARD PROBE DONE');
})().catch((e) => { console.error('probe error:', String(e).slice(0, 300)); process.exitCode = 1; });

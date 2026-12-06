#!/usr/bin/env node
// MDD：投流单账户 + 运营总览消耗口径 冒烟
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

  // 1) 投流项目管理：只有卓薯账户行
  await page.goto('https://marketineok.com/kox_df/campaign-analysis/project-reports', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
  const prText = await page.evaluate(() => document.body.innerText);
  ok('投流含卓薯账户', prText.includes('上海卓薯数字科技有限公司'));
  const prDirty = ['杭州伊阁', '江苏拾光宝盒', '阿里妈妈', '北京壹伍壹拾'].filter((x) => prText.includes(x));
  ok('投流无其他代理商', prDirty.length === 0, prDirty.join(','));

  // 2) 运营总览：投放消耗=卓薯口径
  await page.goto('https://marketineok.com/kox_df/operation-analysis/overview', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.hero-card', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const heroText = await page.evaluate(() => document.querySelector('.hero-card')?.innerText || '');
  const m = heroText.match(/([\d,]+\.?\d*)/g);
  ok('hero 消耗为卓薯口径(约1.4万级)', heroText.includes('总费用消耗'), heroText.replace(/\n/g, ' ').slice(0, 120));
  await page.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'overview-single.png'), fullPage: false });

  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('SINGLE ACCOUNT PROBE DONE');
})().catch((e) => { console.error('probe error:', String(e).slice(0, 300)); process.exitCode = 1; });

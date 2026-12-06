#!/usr/bin/env node
// 验证账号表现分析页头像显示
const path = require('path');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
(async () => {
  const b = await chromium.launch({ headless: true, args: ['--no-proxy-server'] });
  const pg = await b.newPage({ viewport: { width: 1600, height: 900 } });
  await pg.goto('https://marketineok.com/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pg.fill('input[placeholder="请输入账号"]', '18510234580');
  await pg.fill('input[placeholder="请输入密码"]', 'Marketine@2026');
  await pg.click('button:has-text("登 录")');
  await pg.waitForTimeout(3000);
  await pg.locator('.company-card', { hasText: 'Morgandada' }).first().click();
  await pg.waitForTimeout(600);
  await pg.click('.action-confirm');
  await pg.waitForTimeout(2500);
  await pg.goto('https://marketineok.com/kox_df/operation-analysis/author-ranking', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pg.waitForSelector('.acc-avatar img', { timeout: 20000 }).catch(() => {});
  await pg.waitForTimeout(3000);
  const imgs = await pg.evaluate(() => document.querySelectorAll('.acc-avatar img').length);
  const ph = await pg.evaluate(() => document.querySelectorAll('.acc-avatar-ph').length);
  console.log('真实头像 img:', imgs, ' 占位:', ph);
  await pg.screenshot({ path: path.join(__dirname, 'state', 'mdd-ui', 'account-avatars.png') });
  await b.close();
})();

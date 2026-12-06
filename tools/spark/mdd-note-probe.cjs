#!/usr/bin/env node
// MDD 内容表现分析：效率图 + 单词云并排 冒烟
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
const SHOT = path.join(__dirname, 'state', 'mdd-ui');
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
  await page.goto('https://marketineok.com/kox_df/operation-analysis/note-ranking', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.type-efficiency-chart canvas', { timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(3500);
  const t = await page.evaluate(() => document.body.innerText);
  ok('类型效率卡显示', t.includes('内容类型效率对比分析'));
  ok('效率图分类多样', t.includes('穿搭') || t.includes('面料') || t.includes('上新') || t.includes('日常分享'));
  ok('单词云标题', t.includes('内容关键词词云'));
  const wcCanvas = await page.evaluate(() => document.querySelectorAll('.wordcloud-card canvas').length);
  ok('单词云画布', wcCanvas === 1, `canvas=${wcCanvas}`);
  ok('双词云已删', !t.includes('按篇数\n按互动'));
  ok('无车型分布卡', !t.includes('提及车型分布'));
  // 类型筛选下拉有童装分类
  await page.click('.ant-select-selector');
  await page.waitForTimeout(800);
  const opts = await page.evaluate(() => document.body.innerText);
  ok('类型筛选含童装分类', opts.includes('穿搭展示') || opts.includes('面料材质') || opts.includes('日常分享'));
  await page.keyboard.press('Escape');
  await page.screenshot({ path: path.join(SHOT, 'note-ranking.png'), fullPage: true });
  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('NOTE RANK PROBE DONE');
})().catch((e) => { console.error('probe error:', String(e).slice(0, 300)); process.exitCode = 1; });

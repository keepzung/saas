// Morgandada 工作区 UI 冒烟：登录 → 总览/账号表现/笔记分析/私信/代理商/反馈/投流 七页断言 + 截图
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, 'node_modules', 'playwright'));
const SHOT = path.join(__dirname, 'state', 'mdd-ui');
fs.mkdirSync(SHOT, { recursive: true });
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('https://marketineok.com/login', { waitUntil: 'networkidle' });
  await page.fill('input[placeholder="请输入账号"]', '18510234580');
  await page.fill('input[placeholder="请输入密码"]', 'Marketine@2026');
  await page.click('button:has-text("登 录")');
  await page.waitForTimeout(2500);
  await page.locator('.company-card', { hasText: 'Morgandada' }).first().click();
  await page.waitForTimeout(600);
  await page.click('.action-confirm');
  await page.waitForTimeout(2500);
  console.log('brand =', await page.evaluate(() => localStorage.getItem('current_brand_id')));

  // 1) 运营总览：三块一排 + 双趋势新标题
  await page.goto('https://marketineok.com/kox_df/operation-analysis/overview', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const ovText = await page.evaluate(() => document.body.innerText);
  ok('总览三块一排', ovText.includes('内容发布 & 互动') && ovText.includes('线索转化') && ovText.includes('投放效率'));
  ok('总览双趋势新标题', ovText.includes('内容 & 留资趋势') && ovText.includes('投放消耗趋势'));
  ok('总览无统计口径块', !ovText.includes('统计口径'));
  await page.screenshot({ path: path.join(SHOT, 'overview.png'), fullPage: true });

  // 2) 账号表现：无横向滚动 + 分层列
  await page.goto('https://marketineok.com/kox_df/operation-analysis/author-ranking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const arText = await page.evaluate(() => document.body.innerText);
  const arScroll = await page.evaluate(() => {
    const w = document.querySelector('.ant-table-content, .ant-table-body');
    return w ? w.scrollWidth - w.clientWidth : 0;
  });
  ok('账号表现含分层列', arText.includes('分层') && arText.includes('CES综合得分'));
  ok('账号表现无横向滚动', arScroll <= 2, `overflowX=${arScroll}px`);
  await page.screenshot({ path: path.join(SHOT, 'account-ranking.png'), fullPage: true });

  // 3) 内容表现分析：列表只显示 MDD 作者
  await page.goto('https://marketineok.com/kox_df/operation-analysis/note-ranking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(4500);
  const nrText = await page.evaluate(() => document.body.innerText);
  const dirty = ['如意姑娘', '糖糖', '一只开心派'].filter((x) => nrText.includes(x));
  ok('内容列表无脏作者', dirty.length === 0, dirty.join(','));
  await page.screenshot({ path: path.join(SHOT, 'note-ranking.png'), fullPage: true });

  // 4) 来鼓私信
  await page.goto('https://marketineok.com/laigu/leads', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  const llText = await page.evaluate(() => document.body.innerText);
  ok('私信页无特斯拉', !llText.includes('特斯拉'));

  // 5) 代理商总览
  await page.goto('https://marketineok.com/kox_df/operation-analysis/dealer-ranking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const drText = await page.evaluate(() => document.body.innerText);
  ok('代理商无成交转化', !drText.includes('成交转化') && !drText.includes('成交完成度'));
  ok('代理商无数据说明卡', !drText.includes('建议对') && !drText.includes('重点激活'));
  ok('代理商分层分布保留', drText.includes('代理商分层分布'));
  await page.screenshot({ path: path.join(SHOT, 'dealer.png'), fullPage: true });

  // 6) 用户反馈分析
  await page.goto('https://marketineok.com/kox_df/operation-analysis/feedback', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const fbText = await page.evaluate(() => document.body.innerText);
  const fbDirty = ['【用车体验】', '【购车指南】', '提车作业分享'].filter((x) => fbText.includes(x));
  ok('反馈分析无演示来源', fbDirty.length === 0, fbDirty.join(','));
  ok('反馈分析真实通道', fbText.includes('来鼓私信接入正常') || fbText.includes('来鼓通道未接入'));
  await page.screenshot({ path: path.join(SHOT, 'feedback.png'), fullPage: true });

  // 7) 投流项目管理
  await page.goto('https://marketineok.com/kox_df/campaign-analysis/project-reports', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const prText = await page.evaluate(() => document.body.innerText);
  const prDirty = ['荣威D7', '荣威RX5', '荣威i5'].filter((x) => prText.includes(x));
  ok('投流无荣威演示项目', prDirty.length === 0, prDirty.join(','));
  ok('投流账户聚合视图', prText.includes('投放账户') && prText.includes('投流项目管理') || prText.includes('Morgandada 组织投放日报'));
  await page.screenshot({ path: path.join(SHOT, 'project-reports.png'), fullPage: true });

  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('MDD UI PROBE DONE →', SHOT);
})().catch((e) => { console.error('probe error:', e); process.exitCode = 1; });

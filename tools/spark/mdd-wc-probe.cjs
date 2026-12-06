// MDD 内容表现分析：双词云 + 两卡隐藏 冒烟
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
  page.on('pageerror', (e) => { errors.push(String(e)); console.log('ERRSTACK:', (e.stack || String(e)).slice(0, 600)); });
  page.on('console', (m) => { if (m.type() === 'error' || m.text().includes('[wc]')) console.log('CONSOLE:', m.text().slice(0, 300)); });
  await page.goto('https://marketineok.com/login', { waitUntil: 'networkidle' });
  await page.fill('input[placeholder="请输入账号"]', '18510234580');
  await page.fill('input[placeholder="请输入密码"]', 'Marketine@2026');
  await page.click('button:has-text("登 录")');
  await page.waitForTimeout(2500);
  await page.locator('.company-card', { hasText: 'Morgandada' }).first().click();
  await page.waitForTimeout(600);
  await page.click('.action-confirm');
  await page.waitForTimeout(2500);

  await page.goto('https://marketineok.com/kox_df/operation-analysis/note-ranking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(4500);
  const t = await page.evaluate(() => document.body.innerText);
  ok('车型分布卡隐藏', !t.includes('提及车型分布'));
  ok('类型效率卡隐藏', !t.includes('内容类型效率对比分析'));
  ok('双词云子标题共存', t.includes('按篇数') && t.includes('按互动'));
  const dual = await page.evaluate(() => document.querySelectorAll('.wc-dual-item canvas').length);
  ok('双词云画布渲染', dual >= 2, `canvas=${dual}`);
  const wordcloudCard = page.locator('.wordcloud-card');
  const left = await wordcloudCard.locator('.wc-dual-item').first().boundingBox();
  const right = await wordcloudCard.locator('.wc-dual-item').nth(1).boundingBox();
  ok('左右排布', left && right && right.x > left.x + left.width - 10, `left.x=${left?.x?.toFixed(0)} right.x=${right?.x?.toFixed(0)}`);
  await page.screenshot({ path: path.join(SHOT, 'note-ranking.png'), fullPage: true });

  // 反馈分析：真实数据/空态，绝无演示
  await page.goto('https://marketineok.com/kox_df/operation-analysis/feedback', { waitUntil: 'networkidle' });
  await page.waitForTimeout(4000);
  const fb = await page.evaluate(() => document.body.innerText);
  const fbDirty = ['【用车体验】', '【购车指南】', '提车作业分享', '【荣威D7】'].filter((x) => fb.includes(x));
  ok('反馈无演示来源', fbDirty.length === 0, fbDirty.join(','));
  ok('反馈真实通道状态', fb.includes('来鼓私信接入正常'));
  const fbCount = await page.evaluate(() => (document.body.innerText.match(/共 (\d+) 条/) || [])[1]);
  ok('反馈真实条数(>100)', Number(fbCount) > 100, `共 ${fbCount} 条`);
  await page.screenshot({ path: path.join(SHOT, 'feedback.png'), fullPage: true });

  // 投流项目管理：无荣威 + MDD 聚合横幅
  await page.goto('https://marketineok.com/kox_df/campaign-analysis/project-reports', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  const prText = await page.evaluate(() => document.body.innerText);
  const prDirty = ['荣威D7', '荣威RX5', '荣威i5'].filter((x) => prText.includes(x));
  ok('投流无荣威演示项目', prDirty.length === 0, prDirty.join(','));
  ok('投流聚合横幅', prText.includes('Morgandada 组织投放日报'));
  await page.screenshot({ path: path.join(SHOT, 'project-reports.png'), fullPage: true });

  // 代理商总览：功能示意横幅隐藏
  await page.goto('https://marketineok.com/kox_df/operation-analysis/dealer-ranking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  const drText = await page.evaluate(() => document.body.innerText);
  ok('代理商无功能示意横幅', !drText.includes('该页面为功能示意'));
  await page.screenshot({ path: path.join(SHOT, 'dealer.png'), fullPage: true });

  ok('zero pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log('NO-DEMO PROBE DONE');
})().catch((e) => { console.error('probe error:', e); process.exitCode = 1; });

// Spike：格力 MCC 会话能否访问聚光(ad.xiaohongshu.com)商业内容管理 + noteList 接口
// 结论输出后退出，不写任何库。用法：NODE_PATH=backend/node_modules node spike-gree-juguang.cjs
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64;0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const envPath = path.join(__dirname, '../../backend/.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const { PrismaClient } = require('@prisma/client');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const prisma = new PrismaClient();
  const cfg = await prisma.sparkOrgConfig.findUnique({ where: { brandId: 8 } });
  await prisma.$disconnect();
  if (!cfg || !cfg.cookie) { console.log('格力 cookie 缺失'); process.exit(1); }
  console.log(`[0] cookie 长度 ${cfg.cookie.length}，channel=${cfg.channel}，updatedAt=${cfg.updatedAt?.toISOString()}`);

  const browser = await chromium.launch({
    headless: true,
    args: ['--proxy-server=http://127.0.0.1:13128', '--disable-blink-features=AutomationControlled'],
  });
  const ctx = await browser.newContext({ userAgent: UA, locale: 'zh-CN', viewport: { width: 1600, height: 900 } });
  // MCC cookie 可能是 host-only(mcc.xiaohongshu.com)；两套都注，让浏览器自己匹配
  const pairs = cfg.cookie.split('; ').filter(Boolean).map((p) => ({
    name: p.slice(0, p.indexOf('=')), value: p.slice(p.indexOf('=') + 1),
  }));
  await ctx.addCookies(pairs.map((c) => ({ ...c, domain: '.xiaohongshu.com', path: '/' })));
  await ctx.addCookies(pairs.map((c) => ({ ...c, domain: 'mcc.xiaohongshu.com', path: '/' })));

  const page = await ctx.newPage();

  // A. 聚光主域登录态
  await page.goto('https://ad.xiaohongshu.com/', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await sleep(6000);
  const urlA = page.url();
  const bodyA = (await page.evaluate(() => (document.body?.innerText || '').slice(0, 300)).catch(() => '')) || '';
  console.log(`[A] ad 主域落地: ${urlA}`);
  console.log(`[A] 页面摘要: ${bodyA.replace(/\s+/g, ' ').slice(0, 160)}`);
  const loggedOut = /login|signin|登录/i.test(urlA);
  console.log(`[A] 判定: ${loggedOut ? '❌ 被弹回登录页 → 会话在聚光域无效' : '✅ 未弹登录（继续 B）'}`);

  if (!loggedOut) {
    // B. 创意中心入口（不带 vSellerId，看自动落到哪个账户）
    await page.goto('https://ad.xiaohongshu.com/microapp/creativity/inspire', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await sleep(8000);
    // 关公告/引导弹窗（同 sync-juguang-content 的做法）
    for (const label of ['已读', '我知道了', '暂时忽略']) {
      const btn = page.getByText(label, { exact: true }).first();
      if (await btn.count().catch(() => 0)) { await btn.click({ timeout: 2000 }).catch(() => {}); await sleep(600); }
    }
    const urlB = page.url();
    const bodyB = (await page.evaluate(() => (document.body?.innerText || '').slice(0, 800)).catch(() => '')) || '';
    console.log(`[B] 创意中心落地: ${urlB}`);
    console.log(`[B] 含「创意管理」: ${bodyB.includes('创意管理')}｜含「商业内容管理」: ${bodyB.includes('商业内容管理')}`);
    console.log(`[B] 页面摘要: ${bodyB.replace(/\s+/g, ' ').slice(0, 200)}`);

    // C. 直接 POST noteList（brandUserId 留空试探 + 用 URL 里的 vSellerId 兜底）
    const vseller = (urlB.match(/vSellerId=([0-9a-f]+)/) || [])[1] || '';
    const res = await page.evaluate(async ({ vseller }) => {
      const r = await fetch('https://ad.xiaohongshu.com/api/leona/creative_center/noteList', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          brandUserId: vseller || undefined, reportBrandUserId: vseller || undefined,
          noteContentTypeList: [], noteType: 0, spuIdList: [], tagIdList: [], recIdList: [],
          noteDataStartTime: '2026-12-03', noteDataEndTime: '2026-12-03',
          notePublishTimeStart: '2026-11-29', notePublishTimeEnd: '2026-12-04',
          pageNum: 1, pageSize: 10, sortDirect: '', sortColumn: '', noteCustomType: 0,
        }),
      });
      const t = await r.text().catch(() => '');
      return { status: r.status, head: t.slice(0, 400) };
    }, { vseller }).catch((e) => ({ status: -1, head: String(e).slice(0, 200) }));
    console.log(`[C] noteList HTTP ${res.status}`);
    console.log(`[C] 响应头: ${res.head}`);
  }

  await page.screenshot({ path: path.join(__dirname, 'state', 'spike-gree-ad.png') }).catch(() => {});
  await browser.close();
  console.log('[done] 截图 state/spike-gree-ad.png');
})();

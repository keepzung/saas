// 遍历 partner 平台侧栏页面，收集全部 vision 请求体（找带指标的 viewAlias）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'state');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    storageState: path.join(OUT, 'partner-tesla-state.json'),
    viewport: { width: 1440, height: 900 },
    userAgent: UA,
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const bodies = new Map();
  page.on('request', (req) => {
    if (/target_detail_list/.test(req.url()) && req.postData()) {
      try {
        const b = JSON.parse(req.postData());
        const key = `${(b.viewAlias || '').slice(0, 60)}|${b.chart}`;
        if (!bodies.has(key)) bodies.set(key, b);
      } catch {}
    }
  });

  await page.goto('https://partner.xiaohongshu.com/partner/watch-dashboard', {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  });
  await page.waitForTimeout(15000);

  // 拆侧栏结构
  const sideInfo = await page.evaluate(() => {
    const cands = [...document.querySelectorAll('div,nav,aside,ul')].filter(
      (el) => el.offsetWidth >= 30 && el.offsetWidth <= 90 && el.offsetHeight > 400 && el.querySelectorAll('svg, img, [class*=icon]').length >= 4,
    );
    return cands.slice(0, 3).map((el) => ({
      cls: String(el.className).slice(0, 80),
      children: [...el.children].slice(0, 15).map((c) => ({
        tag: c.tagName,
        cls: String(c.className).slice(0, 60),
        text: (c.innerText || '').trim().slice(0, 16),
      })),
    }));
  });
  console.log('侧栏候选:', JSON.stringify(sideInfo, null, 1).slice(0, 1500));

  // 点击侧栏的每一项（icon 行）
  const first = sideInfo[0];
  if (first) {
    // 用与候选容器相同 class 的直接子元素逐个点
    const items = page.locator(`${first.cls.split(' ').map((c) => '.' + c).join('')} > *`);
    const n = Math.min(await items.count(), 12);
    console.log('侧栏项:', n);
    for (let i = 0; i < n; i += 1) {
      try {
        await items.nth(i).click({ timeout: 3000 });
        await page.waitForTimeout(9000);
        const url = page.url();
        const text = (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 180);
        console.log(`\n[icon ${i}] ${url}`);
        console.log('  ', text);
      } catch (e) {
        console.log(`[icon ${i}] 失败 ${e.message.split('\n')[0]}`);
      }
    }
  }

  console.log('\n===== 捕获的 viewAlias|chart =====');
  for (const [key, b] of bodies) {
    console.log(key);
    console.log('  targets:', JSON.stringify(b.dynamicTargets ?? []).slice(0, 260));
  }
  fs.writeFileSync(path.join(OUT, 'partner-page-bodies.json'), JSON.stringify([...bodies.values()], null, 1));
  await browser.close();
  process.exit(0);
})();

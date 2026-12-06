// ranf 数据查询平台探测：登录 → 列出模板 → 选「特斯拉-by日by笔记」→ 查询 2026-09 → 抓查询 API 结构
// 用法: node probe-ranf.cjs   （HEADLESS=0 人工辅助）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'state', 'ranf');
fs.mkdirSync(OUT, { recursive: true });
const STATE = path.join(OUT, 'state.json');
const USER = process.env.RANF_USER || 'member';
const PASS = process.env.RANF_PASS || 'bp1234n7dj86tp76';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: process.env.HEADLESS !== '0', args: ['--no-proxy-server'] });
  const ctxOpts = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36', locale: 'zh-CN', viewport: { width: 1600, height: 900 } };
  const ctx = await browser.newContext(fs.existsSync(STATE) ? { ...ctxOpts, storageState: STATE } : ctxOpts);
  const page = await ctx.newPage();

  const apis = [];
  page.on('response', async (res) => {
    const u = res.url();
    if (/\/api\//.test(u) && !/auth\/me/.test(u)) {
      let body = '';
      try { body = (await res.text()).slice(0, 6000); } catch {}
      apis.push({ m: res.request().method(), u: u.slice(0, 200), req: (res.request().postData() || '').slice(0, 1500), res: body });
    }
  });

  console.log('[1] 打开平台 ...');
  await page.goto('https://data.ranf.cloud/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(4000);
  if (/api\/auth\/me/.test('')) {}
  // 登录检测
  const me = await page.evaluate(async () => {
    const r = await fetch('/api/auth/me', { credentials: 'include' });
    return (await r.json())?.code === 0;
  }).catch(() => false);
  if (!me) {
    console.log('[login] 账密登录 ...');
    await page.locator('input[placeholder="用户名"], input[type="text"]').first().fill(USER);
    await page.locator('input[type="password"]').first().fill(PASS);
    await page.locator('button:has-text("登 录"), button:has-text("登录")').first().click();
    await sleep(6000);
  }
  const meOk = await page.evaluate(async () => (await (await fetch('/api/auth/me', { credentials: 'include' })).json())?.code === 0).catch(() => false);
  if (!meOk) { console.log('登录失败'); await page.screenshot({ path: path.join(OUT, 'login-fail.png') }); await browser.close(); process.exit(1); }
  fs.writeFileSync(STATE, JSON.stringify(await ctx.storageState()), 'utf8');
  console.log('[login] OK，state 已存');

  // 模板列表
  const groups = await page.evaluate(async () => (await (await fetch('/api/groups', { credentials: 'include' })).json()).data);
  let noteTpl = null;
  for (const g of groups) {
    for (const t of g.templates ?? []) {
      console.log(`[tpl] group=${g.name} id=${t.id} name=${t.name}`);
      if (/by日by笔记/.test(t.name) && !/创意/.test(t.name)) noteTpl = t;
    }
  }
  if (!noteTpl) { console.log('未找到 by日by笔记 模板'); await browser.close(); process.exit(1); }
  console.log('[tpl] 目标模板:', JSON.stringify(noteTpl));

  // 查询 API 结构：直接调查询接口（页面交互前先探 API 形状）
  // 尝试常见形态：POST /api/query {template_id, start, end, page, page_size}
  const tryQuery = async (body) => {
    const r = await page.evaluate(async ({ body }) => {
      const res = await fetch('/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      return { status: res.status, text: (await res.text()).slice(0, 4000) };
    }, { body });
    console.log(`[query] ${r.status} ${r.text.replace(/\s+/g, ' ').slice(0, 600)}`);
    return r;
  };

  let r = await tryQuery({ template_id: noteTpl.id, start: '2026-09-01', end: '2026-09-30', page: 1, page_size: 5 });
  if (r.status === 404 || /Cannot|not found/i.test(r.text)) {
    r = await tryQuery({ template_id: noteTpl.id, start_date: '2026-09-01', end_date: '2026-09-30', page: 1, page_size: 5 });
  }
  if (r.status === 404) {
    r = await tryQuery({ templateId: noteTpl.id, dateRange: ['2026-09-01', '2026-09-30'], page: 1, pageSize: 5 });
  }

  // UI 兜底：点模板 → 填日期 → 点查询，抓真实请求
  if (r.status !== 200 || /sql|error|失败/i.test(r.text.slice(0, 200))) {
    console.log('[ui] 走页面交互抓真实查询请求 ...');
    apis.length = 0;
    const tplBtn = page.locator(`text=${noteTpl.name}`).first();
    await tplBtn.click({ timeout: 8000 }).catch(() => {});
    await sleep(3000);
    // 日期输入（两个，通常 placeholder 或 value）
    const inputs = page.locator('input');
    const cnt = await inputs.count();
    let filled = 0;
    for (let i = 0; i < cnt && filled < 2; i++) {
      const el = inputs.nth(i);
      const ph = (await el.getAttribute('placeholder').catch(() => '')) || '';
      const val = await el.inputValue().catch(() => '');
      if (/日期|至|date/i.test(ph) || /^\d{4}-\d{2}-\d{2}$/.test(val) || ph === '') {
        const type = await el.getAttribute('type').catch(() => '');
        if (type === 'password') continue;
        await el.click({ timeout: 2000 }).catch(() => {});
        await el.fill(filled === 0 ? '2026-09-01' : '2026-09-30', { timeout: 3000 }).catch(() => {});
        filled++;
        await sleep(500);
      }
    }
    console.log(`[ui] 填充 ${filled} 个日期`);
    await page.locator('button:has-text("查 询"), button:has-text("查询")').first().click({ timeout: 6000 }).catch(() => {});
    console.log('[ui] 已点查询，等待结果（最长 120s）...');
    for (let i = 0; i < 24; i++) {
      await sleep(5000);
      const done = await page.evaluate(() => !/暂无数据/.test(document.body.innerText) || /共 \d+ 条/.test(document.body.innerText));
      if (done) break;
    }
    await page.screenshot({ path: path.join(OUT, 'query-result.png'), fullPage: false });
    const pageText = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400));
    console.log('[ui] 结果页:', JSON.stringify(pageText));
  }

  fs.writeFileSync(path.join(OUT, 'probe-apis.json'), JSON.stringify(apis, null, 1), 'utf8');
  console.log(`[out] ${apis.length} 条 API → state/ranf/probe-apis.json`);
  await browser.close();
})().catch((e) => { console.error(e.message); process.exit(1); });

#!/usr/bin/env node
/* MDD 探针 v2：专业号「线索用户列表」API 原始行字段 dump
 * 目的：确认 /ads/api/clue/user/list 行里是否有 来源笔记(noteId/noteTitle) 与 手机号(phone/mobile)
 * 登录：ProOrgConfig(brandId=5).storageState（失效则提示跑 sync-pro-clues 自愈）；只读查询
 * 用法: NODE_PATH=/opt/saas/backend/node_modules node mdd-pro-clue-row-probe.cjs [YYYY-MM-DD]
 */
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const ROOT = path.resolve(__dirname, '../..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
let chromium;
try {
  ({ chromium } = require('playwright'));
  // 全量 playwright 的 headless 启动需要 headless_shell（服务器常缺失），统一改用本地 chromium
  const bases = ['/root/.cache/ms-playwright', '/home/deploy/.cache/ms-playwright', path.join(process.env.HOME ?? '', '.cache', 'ms-playwright'), process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : null].filter(Boolean);
  let exe = null;
  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
      const p = path.join(base, d, sub);
      if (fs.existsSync(p)) { exe = p; break; }
    }
    if (exe) break;
  }
  if (exe) {
    const pc = chromium;
    chromium = { launch: (opts) => pc.launch({ ...opts, executablePath: exe }) };
  }
} catch {
  const pc = backendRequire('playwright-core');
  const findChromium = () => {
    const bases = ['/root/.cache/ms-playwright', '/home/deploy/.cache/ms-playwright', path.join(process.env.HOME ?? '', '.cache', 'ms-playwright'), process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : null].filter(Boolean);
    for (const base of bases) {
      if (!fs.existsSync(base)) continue;
      const dirs = fs.readdirSync(base).filter((d) => d.startsWith('chromium-')).sort().reverse();
      for (const d of dirs) for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
        const exe = path.join(base, d, sub);
        if (fs.existsSync(exe)) return exe;
      }
    }
    return null;
  };
  const exe = findChromium();
  chromium = { launch: (opts) => pc.chromium.launch({ ...opts, executablePath: exe ?? undefined }) };
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CLUE_PAGE = 'https://pro.xiaohongshu.com/enterprise/data/new-clue-management';
const DAY = process.argv[2] || new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const prisma = new PrismaClient();
  const cfg = await prisma.proOrgConfig.findUnique({ where: { brandId: 5 } });
  if (!cfg?.storageState) throw new Error('ProOrgConfig(brandId=5) 无 storageState');
  const browser = await chromium.launch({
    headless: process.env.HEADLESS !== '0',
    args: ['--no-proxy-server', '--disable-blink-features=AutomationControlled', ...(process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : [])],
  });
  const ctx = await browser.newContext({ storageState: JSON.parse(cfg.storageState), userAgent: UA, locale: 'zh-CN', viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(CLUE_PAGE, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(6000);
  if (/login|passport/i.test(page.url())) {
    console.log('FAIL 登录态失效（落在登录页 ' + page.url() + '）。请先跑 sync-pro-clues 自愈或 HEADLESS=0 人工登录。');
    await browser.close();
    await prisma.$disconnect();
    process.exit(1);
  }
  console.log('登录态 OK，窗口:', DAY);
  const out = await page.evaluate(async (day) => {
    const post = async (p, body) => {
      const r = await fetch('https://pro.xiaohongshu.com/ads/api/clue/' + p, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body),
      });
      return r.json().catch(() => null);
    };
    const dump = [];
    for (const ev of [3, 1]) {
      const j = await post('user/list', { startTime: day, endTime: day, clueEventTypeList: [ev], pageNum: 1, pageSize: 3 });
      if (!j || j.code !== 0) { dump.push({ ev, err: String(j?.msg ?? '').slice(0, 100) }); continue; }
      const rows = j?.data?.userList ?? [];
      for (const r of rows.slice(0, 3)) {
        const flat = {};
        for (const [k, v] of Object.entries(r)) flat[k] = typeof v === 'object' && v !== null ? JSON.stringify(v).slice(0, 150) : v;
        dump.push({ ev, keys: Object.keys(r), row: flat });
      }
    }
    return dump;
  }, DAY);
  for (const d of out) {
    if (d.err) { console.log(`[ev${d.ev}] 错误:`, d.err); continue; }
    console.log(`\n[ev${d.ev}] 行字段(${d.keys.length}):`, d.keys.join(', '));
    const interesting = d.keys.filter((k) => /note|phone|mobile|tel|source|clue_source|from/i.test(k));
    console.log('★ 来源笔记/手机号相关:', interesting.length ? interesting.map((k) => k + '=' + JSON.stringify(d.row[k])).join(' | ') : '(未发现)');
    console.log('行样例:', JSON.stringify(d.row).slice(0, 600));
  }
  console.log('\nPROBE2 DONE');
  await browser.close();
  await prisma.$disconnect();
})().catch((e) => { console.error('error:', String(e).slice(0, 300)); process.exitCode = 1; });

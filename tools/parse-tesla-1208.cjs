#!/usr/bin/env node
// 解析《特斯拉账号待更新12.8.xlsx》双 sheet（新增账号 + 原账号list）→ 统一账号 JSON
// 列映射与库内既有口径一致（同 import-kos-list-1008.cjs）：账号类型→accountTag、accountType 恒为 KOS
// 输出: tools/tesla-kos-1208.json （uid 去重后并集）
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

const HERE = __dirname;
const ROOT = path.join(HERE, '..');
const req = createRequire(path.join(HERE, 'noop.js'));
const XLSX = req(path.join(ROOT, 'frontend', 'node_modules', 'xlsx'));

const FILE = process.argv[2] || 'C:/Users/Ning/Desktop/马克听/saas/tesla/特斯拉账号待更新12.8.xlsx';
const OUT = path.join(HERE, 'tesla-kos-1208.json');

const clean = (v) => {
  const s = String(v ?? '').trim();
  return s && s !== '无' ? s : null;
};

const wb = XLSX.readFile(FILE);
const byUid = new Map();

// —— sheet1 新增账号: 序号|账号类型|区域|员工所属门店全称|员工姓名|账号昵称|员工账号uid|账号链接
{
  const arr = XLSX.utils.sheet_to_json(wb.Sheets['新增账号'], { header: 1 });
  for (const r of arr.slice(1)) {
    const uid = clean(r[6]);
    if (!uid) continue;
    byUid.set(uid, {
      authorId: uid,
      nickname: clean(r[5]),
      accountTag: clean(r[1]),
      regionName: clean(r[2]),
      storeName: clean(r[3]),
      operatorName: clean(r[4]),
      authorUrl: clean(r[7]),
      from: '新增账号',
    });
  }
}

// —— sheet2 原账号list: 序号|账号类型|大区|门店|绑定人|账号昵称|账号主页链接|KOS账号UID
{
  const arr = XLSX.utils.sheet_to_json(wb.Sheets['原账号list'], { header: 1 });
  for (const r of arr.slice(1)) {
    const uid = clean(r[7]);
    if (!uid) continue;
    if (byUid.has(uid)) { console.error('跨sheet重复uid(以新增账号为准):', uid); continue; }
    byUid.set(uid, {
      authorId: uid,
      nickname: clean(r[5]),
      accountTag: clean(r[1]),
      regionName: clean(r[2]),
      storeName: clean(r[3]),
      operatorName: clean(r[4]),
      authorUrl: clean(r[6]),
      from: '原账号list',
    });
  }
}

const list = [...byUid.values()];
// 主页链接过长带 xsec_token 的截到 uid 为止（与库内既有链接风格一致）
for (const a of list) {
  if (a.authorUrl) {
    const m = a.authorUrl.match(/^(https:\/\/www\.xiaohongshu\.com\/user\/profile\/[0-9a-f]+)/);
    if (m) a.authorUrl = m[1];
  }
}
fs.writeFileSync(OUT, JSON.stringify(list, null, 1), 'utf8');
const tags = {};
for (const a of list) tags[a.accountTag] = (tags[a.accountTag] || 0) + 1;
console.log(`共 ${list.length} 个账号 → ${OUT}`);
console.log('accountTag 分布:', JSON.stringify(tags));
const noNick = list.filter((a) => !a.nickname).map((a) => `${a.authorId}(${a.storeName || '?'})`);
if (noNick.length) console.log('缺昵称(将回退到门店名):', noNick.join(', '));

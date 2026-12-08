#!/usr/bin/env node
// 《特斯拉账号待更新12.8.xlsx》→ brand6 KOS 账号底表全量同步
// 语义与 backend kox.service.importAccounts(b9d87c4) 一致：
//   - 清单内非空字段覆盖库内现值；留空不清空
//   - 新 UID 新建（昵称缺失回退门店名，accountType=KOS, platform=xhs, brandId=6）
//   - 曾停用账号重现 → 恢复 enabled
//   - brand6 内 enabled 且不在清单 → 停用（缺席剔除，可逆）
// 用法: node import-tesla-kos-1208.cjs [json路径] [--apply]
// 在服务器上运行，使用 /opt/saas/backend 的 prisma 与 .env（生产库）
const fs = require('fs');
const path = require('path');

const BACKEND = '/opt/saas/backend';
const { PrismaClient } = require(path.join(BACKEND, 'node_modules', '@prisma', 'client'));

for (const line of fs.readFileSync(path.join(BACKEND, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*"?(.*?)"?\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

const APPLY = process.argv.includes('--apply');
const jsonArg = process.argv.find((a) => a.endsWith('.json'));
const JSON_FILE = jsonArg || path.join(__dirname, 'tesla-kos-1208.json');
const BRAND_ID = 6;
const prisma = new PrismaClient();

(async () => {
  const list = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
  console.log(`清单 ${list.length} 个账号（apply=${APPLY}，来源=${path.basename(JSON_FILE)}）`);

  const byUid = new Map(list.map((a) => [a.authorId, a]));
  const existing = await prisma.kosAccount.findMany({
    where: { authorId: { in: [...byUid.keys()] } },
    select: { id: true, authorId: true, nickname: true, status: true, brandId: true, regionName: true, storeName: true, operatorName: true, accountTag: true, authorUrl: true },
  });
  const exMap = new Map(existing.map((e) => [e.authorId, e]));

  let create = 0, update = 0, reenable = 0;
  const updateLog = [];
  for (const a of list) {
    const ex = exMap.get(a.authorId);
    if (!ex) {
      create += 1;
      console.log(`+ 新建 ${a.nickname || a.storeName} | ${a.regionName} | ${a.storeName} | ${a.accountTag} | uid=${a.authorId}`);
      if (APPLY) {
        await prisma.kosAccount.create({
          data: {
            authorId: a.authorId, brandId: BRAND_ID, platform: 'xhs', accountType: 'KOS', status: 'enabled',
            nickname: a.nickname || a.storeName || a.authorId,
            regionName: a.regionName, storeName: a.storeName, operatorName: a.operatorName,
            accountTag: a.accountTag, authorUrl: a.authorUrl,
          },
        });
      }
      continue;
    }
    const data = {};
    const diff = [];
    if (a.nickname && a.nickname !== ex.nickname) { data.nickname = a.nickname; diff.push(`昵称:${ex.nickname}->${a.nickname}`); }
    if (a.regionName && a.regionName !== (ex.regionName || '')) { data.regionName = a.regionName; diff.push(`大区:${ex.regionName}->${a.regionName}`); }
    if (a.storeName && a.storeName !== (ex.storeName || '')) { data.storeName = a.storeName; diff.push(`门店:${ex.storeName}->${a.storeName}`); }
    if (a.operatorName && a.operatorName !== (ex.operatorName || '')) { data.operatorName = a.operatorName; diff.push(`运营人:${ex.operatorName}->${a.operatorName}`); }
    if (a.accountTag && a.accountTag !== (ex.accountTag || '')) { data.accountTag = a.accountTag; diff.push(`标签:${ex.accountTag}->${a.accountTag}`); }
    if (a.authorUrl && a.authorUrl !== (ex.authorUrl || '')) { data.authorUrl = a.authorUrl; diff.push('链接'); }
    if (ex.status !== 'enabled') { data.status = 'enabled'; diff.push(`状态:${ex.status}->enabled`); reenable += 1; }
    if (ex.brandId !== BRAND_ID) { data.brandId = BRAND_ID; diff.push(`品牌:${ex.brandId}->6 ⚠️跨品牌改判`); }
    if (diff.length) {
      update += 1;
      updateLog.push(`~ 更新 ${a.nickname || a.authorId}（id=${ex.id}）${diff.join('；')}`);
      if (APPLY && Object.keys(data).length) await prisma.kosAccount.update({ where: { id: ex.id }, data });
    }
  }
  updateLog.forEach((l) => console.log(l));

  // 缺席剔除：brand6 enabled 但不在清单 → 停用
  const stale = await prisma.kosAccount.findMany({
    where: { brandId: BRAND_ID, status: 'enabled', authorId: { notIn: [...byUid.keys()] } },
    select: { id: true, authorId: true, nickname: true, accountTag: true },
  });
  for (const s of stale) {
    console.log(`- 停用 ${s.nickname}（id=${s.id}, tag=${s.accountTag || '?'}, uid=${s.authorId}）`);
    if (APPLY) await prisma.kosAccount.update({ where: { id: s.id }, data: { status: 'disabled' } });
  }

  const finalEnabled = await prisma.kosAccount.count({ where: { brandId: BRAND_ID, status: 'enabled' } });
  console.log(`\n结果：新建 ${create} / 更新 ${update}（含恢复 ${reenable}）/ 剔除停用 ${stale.length}；${APPLY ? '已写库' : 'dry-run 未写库'}；当前 enabled=${finalEnabled}${APPLY ? '' : '（写库前口径）'}`);
  await prisma.$disconnect();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });

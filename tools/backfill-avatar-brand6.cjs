#!/usr/bin/env node
// brand6 头像回填：kosAccount.avatar 为空的 enabled 账号 → ProKosStaff 同昵称最新快照的 avatar
// 用法: node backfill-avatar-brand6.cjs [--apply]
const fs = require('fs');
const path = require('path');

const BACKEND = '/opt/saas/backend';
const { PrismaClient } = require(path.join(BACKEND, 'node_modules', '@prisma', 'client'));
for (const line of fs.readFileSync(path.join(BACKEND, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*"?(.*?)"?\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const APPLY = process.argv.includes('--apply');
const prisma = new PrismaClient();

(async () => {
  const targets = await prisma.kosAccount.findMany({
    where: { brandId: 6, status: 'enabled', OR: [{ avatar: null }, { avatar: '' }] },
    select: { id: true, nickname: true, authorId: true, accountTag: true },
    orderBy: { id: 'asc' },
  });
  console.log(`待回填 ${targets.length} 个（apply=${APPLY}）`);

  let hit = 0, miss = 0;
  const missList = [];
  for (const t of targets) {
    const staff = await prisma.proKosStaff.findFirst({
      where: { brandId: 6, nickName: t.nickname, avatar: { not: null } },
      orderBy: [{ statDate: 'desc' }, { id: 'desc' }],
      select: { avatar: true, statDate: true },
    });
    if (staff && staff.avatar) {
      hit += 1;
      console.log(`+ ${t.nickname} | uid=${t.authorId} | tag=${t.accountTag} | 头像@${staff.statDate.toISOString().slice(0, 10)}`);
      if (APPLY) await prisma.kosAccount.update({ where: { id: t.id }, data: { avatar: staff.avatar } });
    } else {
      miss += 1;
      missList.push(`${t.nickname}(${t.authorId})`);
    }
  }
  console.log(`\n结果：命中 ${hit} / 未命中 ${miss}`);
  if (missList.length) console.log('未命中清单：\n' + missList.join('\n'));
  const withAv = await prisma.kosAccount.count({ where: { brandId: 6, status: 'enabled', avatar: { not: null } } });
  console.log(`当前有头像 enabled 账号：${withAv}${APPLY ? '' : '（dry-run 未写库）'}`);
  await prisma.$disconnect();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });

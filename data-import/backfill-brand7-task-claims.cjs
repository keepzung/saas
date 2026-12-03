// 东风奕境（brand7）存量 KOS 成员补任务目标：所有 kos_operator 成员挂为全部未作废任务
// （进行中 + 历史已截止）的 ContentTaskTarget（幂等，可重复跑）。
// 背景：任务派发对象创建后不可修改，代码钩子只对"之后新增"的成员生效，
// 本脚本把改版前已在册、但从未被派发的成员一次性补齐（与 user.service 的
// ensureBrandDefaultTaskClaims 同语义）。
// 用法: node backfill-brand7-task-claims.cjs [--dry]
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');

const envPath = path.join(ROOT, 'backend', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const BRAND_ID = 7;
const dry = process.argv.includes('--dry');

async function main() {
  const prisma = new PrismaClient();
  try {
    const tasks = await prisma.contentTask.findMany({
      where: { brandId: BRAND_ID, status: { not: 'voided' } },
      select: { id: true, name: true, endTime: true },
    });
    const members = await prisma.brandMember.findMany({
      where: { brandId: BRAND_ID, roleKey: 'kos_operator' },
      select: { userId: true },
    });
    const userIds = [...new Set(members.map((m) => m.userId))];
    const now = Date.now();
    const active = tasks.filter((t) => t.endTime.getTime() >= now).length;
    console.log(`brand${BRAND_ID}: tasks=${tasks.length}（进行中 ${active} / 历史 ${tasks.length - active}）, kos members=${userIds.length}`);
    if (!tasks.length || !userIds.length) return;

    const existing = await prisma.contentTaskTarget.findMany({
      where: { taskId: { in: tasks.map((t) => t.id) }, userId: { in: userIds } },
      select: { taskId: true, userId: true },
    });
    const seen = new Set(existing.map((r) => `${r.taskId}:${r.userId}`));
    const rows = [];
    for (const t of tasks) {
      for (const uid of userIds) {
        if (!seen.has(`${t.id}:${uid}`)) rows.push({ taskId: t.id, userId: uid });
      }
    }
    console.log(`to insert=${rows.length}, already covered=${existing.length}`);
    if (dry) return;
    for (let i = 0; i < rows.length; i += 500) {
      await prisma.contentTaskTarget.createMany({
        data: rows.slice(i, i + 500),
        skipDuplicates: true,
      });
    }
    console.log(`done: inserted ${rows.length} targets`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error('backfill-brand7-task-claims failed:', e.message || e);
  process.exit(1);
});

// 撤销 12-03 的 brand7 任务目标回填（用户拍板：完成度不要变，不回填）。
// 回填脚本插入的行 = id 16843..17645（803 条，全 userId 维度；区间边界经生产数据核实：
// 任务27(11-30建)系统写入止于 16842，回填两批 500+303 连续插入，其后仅 verify 脚本的
// 22 条测试行已清理）。本脚本先做四重校验，全部吻合才删，幂等可重跑。
// 用法: node revert-brand7-task-claims-backfill.cjs [--dry]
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

const ID_MIN = 16843;
const ID_MAX = 17645;
const EXPECT = 803;
const dry = process.argv.includes('--dry');

async function main() {
  const prisma = new PrismaClient();
  try {
    const inRange = { id: { gte: ID_MIN, lte: ID_MAX } };
    const total = await prisma.contentTaskTarget.count({ where: inRange });
    const withAccount = await prisma.contentTaskTarget.count({ where: { ...inRange, accountId: { not: null } } });
    const foreignTask = await prisma.contentTaskTarget.count({
      where: {
        ...inRange,
        task: { OR: [{ brandId: { not: 7 } }, { status: 'voided' }] },
      },
    });
    const nonKos = await prisma.contentTaskTarget.count({
      where: {
        ...inRange,
        user: { brandMembers: { none: { brandId: 7, roleKey: 'kos_operator' } } },
      },
    });
    console.log(`range ${ID_MIN}..${ID_MAX}: total=${total}, accountId维=${withAccount}, 非brand7未作废任务=${foreignTask}, 非kos_operator=${nonKos}`);
    const pass = total === EXPECT && withAccount === 0 && foreignTask === 0 && nonKos === 0;
    console.log(pass ? '校验 PASS' : `校验 FAIL（期望 total=${EXPECT} 全 userId 维且全属 brand7 未作废任务×kos_operator）`);
    if (!pass || dry) return;
    const del = await prisma.contentTaskTarget.deleteMany({ where: inRange });
    console.log(`deleted=${del.count}`);
    const left = await prisma.contentTaskTarget.count({
      where: {
        task: { brandId: 7, status: { not: 'voided' } },
        userId: { not: null },
      },
    });
    console.log(`brand7 未作废任务的 userId 目标余量=${left}（回填前为 1837）`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error('revert-brand7-task-claims-backfill failed:', e.message || e);
  process.exit(1);
});

#!/usr/bin/env node
// 乐允(brand12) 批量开「项目管理员」账号（幂等，可重跑）——2026-12-15
// 语义与 UserService.createUser(MANAGER) 完全一致：
//   1) 手机号已在全局池 → 领养进 brand12（BrandMember roleKey=agency_executive）
//   2) 未注册 → 新建 User(role=MANAGER, companyId=1) + 挂 brand12
//   3) 挂区即自动补乐允默认菜单（m_factory 整棵子树，同 ensureBrandDefaultModules，幂等只增不减）
// 初始密码统一 MKT2026!（8位满足建号策略；DB 存 bcrypt(sha1(密码))，与正式链路一致，可走用户管理重置）
// 用法: node leyun-add-managers.cjs [--dry-run] [--password Xxx]
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '..');
const backendRequire = createRequire(path.join(ROOT, 'backend', 'noop.js'));
const { PrismaClient } = backendRequire('@prisma/client');
const bcrypt = backendRequire('bcryptjs');

const envPath = path.join(ROOT, 'backend', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)=\s*"?([^"\r\n]*)"?/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const DRY_RUN = process.argv.includes('--dry-run');
const BRAND_ID = 12;
const ROLE_KEY = 'agency_executive'; // MANAGER(项目管理员) 在工作区的角色键
const PHONES = [
  '13551284565', // 张译文
  '18349288416', // 王雅
  '13348900747', // Neil
  // 12-16 批次（用户点名开项目管理员：录入写作策略、生产笔记）
  '18111262003', // 陈事画（原 brand12 kos_operator → 重建为 agency_executive）
  '15213048409', // 黄偲维
  '18380434975', // 明旭
  '18981974896', // 陈心悦
  '19577205380', // 陈竑遐
];
const PASSWORD = (process.argv.find((a) => a.startsWith('--password=')) || '').split('=')[1] || 'MKT2026!';

const sha1 = (s) => require('crypto').createHash('sha1').update(s).digest('hex');

async function subtreeModuleIds(prisma, key) {
  const root = await prisma.moduleNode.findUnique({ where: { key } });
  if (!root) return [];
  const ids = [root.id];
  let frontier = [root.id];
  while (frontier.length) {
    const kids = await prisma.moduleNode.findMany({ where: { parentId: { in: frontier } }, select: { id: true } });
    frontier = kids.map((k) => k.id);
    ids.push(...frontier);
  }
  return ids;
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const factoryIds = await subtreeModuleIds(prisma, 'm_factory');
    console.log(`目标: brand${BRAND_ID} 项目管理员 ×${PHONES.length}${DRY_RUN ? ' [DRY-RUN]' : ''}；乐允默认菜单 m_factory 子树 ${factoryIds.length} 节点`);
    for (const phone of PHONES) {
      let user = await prisma.user.findUnique({ where: { phone } });
      let action;
      if (!user) {
        if (!DRY_RUN) {
          user = await prisma.user.create({
            data: {
              phone,
              passwordHash: bcrypt.hashSync(sha1(PASSWORD), 10),
              nickname: phone,
              role: 'MANAGER',
              adminFlag: 0,
              companyId: 1,
              moduleIds: [],
            },
          });
        }
        action = '新建 MANAGER';
      } else if (user.role === 'ADMIN') {
        console.log(`✗ ${phone} 已是超管(uid=${user.id})，不改动（超管全量可见，无需挂区）`);
        continue;
      } else {
        action = `领养(现有 uid=${user.id} role=${user.role})`;
      }
      const uid = user?.id;
      if (!DRY_RUN && uid) {
        // 领养同步提权为项目管理员（已是 MANAGER/ADMIN 则不动）
        if (user.role === 'SALES') {
          await prisma.user.update({ where: { id: uid }, data: { role: 'MANAGER', adminFlag: 0 } });
          action += ' → 提权 MANAGER';
        }
        // 挂 brand12（已挂但角色不同 → 重建为项目管理员）
        const exist = await prisma.brandMember.findFirst({ where: { userId: uid, brandId: BRAND_ID } });
        if (exist && exist.roleKey !== ROLE_KEY) {
          await prisma.brandMember.delete({ where: { id: exist.id } });
        }
        if (!exist || exist.roleKey !== ROLE_KEY) {
          await prisma.brandMember.create({ data: { brandId: BRAND_ID, userId: uid, roleKey: ROLE_KEY } });
        }
        // 工作区默认菜单幂等补授权（只增不减）
        const missing = factoryIds.filter((id) => !user.moduleIds.includes(id));
        if (missing.length) {
          await prisma.user.update({ where: { id: uid }, data: { moduleIds: { push: missing } } });
        }
        const fresh = await prisma.user.findUnique({ where: { id: uid }, select: { id: true, nickname: true, role: true, moduleIds: true } });
        console.log(`✓ ${phone} ${action} → uid=${fresh.id} role=${fresh.role} moduleIds=${fresh.moduleIds.length}（补 ${missing.length}）`);
      } else {
        console.log(`[DRY] ${phone} ${action}`);
      }
    }
    console.log(`初始密码: ${PASSWORD}（可在系统管理-用户管理中重置）`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

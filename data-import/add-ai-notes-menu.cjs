// 一次性执行（生产服务器）：运营分析分组下新增「AI笔记分析」菜单节点（热门内容之后），
// 授权给所有已拥有「热门内容」节点的用户（= 特斯拉工作区用户）。
// 幂等：节点按 path 判断；授权按 moduleIds 去重。
// 用法：cd /opt/saas && node data-import/add-ai-notes-menu.cjs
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

const NODE_NAME = 'AI笔记分析';
const NODE_PATH = '/kox_df/operation-analysis/ai-notes';
// 授权参照节点：热门内容（特斯拉专属，拥有它的用户即目标人群）
const SIBLING_PATH = '/kox_df/operation-analysis/hot-content';

async function main() {
  const prisma = new PrismaClient();
  try {
    const sibling = await prisma.moduleNode.findFirst({ where: { path: SIBLING_PATH } });
    if (!sibling) throw new Error(`参照节点(${SIBLING_PATH})不存在`);
    const groupId = sibling.parentId;
    if (!groupId) throw new Error('热门内容节点不在分组下？');

    let node = await prisma.moduleNode.findFirst({ where: { path: NODE_PATH } });
    if (node) {
      console.log(`节点已存在 id=${node.id}，跳过插入`);
    } else {
      const maxSort = await prisma.moduleNode.aggregate({
        where: { parentId: groupId, type: 'feature' },
        _max: { sort: true },
      });
      node = await prisma.moduleNode.create({
        data: {
          key: 'm_kox_ai_notes',
          name: NODE_NAME,
          type: 'feature',
          path: NODE_PATH,
          sort: sibling.sort + 1,
          visible: true,
          parentId: groupId,
        },
      });
      console.log(`已插入节点 id=${node.id} (${NODE_NAME} -> ${NODE_PATH})`);
    }

    const users = await prisma.user.findMany({
      where: { moduleIds: { has: sibling.id } },
      select: { id: true, username: true, moduleIds: true },
    });
    let granted = 0;
    for (const u of users) {
      if (u.moduleIds.includes(node.id)) continue;
      await prisma.user.update({
        where: { id: u.id },
        data: { moduleIds: { set: [...u.moduleIds, node.id] } },
      });
      granted += 1;
    }
    console.log(`授权完成：候选 ${users.length} 人，新增授权 ${granted} 人`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

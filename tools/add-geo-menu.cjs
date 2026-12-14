/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * 一次性执行（在生产服务器跑）：侧边栏新增独立模块「GEO」：
 *   category「GEO」→ group「报价工具」→ feature「报价计算器」(/geo/quote)
 * 幂等：节点按 key 唯一约束，重复跑不会重复插入。
 * 权限：ADMIN 默认全模块可见，无需处理；普通用户不自动授权——
 *   需要给某人开通时，在「用户管理」页面勾选该模块，或手工把 feature id 追加进
 *   "User"."moduleIds"（int[]）。
 * 用法：node tools/add-geo-menu.cjs
 */
const { execSync } = require('child_process');

const CAT = { key: 'm_geo', name: 'GEO', icon: 'GlobalOutlined' };
const GROUP = { key: 'm_geo_tool', name: '报价工具' };
const FEATURE = { key: 'm_geo_quote', name: '报价计算器', path: '/geo/quote' };

const psql = (sql) =>
  execSync(`sudo -u postgres psql saas_prod -tAc ${JSON.stringify(sql)}`)
    .toString()
    .trim();

// 新版 psql 对 INSERT ... RETURNING 会在 stdout 混入 "INSERT 0 1 (表名)" 命令标签，
// 不能整体 Number()，逐行取纯数字行
const idFrom = (out) => {
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^(\d+)$/);
    if (m) return Number(m[1]);
  }
  throw new Error(`未从 psql 输出解析到 id: ${JSON.stringify(out)}`);
};

const maxSort = (parentId) =>
  Number(
    psql(
      `SELECT COALESCE(MAX(sort), 0) FROM "ModuleNode" WHERE "parentId" IS ${
        parentId === null ? 'NULL' : `= ${parentId}`
      }`,
    ),
  );

const upsertNode = (node, parentId, type, extra) => {
  const existing = psql(`SELECT id FROM "ModuleNode" WHERE key='${node.key}'`);
  if (existing) {
    console.log(`节点已存在 id=${existing} (${node.name})，跳过插入`);
    return Number(existing);
  }
  const row = psql(
    `INSERT INTO "ModuleNode" (key, name, type, ${extra.sql}) VALUES ('${node.key}', '${node.name}', '${type}', ${
      extra.values
    }) RETURNING id`,
  );
  const id = idFrom(row);
  console.log(`已插入 ${type} id=${id} (${node.name})`);
  return id;
};

const main = () => {
  const catId = upsertNode(
    CAT,
    null,
    'category',
    { sql: 'icon, sort, visible', values: `'${CAT.icon}', ${maxSort(null) + 1}, true` },
  );
  const groupId = upsertNode(
    GROUP,
    catId,
    'group',
    { sql: '"parentId", sort, visible', values: `${catId}, 1, true` },
  );
  const featureId = upsertNode(
    FEATURE,
    groupId,
    'feature',
    {
      sql: 'path, "parentId", sort, visible',
      values: `'${FEATURE.path}', ${groupId}, 1, true`,
    },
  );
  console.log(
    `完成：GEO 模块已入库（category=${catId} group=${groupId} feature=${featureId}）。\n` +
      `ADMIN 刷新即可在侧边栏看到「GEO → 报价工具 → 报价计算器」；普通用户需在用户管理里授权。`,
  );
};

main();

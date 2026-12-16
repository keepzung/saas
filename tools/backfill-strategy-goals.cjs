#!/usr/bin/env node
// 乐允(brand12)创作策略大方向标签回填：种草 | 转化 | null(未分类)
// 依据=策略规划表(笔记目标列)的选题×人群口径 + 《AI笔记选题类型.xlsx》选题底表 noteGoal 映射：
//   model Y颜色互动→种草 / 低首付算账类清单→转化 / 12月政策新鲜出炉→转化
// 幂等可重跑；后续在「创作策略Pro」页可随时改（goal 为普通可编辑字段）
const path = require('path');
const { createRequire } = require('module');
const backendReq = createRequire(path.join(__dirname, '..', 'backend', 'package.json'));
const { PrismaClient } = backendReq('@prisma/client');

const BRAND_ID = 12;

// id → goal（null=未分类）；名单=12-16 生产库 brand12 全量 49 条
const GOALS = {
  // ── 种草：产品力/体验/颜色/热点（顾问人设讲产品价值） ──
  57: '种草', // 从业多年的特斯拉顾问
  58: '种草', // 直爽00后特斯拉顾问
  59: '种草', // 专注家庭用车的Model Y派
  60: '种草', // 颜值种草的特斯拉女顾问
  62: '种草', // 补能体验官（停用）
  63: '种草', // 科技极客派（停用）
  68: '种草', // 智能驾驶到底多省心
  70: '种草', // 科技体验派顾问
  71: '种草', // 家用出行规划师
  72: '种草', // 通勤省钱分析师
  73: '种草', // 试驾感受分享官
  74: '种草', // 行车安全科普顾问
  75: '种草', // 宝妈安全把关人
  76: '种草', // 二手车保值评估师
  77: '种草', // 充电补能规划师
  78: '种草', // 颜值改装分享博主
  79: '种草', // 商旅出行顾问
  80: '种草', // 露营户外玩家
  81: '种草', // 隔音舒适体验官
  82: '种草', // 宠物出行分享官
  83: '种草', // Model Y 颜色互动（底表=model Y颜色互动→种草）
  85: '种草', // 女生准车主（颜色互动细分）
  86: '种草', // 男生准车主（颜色互动细分）
  87: '种草', // 夫妻共同选车（颜色互动细分）
  94: '种草', // Model Y女生选色攻略（停用）
  95: '种草', // Model Y 产品力种草-女生准车主
  96: '种草', // Model Y 产品力种草-男生准车主
  100: '种草', // 品牌/行业热点-养宠模式
  101: '种草', // 品牌/行业热点-生化防御模式

  // ── 转化：价格/政策/首付月供/权益/成交（销售人设讲优惠算账） ──
  61: '转化', // 资深交付中心店长（算权益+交付流程说明买得值）
  64: '转化', // 从业多年的老销售（预售礼遇算账）
  65: '转化', // 直爽00后销售（权益金额+质保）
  66: '转化', // 专注SUV的销售（限时专属礼遇）
  67: '转化', // 颜值种草的女销售（限时礼遇）
  69: '转化', // 资深门店店长（预售权益算账）
  84: '转化', // 低首付（底表=低首付算账类清单→转化）
  88: '转化', // 首台电车、首付5W以内的年轻人
  89: '转化', // 置换老油车，首付10w人群
  90: '转化', // 家庭增购/换车、首付15w人群-Model Y L
  91: '转化', // 低首付算账类清单-日通勤XXX公里人群（底表→转化）
  92: '转化', // 12月政策新鲜出炉-纠结党（底表→转化）
  93: '转化', // 近期计划下定、对比新旧政策的准车主
  97: '转化', // 12月价格与国补落地价-价格敏感型年底在观望用户
  98: '转化', // 12月价格与国补落地价-想赶上年底补贴末班车的人群
  99: '转化', // 12月价格与国补落地价-旧车置换、报废用户
  102: '转化', // 首付月供与低门槛提车
  103: '转化', // 首付月供与低门槛提车-不懂车的购车新手
  104: '转化', // 首付月供与低门槛提车-想换车的二胎家庭（Model Y L）

  // ── 未分类 ──
  105: null, // 特斯拉高级销售（12-16 新建的空壳策略，内容补齐时在管理页选目标）
};

(async () => {
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.writingStrategy.findMany({
      where: { brandId: BRAND_ID },
      select: { id: true, name: true },
    });
    let set = 0;
    let clear = 0;
    const unknown = [];
    for (const r of rows) {
      const goal = GOALS[r.id];
      if (goal === undefined) {
        unknown.push(`${r.id} ${r.name}`);
        continue;
      }
      await prisma.writingStrategy.update({ where: { id: r.id }, data: { goal } });
      goal ? (set += 1) : (clear += 1);
    }
    console.log(`brand${BRAND_ID}: 共 ${rows.length} 条，标种草/转化 ${set}，未分类 ${clear}`);
    if (unknown.length) {
      console.log('⚠️ 库里新出现的策略不在回填名单（保持原值，请管理页手动选目标）:');
      console.log(unknown.map((u) => `  - ${u}`).join('\n'));
    }
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

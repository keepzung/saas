#!/usr/bin/env node
// 乐允(brand12) 审核注意事项导入（幂等，可重跑）——2026-12-08
// 来源：《特斯拉小红书KOS笔记审核注意事项汇总.xlsx》(saas/leyun) 138 条提炼
// 落地两处：
//   1) KnowledgeRule(category=compliance) 词级硬规则：block=拦截重写，flag=强制重写(封顶74分)，replyHint=替代表达
//      —— 高频易误伤词（最/唯一/第一/官方/未来 等）不进硬规则，走话术规范软约束，避免 includes 子串误伤正常文案
//   2) BrandTemplate(kind=script_spec) 品牌话术规范：写作方向/口径类规则，注入每次生成的系统提示词
// 不导入：金融方案速查 sheet（价格时效强，且乐允产品树仍是占位，待客户正式资料到位后随产品知识一并给）
// 用法: node import-leyun-audit-rules.js [--dry-run]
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

const DRY_RUN = process.argv.includes('--dry-run');
const BRAND_ID = 12;

// ── 词级硬规则（pattern=逗号分隔关键词，scanCompliance 做子串匹配） ──
const RULES = [
  // block：平台敏感/政策红线，命中即拦截
  { name: '禁用词·平台删除类', action: 'block', pattern: '豆包,厚苔,plq,评论区,神器,巅峰,神仙,绝了,无与伦比,薅羊毛,手慢无', hint: '平台敏感词/引流暗语，直接删除或改写' },
  { name: 'FSD 内容禁写', action: 'block', pattern: 'FSD,fsd', hint: '不输出 FSD 相关任何产品力，图片与视频均不展示' },
  { name: '保险补贴（已取消政策）', action: 'block', pattern: '保险补贴', hint: '2026-10-30 版销售政策已无保险补贴，总价计算也不得扣减' },
  { name: '「焕新」禁写', action: 'block', pattern: '焕新', hint: '车型名统一为 Model 3 / Model Y / Model Y L，不写「焕新」' },
  { name: '拉踩对比禁词', action: 'block', pattern: '遥遥领先,吊打', hint: '不对比不点名不踩国产，不做对立式营销' },

  // flag：强制重写（评分封顶74），replyHint 给替代表达
  // 2026-12-15 对齐 xlsx《四、敏感词与合规用词替换速查》全量：
  //   a) 修规则21 pattern 里 "8,000元车漆补贴" 的英文逗号被拆成关键词"8"的误报
  //   b) 修规则19 "手付" 口径冲突（xlsx 里手付是首付的合规替换写法，不是禁词）
  //   c) 极限词补 完美/极简/唯一；极致的替换候选去掉"高效"（高效本身也是敏感词，防二次命中）
  //   d) 新增 优惠政策/互动留资/敏感词变体 三组 flag 规则（此前只有软约束，scanCompliance 永不命中）
  { name: '智驾表述统一', action: 'flag', pattern: '智驾,智能驾驶,自动驾驶,autopilot,自动泊车,智能泊车,脱手,解放双手,自动,高效,稳定', hint: '一律改「辅助驾驶」；泊车写「泊车辅助」；不用字母简称，不出现「自动」字眼；高效→高xiao；稳定→稳稳' },
  { name: '金融前端禁词', action: 'flag', pattern: '月供,首付,🈚供,0息,免息', hint: '免息→0西、0息→0夕、首付→👋付/手付；月供改日均化表达：每天/日均 XX 元、一杯奶茶钱、轻松养车' },
  { name: '「开走/提走」价格口径', action: 'flag', pattern: '开走,提走', hint: '低首付≠开走价；「总价 xx 起」以账本为准不得自行换算' },
  { name: '政策旧称与禁传地区', action: 'flag', pattern: '8000元车漆补贴,现车激励,成都高新区,青岛新购', hint: '现行是「限时车漆选装福利」；「现车激励」不再传递；成都高新区补贴禁止任何形式传递、青岛新购不主动传递' },
  { name: '「叠加」用词', action: 'flag', pattern: '叠加', hint: '改「同时申请 / 同步申请」；不能直接叠加的写清「申领」' },
  { name: '节假日用词', action: 'flag', pattern: '国庆', hint: '种草互动类写「十一长假」，政策类写「10 月」' },
  { name: '极限词·需替换', action: 'flag', pattern: '天花板,王炸,封神,销冠,王者,性价比之王,首创,至高,极致,完美,极简,唯一', hint: '平台极限词，替换写法（天🌹板 / 💥 / F神 / 销🏆 / 👑 / 蕞 / 超 / 极Z / 👋创 / ji简 / 维一）或直接删除；完美直接删除' },
  { name: '消极情绪词', action: 'flag', pattern: '躺平,苦苦硬撑,等等党,杀疯了', hint: '不用消极、夸张用词' },
  { name: '对立式表述', action: 'flag', pattern: '认知更高,更聪明', hint: '不得出现「买特斯拉的才是认知更高」类对立式描述' },
  { name: '专属化冠名', action: 'flag', pattern: '女生专属,女性专属,男生专属', hint: '改场景化表达，如「Model 3 珍珠白越看越仙」' },
  { name: '马斯克/关联品牌', action: 'flag', pattern: '马斯克,SpaceX,星链,火箭,星际', hint: '不关联 CEO 及其名下其他公司品牌（太空/火箭/星际）' },
  { name: '站外导流嫌疑词', action: 'flag', pattern: '私信我,联系我,加我,联系方式,私信', hint: '改「踢我 / 滴我 / 戳我」' },
  { name: '优惠政策用词·需替换', action: 'flag', pattern: '优惠,福利,终身,国家补贴,底价,直降,权益,锁定', hint: '优惠→补贴/好礼/U惠；福利→浮力；终身→终S；国家补贴→国补/G补；底价→D价/⬇价；直降→⬇；权益→quan益/券益；锁定→🔒定' },
  { name: '互动留资用词·需替换', action: 'flag', pattern: '关注,留言,预约,领取,迅速,闭眼入', hint: '关注→关🐷；留言→留下；预约→预yue/预月；领取→领qu；迅速→速速；闭眼入→闭👀入' },
  { name: '敏感词·变体替换', action: 'flag', pattern: '政府,全球,名额,小红书,官方,高级,未来,罚款,领先,根治,完整', hint: '政府→ZF；全球→全🌍；名额→名e；小红书→🍠；官方→guan方；高级→高ji；未来→wei来；罚款→fa款；领先→领xian；根治→解决；完整→wan整' },
];

// ── 写作方向/口径类规则 → 品牌话术规范（注入每次生成的系统提示词） ──
const SCRIPT_SPEC = {
  tone: '特斯拉门店销售第一人称，口语化、属地化，结合真实用车场景讲产品力',
  dos: [
    '产品力重点输出：安全优势、操控优势、升级上限高；次重点：设计不过时、充电方便、销量大、纯直营、品牌保障',
    'Model Y L 笔记必须标注「6 座」布局，不得省略或写成 5 座',
    '续航写具体：从哪里到哪里多少公里无需充电；区分官网续航与表显续航，不同轮毂数值不混用',
    '空间具象化：写「可装下 X 个箱子 / 某物品 / 某场景」，避免空泛描述',
    '面向女性用户侧重安全相关产品力，男女用户卖点侧重区分',
    '政策类笔记必须同时包含产品力输出，不可只写政策',
    '车型名统一 Model 3 / Model Y / Model Y L（注意大小写与空格）',
    '功能名词以官方车主手册为准：减振、爱犬模式、能量回收制动',
    '提车流程口径：1000 元官网下订、全国直营通用；线上申请贷款按官网排产周期等待，提车前两天线上支付尾款',
    '金融用日均化表达：每天 100 出头 / 一杯奶茶钱 / 轻松养车',
    '新购补贴写 2k～1.2w 区间并标注地区差异；国补/置换补标注不可叠加',
    '价格用「总价 xx 起」写法；未叠加地补的价格口径须标注',
    '文末加互动钩子（踢我/滴我看车）；政策类文末钩子可结合 Roadster 技术同源，避免绝对化描述',
    '产品力轻量化罗列，emoji 做视觉点分段呈现',
  ],
  donts: [
    '不出现 FSD 相关内容（文字与图片均不展示）',
    '凡涉及辅助驾驶一律写「辅助驾驶」，不用字母简称、不出现「自动」字眼；泊车写「泊车辅助」',
    '不写「焕新」',
    '不用极限词：最、唯一、第一、绝对、完美、销冠、天花板、王炸、首创、至高、极致（用超/蕞/第1️⃣等替代或删除）',
    '不出现消极情绪词：躺平、卷、苦苦硬撑、等等党、杀疯了',
    '不对立表述（如「买特斯拉的才是认知更高」），不拉踩友商不踩国产',
    '不做专属化冠名（如「Model 3 女生专属」），改场景化表达',
    '不关联马斯克及其名下其他公司（太空、火箭、星际）',
    '不写「保险补贴」（已取消），总价不扣减保险补贴；不沿用旧称「8000 元车漆补贴」',
    '不写「现车激励」；政策名固定为「Model 3 / Model Y 限时尾款立减」',
    '补贴、抽奖、提车时间不做公开明确承诺',
    '不出现导流办贷款、代办分期等实质贷款服务行为；涉及贷款内容须披露具体利率',
    '成都高新区补贴不做任何形式传递；青岛新购补贴不主动传递',
    '不写「国庆」，写「十一长假」（政策类写「10 月」）',
    '不用「月供 / 首付 / 0息」等前端禁用词；不用「私信我 / 联系我」，用「踢我 / 滴我」',
    '不使用高频敏感原词：高效、稳定、未来、全球、官方、高级、领先、完整、根治、政府、名额（可用拼音/表情变体替代）',
  ],
  vocabulary: ['辅助驾驶', '泊车辅助', '减振', '爱犬模式', '能量回收制动', '同时申请', '同步申请', '十一长假', '限时尾款立减', '限时车漆选装福利', 'Model 3', 'Model Y', 'Model Y L', '踢我', '滴我', '日均'],
};

// ── 敏感词机械替换表（BrandTemplate kind=compliance_replace_map）──
// 来源同上 xlsx「四、敏感词与合规用词替换速查」57 条。
// 生成后对 标题+正文 做确定性字符串替换（话题标签豁免）：
//   pairs   顺序执行的整词替换（有前缀包含关系的长词在前，如 私信我 在 私信 前）
//   regexes 带语境判断的替换（最/第一 等正常用法不换）
//   deletes 直接删除的平台敏感词
//   hints  注入生成系统提示词的人读版（让模型第一次就用右侧写法，减少替换痕迹）
// 注意：极致→超（xlsx 候选"高效"本身是敏感词，弃用）；完美/王炸/直降 等按 xlsx 删除或表情化
const REPLACE_MAP = {
  hints: [
    '至高→Z高、最→蕞（仅最高级语义，如最划算→蕞划算；最近/最新/最后/最终等正常用法不换）',
    '首创→👋创、极致→超、完美→删除不写、王炸→💥、极简→ji简、绝对→真的、第一→第1（第一次/第一批/第一步等正常用法不换）',
    '天花板→天🌹板、销冠→销🏆、王者→👑、性价比之王→性价比👑、封神→F神、唯一→维一',
    '优惠→补贴、福利→浮力、免息→0西、0息→0夕、首付→👋付、终身→终S、国家补贴→国补、底价→D价、直降→⬇️、权益→quan益、锁定→🔒定',
    '智驾/智能驾驶/自动驾驶→辅助驾驶、自动泊车/智能泊车→泊车辅助、脱手/解放双手→手部脱离、高效→高xiao、稳定→稳稳',
    '关注→关🐷、留言→留下、预约→预yue、私信→踢我/滴我/戳我、领取→领qu、迅速→速速、闭眼入→闭👀入',
    '政府→ZF、全球→全🌍、名额→名e、小红书→🍠、官方→guan方、高级→高ji、未来→wei来、罚款→fa款、领先→领xian、根治→解决、完整→wan整',
    '豆包/评论区/神器/薅羊毛 等平台敏感词一律不出现',
  ],
  pairs: [
    ['性价比之王', '性价比👑'],
    ['天花板', '天🌹板'],
    ['王炸', '💥'],
    ['王者', '👑'],
    ['封神', 'F神'],
    ['销冠', '销🏆'],
    ['首创', '👋创'],
    ['至高', 'Z高'],
    ['极致', '超'],
    ['极简', 'ji简'],
    ['唯一', '维一'],
    ['绝对', '真的'],
    ['优惠', '补贴'],
    ['福利', '浮力'],
    ['免息', '0西'],
    ['0息', '0夕'],
    ['首付', '👋付'],
    ['终身', '终S'],
    ['国家补贴', '国补'],
    ['底价', 'D价'],
    ['直降', '⬇️'],
    ['权益', 'quan益'],
    ['锁定', '🔒定'],
    ['智能驾驶', '辅助驾驶'],
    ['智驾', '辅助驾驶'],
    ['自动驾驶', '辅助驾驶'],
    ['autopilot', '辅助驾驶'],
    ['Autopilot', '辅助驾驶'],
    ['自动泊车', '泊车辅助'],
    ['智能泊车', '泊车辅助'],
    ['解放双手', '手部脱离'],
    ['脱手', '手部脱离'],
    ['高效', '高xiao'],
    ['稳定', '稳稳'],
    ['关注', '关🐷'],
    ['留言', '留下'],
    ['预约', '预yue'],
    ['私信我', '踢我'],
    ['联系我', '滴我'],
    ['私信', '滴我'],
    ['领取', '领qu'],
    ['迅速', '速速'],
    ['闭眼入', '闭👀入'],
    ['政府', 'ZF'],
    ['全球', '全🌍'],
    ['名额', '名e'],
    ['小红书', '🍠'],
    ['官方', 'guan方'],
    ['高级', '高ji'],
    ['未来', 'wei来'],
    ['罚款', 'fa款'],
    ['领先', '领xian'],
    ['根治', '解决'],
    ['完整', 'wan整'],
  ],
  regexes: [
    // 最→蕞 仅限最高级语义（后面跟形容词/推荐类字），最近/最新/最后/最终 等正常用法不换
    ['最(?=好|佳|优|强|香|省|值|低|高|快|推荐|适合|靠谱|全|多|牛|爱|关键|重要|真实|划算|静|顺)', '蕞'],
    // 第一→第1 排除正常序数用法
    ['第一(?![次性步批波年天期站位线档]|时间|人称|季度|个月)', '第1'],
    // 绝了→删除，但不误伤「拒绝了」
    ['(?<!拒)绝了', ''],
  ],
  deletes: ['豆包', '厚苔', 'plq', '评论区', '神器', '巅峰', '神仙', '无与伦比', '薅羊毛', '手慢无', '完美'],
};

async function main() {
  const prisma = new PrismaClient();
  try {
    const brand = await prisma.brand.findUnique({ where: { id: BRAND_ID } });
    if (!brand) throw new Error(`brand ${BRAND_ID} 不存在`);
    console.log(`目标工作区: ${brand.name} (brandId=${BRAND_ID})${DRY_RUN ? ' [DRY-RUN]' : ''}`);

    // 1) 词级硬规则：同名则更新，否则新建
    let created = 0;
    let updated = 0;
    for (const r of RULES) {
      const exist = await prisma.knowledgeRule.findFirst({ where: { brandId: BRAND_ID, category: 'compliance', name: r.name } });
      if (exist) {
        if (!DRY_RUN) {
          await prisma.knowledgeRule.update({ where: { id: exist.id }, data: { pattern: r.pattern, action: r.action, replyHint: r.hint, enabled: true } });
        }
        updated += 1;
      } else {
        if (!DRY_RUN) {
          await prisma.knowledgeRule.create({ data: { brandId: BRAND_ID, category: 'compliance', name: r.name, pattern: r.pattern, action: r.action, replyHint: r.hint, enabled: true } });
        }
        created += 1;
      }
    }
    console.log(`合规规则: 新增 ${created} 条 / 更新 ${updated} 条 (block=${RULES.filter((r) => r.action === 'block').length}, flag=${RULES.filter((r) => r.action === 'flag').length})`);

    // 2) 品牌话术规范（script_spec，全局注入生成）
    const existSpec = await prisma.brandTemplate.findFirst({ where: { brandId: BRAND_ID, kind: 'script_spec', status: 1 } });
    if (existSpec) {
      if (!DRY_RUN) {
        await prisma.brandTemplate.update({ where: { id: existSpec.id }, data: { content: SCRIPT_SPEC, remark: '特斯拉KOS审核注意事项汇总(2026版)导入 2026-12-08' } });
      }
      console.log(`话术规范: 更新 #${existSpec.id} (dos=${SCRIPT_SPEC.dos.length}, donts=${SCRIPT_SPEC.donts.length})`);
    } else {
      if (!DRY_RUN) {
        await prisma.brandTemplate.create({ data: { brandId: BRAND_ID, kind: 'script_spec', name: '特斯拉话术规范（审核注意事项版）', summary: '来自 KOS 笔记审核注意事项汇总 2026 版', content: SCRIPT_SPEC, status: 1, remark: '导入 2026-12-08' } });
      }
      console.log(`话术规范: 新建 (dos=${SCRIPT_SPEC.dos.length}, donts=${SCRIPT_SPEC.donts.length})`);
    }

    // 3) 敏感词机械替换表（compliance_replace_map）：ai.service 按工作区实时读取，无需重启
    const existMap = await prisma.brandTemplate.findFirst({ where: { brandId: BRAND_ID, kind: 'compliance_replace_map' } });
    if (existMap) {
      if (!DRY_RUN) {
        await prisma.brandTemplate.update({ where: { id: existMap.id }, data: { content: REPLACE_MAP, remark: '特斯拉KOS审核注意事项·敏感词替换速查(xlsx四)全量导入 2026-12-15' } });
      }
      console.log(`替换表: 更新 #${existMap.id} (pairs=${REPLACE_MAP.pairs.length}, regexes=${REPLACE_MAP.regexes.length}, deletes=${REPLACE_MAP.deletes.length})`);
    } else {
      if (!DRY_RUN) {
        await prisma.brandTemplate.create({ data: { brandId: BRAND_ID, kind: 'compliance_replace_map', name: '特斯拉敏感词替换表（审核注意事项2026版）', summary: '生成后标题+正文确定性替换；话题标签豁免', content: REPLACE_MAP, status: 1, remark: '导入 2026-12-15' } });
      }
      console.log(`替换表: 新建 (pairs=${REPLACE_MAP.pairs.length}, regexes=${REPLACE_MAP.regexes.length}, deletes=${REPLACE_MAP.deletes.length})`);
    }

    // 自检：抽典型文案验证匹配
    const samples = [
      ['这台车搭载FSD，自动驾驶体验拉满', true],
      ['最近到店看车的人特别多', false],
      ['12月抄底提车，Model 3底价优惠政策盘点', true],
    ];
    const all = await prisma.knowledgeRule.findMany({ where: { brandId: BRAND_ID, category: 'compliance', enabled: true } });
    for (const [text, expectHit] of samples) {
      const hits = [];
      for (const rule of all) {
        const words = rule.pattern.split(/[,，\n]/).map((w) => w.trim()).filter(Boolean);
        if (words.some((w) => text.includes(w))) hits.push(rule.name);
      }
      const ok = Boolean(hits.length) === expectHit;
      console.log(`自检 ${ok ? 'PASS' : 'FAIL'}: "${text.slice(0, 18)}" -> ${hits.join('/') || '无命中'}`);
    }

    // 机械替换自检（与 ai.service applyReplaceMap 同算法：pairs→regexes→deletes）
    const replaceText = (t) => {
      let out = t;
      for (const [from, to] of REPLACE_MAP.pairs) out = out.split(from).join(to);
      for (const [p, to] of REPLACE_MAP.regexes) out = out.replace(new RegExp(p, 'g'), to);
      for (const w of REPLACE_MAP.deletes) out = out.split(w).join('');
      return out;
    };
    for (const t of [
      '年底还在蹲Model 3底价的宝子，国家补贴和优惠能叠加，最划算',
      '第一次买电车被拒绝了也别慌，关注我带你避坑',
    ]) {
      console.log(`替换自检: ${JSON.stringify(t)} => ${JSON.stringify(replaceText(t))}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

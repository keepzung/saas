// AI 文章生成服务：GLM API 优先（LLM_API_KEY），未配置 key 时回退模板拼装（source=template）
// 2026-11-17 建设项：品牌模板注入 + 四类笔记×双风格×图文/短视频 prompt 矩阵 + AI 预审评分（有效率≥70%三道闸门之二）
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface GenerateResult {
  titles: string[];
  content: string;
  tags: string[];
  source: 'llm' | 'template';
  /** 短视频口播脚本（form=video_script 时返回），落 XhsHistory.scriptJson */
  script?: VideoScript | null;
}

export interface VideoScript {
  hook: string;
  shots: { visual: string; voiceover: string }[];
  cta: string;
}

export interface PreReviewResult {
  score: number; // 0-100 总分
  verdict: 'pass' | 'rewrite' | 'reject';
  dims: {
    brandFit: number; // 品牌调性符合度
    sellingAccuracy: number; // 卖点准确性
    compliance: number; // 合规性
    originality: number; // 原创度
    platformFit: number; // 平台适配度
  };
  issues: string[];
  suggestion?: string;
  ruleHits: { ruleId: number; name: string; action: string; matched: string; replyHint?: string }[];
}

export interface StrategyDraftResult {
  name: string;
  description: string;
  prompt: string;
  mode: 'precise' | 'open';
  format_text: string;
  required_tags: string[];
  forbidden: string;
  tone: string[];
  visual: { mode: string; count: number; set_id: number | null; slots: { tagId?: number; position?: string }[] };
  bound_product_ids: number[];
  persona: string[];
  selling_points: string[];
  audience: string[];
  content_directions: { name: string; description: string }[];
}

export const NOTE_KINDS: Record<string, { label: string; guidance: string }> = {
  seeding: { label: '种草笔记', guidance: '围绕车型卖点种草，激发购买兴趣；讲清「为什么值得买」，用体验感与对比强化种草效果。' },
  scene: { label: '场景笔记', guidance: '从真实用车场景切入（家庭出行/日常通勤/节假日自驾/周末近郊），让读者代入「这就是我的生活」，自然带出车型价值。' },
  life: { label: '生活笔记', guidance: '门店真实日常（交车仪式/店长日常/员工故事/车主活动），塑造真人销售人设，弱化推销感，重在真实与温度。' },
  policy: { label: '政策钩子笔记', guidance: '以购车政策/金融方案/限时权益/节点促销为钩子，制造紧迫感促进行动，但必须合规表述，不夸大不虚假承诺。' },
};

const STYLE_GUIDANCE: Record<string, string> = {
  brand: '品牌模版风格：结构完整、卖点准确、表述规范专业，可适度活泼但信息密度优先。',
  kos: 'KOS 真人风格：门店销售第一人称口语化叙事，融入门店真实细节与个人表达习惯，像朋友圈/真实分享，不要官方腔。',
};

// 仿写防同质化：每篇随机抽取的变化项池（范文池小或范文彼此相似时，仍保证批量稿各有面貌）
const OPENING_VARIANTS = [
  '痛点提问式开头（抛出目标人群最纠结的问题）',
  '真实场景代入式开头（一个具体生活画面切入）',
  '客户对话引入式开头（最近被问到的一个真实问题）',
  '结论先行式开头（先给判断，再展开理由）',
  '盘点清单式开头（今天一次讲清 N 个点）',
];
const ENDING_VARIANTS = [
  '提问互动式结尾（留一个问题引导评论）',
  '权益钩子式结尾（点出当前可拿的权益引导私信）',
  '到店邀请式结尾（给出行动指引）',
  '避坑提醒式结尾（提醒一个容易踩的坑收束）',
];
const RHYTHM_VARIANTS = [
  '短句条目为主，详略分明',
  '段落叙述为主，少用列表',
  '自问自答体（Q&A 推进）',
  '对比式展开（新旧/方案/前后对比）',
];

const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

// 敏感词机械替换表（BrandTemplate kind=compliance_replace_map，按工作区配置）：
// hints=注入生成系统提示词的人读版本；pairs/regexes/deletes=成稿后的确定性替换（单篇/批量统一生效）
export interface ComplianceReplaceMap {
  hints?: string[];
  pairs?: [string, string][];
  regexes?: [string, string][];
  deletes?: string[];
}

const asArr = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
};

// 价格口径模板（BrandTemplate kind=price_formula，按工作区配置）：
// 算价/补贴数字幻觉的根治手段——车型公式与固定补贴数逐字注入生成提示词（最高优先级），
// 地区补贴带生效窗口按服务器当日动态判活：生效中→注入叠加公式，已到期→禁止提及。
// wrongPairs=历史写错过的数字（如「1.8w国补」），注入禁写清单，成稿命中再定向重写+机械替换兜底。
export interface PriceCaliberConfig {
  intro?: string;
  fixedNumbers?: string[];
  models?: { name?: string; msrp?: string; calc?: string; extra?: string }[];
  regions?: { name?: string; amount?: string; startDate?: string; endDate?: string; examples?: string[] | string }[];
  tips?: string;
  wrongPairs?: { from?: string; to?: string }[];
}

export interface PricePair {
  from: string;
  to: string;
}

// 乱码护栏：模型偶发输出乱字符（替换符/私用区/生僻扩展区汉字/控制符/经典乱码串/同字6连），命中即视为本次生成失败走回退
const GARBLED_RE =
  /[\uE000-\uF8FF\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]|[\u{20000}-\u{2FFFF}]|锟斤拷|烫烫烫|([\u4e00-\u9fff])\1{5,}/u;

// 身份自述开场检测：拦截正文前 100 字内的「作为××门店小姐姐/销售/写手」「我是××门店的销售/顾问」等套话
const IDENTITY_INTRO_RE =
  /(?:^|[\n。！？!?\s👋🙋‍♀️🙋‍♂️✨🎉])(?:(?:作为|身为)[^，,。！？\n]{0,16}(?:门店|店里|店长|销售|顾问|小姐姐|小哥哥|员工|工作人员|写手|博主|笔者|编导|小编|客服)|我是[^，,。！？\n]{0,14}(?:门店|店长|销售|顾问|小姐姐|小哥哥|员工|写手|博主|编导|小编))/;

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(private prisma: PrismaService) {}

  private enabled(brandId?: number, allowContentOverride = true) {
    return Boolean(this.resolveLlm(brandId, allowContentOverride).apiKey);
  }

  /** OpenAI 兼容网关：智谱/DeepSeek/通义/Kimi 等仅靠环境变量切换 */
  private llmBase() {
    return (process.env.LLM_TEXT_BASE_URL ?? process.env.LLM_BASE_URL ?? 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, '');
  }

  private llmModel() {
    return process.env.LLM_TEXT_MODEL ?? process.env.LLM_MODEL ?? 'glm-4-flash';
  }

  /** 按工作区解析内容生成模型配置：配置 CONTENT_LLM_* 后，仅命中 CONTENT_LLM_BRAND_IDS 的工作区走独立通道（如豆包），其余与视觉/ASR 保持默认 GLM */
  private contentOverrideBrandIds(): number[] | 'all' {
    const raw = (process.env.CONTENT_LLM_BRAND_IDS ?? '').trim();
    if (!raw || raw === '*') return 'all';
    return raw
      .split(/[\s,，]+/)
      .map((x) => Number(x))
      .filter((n) => Number.isInteger(n) && n > 0);
  }

  /** 按工作区解析内容生成模型配置：配置 CONTENT_LLM_* 后，仅命中 CONTENT_LLM_BRAND_IDS 的工作区走独立通道（如豆包），其余与视觉/ASR 保持默认 GLM。
   *  preview=true 时用预审专用通道（PREVIEW_LLM_*，缺省回退 LLM_*）并强制关思考：
   *  预审链路要求高可用+稳定 JSON——历史上智谱直连免费池（glm-4.7-flash）429 限流全天抖动、
   *  思考型模型把 max_tokens 烧在 reasoning 上导致 content 空（"LLM 输出解析失败"主因）、
   *  付费档（glm-4.7）又烧穿账户余额（1113）。12-17 起统一切 SparkHub 网关 glm_5_2（实测5连打
   *  零限流/JSON 全过/关思考生效），一把 key 统一走量不再单独充智谱。 */
  private resolveLlm(brandId?: number, allowContentOverride = false, preview = false) {
    const cKey = (process.env.CONTENT_LLM_API_KEY ?? '').trim();
    const cModel = (process.env.CONTENT_LLM_MODEL ?? '').trim();
    if (allowContentOverride && cKey && cModel) {
      const scope = this.contentOverrideBrandIds();
      const matched = scope === 'all' || (typeof brandId === 'number' && scope.includes(brandId));
      if (matched) {
        return {
          baseUrl: (process.env.CONTENT_LLM_BASE_URL ?? 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, ''),
          apiKey: cKey,
          model: cModel,
          disableThinking: /^(1|true|yes)$/i.test((process.env.CONTENT_LLM_DISABLE_THINKING ?? '').trim()),
        };
      }
    }
    // 预审专用通道：PREVIEW_LLM_BASE_URL/KEY/MODEL 独立于生成主链（12-17 起指向 SparkHub glm_5_2）
    if (preview) {
      const pKey = (process.env.PREVIEW_LLM_API_KEY ?? '').trim();
      const pModel = (process.env.PREVIEW_LLM_MODEL ?? '').trim();
      if (pKey && pModel) {
        return {
          baseUrl: (process.env.PREVIEW_LLM_BASE_URL ?? this.llmBase()).replace(/\/+$/, ''),
          apiKey: pKey,
          model: pModel,
          disableThinking: true, // 预审是 JSON 评分任务：思考既烧 max_tokens 又拖延迟，一律关闭
        };
      }
    }
    return {
      baseUrl: this.llmBase(),
      apiKey: (process.env.LLM_TEXT_API_KEY ?? process.env.LLM_API_KEY ?? '').trim(),
      model: preview
        ? (process.env.PREVIEW_LLM_MODEL ?? '').trim() || this.llmModel()
        : this.llmModel(),
      // 关思考：预审是 JSON 评分任务（preview 恒关）；生成主链在 12-17 切 SparkHub glm_5_2 后
      // 同为思考型模型——思考烧 max_tokens 致 content 空（"LLM 输出解析失败"主因）+拖慢出稿，
      // 笔记写作不需要显式思考链，一并关闭；未配 LLM_TEXT_* 时对老通道保持原行为（false）
      disableThinking: preview || Boolean((process.env.LLM_TEXT_API_KEY ?? '').trim()),
    };
  }

  async health() {
    const cKey = (process.env.CONTENT_LLM_API_KEY ?? '').trim();
    const cModel = (process.env.CONTENT_LLM_MODEL ?? '').trim();
    const previewModel = (process.env.PREVIEW_LLM_MODEL ?? '').trim();
    const previewKey = (process.env.PREVIEW_LLM_API_KEY ?? '').trim();
    return {
      llm: this.enabled(),
      model: this.llmModel(),
      base_url: this.llmBase(),
      preview: previewKey && previewModel // 预审专用通道（12-17 起=SparkHub glm_5_2）
        ? {
            model: previewModel,
            base_url: (process.env.PREVIEW_LLM_BASE_URL ?? this.llmBase()).replace(/\/+$/, ''),
            dedicated: true,
          }
        : { model: previewModel || null, base_url: null, dedicated: false }, // 未配 KEY 时 PREVIEW_LLM_MODEL 仍沿用主链通道（关思考）
      content_override: {
        enabled: Boolean(cKey && cModel),
        model: cModel || null,
        base_url: cKey && cModel ? (process.env.CONTENT_LLM_BASE_URL ?? 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '') : null,
        brand_ids: this.contentOverrideBrandIds(),
        disable_thinking: /^(1|true|yes)$/i.test((process.env.CONTENT_LLM_DISABLE_THINKING ?? '').trim()),
      },
    };
  }

  /** 通用 chatJson：LLM 输出严格 JSON 并解析（预审/评分等共用） */
  /** 从 LLM 输出中提取 JSON 对象：剥代码栅栏 → 整体解析 → 反引号修复 → 再解析 */
  private tryParseLoose(text: string): Record<string, unknown> | null {
    const candidates: string[] = [];
    let t = String(text ?? '').trim();
    const fence = t.match(/```(?:json)?([\s\S]*?)```/);
    if (fence) candidates.push(fence[1].trim(), fence[1].trim().replace(/`/g, '"'));
    candidates.push(t.replace(/```/g, ''));
    const m = t.match(/\{[\s\S]*\}/);
    if (m) candidates.push(m[0], m[0].replace(/`/g, '"'));
    for (const c of candidates) {
      try {
        const v = JSON.parse(c);
        if (v && typeof v === 'object') return v as Record<string, unknown>;
      } catch {}
    }
    return null;
  }

  async chatJson<T>(
    system: string,
    user: string,
    temperature = 0.3,
    maxTokens?: number,
    opts?: { brandId?: number; useContentOverride?: boolean; preview?: boolean },
  ): Promise<T> {
    const cfg = this.resolveLlm(opts?.brandId, Boolean(opts?.useContentOverride), Boolean(opts?.preview));
    // 单枪 45s 超时 + 429/超时退避重试（glm-4.7-flash 限流日实测：立即重撞只会继续 429）
    const call = async (strict: boolean): Promise<string> => {
      const fetchOnce = () =>
        fetch(`${cfg.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          body: JSON.stringify({
            model: cfg.model,
            messages: [
              { role: 'system', content: strict ? system + ' 再次强调：只输出一个合法 JSON 对象，所有字符串值使用双引号，不得使用反引号/模板字符串/Markdown 代码块。' : system },
              { role: 'user', content: user },
            ],
            temperature,
            ...(maxTokens ? { max_tokens: maxTokens } : {}),
            ...(cfg.disableThinking ? { thinking: { type: 'disabled' } } : {}),
          }),
          signal: AbortSignal.timeout(45_000),
        });
      const res = await fetchOnce().catch(async (e) => {
        const msg = String((e as Error)?.message ?? e);
        if (!/http 429|1305|访问量过大|TimeoutError|aborted/i.test(msg)) throw e;
        this.logger.warn(`chatJson 限流/超时，退避 5s 重试一次: ${msg.slice(0, 120)}`);
        await new Promise((ok) => setTimeout(ok, 5000));
        return fetchOnce();
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`LLM(${cfg.model}) http ${res.status} ${detail.slice(0, 200)}`);
      }
      const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return j.choices?.[0]?.message?.content ?? '';
    };
    let text = await call(false);
    let parsed = this.tryParseLoose(text);
    if (!parsed) {
      text = await call(true);
      parsed = this.tryParseLoose(text);
    }
    if (!parsed) throw new Error('LLM 输出解析失败');
    return parsed as T;
  }

  /** 品牌模板注入材料：话术规范(全局) + 车型模板(按产品优先回退全局) + 合规模板 + 敏感词机械替换表 + 价格口径 */
  private async loadTemplates(brandId: number, productId?: number) {
    const rows = await this.prisma.brandTemplate.findMany({
      where: { brandId, status: 1, kind: { in: ['script_spec', 'vehicle_template', 'compliance_template', 'compliance_replace_map', 'price_formula'] } },
      orderBy: { id: 'asc' },
    });
    const spec = rows.find((r) => r.kind === 'script_spec') ?? null;
    const vehicle =
      rows.find((r) => r.kind === 'vehicle_template' && r.productId === productId) ??
      rows.find((r) => r.kind === 'vehicle_template' && r.productId == null) ??
      null;
    const complianceTpl = rows.find((r) => r.kind === 'compliance_template') ?? null;
    const replaceMapRow = rows.find((r) => r.kind === 'compliance_replace_map') ?? null;
    // 价格口径为品牌级配置（车型公式是行级字段），优先取未绑产品的行
    const priceFormula =
      rows.find((r) => r.kind === 'price_formula' && r.productId == null) ??
      rows.find((r) => r.kind === 'price_formula') ??
      null;
    return { spec, vehicle, complianceTpl, replaceMapRow, priceFormula };
  }

  /** 补贴有效期按北京时间判活（服务器时区不定，Kox 日桶的 UTC 字面坑不在生成链重演） */
  private todayShanghai(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  }

  /** 价格口径 → 生成提示词块（含到期地区禁写行）+ 错误写法对 + 范围守卫用的生效地区表。
   *  无配置/空配置返回 null（不注入）；车型行按当前产品名过滤——
   *  Model Y 笔记套 Model 3 价格正是历史幻觉主因，只喂本车型的公式 */
  private buildPriceBlock(
    content: unknown,
    productNames: string[],
  ): { block: string; wrongPairs: PricePair[]; scopeRegions: string[] } | null {
    const c = (content ?? null) as PriceCaliberConfig | null;
    if (!c || typeof c !== 'object') return null;
    const models = (c.models ?? [])
      .map((m) => ({
        name: String(m?.name ?? '').trim(),
        msrp: String(m?.msrp ?? '').trim(),
        calc: String(m?.calc ?? '').trim(),
        extra: String(m?.extra ?? '').trim(),
      }))
      .filter((m) => m.name || m.calc);
    const fixed = (c.fixedNumbers ?? []).map((x) => String(x).trim()).filter(Boolean);
    const examplesOf = (r: { examples?: string[] | string }) =>
      Array.isArray(r.examples)
        ? r.examples.map((x) => String(x).trim()).filter(Boolean)
        : String(r.examples ?? '')
            .split(/\n+/)
            .map((x) => x.trim())
            .filter(Boolean);
    const today = this.todayShanghai();
    const regions = (c.regions ?? [])
      .map((r) => {
        const start = String(r?.startDate ?? '').trim();
        const end = String(r?.endDate ?? '').trim();
        const state: 'active' | 'expired' | 'future' = end && today > end ? 'expired' : start && today < start ? 'future' : 'active';
        return { name: String(r?.name ?? '').trim(), amount: String(r?.amount ?? '').trim(), start, end, state, examples: examplesOf(r) };
      })
      .filter((r) => r.name && (r.amount || r.examples.length));
    const wrongPairs = (c.wrongPairs ?? [])
      .map((p) => ({ from: String(p?.from ?? '').trim(), to: String(p?.to ?? '').trim() }))
      .filter((p) => p.from && p.to);
    if (!models.length && !fixed.length && !regions.length && !wrongPairs.length) return null;

    const norm = (s: string) => String(s).toLowerCase().replace(/\s+/g, '');
    // 多选产品：任一产品名命中的车型行都注入（对比笔记两车公式都要有）
    const nameN = productNames.map(norm).filter(Boolean);
    const matched = nameN.length
      ? models.filter((m) => {
          const n = norm(m.name);
          return n && nameN.some((pn) => n.includes(pn) || pn.includes(n));
        })
      : [];
    const modelRows = matched.length ? models : models;

    const lines: string[] = [
      '【价格口径（最高优先级）：本篇凡涉及价格、算价、优惠、补贴（国补/置换补/地补/尾款/残值/复购减免/车漆补/新购补等）的数字，以下口径是唯一权威来源，必须逐字采用，严禁自编、估算或使用口径以外的任何数字；与算价无关的笔记不要主动展开价格】',
    ];
    if (c.intro && String(c.intro).trim()) lines.push(String(c.intro).trim());
    if (modelRows.length) {
      lines.push('车型算价公式：');
      for (const m of modelRows) {
        const head = `- ${m.name}${m.msrp ? `（起售价 ${m.msrp}）` : ''}：${m.calc}`;
        lines.push(m.extra ? `${head}；${m.extra}` : head);
      }
    }
    if (fixed.length) {
      lines.push('固定补贴数字（提到相应补贴必须用此数字）：');
      for (const f of fixed) lines.push(`- ${f}`);
    }
    const active = regions.filter((r) => r.state === 'active');
    if (active.length) {
      lines.push(`当前可叠加的地区补贴（截至今天 ${today} 仍在有效期内，算该地区价必须按下式叠加；未列出的地区不要编造地补数字，可提示以当地政策为准）：`);
      for (const r of active) {
        lines.push(`- ${r.name}地补：${r.amount}${r.start || r.end ? `（${r.start || '…'} 至 ${r.end || '…'}）` : ''}`);
        for (const ex of r.examples) lines.push(`  叠加示例：${ex}`);
      }
    }
    const expired = regions.filter((r) => r.state === 'expired');
    const future = regions.filter((r) => r.state === 'future');
    if (expired.length)
      lines.push(
        `【绝对禁止】以下地区补贴已到期，严禁在标题/正文中提及、计算或暗示仍可享受：${expired
          .map((r) => `${r.name}地补（${r.end} 已结束）`)
          .join('、')}。`,
      );
    if (future.length)
      lines.push(`以下地区补贴尚未开始，暂不要提及或计算：${future.map((r) => `${r.name}地补（${r.start} 起）`).join('、')}。`);
    // 范围规则（12-21 用户需求）：标题决定本篇口径范围——地区笔记写地区政策，其他城市只写全国公式；
    // 三个候选标题与正文必须同一范围（单篇任选标题/批量轮换标题取哪个都一致）
    if (active.length) {
      const names = active.map((r) => r.name).join('、');
      lines.push(
        `范围规则（标题决定本篇口径范围）：标题聚焦${names}时，正文可叠该地区地补，不要写其他城市的具体补贴数字；标题聚焦其他城市或不提城市时，正文只写全国公式，严禁提及或计算${names}的地补，也不要编造任何城市的地补数字（可提示以当地政策为准）；三个候选标题与正文必须聚焦同一城市范围。`,
      );
    }
    if (c.tips && String(c.tips).trim()) lines.push(String(c.tips).trim());
    if (wrongPairs.length)
      lines.push(`严禁出现以下错误写法（历史笔记写错过）：${wrongPairs.map((p) => `「${p.from}」应为「${p.to}」`).join('；')}。`);
    return { block: lines.join('\n'), wrongPairs, scopeRegions: active.map((r) => r.name) };
  }

  /** 范围守卫·检：标题范围 vs 正文范围（用户规则：标题决定口径范围）。
   *  只认「地区名 + 补贴语境」同句共现，"从苏州开到上海"这类场景句不误伤。
   *  A=候选标题范围混合（换选任一标题都可能口径不符）；B=所有标题都不含地区但正文超范围 */
  priceScopeCheck(
    titles: string[],
    content: string,
    scopeRegions: string[],
  ): { type: 'A' | 'B'; hitRegions: string[] } | null {
    if (!scopeRegions.length) return null;
    const ctx = /补贴|地补|叠加|优惠|政策|减免|立减|3k|3000/i;
    const segs = String(content ?? '').split(/(?<=[。！？!?~\n])/);
    const hitRegions = scopeRegions.filter((r) => segs.some((seg) => seg.includes(r) && ctx.test(seg)));
    if (!hitRegions.length) return null;
    const scoped = titles.map((t) => scopeRegions.some((r) => String(t).includes(r)));
    if (scoped.every(Boolean)) return null;
    return { type: scoped.some(Boolean) ? 'A' : 'B', hitRegions };
  }

  /** 范围守卫·删：重写仍不达标时的机械兜底——删除「地区+补贴语境」句子与带地区名的话题标签 */
  priceScopeStrip(
    result: { titles: string[]; content: string; tags: string[] },
    hitRegions: string[],
  ): { titles: string[]; content: string; tags: string[] } {
    const ctx = /补贴|地补|叠加|优惠|政策|减免|立减|3k|3000/i;
    const content = String(result.content ?? '')
      .split(/(?<=[。！？!?~\n])/)
      .filter((seg) => !(hitRegions.some((r) => seg.includes(r)) && ctx.test(seg)))
      .join('');
    const tags = (result.tags ?? []).filter((t) => !hitRegions.some((r) => String(t).includes(r)));
    return { titles: result.titles, content, tags };
  }

  /** KOS 填空 → AI 生成写作策略草稿（轻量 chatJson，不扣算力；仅草稿，KOS 可继续调整） */
  async generateStrategyDraft(input: {
    brandId: number;
    productId?: number | null;
    angle?: string;
    viewpoint?: string;
    keyPoints?: string;
  }): Promise<StrategyDraftResult> {
    const hasAngle = Boolean(input.angle?.trim());
    const hasView = Boolean(input.viewpoint?.trim());
    const hasKeys = Boolean(input.keyPoints?.trim());
    if (!input.productId && !hasAngle && !hasView && !hasKeys) {
      throw new BadRequestException('请选择产品，或至少填写一个空（角度/观点/要点）');
    }
    let product: { name: string; displayName: string | null; description: string | null; knowledge: string | null; salesPolicy: string | null; faq: string | null } | null = null;
    if (input.productId) {
      const found = await this.prisma.product.findUnique({ where: { id: input.productId } });
      if (found) product = found;
    }
    const knowledge = [product?.knowledge, product?.salesPolicy, product?.faq]
      .filter(Boolean)
      .join('\n')
      .slice(0, 1200);
    // 价格口径同样约束策略起草：卖点里写了错价（如「国补1.8w」）会随策略灌进每一篇笔记，源头就得拦
    const templates = await this.loadTemplates(input.brandId, input.productId ?? undefined);
    const priceBlock = this.buildPriceBlock(
      templates.priceFormula?.content,
      [product?.displayName ?? product?.name ?? ''],
    )?.block;
    const system = [
      '你是小红书 KOS（品牌门店员工）的内容策略专家。',
      'KOS 给你：产品信息、写作角度、想表达的观点、必须覆盖的重要要点。',
      '请产出一份可直接使用的写作策略，输出严格 JSON：',
      '{"name":"人设化策略名(12字内)","description":"一句话概括面向什么客户讲什么重点","mode":"precise或open","prompt":"带【产品卖点】【人设】【目标受众】等占位符的写作要求提示词模板(分段:开头钩子/正文要点/结尾引导,300-500字)","formatText":"格式框定:字数/结构/标题要求","requiredTags":["#必带话题1","#品牌标签"],"forbidden":"绝对不要出现的内容(每行一条,用换行分隔)","tone":["语气1","语气2"],"persona":["人设1"],"selling_points":["卖点1","..."],"audience":["目标受众1"],"content_directions":[{"name":"内容方向名","description":"方向说明"}]}',
      'prompt 的写法：写成一段带【产品卖点】【人设】【目标受众】【产品知识】等占位符的写作要求(分段：开头钩子/正文要点/结尾引导)，占位符保持原样不要替换；mode 按策略定位选：品牌官号/专业账号=precise，素人/KOC/矩阵号=open；',
      hasKeys
        ? '要求：persona 1-2 条；selling_points 3-5 条且必须自然覆盖用户给的重要要点；audience 1-2 条；content_directions 1-3 个；'
        : '要求：persona 1-2 条；selling_points 3-5 条（从产品资料中提炼核心卖点与差异优势）；audience 1-2 条；content_directions 1-3 个；',
      hasAngle || hasView
        ? '语言口语化、符合门店员工真人表达，贴合产品信息与给定的写作角度/观点；只输出 JSON，不要其他文字。'
        : '语言口语化、符合门店员工真人表达，贴合产品信息，角度与观点由你从产品资料中提炼最合适的；只输出 JSON，不要其他文字。',
    ].join('\n');
    const user = [
      product ? `【产品】${product.displayName ?? product.name}` : '【产品】未指定',
      knowledge ? `【产品资料】${knowledge}` : '',
      priceBlock ?? '',
      hasAngle ? `【写作角度】${input.angle}` : '',
      hasView ? `【想表达的观点】${input.viewpoint}` : '',
      hasKeys ? `【必须覆盖的重要要点】${input.keyPoints}` : '',
    ]
      .filter(Boolean)
      .join('\n' + '\n');
    const draft = await this.chatJson<Record<string, unknown>>(system, user, 0.5, undefined, {
      brandId: input.brandId,
      useContentOverride: true,
    });
    const dirs = Array.isArray(draft.content_directions)
      ? (draft.content_directions as Record<string, unknown>[])
          .map((d) => ({ name: String(d?.name ?? '').trim(), description: String(d?.description ?? '').trim() }))
          .filter((d) => d.name)
          .slice(0, 3)
      : [];
    const rawVisual = (draft.visual ?? {}) as Record<string, unknown>;
    const vCount = Number(rawVisual.count ?? 4);
    const bound = Array.isArray(draft.bound_product_ids)
      ? (draft.bound_product_ids as unknown[]).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
      : input.productId
        ? [input.productId]
        : [];
    const reqTags = asArr(draft.required_tags).slice(0, 8).map((t) => (t.startsWith('#') ? t : '#' + t));
    return {
      name: String(draft.name ?? '').trim().slice(0, 30) || 'AI 生成的写作策略',
      description: String(draft.description ?? '').trim(),
      prompt: String(draft.prompt ?? '').trim(),
      mode: draft.mode === 'precise' ? 'precise' : 'open',
      format_text: String(draft.formatText ?? '').trim(),
      required_tags: reqTags,
      forbidden: String(draft.forbidden ?? '').trim(),
      tone: asArr(draft.tone).slice(0, 4),
      visual: {
        mode: rawVisual.mode === 'precise' ? 'precise' : 'random',
        count: Number.isInteger(vCount) && vCount >= 1 && vCount <= 9 ? vCount : 4,
        set_id: rawVisual.setId ? Number(rawVisual.setId) : null,
        slots: Array.isArray(rawVisual.slots)
          ? (rawVisual.slots as { tagId?: number; position?: string }[]).slice(0, 9) : [],
        },
      bound_product_ids: bound,
      persona: asArr(draft.persona).slice(0, 3),
      selling_points: asArr(draft.selling_points).slice(0, 8),
      audience: asArr(draft.audience).slice(0, 3),
      content_directions: dirs,
    };
  }

  /** 多产品知识合并：按空行分段，多个产品完全相同的段（如共享的口径/政策块）只保留一份放最前；
   *  各产品独有段按选择顺序拼接、每产品限量 1200（与单产品口径一致），总量兜底 3600——
   *  避免「两份 870 字口径块各吃掉 1200 字窗口」把真正的参数段挤出生成上下文 */
  private mergeMultiKnowledge(items: string[]): string {
    const chunkLists = items
      .map((s) => String(s ?? '').split(/\n{2,}/).map((c) => c.trim()).filter(Boolean))
      .filter((list) => list.length);
    const norm = (c: string) => c.replace(/\s+/g, '');
    const freq = new Map<string, number>();
    for (const list of chunkLists) for (const c of list) freq.set(norm(c), (freq.get(norm(c)) ?? 0) + 1);
    const out: string[] = [];
    const emitted = new Set<string>();
    const pushUnique = (c: string) => {
      const k = norm(c);
      if (emitted.has(k)) return;
      emitted.add(k);
      out.push(c);
    };
    for (const list of chunkLists) for (const c of list) if ((freq.get(norm(c)) ?? 0) >= 2) pushUnique(c);
    for (const list of chunkLists) {
      const uniq = list.filter((c) => (freq.get(norm(c)) ?? 0) < 2);
      const part = uniq.join('\n\n');
      if (part) out.push(part.slice(0, 1200));
    }
    return out.join('\n\n').slice(0, 3600);
  }

  async generateArticle(input: {
    brandId: number;
    productId?: number;
    /** 多选产品（对比/关联笔记）：全量产品 id，第一个为主角 */
    productIds?: number[];
    strategyId?: number | null;
    extra?: string;
    directionName?: string | null;
    wordCount?: string | null;
    noteKind?: string | null;
    style?: string | null;
    form?: string | null;
    personaId?: number | null;
    hookIds?: number[] | null;
  }): Promise<GenerateResult> {
    // 多选产品解析：productIds 优先，兼容旧 productId 单值；按请求顺序去重，第一个为主产品
    const requestedIds = [...new Set(
      (input.productIds?.length ? input.productIds : input.productId ? [input.productId] : [])
        .map((x) => Number(x))
        .filter((x) => Number.isInteger(x) && x > 0),
    )];
    const foundRows = requestedIds.length
      ? await this.prisma.product.findMany({ where: { id: { in: requestedIds } } })
      : [];
    const products = requestedIds
      .map((id) => foundRows.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => !!p);
    let product = products[0] ?? null;
    if (!product) {
      const fb = await this.prisma.product.findFirst({
        where: { brandId: input.brandId, configType: 'product' },
        orderBy: { id: 'asc' },
      });
      if (!fb) throw new Error('该工作区尚无产品，请先在资料库配置产品树');
      product = fb;
      products.push(fb);
    }
    // 策略归属校验：单篇链与批量链同款防越权（跨品牌传错策略会把别家的提示词/人群/tag 串进本品牌笔记）
    const strategy = input.strategyId
      ? await this.prisma.writingStrategy.findFirst({
          where: { id: input.strategyId, brandId: input.brandId },
        })
      : null;
    const templates = await this.loadTemplates(input.brandId, product.id);
    const productNames = products.map((p) => p.displayName ?? p.name ?? '产品');
    const productName = products.length > 1 ? productNames.join('、') : productNames[0];
    const knowledge =
      products.length > 1
        ? this.mergeMultiKnowledge(products.map((p) => [p.knowledge, p.salesPolicy, p.faq].filter(Boolean).join('\n')))
        : [product?.knowledge, product?.salesPolicy, product?.faq]
            .filter(Boolean)
            .join('\n')
            .slice(0, 1200);
    const persona = asArr(strategy?.persona as unknown);
    const sellingPoints = asArr(strategy?.sellingPoints as unknown);
    const audience = asArr(strategy?.audience as unknown);
    const directions = (strategy?.contentDirections as unknown) as
      | { name: string; description?: string }[]
      | null;
    const directionName = input.directionName ?? directions?.[0]?.name ?? '';
    const noteKind = input.noteKind && NOTE_KINDS[input.noteKind] ? input.noteKind : null;
    const style = input.style === 'brand' ? 'brand' : input.style === 'kos' ? 'kos' : null;
    const form = input.form === 'video_script' ? 'video_script' : 'image_text';
    // 策略框定：提示词模板(变量占位符替换) + 格式/必带标签/禁写/语气
    const sPromptTpl = String((strategy?.prompt as string) ?? '').trim();
    const sMode = String((strategy as { mode?: string } | null)?.mode ?? 'open');
    const sFormatText = String((strategy as { formatText?: string } | null)?.formatText ?? '').trim();
    // 仿写范文：只模仿结构/语气/节奏，注入时限量防撑爆 token（最多3篇、每篇900字）
    // 防同质化：不固定取前3篇——每次生成从范文池（最多10篇）随机抽3篇并打乱顺序，让不同批次参考不同范文组合
    const sSamplePool = (Array.isArray((strategy as { sampleNotes?: unknown } | null)?.sampleNotes)
      ? ((strategy as { sampleNotes?: unknown }).sampleNotes as { title?: unknown; content?: unknown }[])
      : []
    )
      .map((n) => ({
        title: String(n?.title ?? '').trim(),
        content: String(n?.content ?? '').trim(),
      }))
      .filter((n) => n.content);
    const sSampleNotes = this.shuffleTake(sSamplePool, 3).map((n) => ({
      title: n.title,
      content: n.content.slice(0, 900),
    }));
    const sRequiredTags = asArr(strategy?.requiredTags as unknown);
    // 策略规划表两列 → 生成笔记文末话题标签：笔记选题（单值）+ 细分人群（audience 数组）
    const sTopic = String((strategy as { topic?: string } | null)?.topic ?? '').trim();
    const sForbidden = String((strategy as { forbiddenText?: string } | null)?.forbiddenText ?? '').trim();
    const sTone = asArr(strategy?.tone as unknown);
    // 人设/钩子资源池：写作时由用户从池里选人设、勾钩子填入占位符（操作文档 2.2.2）
    const poolPersona = input.personaId
      ? await this.prisma.writingPersona.findFirst({ where: { id: input.personaId, brandId: input.brandId } })
      : null;
    const poolHooks = input.hookIds?.length
      ? await this.prisma.writingHook.findMany({
          where: { id: { in: input.hookIds }, brandId: input.brandId, enabled: true },
          orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        })
      : [];
    const personaStr = persona.join('；');
    const spStr = sellingPoints.join('；');
    const auStr = audience.join('、');
    const personaText = (poolPersona?.content ?? '').trim() || personaStr || (strategy?.name ?? '');
    const hooksText = poolHooks.map((h) => (h.text ?? '').trim()).filter(Boolean).join('\n');
    const replaceVars = (tpl: string) => {
      const map: Record<string, string> = {
        产品名称: productName,
        产品名: productName,
        产品卖点: spStr || '（卖点见下）',
        卖点: spStr || '（卖点见下）',
        产品知识: knowledge,
        产品资料: knowledge,
        人设: personaText,
        写作人设: personaText,
        目标受众: auStr,
        产品受众: auStr,
        钩子: hooksText,
        内容钩子: hooksText,
        开头钩子: poolHooks[0]?.text?.trim() ?? hooksText,
        结尾钩子: poolHooks[poolHooks.length - 1]?.text?.trim() ?? hooksText,
      };
      // 【写作风格】按文档不替换：插入后作为提示词的一部分原样保留
      return tpl.replace(/【([^】]{1,14})】/g, (mm: string, key: string) => {
        const k = key.trim();
        for (const kk of Object.keys(map)) {
          if (k === kk) return map[kk];
          if (k.includes(kk) || kk.includes(k)) return map[kk];
        }
        return mm;
      });
    };
    const strategyPromptFilled = sPromptTpl ? replaceVars(sPromptTpl) : '';
    const effectivePersona = poolPersona
      ? [(poolPersona.content ?? '').trim() || poolPersona.name]
      : persona;

    if (this.enabled(input.brandId)) {
      // 最多两次：乱码护栏命中 / 429 限流 / 偶发解析失败时先重试 LLM，仍失败才回退模板
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const r = await this.callLlm({
            brandId: input.brandId,
            productName,
            productNames: productNames.length > 1 ? productNames : undefined,
            knowledge,
            strategyName: strategy?.name,
            persona: effectivePersona,
            sellingPoints,
            audience,
            directionName,
            directionDescription: input.directionName
              ? directions?.find((d) => d.name === input.directionName)?.description
              : undefined,
            wordCount: input.wordCount ?? undefined,
            extra: input.extra,
            noteKind,
            style,
            form,
            templates,
            strategyPrompt: strategyPromptFilled,
            strategyMode: sMode,
            formatText: sFormatText,
            sampleNotes: sSampleNotes,
            requiredTags: sRequiredTags,
            forbidden: sForbidden,
            tone: sTone,
          });
          // 敏感词机械替换：标题+正文（话题标签豁免），在预审前执行，质检扫描看到的已是合规稿；
          // 之后追加策略选题/人群 tag（追加在替换后，不会被合规映射误伤）
          return this.appendStrategyTags(this.sanitizeResult(r, templates.replaceMapRow), sTopic, audience);
        } catch (e) {
          this.logger.warn(`LLM 生成失败(第${attempt}次): ${e?.message ?? e}`);
        }
      }
      this.logger.warn('LLM 连续失败，回退模板生成');
    }
    const fallback = this.templateCompose({
      productName,
      strategyName: strategy?.name,
      persona: effectivePersona,
      sellingPoints,
      audience,
      directionName,
      knowledge,
      extra: input.extra,
    });
    if (form === 'video_script') {
      fallback.script = this.fallbackScript(productName, sellingPoints);
    }
    return this.appendStrategyTags(this.sanitizeResult(fallback, templates.replaceMapRow), sTopic, audience);
  }

  /** 策略规划表「笔记选题/细分人群」两列 → 正文末尾话题标签（确定性追加，不依赖 LLM 自觉）：
   *  - 人群清洗：去 ①②③… 序号前缀（规划表人群列的分行前缀）；tag 内空格去除防断签（XHS 话题无空格惯例）
   *  - 幂等：正文扁平化（去空格）后已含同款 #标签本体则跳过（兼容 LLM 自己带出的带空格变体）；
   *    两列都空则原样返回
   *  - 追加在敏感词替换之后，合规映射不会误伤标签 */
  private appendStrategyTags(
    result: GenerateResult,
    topic: string,
    audience: string[],
  ): GenerateResult {
    const cleanTag = (v: string) =>
      String(v ?? '')
        .replace(/^[①②③④⑤⑥⑦⑧⑨⑩⑪⑫]/, '')
        .replace(/\s+/g, '')
        .trim();
    const flat = result.content.replace(/\s+/g, '');
    const tags = [
      ...(topic ? [`#${cleanTag(topic)}`] : []),
      ...audience.slice(0, 3).map((a) => `#${cleanTag(a)}`),
    ].filter((t, i, arr) => t.length > 1 && arr.indexOf(t) === i && !flat.includes(t));
    if (!tags.length) return result;
    const sep = result.content.endsWith('\n') ? '' : '\n';
    return { ...result, content: `${result.content}${sep}${tags.join(' ')}` };
  }

  // ── 敏感词机械替换：确定性映射（如 底价→D价），比 LLM 重写稳；话题标签豁免 ──
  private replaceMapOf(row: { content: unknown } | null | undefined): ComplianceReplaceMap | null {
    const c = row?.content as ComplianceReplaceMap | null | undefined;
    if (!c || typeof c !== 'object') return null;
    if (!c.pairs?.length && !c.regexes?.length && !c.deletes?.length) return null;
    return c;
  }

  private applyReplaceMap(text: string, map: ComplianceReplaceMap | null): string {
    if (!text || !map) return text ?? '';
    let out = text;
    for (const [from, to] of map.pairs ?? []) {
      if (from) out = out.split(from).join(to ?? '');
    }
    for (const [pattern, to] of map.regexes ?? []) {
      try {
        out = out.replace(new RegExp(pattern, 'g'), to ?? '');
      } catch {
        this.logger.warn(`替换表正则非法已跳过: ${pattern}`);
      }
    }
    for (const w of map.deletes ?? []) {
      if (w) out = out.split(w).join('');
    }
    return out;
  }

  private sanitizeResult(result: GenerateResult, replaceMapRow: { content: unknown } | null | undefined): GenerateResult {
    const map = this.replaceMapOf(replaceMapRow);
    if (!map) return result;
    const t = (s: string) => this.applyReplaceMap(s, map);
    const script = result.script
      ? {
          hook: t(result.script.hook ?? ''),
          cta: t(result.script.cta ?? ''),
          shots: (result.script.shots ?? []).map((s) => ({ visual: t(s.visual ?? ''), voiceover: t(s.voiceover ?? '') })),
        }
      : result.script;
    return { ...result, titles: result.titles.map(t), content: t(result.content), script };
  }

  // ── LLM 调用（按工作区路由豆包/默认智谱）─────────────────────────────
  private async callLlm(ctx: {
    brandId: number;
    productName: string;
    /** 多选产品名列表（≥2 才传）：第一个为主角，其余为对比参照 */
    productNames?: string[];
    knowledge: string;
    strategyName?: string;
    persona: string[];
    sellingPoints: string[];
    audience: string[];
    directionName: string;
    directionDescription?: string;
    wordCount?: string;
    extra?: string;
    noteKind?: string | null;
    style?: string | null;
    form?: string | null;
    strategyPrompt?: string;
    strategyMode?: string;
    formatText?: string;
    sampleNotes?: { title: string; content: string }[];
    requiredTags: string[];
    forbidden?: string;
    tone: string[];
    templates: { spec: { content: unknown } | null; vehicle: { content: unknown } | null; complianceTpl: { content: unknown } | null; replaceMapRow?: { content: unknown } | null; priceFormula?: { content: unknown } | null };
  }): Promise<GenerateResult> {
    const wc = ctx.wordCount ?? '300-600';
    const kindInfo = ctx.noteKind ? NOTE_KINDS[ctx.noteKind] : null;
    const price = this.buildPriceBlock(
      ctx.templates.priceFormula?.content,
      ctx.productNames?.length ? ctx.productNames : [ctx.productName],
    );

    const sys: string[] = [];
    if (ctx.form === 'video_script') {
      sys.push('你是汽车门店短视频编导兼 KOS 销售写手，写抖音/小红书竖屏短视频口播脚本。');
      sys.push(
        '输出严格 JSON：{"titles":["标题1","标题2","标题3"],"content":"完整口播文稿","script":{"hook":"前3秒钩子台词","shots":[{"visual":"画面描述","voiceover":"该镜头口播台词"}],"cta":"结尾引导台词"},"tags":["标签1"]}',
      );
      sys.push(`要求：3-6 个镜头，总时长对应 ${wc} 字口播；hook 必须前 3 秒抓住人；`);
      sys.push('标签 4-6 个，# 后接关键词。');
    } else {
      sys.push('你是小红书 KOS 笔记写手，用门店销售第一人称口语化写作。');
      sys.push('输出严格 JSON：{"titles":["标题1","标题2","标题3"],"content":"正文","tags":["标签1",...]}');
      sys.push(`要求：标题 ≤20 字；正文 ${wc} 字，分段自然，可用 emoji 列卖点，结尾引导私信/到店；`);
      sys.push('标签 4-6 个，# 后接关键词。');
    }
    // 标题硬性要求（12-15 用户要求）：必须带产品/车型名；生成后还有校验+机械兜底
    // 多选产品：每个标题至少含其中一个车型名（建议双车名都出，如「A和B怎么选」式）
    const titleKeywordOf = (n: string) => (String(n).match(/Model\s*[3YSX]\s*L?/i)?.[0] ?? n).trim();
    const titleKeywords = [
      ...new Set((ctx.productNames?.length ? ctx.productNames : [ctx.productName]).map(titleKeywordOf)),
    ].filter((k) => k && k !== '产品');
    const titleKeyword = titleKeywords[0] ?? '';
    if (titleKeywords.length === 1) {
      sys.push(
        `标题硬性要求：每个候选标题都必须原样包含产品名「${titleKeyword}」（如「${titleKeyword}｜主题」式或自然嵌入主题词），不得只写主题不出现产品名。`,
      );
    } else if (titleKeywords.length > 1) {
      sys.push(
        `标题硬性要求：本篇是多产品对比/关联笔记，每个候选标题至少原样包含「${titleKeywords.join('」「')}」中的一个车型名（建议两个都出现，如「${titleKeywords[0]}和${titleKeywords[1]}怎么选」式），不得一个都不出现。`,
      );
    }
    // 身份防泄漏：角色设定仅用于定调，严禁把身份自述写进正文（含门店销售/小姐姐/写手/博主）
    sys.push(
      '身份规则（最高优先级）：严禁在正文或口播中出现任何身份自述式开场或自我介绍，包括但不限于「作为××门店的小姐姐/销售/顾问/员工」「作为××销售兼车主」「我是××门店的…」「作为小红书写手/博主/编导」等。不要在开头自报家门，也不要在结尾提及写作这件事——直接从用车痛点、选车纠结或真实场景切入。',
    );
    if (kindInfo) sys.push(`本篇是「${kindInfo.label}」：${kindInfo.guidance}`);
    if (ctx.style) sys.push(STYLE_GUIDANCE[ctx.style]);
    if (ctx.tone.length) sys.push(`语气偏向：${ctx.tone.join('、')}。`);
    if (ctx.strategyMode === 'precise') sys.push('本策略为「精准写作」：约束强、随机性低，结构与表述严格按策略提示词执行。');
    else if (ctx.strategyMode === 'open') sys.push('本策略为「开放式写作」：随机性高，更像素人真人随手分享，避免过度工整。');
    // 仿写任务：系统级再压一次优先级，防止通用写法（emoji列卖点/固定结尾）盖过范文结构；
    // 多篇范文时强调跨篇混搭而非整篇复刻单篇（防同质化）
    if (ctx.sampleNotes?.length) {
      sys.push(
        ctx.sampleNotes.length >= 2
          ? '本篇是仿写任务：用户消息末尾的多篇范文是最终格式标准，但必须按「本篇混搭指令」分别学习各篇的开头/主体/结尾手法并跨篇融合，严禁整篇复刻其中任何一篇；默认的通用写作建议与范文冲突时，一律以范文为准。'
          : '本篇是仿写任务：用户消息末尾的范文是最终格式标准——标题句式、分段结构、项目符号与行文习惯必须复刻范文；默认的通用写作建议与范文冲突时，一律以范文为准。',
      );
    }

    // 品牌话术规范（全局约束）
    const spec = ctx.templates.spec?.content as
      | { tone?: string; dos?: string[]; donts?: string[]; vocabulary?: string[] }
      | null
      | undefined;
    if (spec) {
      const lines: string[] = ['【品牌话术规范（必须遵守）】'];
      if (spec.tone) lines.push(`语气基调：${spec.tone}`);
      if (spec.dos?.length) lines.push(`必须做到：${spec.dos.join('；')}`);
      if (spec.donts?.length) lines.push(`禁止出现：${spec.donts.join('；')}`);
      if (spec.vocabulary?.length) lines.push(`优先用语：${spec.vocabulary.join('、')}`);
      sys.push(lines.join('\n'));
    }

    // 敏感词替换表：成稿阶段还有机械替换兜底，但要求模型第一次就按右侧写法写，减少替换痕迹
    const replaceMap = this.replaceMapOf(ctx.templates.replaceMapRow);
    if (replaceMap?.hints?.length) {
      sys.push(
        `【敏感词替换表（最高优先级：直接使用右侧写法成文，左侧原词严禁出现在标题/正文；正常语义用法除外，如「最近」「第一次」）】\n${replaceMap.hints.join('；')}`,
      );
    }

    const user: string[] = [];
    user.push(`产品：${ctx.productName}`);
    if (ctx.productNames?.length && ctx.productNames.length > 1) {
      user.push(
        `多产品写作要求（内部指令，相关字样不要写进笔记正文）：本篇围绕 ${ctx.productNames.join('、')} 展开对比/关联内容，以「${ctx.productNames[0]}」为主（篇幅与结论向其倾斜），其余产品作为对比参照客观讲清差异、不贬低不拉踩；两车共有的卖点收束到一起讲，差异点分开对比；参数数字只引用产品知识，禁止编造。`,
      );
    }
    if (ctx.strategyName) user.push(`创作策略（人设）：${ctx.strategyName}`);
    if (ctx.persona.length) user.push(`人设：${ctx.persona.join('；')}`);
    if (ctx.sellingPoints.length) user.push(`必须覆盖的卖点：\n- ${ctx.sellingPoints.join('\n- ')}`);
    if (ctx.audience.length) user.push(`目标受众：${ctx.audience.join('、')}`);
    if (ctx.directionName) {
      user.push(
        `内容方向：${ctx.directionName}${ctx.directionDescription ? `（${ctx.directionDescription}）` : ''}`,
      );
    }
    if (ctx.knowledge) user.push(`产品知识（节选）：\n${ctx.knowledge}`);
    if (ctx.strategyPrompt) user.push(`【策略提示词（最高优先级，逐条严格执行）】\n${ctx.strategyPrompt}`);
    if (ctx.formatText) user.push(`【格式框定（必须遵守）】\n${ctx.formatText}`);
    if (ctx.requiredTags.length) user.push(`【必带标签（正文自然提及，文末标签必须全部包含）】${ctx.requiredTags.join(' ')}`);
    if (ctx.forbidden) user.push(`【绝对禁止出现（违反任何一条即不合格）】\n${ctx.forbidden}`);
    // 价格口径块：位置紧贴禁写区（约束栈高处）；地区补贴已按当日判活，到期地区以「绝对禁止提及」出现
    if (price) user.push(price.block);

    // 车型内容模板（结构约束）
    const vehicle = ctx.templates.vehicle?.content as
      | { titlePatterns?: string[]; sections?: { name: string; requirement?: string }[]; cta?: string }
      | null
      | undefined;
    if (vehicle) {
      const lines: string[] = ['【车型内容模板（按此结构组织内容）】'];
      if (vehicle.titlePatterns?.length) lines.push(`标题参考句式：${vehicle.titlePatterns.join(' / ')}`);
      if (vehicle.sections?.length) {
        lines.push(
          `内容结构：${vehicle.sections
            .map((s) => `${s.name}${s.requirement ? `（${s.requirement}）` : ''}`)
            .join(' → ')}`,
        );
      }
      if (vehicle.cta) lines.push(`行动引导：${vehicle.cta}`);
      user.push(lines.join('\n'));
    }
    if (ctx.extra) user.push(`额外写作要求：${ctx.extra}`);
    // 仿写范文放在 user 消息最末（末位权重最高），并声明格式最高优先级；
    // 防同质化：开头/主体/结尾随机指派跟不同范文学（跨篇混搭），并注入随机变化项
    if (ctx.sampleNotes?.length) {
      const letters = ['A', 'B', 'C'];
      const blocks = ctx.sampleNotes
        .map((n, i) => `范文${letters[i]} 标题：${n.title || '（无标题）'}\n范文${letters[i]} 正文：\n${n.content}`)
        .join('\n\n—————\n\n');
      const n = ctx.sampleNotes.length;
      // 每次生成随机指派各部分跟哪篇范文学；n≥2 时开头与主体必来自不同范文
      const order = this.shuffleTake(Array.from({ length: n }, (_, i) => i), n);
      const ref = (slot: number) => `范文${letters[order[slot % n]]}`;
      const roleLines =
        n >= 2
          ? [
              `- 标题句式与节奏：学${ref(0)}（不要用通用标题腔）`,
              `- 开头引入手法：学${ref(1)}`,
              `- 主体结构与行文节奏（分段方式/条目样式/详略安排）：学${ref(2)}`,
              `- 结尾互动手法：学${ref(3)}`,
            ]
          : ['- 标题句式 / 开头引入 / 主体结构 / 结尾互动：均以范文A 为准'];
      user.push(
        `【仿写范文——本篇的格式与语气标准（优先级高于上文一切通用写作指引）】\n${blocks}\n\n【本篇混搭指令——每部分只学所指范文的「手法」，严禁整篇复刻任何一篇范文】\n${roleLines.join('\n')}\n仿写要求：\n1. 各部分只借鉴所指范文的写法（怎么起头/怎么分段/怎么收尾），本篇的产品、卖点与知识点一律按上文要求写；\n2. 严禁照抄任何范文的句子、数字与具体事实——范文只给格式与语气；\n3. 若所指范文开头包含「作为××销售/门店/小姐姐/车主」等身份自述句，跳过不模仿，直接从痛点或提问切入；\n4. 通用写法（emoji 罗列卖点、固定结尾话术等）仅在范文没有对应结构时才使用。`,
      );
      // 随机变化项：范文池彼此相似时仍有结构熵，避免批量稿千篇一律；与范文手法严重冲突时以范文为准
      user.push(
        `【本篇变化项（在范文语气范围内做自然变化，让本篇与同策略其他稿各有面貌；与所指范文手法严重冲突时以范文为准）】\n- 开头切入方式：${pick(OPENING_VARIANTS)}\n- 结尾收法：${pick(ENDING_VARIANTS)}\n- 条目呈现：${pick(RHYTHM_VARIANTS)}`,
      );
    }

    const cfg = this.resolveLlm(ctx.brandId, true);
    // 单枪超时：LLM 网关过载时常把连接挂住（前端要干等 3 分钟 axios 超时），45s 封顶快速失败进重试
    const LLM_SHOT_TIMEOUT_MS = 45_000;
    // 429/网关过载退避：立即重撞只会继续 429，等一个限流窗口再打（glm-4.7-flash 预审通道实测）
    const RATE_LIMIT_RE = /http 429|1305|访问量过大/i;
    const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    const requestOnce = async (extraCorrection?: string) => {
      const messages = [
        { role: 'system', content: sys.join('\n') },
        { role: 'user', content: extraCorrection ? `${user.join('\n')}\n\n${extraCorrection}` : user.join('\n') },
      ];
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature: ctx.sampleNotes?.length ? 0.7 : 0.8,
          ...(cfg.disableThinking ? { thinking: { type: 'disabled' } } : {}),
        }),
        signal: AbortSignal.timeout(LLM_SHOT_TIMEOUT_MS),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`LLM(${cfg.model}) http ${res.status} ${detail.slice(0, 200)}`);
      }
      const j = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      return this.parseLlmJson(j.choices?.[0]?.message?.content ?? '');
    };
    // 主枪 + 限流退避重试 + 解析失败 strict 补枪（豆包 turbo 偶发空返/栅栏包裹，双枪救回率显著）
    const shot = async (extra?: string): Promise<Awaited<ReturnType<typeof requestOnce>>> => {
      try {
        return await requestOnce(extra);
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (!RATE_LIMIT_RE.test(msg) && !/TimeoutError|aborted/i.test(msg)) throw e;
        this.logger.warn(`LLM 限流/超时，退避 5s 重试一次: ${msg.slice(0, 120)}`);
        await sleep(5000);
        return await requestOnce(extra);
      }
    };
    let parsed = await shot();
    // strict 补枪不再退避（最坏耗时控制在 ~140s 内，不顶破前端 180s axios 超时）
    if (!parsed) parsed = await requestOnce('【硬性纠正】上一次输出无法解析为 JSON。只输出一个合法 JSON 对象（{"titles":[...],"content":"...","tags":[...]}），全部双引号，不要 Markdown 代码块、不要反引号、不要任何 JSON 以外的文字。');
    if (!parsed) throw new Error('LLM 输出解析失败');
    // 命中开场身份自述（如「作为特斯拉门店的小姐姐」）时立即定向重写一次；若仍命中则保留原稿避免无卖点策略炸回退
    if (IDENTITY_INTRO_RE.test(parsed.content.slice(0, 100))) {
      this.logger.warn(`检测到开场身份自述(${cfg.model})，触发定向重写`);
      const retried = await requestOnce(
        '【硬性纠正】不要在开头写任何「作为××门店/销售/小姐姐/顾问/员工」「我是××」等身份自我介绍，直接从用户纠结或真实场景开篇。',
      ).catch(() => null);
      if (retried && !IDENTITY_INTRO_RE.test(retried.content.slice(0, 100))) {
        parsed = retried;
      }
    }
    // 标题必须带产品/车型名：漏写时定向重写一次；仍漏则给缺词的候选机械补「产品名｜」前缀（确定性兜底）
    // 多选产品：至少含其中一个车型名即可
    if (titleKeywords.length) {
      const kwNorm = (s: string) => s.toLowerCase().replace(/\s+/g, '');
      const hasKw = (t: string) => {
        const nt = kwNorm(t);
        return titleKeywords.some((k) => nt.includes(kwNorm(k)));
      };
      if (!parsed.titles.some(hasKw)) {
        this.logger.warn(`标题未带产品名「${titleKeywords.join('/')}」，触发定向重写`);
        const retried = await requestOnce(
          `【硬性纠正】三个候选标题必须至少原样包含产品名「${titleKeywords.join('」「')}」中的一个（多产品笔记建议把车型名都写进标题，如「${titleKeywords[0]}和${titleKeywords[1] ?? titleKeywords[0]}怎么选」式），按「产品名｜主题」式或自然嵌入重写标题；正文保持原样。`,
        ).catch(() => null);
        if (retried && retried.titles.some(hasKw) && !IDENTITY_INTRO_RE.test(retried.content.slice(0, 100))) {
          parsed = retried;
        } else if (!parsed.titles.some(hasKw)) {
          parsed = { ...parsed, titles: parsed.titles.map((t) => (hasKw(t) ? t : `${titleKeyword}｜${t}`)) };
        }
      }
    }
    let script: VideoScript | null = null;
    // 价格口径范围守卫（确定性）：标题决定口径范围——正文在补贴语境提及配置地区而标题范围不符
    // （含三标题混合范围，单篇任选标题/批量轮换标题都可能错配）→ 定向重写一次；仍不符 → 删句兜底
    if (price?.scopeRegions?.length) {
      const scopeHit = this.priceScopeCheck(parsed.titles, parsed.content, price.scopeRegions);
      if (scopeHit) {
        this.logger.warn(
          `价格口径范围不符(${scopeHit.type}): 命中地区 ${scopeHit.hitRegions.join('|')}，触发定向重写`,
        );
        const retried = await requestOnce(
          `【硬性纠正】本篇标题与正文的城市范围不一致：正文提及了${scopeHit.hitRegions.join('、')}的补贴，但标题与之不符。请统一修正——要么把三个候选标题全部改为聚焦${scopeHit.hitRegions.join('、')}并保留正文地补内容，要么删除正文中所有${scopeHit.hitRegions.join('、')}补贴表述改为只写全国公式；三个候选标题与正文必须聚焦同一城市范围，其余内容尽量保持原样。`,
        ).catch(() => null);
        if (
          retried &&
          !this.priceScopeCheck(retried.titles, retried.content, price.scopeRegions) &&
          !IDENTITY_INTRO_RE.test(retried.content.slice(0, 100))
        ) {
          parsed = retried;
        } else {
          const still = this.priceScopeCheck(parsed.titles, parsed.content, price.scopeRegions);
          if (still) parsed = this.priceScopeStrip(parsed, still.hitRegions);
        }
      }
    }
    // 价格口径错误写法守卫（确定性，位于预审之前）：命中历史错值（如「1.8w国补」）→
    // 定向重写一次（带「错→对」清单）；仍命中 → 机械替换兜底（不依赖模型自觉，最差也错不成）
    if (price?.wrongPairs.length) {
      const hitsOf = (p: { titles: string[]; content: string }) =>
        price.wrongPairs.filter((w) => p.titles.some((t) => t.includes(w.from)) || p.content.includes(w.from));
      const firstHits = hitsOf(parsed);
      if (firstHits.length) {
        this.logger.warn(`价格口径错误写法命中: ${firstHits.map((w) => w.from).join('|')}，触发定向重写`);
        const retried = await requestOnce(
          `【硬性纠正】成稿出现了价格口径禁止的错误写法：${firstHits.map((w) => `「${w.from}」应为「${w.to}」`).join('；')}。请严格按上文价格口径全文修正所有价格与补贴数字后重新输出完整 JSON，其余内容尽量保持原样。`,
        ).catch(() => null);
        if (retried && !hitsOf(retried).length && !IDENTITY_INTRO_RE.test(retried.content.slice(0, 100))) {
          parsed = retried;
        } else {
          const still = hitsOf(parsed);
          if (still.length) {
            let content = parsed.content;
            let titles = parsed.titles;
            for (const w of still) {
              content = content.split(w.from).join(w.to);
              titles = titles.map((t) => t.split(w.from).join(w.to));
            }
            parsed = { ...parsed, content, titles };
          }
        }
      }
    }
    if (ctx.form === 'video_script') {
      const raw = (parsed as { script?: unknown }).script as VideoScript | undefined;
      if (raw && Array.isArray(raw.shots) && raw.shots.length) {
        script = raw;
      } else {
        // LLM 未按结构返回分镜时降级兜底（口播稿已在 content）
        script = this.fallbackScript(ctx.productName, ctx.sellingPoints);
      }
    }
    return { titles: parsed.titles, content: parsed.content, tags: parsed.tags, source: 'llm', script };
  }

  private parseLlmJson(text: string): { titles: string[]; content: string; tags: string[] } | null {
    if (!text) return null;
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const o = JSON.parse(m[0]) as {
        titles?: unknown;
        content?: unknown;
        tags?: unknown;
      };
      const titles = asArr(o.titles);
      const content = String(o.content ?? '');
      const tags = asArr(o.tags).map((t) => t.replace(/^#/, ''));
      if (!titles.length || !content) return null;
      if (titles.some((t) => GARBLED_RE.test(t)) || GARBLED_RE.test(content)) {
        return null;
      }
      return { titles, content, tags };
    } catch {
      return null;
    }
  }

  private fallbackScript(productName: string, sellingPoints: string[]): VideoScript {
    const shots = sellingPoints.slice(0, 4).map((s, i) => ({
      visual: `${productName} ${i === 0 ? '外观环绕展示' : '细节/内饰特写'}`,
      voiceover: s,
    }));
    return {
      hook: `${productName}到底值不值？看完这条你再决定`,
      shots: shots.length ? shots : [{ visual: `${productName} 外观展示`, voiceover: '这台车卖点很多，到店我给你讲' }],
      cta: '想了解的评论区扣「看车」，或者直接私信我',
    };
  }

  // ── 模板回退 ────────────────────────────────────────────────────────
  private templateCompose(ctx: {
    productName: string;
    strategyName?: string;
    persona: string[];
    sellingPoints: string[];
    audience: string[];
    directionName: string;
    knowledge: string;
    extra?: string;
  }): GenerateResult {
    const p = ctx.productName;
    const role = ctx.persona[0] ?? ctx.strategyName ?? '门店销售';
    // 兜底模板以策略卖点为骨架；各品牌卖点差异大，不做通用假卖点（历史遗留的东风预设已移除）
    if (!ctx.sellingPoints.length) {
      throw new Error('所选策略未配置卖点，无法生成兜底文案，请先在创作策略中补充卖点');
    }
    const points = ctx.sellingPoints;

    const titles = [
      `${p}到底怎么选？帮你把重点捋清楚`,
      `第一次了解${p}？这篇讲清大家最关心的几件事`,
      `${p}值不值得入手？${points.length} 个卖点给你交底`,
    ];

    const bullet = points.map((s) => `🎁 ${s}`).join('\n\n');
    const kn = ctx.knowledge
      ? ctx.knowledge.replace(/\s+/g, ' ').slice(0, 140)
      : '';
    const content = [
      `昨天下午有个客户坐在店里，翻着手机问我：${p}，到底图啥。`,
      '',
      `我跟你讲，${role.split('，')[0]}最不怕的就是摆事实。今天把重点给你摊开：`,
      '',
      bullet,
      '',
      kn ? `再说产品本身：${kn}……（篇幅有限，到店我给你逐条讲）` : `再说产品本身，到店我给你逐条讲。`,
      '',
      `每个人情况不一样，别急着下决定。拿不准的把自己的用车场景和预算滴我，我按你的情况帮你捋一遍。`,
      ctx.extra ? `\n备注：${ctx.extra}` : '',
    ]
      .filter((s) => s !== undefined)
      .join('\n');

    const tags = Array.from(
      new Set(
        [
          p,
          `${p}种草`,
          ...ctx.sellingPoints
            .map((s) => s.split(/[，,：:—]/)[0])
            .map((s) => s.slice(0, 8)),
          ctx.directionName,
          '购车攻略',
          '到店实拍',
        ].filter(Boolean),
      ),
    ).slice(0, 6);

    return { titles, content, tags, source: 'template' };
  }

  // ── 合规扫描 + AI 预审评分（有效率≥70%保障：出厂前闸门）────────────
  /**
   * 合规词库扫描：KnowledgeRule(category=compliance, enabled) 关键词/正则匹配。
   * pattern 支持两种写法：逗号或换行分隔的关键词组；或 /.../ 包裹的正则。
   */
  async scanCompliance(brandId: number, texts: string[]): Promise<PreReviewResult['ruleHits']> {
    const rules = await this.prisma.knowledgeRule.findMany({
      where: { brandId, category: 'compliance', enabled: true },
    });
    const target = texts.filter(Boolean).join('\n');
    const hits: PreReviewResult['ruleHits'] = [];
    for (const rule of rules) {
      let matched = '';
      const slash = rule.pattern.match(/^\/(.+)\/$/s);
      if (slash) {
        try {
          const re = new RegExp(slash[1], 'i');
          const m = target.match(re);
          if (m) matched = m[0];
        } catch {
          this.logger.warn(`合规规则正则非法: ${rule.name}`);
        }
      } else {
        const words = rule.pattern.split(/[,，\n]/).map((w) => w.trim()).filter(Boolean);
        matched = words.find((w) => target.includes(w)) ?? '';
      }
      if (matched) hits.push({ ruleId: rule.id, name: rule.name, action: rule.action, matched, replyHint: rule.replyHint ?? '' });
    }
    return hits;
  }

  /**
   * AI 预审评分：五维打分 + 合规规则扫描 → pass(≥75) / rewrite(60-74) / reject(<60)。
   * block 级规则命中直接 reject；flag 级命中封顶 74（强制重写）。
   */
  async preReview(input: {
    brandId: number;
    title: string;
    content: string;
    productName?: string;
    sellingPoints?: string[];
    noteKind?: string | null;
  }): Promise<PreReviewResult> {
    const ruleHits = await this.scanCompliance(input.brandId, [input.title, input.content]);
    const blocked = ruleHits.some((h) => h.action === 'block');
    const flagged = ruleHits.filter((h) => h.action !== 'block');

    let result: PreReviewResult;
    if (!this.enabled(input.brandId, false)) {
      // 无 LLM key：仅按规则扫描给结果（不阻塞生成主流程）
      result = {
        score: blocked ? 40 : flagged.length ? 70 : 80,
        verdict: blocked ? 'reject' : flagged.length ? 'rewrite' : 'pass',
        dims: { brandFit: 75, sellingAccuracy: 75, compliance: blocked ? 30 : flagged.length ? 60 : 85, originality: 75, platformFit: 75 },
        issues: flagged.map((h) => `命中合规规则「${h.name}」：${h.matched}`),
        suggestion: blocked ? '内容命中拦截级违禁词，已阻断，请修改后重试' : undefined,
        ruleHits,
      };
      return result;
    }
    try {
      const kindInfo = input.noteKind ? NOTE_KINDS[input.noteKind] : null;
      const sys = [
        '你是汽车品牌新媒体内容质检官，对 KOS 笔记做五维评分（各维 0-100 整数）：',
        'brandFit 品牌调性符合度（贴合品牌定调与话术规范）、sellingAccuracy 卖点准确性（无虚构夸大，卖点覆盖合理）、',
        'compliance 合规性（广告法/平台规则：绝对化用语、虚假承诺、价格违规表述等）、originality 原创度（非模板套话）、platformFit 平台适配度（小红书/抖音内容形态）。',
        '输出严格 JSON：{"total":0-100,"brandFit":0,"sellingAccuracy":0,"compliance":0,"originality":0,"platformFit":0,"issues":["问题1"],"suggestion":"改进建议"}',
        'issues 最多 3 条、每条不超过 20 字；suggestion 不超过 50 字；只输出 JSON，不要复述正文。',
      ].join('\n');
      type PreReviewLlmJson = {
        total?: unknown;
        brandFit?: unknown;
        sellingAccuracy?: unknown;
        compliance?: unknown;
        originality?: unknown;
        platformFit?: unknown;
        issues?: unknown;
        suggestion?: unknown;
      };
      const user = [
        input.productName ? `产品：${input.productName}` : '',
        kindInfo ? `笔记类型：${kindInfo.label}` : '',
        input.sellingPoints?.length ? `应覆盖卖点：${input.sellingPoints.join('；')}` : '',
        `标题：${input.title}`,
        `正文：\n${input.content.slice(0, 1600)}`,
      ]
        .filter(Boolean)
        .join('\n');
      const j = await this.chatJson<PreReviewLlmJson>(
        sys,
        user,
        0.2,
        300,
        { brandId: input.brandId, preview: true }, // 预审专用模型（PREVIEW_LLM_MODEL，默认关思考躲免费池限流+max_tokens被烧）
      );
      const clamp = (n: unknown) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
      const dims = {
        brandFit: clamp(j.brandFit),
        sellingAccuracy: clamp(j.sellingAccuracy),
        compliance: clamp(j.compliance),
        originality: clamp(j.originality),
        platformFit: clamp(j.platformFit),
      };
      let score = clamp(j.total) || Math.round((dims.brandFit + dims.sellingAccuracy + dims.compliance + dims.originality + dims.platformFit) / 5);
      const issues: string[] = Array.isArray(j.issues) ? j.issues.map(String).slice(0, 8) : [];
      for (const h of flagged) issues.unshift(`命中合规规则「${h.name}」：${h.matched}`);
      if (flagged.length) score = Math.min(score, 74);
      if (blocked) {
        score = Math.min(score, 40);
        issues.unshift('命中拦截级违禁词');
      }
      const verdict: PreReviewResult['verdict'] = blocked || score < 60 ? 'reject' : score < 75 ? 'rewrite' : 'pass';
      result = {
        score,
        verdict,
        dims,
        issues,
        suggestion: String(j.suggestion ?? ''),
        ruleHits,
      };
    } catch (e) {
      // 预审失败不阻塞生成：按规则扫描结果降级给出
      this.logger.warn(`AI 预审失败降级: ${e?.message ?? e}`);
      result = {
        score: blocked ? 40 : flagged.length ? 70 : 78,
        verdict: blocked ? 'reject' : flagged.length ? 'rewrite' : 'pass',
        dims: { brandFit: 78, sellingAccuracy: 78, compliance: blocked ? 30 : flagged.length ? 60 : 85, originality: 78, platformFit: 78 },
        issues: flagged.map((h) => `命中合规规则「${h.name}」：${h.matched}`),
        suggestion: 'AI 预审暂不可用，已按合规词库扫描，请人工终审把关',
        ruleHits,
      };
    }
    return result;
  }

  // ── 素材池：产品内容只配本产品图 ──
  // 指定产品时 = 本产品(+所属产品线,不含品牌根)素材在前、未归属素材补位，绝不混其他产品；
  // 未指定产品(旧路径) = 全品牌池
  private async materialPool(brandId: number, productIds?: number[]) {
    const ids = [...new Set((productIds ?? []).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
    if (!ids.length) {
      return this.prisma.materialImage.findMany({ where: { brandId, status: 1 }, take: 500 });
    }
    // 多选：各产品节点+其产品线父级一起入池（产品内容只配本产品图，多产品=并集）
    const rows = ids.length ? await this.prisma.product.findMany({ where: { id: { in: ids } } }) : [];
    const parentIds = [...new Set(rows.map((p) => p.parentId).filter((x): x is number => !!x))];
    const parents = parentIds.length
      ? await this.prisma.product.findMany({ where: { id: { in: parentIds } } })
      : [];
    const nodeIds = [
      ...new Set([...ids, ...parents.filter((p) => (p.configType ?? 'product') !== 'brand').map((p) => p.id)]),
    ];
    const [own, unassigned] = await Promise.all([
      this.prisma.materialImage.findMany({
        where: { brandId, status: 1, productNodeId: { in: nodeIds } },
        take: 300,
      }),
      this.prisma.materialImage.findMany({
        where: { brandId, status: 1, productNodeId: null },
        take: 200,
      }),
    ]);
    return [...own, ...unassigned];
  }

  private shuffleTake<T>(arr: T[], n: number): T[] {
    return [...arr].sort(() => Math.random() - 0.5).slice(0, Math.max(0, n));
  }

  // ── 智能配图（无编排时兜底）：优先已分类素材，品牌池随机 ──
  async randomImages(brandId: number, productId?: number | number[], num = 6) {
    const take = Math.min(12, Math.max(1, num));
    const ids = Array.isArray(productId) ? productId : productId != null ? [productId] : undefined;
    const pool = await this.materialPool(brandId, ids);
    const classified = pool.filter((x) => x.setId != null || x.typeId != null);
    const picked = this.shuffleTake(classified, take);
    if (picked.length < take) {
      const taken = new Set(picked.map((x) => x.id));
      const rest = pool.filter((x) => x.setId == null && x.typeId == null && !taken.has(x.id));
      picked.push(...this.shuffleTake(rest, take - picked.length));
    }
    return picked.map((x) => ({ id: x.id, url: x.url, name: x.name, setId: x.setId, typeId: x.typeId }));
  }

  /** 配图池余量：批量带图档创建前守卫用，与 pickImages/randomImages 同口径 */
  async materialPoolCount(brandId: number, productId?: number | number[]): Promise<number> {
    const ids = Array.isArray(productId) ? productId : productId != null ? [productId] : undefined;
    return (await this.materialPool(brandId, ids)).length;
  }

  // ── 按策略视觉编排取图（操作文档 2.2.3）：random=智能随机(count/指定套图) precise=精准编排(位置×类型标签) ──
  async pickImages(
    brandId: number,
    productId: number | number[] | undefined,
    strategyId?: number | null,
    fallbackNum = 4,
  ): Promise<{
    list: { id: number; url: string; name: string | null; setId: number | null; typeId: number | null }[];
    orchestrated: boolean;
    degraded: boolean;
    hint: string;
  }> {
    const strategy = strategyId
      ? await this.prisma.writingStrategy.findUnique({ where: { id: strategyId } })
      : null;
    const visual = (strategy?.visual ?? null) as
      | { mode?: string; count?: number; setId?: number | null; slots?: { tagId?: number | null; position?: string }[] }
      | null;
    const hasVisual = !!visual && (!!visual.setId || !!visual.count || !!(visual.slots?.length));
    if (!hasVisual) {
      return { list: await this.randomImages(brandId, productId, fallbackNum), orchestrated: false, degraded: false, hint: '' };
    }
    const poolIds = Array.isArray(productId) ? productId : productId != null ? [productId] : undefined;
    const pool = await this.materialPool(brandId, poolIds);
    const toDto = (x: { id: number; url: string; name: string | null; setId: number | null; typeId: number | null }) => ({
      id: x.id,
      url: x.url,
      name: x.name,
      setId: x.setId,
      typeId: x.typeId,
    });
    const used = new Set<number>();
    const list: ReturnType<typeof toDto>[] = [];
    let degraded = false;
    let hint = '';

    if (visual.mode === 'precise' && Array.isArray(visual.slots) && visual.slots.length) {
      // 精准编排：逐位按类型标签取图，已归属产品的素材优先
      const slots = visual.slots.filter((s) => s?.tagId).slice(0, 9);
      for (const slot of slots) {
        const scoped = pool.filter((x) => x.typeId === slot.tagId && !used.has(x.id) && x.productNodeId != null);
        const global = pool.filter((x) => x.typeId === slot.tagId && !used.has(x.id));
        const pick = this.shuffleTake(scoped.length ? scoped : global, 1)[0];
        if (pick) {
          used.add(pick.id);
          list.push(toDto(pick));
        }
      }
      if (list.length < slots.length) {
        // 文档 Q3：素材未打标取不到图 → 回退智能随机补足，不空手而归
        degraded = true;
        hint = '部分类型标签下暂无已打标素材，已回退智能随机补足；请到素材库给图片打标';
        const rest = pool.filter((x) => !used.has(x.id));
        list.push(...this.shuffleTake(rest, slots.length - list.length).map(toDto));
      }
    } else {
      // 智能随机：按数量取；指定套图=限定只从该套图取；未指定=同套图优先保证视觉统一
      const count = Math.min(9, Math.max(1, Number(visual.count ?? fallbackNum)));
      if (visual.setId) {
        const inSet = pool.filter((x) => x.setId === visual.setId);
        list.push(...this.shuffleTake(inSet, count).map(toDto));
        if (list.length < count) {
          if (!inSet.length) {
            degraded = true;
            hint = '指定套图下暂无素材，已回退品牌池智能随机';
            list.push(...this.shuffleTake(pool, count).map(toDto));
          } else {
            degraded = true;
            hint = '指定套图素材不足配置数量，仅返回套图内现有素材';
          }
        }
      } else {
        const inSets = pool.filter((x) => x.setId != null);
        for (const p of this.shuffleTake(inSets, count)) {
          used.add(p.id);
          list.push(toDto(p));
        }
        if (list.length < count) {
          const rest = pool.filter((x) => !used.has(x.id));
          list.push(...this.shuffleTake(rest, count - list.length).map(toDto));
        }
      }
    }
    return { list, orchestrated: true, degraded, hint };
  }
}

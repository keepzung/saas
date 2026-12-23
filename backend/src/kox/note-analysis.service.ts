// AI 笔记拆解分析（brand6 AI笔记分析页增强，2026-12-22）：
//  - analyzeNote：单篇笔记四维拆解（标题公式 / 内容公式 / 文末引导 / 配图视觉）
//  - analyzeTop：优质笔记共性拆解（优质 = 曝光+阅读+互动综合分 Top10）
// 数据源：笔记页 SEO meta（og:title / og:description / og:image）。
//  实测要点（2026-12-22 验证）：必须「服务器直连 + 移动端 UA + 新鲜 xsec_token」三者齐备才有
//  完整 og meta——KoxNote.noteUrl 的 token 由每日走查刷新，直构 URL/旧 token/家宽代理出口
//  拿到的是无 meta 的 SPA 空壳（L5 探活的代理通道对取正文不适用，故此处不走 withXhsProxy）。
//  og:description 即完整正文（含文末引导与话题标签），og:image 为封面（URL 带时效签名，下载后转 base64 喂视觉模型）。
// 结果落 PartnerPushAnalysis 缓存（额度敏感，重复点击不重算；单篇无 TTL 可手动刷新，榜单 12h TTL）。
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../contentpro/ai.service';

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';

export interface NoteDims {
  [key: string]: string;
  title: string;
  content: string;
  ending: string;
  images: string;
}

export interface NoteScrape {
  title: string;
  content: string;
  tags: string[];
  coverUrl: string;
  fetched: boolean;
}

export interface TopDims extends NoteDims {
  overview: string;
  suggestion: string;
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .trim();

/** 正文与话题标签分离：尾部连续 #话题 抽为 tags（正文中间的话题保留原位） */
const splitTags = (desc: string): { content: string; tags: string[] } => {
  const tags: string[] = [];
  let m = desc.match(/(?:^|\s)(#[^\s#]+)/g) || [];
  for (const t of m) tags.push(t.trim().slice(1));
  // 只剥尾部标签（文末引导紧邻话题区，正文首部标签一般是话题引入保留）
  let body = desc;
  let stripped = 0;
  while (stripped < 30) {
    const tail = body.match(/\s*(?:#[^\s#]+\s*)+$/);
    if (!tail) break;
    body = body.slice(0, tail.index).trimEnd();
    stripped += 1;
  }
  return { content: body, tags: [...new Set(tags)] };
};

@Injectable()
export class NoteAnalysisService {
  private readonly logger = new Logger(NoteAnalysisService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
  ) {}

  // ── 笔记页抓取：og meta（直连+移动UA，见文件头注释）──
  async scrapeNote(noteUrl: string): Promise<NoteScrape | null> {
    try {
      const res = await fetch(noteUrl, {
        headers: { 'User-Agent': MOBILE_UA },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const html = await res.text();
      const desc = decodeEntities(
        (html.match(/<meta[^>]+property="og:description"[^>]+content="([^"]*)"/i) || [])[1] ??
          (html.match(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i) || [])[1] ??
          '',
      );
      const title = decodeEntities(
        (html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) || [])[1] ?? '',
      );
      const coverUrl = decodeEntities(
        (html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]*)"/i) || [])[1] ?? '',
      );
      if (!desc && !title) return null;
      const { content, tags } = splitTags(desc);
      return { title: title || '', content, tags, coverUrl, fetched: Boolean(desc) };
    } catch {
      return null;
    }
  }

  /** 抓单篇正文：KoxNote.noteUrl（token 新鲜）优先，失败回退直构 URL */
  private async scrapeByNoteId(brandId: number, noteId: string): Promise<NoteScrape | null> {
    const k = await this.prisma.koxNote.findUnique({
      where: { noteId },
      select: { noteUrl: true, coverUrl: true, title: true },
    });
    let out = k?.noteUrl ? await this.scrapeNote(k.noteUrl) : null;
    if (!out?.fetched) {
      const retry = await this.scrapeNote(`https://www.xiaohongshu.com/explore/${noteId}`);
      if (retry) out = retry;
    }
    if (out && !out.coverUrl && k?.coverUrl) out.coverUrl = k.coverUrl;
    if (out && !out.title) out.title = k?.title ?? '';
    return out;
  }

  // ── 封面视觉描述：glm-4v-flash（智谱直连免费档，SparkHub 无视觉模型）──
  async describeCover(coverUrl: string): Promise<string> {
    if (!coverUrl) return '';
    try {
      // 封面 URL 带时效签名，先下载转 base64 再喂模型（避免模型侧拉取时已过期）
      const img = await fetch(coverUrl, { signal: AbortSignal.timeout(15000) });
      if (!img.ok) return '';
      const buf = Buffer.from(await img.arrayBuffer());
      if (!buf.length || buf.length > 8 * 1024 * 1024) return '';
      const base = (process.env.LLM_BASE_URL ?? 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, '');
      const key = (process.env.LLM_API_KEY ?? '').trim();
      const model = process.env.VISION_MODEL ?? 'glm-4v-flash';
      if (!key) return '';
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: '这是小红书笔记封面图。用3~4句话客观描述它：画面主体、构图与景别、色彩风格、封面上的文字设计（标题文字内容/字号层级/是否大字报式），供内容分析师做封面公式拆解用。只输出描述本身。',
                },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${buf.toString('base64')}` } },
              ],
            },
          ],
          temperature: 0.2,
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) {
        this.logger.warn(`封面视觉分析 http ${res.status}`);
        return '';
      }
      const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return (j.choices?.[0]?.message?.content ?? '').trim();
    } catch (e) {
      this.logger.warn(`封面视觉分析失败: ${(e as Error).message}`);
      return '';
    }
  }

  // ── 单篇四维分析 ──
  async analyzeNote(brandId: number, noteId: string, refresh = false) {
    const cacheKey = `note:${noteId}`;
    if (!refresh) {
      const cached = await this.prisma.partnerPushAnalysis.findUnique({ where: { cacheKey } });
      if (cached) return { ...(cached.payload as object), cached: true, generatedAt: cached.updatedAt.toISOString() };
    }

    const push = await this.prisma.partnerPushNote.findFirst({
      where: { brandId, noteId },
      select: {
        title: true,
        topicTags: true,
        audienceTags: true,
        isDead: true,
        contentType: true,
        kosUserName: true,
        noteId: true,
      },
    });
    if (!push) throw new Error('未找到该笔记的推送记录');
    if (push.isDead) throw new Error('该笔记已被 KOS 删除，无法分析');

    const kox = await this.prisma.koxNote.findUnique({
      where: { noteId },
      select: { exposure: true, views: true, likes: true, collects: true, comments: true, shares: true, engageCnt: true, publishTime: true, noteUrl: true, coverUrl: true },
    });

    const scrape = await this.scrapeByNoteId(brandId, noteId);
    const title = scrape?.title || push.title || '';
    const content = scrape?.content ?? '';
    const tags = scrape?.tags ?? [];
    const coverDesc = await this.describeCover(scrape?.coverUrl || kox?.coverUrl || '');

    const engage = kox
      ? kox.engageCnt && kox.engageCnt > 0
        ? kox.engageCnt
        : (kox.likes ?? 0) + (kox.collects ?? 0) + (kox.comments ?? 0) + (kox.shares ?? 0)
      : 0;
    const metricsLine = kox
      ? `曝光 ${kox.exposure ?? 0} / 阅读 ${kox.views ?? 0} / 互动 ${engage}`
      : '表现数据回填中';

    const system = [
      '你是小红书爆款笔记拆解专家，为汽车经销商运营团队做笔记复盘。任务：把一条笔记拆解成可复用的写作公式。',
      '严格输出一个 JSON 对象（双引号字符串，不要反引号/代码块），四个键：title、content、ending、images，值都是纯文本（用 \\n 换行）。',
      '每个维度的写法（模仿真实拆解模板）：第一行以【】给出该维度的公式命名（如【标题公式：人群+车型+行动指令】），随后 2~4 行逐项拆解：公式各成分在本文的具体取值、为什么有效、可复用的要点。',
      '风格：像给运营讲解的干货拆解，具体、指向笔记里的真实文字，禁止空话套话；每个维度总长不超过 180 字。',
      '不要输出 JSON 以外的任何文字。',
    ].join('\n');
    const user = [
      `笔记标题：${title}`,
      content ? `笔记正文：\n${content.slice(0, 1200)}` : '笔记正文：（获取失败，请基于标题与封面拆解，内容维度说明正文未能获取）',
      tags.length ? `话题标签：${tags.map((t) => `#${t}`).join(' ')}` : '',
      (push.topicTags ?? []).length ? `选题分类：${push.topicTags.join('、')}` : '',
      coverDesc ? `封面视觉描述：${coverDesc}` : '封面视觉描述：（封面获取失败，配图维度基于标题推测封面方向并说明）',
      `账号：${push.kosUserName ?? '-'}｜类型：${push.contentType ?? '图文'}｜数据：${metricsLine}`,
      '',
      '四个维度的拆解要求：',
      '1. title：标题公式拆解（人群标签+车型/产品+行动价值词等成分），点出标题如何让用户一眼知道「这篇能帮我解决什么」。',
      '2. content：正文内容公式拆解（如 痛点引入→功能/卖点讲解→场景代入→风格描述 的推进结构），指出钩子在哪、信息怎么铺。',
      '3. ending：文末引导拆解（互动提问/权益钩子/到店邀请等指令），指出引导了什么动作。',
      '4. images：配图视觉公式拆解（封面主体/构图/色彩/文字设计，真实感还是精致感），给出可复用的封面公式。',
    ]
      .filter(Boolean)
      .join('\n');

    const dims = await this.ai.chatJson<NoteDims>(system, user, 0.4, 1400, { brandId });
    if (!dims?.title) throw new Error('LLM 输出解析失败，请重试');

    const payload = {
      noteId,
      materialTitle: push.title,
      title,
      content,
      tags,
      coverUrl: scrape?.coverUrl || kox?.coverUrl || null,
      coverDesc,
      contentFetched: Boolean(content),
      metrics: kox
        ? { exposure: kox.exposure ?? 0, views: kox.views ?? 0, engage, likes: kox.likes ?? 0, collects: kox.collects ?? 0, comments: kox.comments ?? 0, shares: kox.shares ?? 0 }
        : null,
      dims,
    };
    await this.prisma.partnerPushAnalysis.upsert({
      where: { cacheKey },
      create: { brandId, cacheKey, kind: 'note', payload, model: 'llm' },
      update: { payload, updatedAt: new Date() },
    });
    this.logger.log(`笔记四维分析完成 note=${noteId} "${title.slice(0, 24)}" 正文${content ? '命中' : '缺失'}`);
    return { ...payload, cached: false, generatedAt: new Date().toISOString() };
  }

  // ── 优质笔记共性分析：优质 = 曝光+阅读+互动归一加权综合分 Top10 ──
  async analyzeTop(brandId: number, start?: string, end?: string, topic?: string, refresh = false) {
    const cacheKey = `top:${brandId}:${start ?? ''}:${end ?? ''}:${topic ?? ''}`;
    if (!refresh) {
      const cached = await this.prisma.partnerPushAnalysis.findUnique({ where: { cacheKey } });
      // 榜单随数据积累变化：12h 内复用缓存
      if (cached && Date.now() - cached.updatedAt.getTime() < 12 * 3600 * 1000) {
        return { ...(cached.payload as object), cached: true, generatedAt: cached.updatedAt.toISOString() };
      }
    }

    const pushRows = await this.prisma.partnerPushNote.findMany({
      where: { brandId, noteId: { not: null }, isDead: false },
      select: { noteId: true, title: true, topicTags: true, kosUserName: true, publishTime: true },
    });
    const koxRows = await this.prisma.koxNote.findMany({
      where: { brandId, noteId: { in: pushRows.map((r) => r.noteId!) } },
      select: { noteId: true, exposure: true, views: true, likes: true, collects: true, comments: true, shares: true, engageCnt: true, publishTime: true },
    });
    const koxMap = new Map(koxRows.map((k) => [k.noteId, k]));

    const startTime = start ? new Date(`${start}T00:00:00+08:00`) : undefined;
    const endTime = end ? new Date(`${end}T23:59:59+08:00`) : undefined;
    const engageOf = (k: (typeof koxRows)[number]) =>
      k.engageCnt && k.engageCnt > 0 ? k.engageCnt : (k.likes ?? 0) + (k.collects ?? 0) + (k.comments ?? 0) + (k.shares ?? 0);

    interface Cand {
      noteId: string;
      title: string;
      kosUserName: string | null;
      topicTags: string[];
      exposure: number;
      views: number;
      engage: number;
      publishTime: string | null;
    }
    const cands: Cand[] = [];
    for (const r of pushRows) {
      const k = koxMap.get(r.noteId!);
      const pub = k?.publishTime ?? r.publishTime;
      if (startTime && pub && pub < startTime) continue;
      if (endTime && pub && pub > endTime) continue;
      if (topic && !(r.topicTags ?? []).includes(topic)) continue;
      cands.push({
        noteId: r.noteId!,
        title: r.title ?? '(无标题)',
        kosUserName: r.kosUserName,
        topicTags: r.topicTags ?? [],
        exposure: k?.exposure ?? 0,
        views: k?.views ?? 0,
        engage: k ? engageOf(k) : 0,
        publishTime: pub?.toISOString() ?? null,
      });
    }
    if (!cands.length) throw new Error('当前筛选范围内没有已发布笔记');

    // 综合分：曝光 0.4 / 阅读 0.3 / 互动 0.3（各项除以全场最大值归一，量纲无关）
    const maxE = Math.max(...cands.map((c) => c.exposure), 1);
    const maxV = Math.max(...cands.map((c) => c.views), 1);
    const maxG = Math.max(...cands.map((c) => c.engage), 1);
    for (const c of cands) {
      (c as Cand & { score: number }).score = Math.round(((0.4 * c.exposure) / maxE + (0.3 * c.views) / maxV + (0.3 * c.engage) / maxG) * 1000) / 10;
    }
    const top = [...cands].sort((a, b) => (b as Cand & { score: number }).score - (a as Cand & { score: number }).score).slice(0, 10) as (Cand & { score: number })[];
    const avg = (sel: (c: Cand) => number) => (cands.length ? Math.round(cands.reduce((s, c) => s + sel(c), 0) / cands.length) : 0);

    // 逐篇抓正文（限速 1.2s）+ 封面视觉（前 8 篇，控时）
    const dossiers: string[] = [];
    const topNotes: Array<Cand & { score: number; content: string; tags: string[]; coverDesc: string; coverUrl: string | null }> = [];
    for (let i = 0; i < top.length; i++) {
      const t = top[i];
      const scrape = await this.scrapeByNoteId(brandId, t.noteId);
      const coverDesc = i < 8 ? await this.describeCover(scrape?.coverUrl ?? '') : '';
      const entry = { ...t, content: scrape?.content ?? '', tags: scrape?.tags ?? [], coverDesc, coverUrl: scrape?.coverUrl ?? null };
      topNotes.push(entry);
      dossiers.push(
        [
          `${i + 1}. 《${scrape?.title || t.title}》（${t.kosUserName ?? '-'}｜${t.topicTags.join('、') || '未分类'}）`,
          `数据：曝光 ${t.exposure.toLocaleString()} / 阅读 ${t.views.toLocaleString()} / 互动 ${t.engage.toLocaleString()}`,
          scrape?.content
            ? `正文：${scrape.content.slice(0, 500)}${scrape.tags.length ? ` 话题：${scrape.tags.map((x) => `#${x}`).join(' ')}` : ''}`
            : '正文：（获取失败）',
          coverDesc ? `封面：${coverDesc}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      if (i < top.length - 1) await new Promise((ok) => setTimeout(ok, 1200));
    }

    // 正文全军覆没 = XHS 对服务器 IP 限流中（302→rednote.com 空壳）：不产劣质拆解、不落 12h 缓存
    if (topNotes.every((t) => !t.content)) {
      throw new Error('XHS 正文抓取被限流（服务器 IP 临时封禁中），请稍后再试');
    }

    const system = [
      '你是小红书内容策略分析师，为汽车经销商运营团队做优质笔记复盘。下面是该账号矩阵里表现最好的 10 篇 AI 生成笔记（按 曝光+阅读+互动 综合分排序），请提炼它们的共性爆款公式。',
      '严格输出一个 JSON 对象（双引号字符串，不要反引号/代码块），键：overview、title、content、ending、images、suggestion，值都是纯文本（用 \\n 换行）。',
      '每个维度第一行以【】给出共性公式命名，随后 2~5 行拆解：公式构成、多篇笔记中的具体印证（引用真实标题/正文片段）、可复用要点。',
      '风格：干货拆解，具体引用输入中的真实内容，禁止空话；每个维度不超过 220 字。suggestion 给出 3 条以内可直接执行的选题/写作建议。',
      '不要输出 JSON 以外的任何文字。',
    ].join('\n');
    const user = [
      `筛选范围：共 ${cands.length} 篇已发布笔记（全量均值：曝光 ${avg((c) => c.exposure).toLocaleString()} / 阅读 ${avg((c) => c.views).toLocaleString()} / 互动 ${avg((c) => c.engage).toLocaleString()}），以下是综合分 Top10：`,
      '',
      dossiers.join('\n\n'),
    ].join('\n');

    const dims = await this.ai.chatJson<TopDims>(system, user, 0.4, 2000, { brandId });
    if (!dims?.title) throw new Error('LLM 输出解析失败，请重试');

    const payload = {
      scope: { total: cands.length, start: start ?? null, end: end ?? null, topic: topic ?? null },
      contrast: {
        top: {
          exposure: Math.round(top.reduce((s, t) => s + t.exposure, 0) / top.length),
          views: Math.round(top.reduce((s, t) => s + t.views, 0) / top.length),
          engage: Math.round(top.reduce((s, t) => s + t.engage, 0) / top.length),
        },
        all: { exposure: avg((c) => c.exposure), views: avg((c) => c.views), engage: avg((c) => c.engage) },
      },
      topNotes: topNotes.map((t) => ({
        noteId: t.noteId,
        title: t.title,
        kosUserName: t.kosUserName,
        topicTags: t.topicTags,
        exposure: t.exposure,
        views: t.views,
        engage: t.engage,
        score: t.score,
        publishTime: t.publishTime,
        coverUrl: t.coverUrl,
      })),
      dims,
    };
    await this.prisma.partnerPushAnalysis.upsert({
      where: { cacheKey },
      create: { brandId, cacheKey, kind: 'top', payload, model: 'llm' },
      update: { payload, updatedAt: new Date() },
    });
    const okDossiers = topNotes.filter((t) => t.content).length;
    this.logger.log(`优质笔记共性分析完成 brand${brandId} 范围${cands.length}篇 Top10正文命中${okDossiers}/10`);
    return { ...payload, cached: false, generatedAt: new Date().toISOString() };
  }

  // ── 按内容目标（种草/转化）的板块拆解：全量该目标笔记中综合分 Top10 的共性写作公式 ──
  //  口径与内容工厂 AI 生产侧一致（PartnerPushNote.goal ← 选题底表 noteGoal）；
  //  板块=全量概览语义（不随页面日期/话题筛选），缓存 12h。
  async analyzeGoal(brandId: number, goal: string, refresh = false) {
    if (goal !== '种草' && goal !== '转化') throw new Error('goal 参数须为「种草」或「转化」');
    const cacheKey = `goal:${brandId}:${goal}`;
    if (!refresh) {
      const cached = await this.prisma.partnerPushAnalysis.findUnique({ where: { cacheKey } });
      if (cached && Date.now() - cached.updatedAt.getTime() < 12 * 3600 * 1000) {
        return { ...(cached.payload as object), cached: true, generatedAt: cached.updatedAt.toISOString() };
      }
    }

    const pushRows = await this.prisma.partnerPushNote.findMany({
      where: { brandId, noteId: { not: null }, isDead: false, goal },
      select: { noteId: true, title: true, topicTags: true, kosUserName: true },
    });
    const koxRows = await this.prisma.koxNote.findMany({
      where: { brandId, noteId: { in: pushRows.map((r) => r.noteId!) } },
      select: { noteId: true, exposure: true, views: true, likes: true, collects: true, comments: true, shares: true, engageCnt: true, publishTime: true },
    });
    const koxMap = new Map(koxRows.map((k) => [k.noteId, k]));
    const engageOf = (k: (typeof koxRows)[number]) =>
      k.engageCnt && k.engageCnt > 0 ? k.engageCnt : (k.likes ?? 0) + (k.collects ?? 0) + (k.comments ?? 0) + (k.shares ?? 0);

    interface Cand {
      noteId: string;
      title: string;
      kosUserName: string | null;
      topicTags: string[];
      exposure: number;
      views: number;
      engage: number;
      publishTime: string | null;
    }
    const cands: Cand[] = pushRows.map((r) => {
      const k = koxMap.get(r.noteId!);
      return {
        noteId: r.noteId!,
        title: r.title ?? '(无标题)',
        kosUserName: r.kosUserName,
        topicTags: r.topicTags ?? [],
        exposure: k?.exposure ?? 0,
        views: k?.views ?? 0,
        engage: k ? engageOf(k) : 0,
        publishTime: k?.publishTime?.toISOString() ?? null,
      };
    });
    if (!cands.length) throw new Error(`当前没有「${goal}」目标的已发布笔记（选题底表匹配后自动出现）`);

    const maxE = Math.max(...cands.map((c) => c.exposure), 1);
    const maxV = Math.max(...cands.map((c) => c.views), 1);
    const maxG = Math.max(...cands.map((c) => c.engage), 1);
    for (const c of cands) {
      (c as Cand & { score: number }).score = Math.round(((0.4 * c.exposure) / maxE + (0.3 * c.views) / maxV + (0.3 * c.engage) / maxG) * 1000) / 10;
    }
    const top = [...cands].sort((a, b) => (b as Cand & { score: number }).score - (a as Cand & { score: number }).score).slice(0, 10) as (Cand & { score: number })[];
    const avg = (sel: (c: Cand) => number) => (cands.length ? Math.round(cands.reduce((s, c) => s + sel(c), 0) / cands.length) : 0);

    const dossiers: string[] = [];
    const topNotes: Array<Cand & { score: number; content: string; tags: string[]; coverDesc: string; coverUrl: string | null }> = [];
    for (let i = 0; i < top.length; i++) {
      const t = top[i];
      const scrape = await this.scrapeByNoteId(brandId, t.noteId);
      const coverDesc = i < 8 ? await this.describeCover(scrape?.coverUrl ?? '') : '';
      const entry = { ...t, content: scrape?.content ?? '', tags: scrape?.tags ?? [], coverDesc, coverUrl: scrape?.coverUrl ?? null };
      topNotes.push(entry);
      dossiers.push(
        [
          `${i + 1}. 《${scrape?.title || t.title}》（${t.kosUserName ?? '-'}｜${t.topicTags.join('、') || '未分类'}）`,
          `数据：曝光 ${t.exposure.toLocaleString()} / 阅读 ${t.views.toLocaleString()} / 互动 ${t.engage.toLocaleString()}`,
          scrape?.content
            ? `正文：${scrape.content.slice(0, 500)}${scrape.tags.length ? ` 话题：${scrape.tags.map((x) => `#${x}`).join(' ')}` : ''}`
            : '正文：（获取失败）',
          coverDesc ? `封面：${coverDesc}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      if (i < top.length - 1) await new Promise((ok) => setTimeout(ok, 1200));
    }

    // 正文全军覆没 = XHS 对服务器 IP 限流中（302→rednote.com 空壳）：不产劣质拆解、不落 12h 缓存
    if (topNotes.every((t) => !t.content)) {
      throw new Error('XHS 正文抓取被限流（服务器 IP 临时封禁中），请稍后再试');
    }

    const goalLens =
      goal === '种草'
        ? {
            intro: '种草笔记的使命是激发兴趣、建立好感与向往，让用户「想要这台车/这种生活方式」：靠场景代入、情绪共鸣、审美与体验描述，而不是报价和政策。',
            titleAsk: '标题公式侧重：人群/场景标签 + 车型卖点 + 情绪或体验价值词（如「开了才知道」「后悔没早买」），怎么勾起「想看看」的冲动。',
            contentAsk: '内容公式侧重：痛点或场景引入 → 卖点/体验讲解（颜色、内饰、智能、续航等）→ 风格化描述与生活代入 的推进结构。',
            endingAsk: '文末引导侧重：互动提问（求意见/二选一）、收藏备用、关注看更多等轻量互动指令，而非报价留资。',
            imageAsk: '配图公式侧重：真实感/氛围感封面、车身美学构图、色调风格、文字设计如何服务「种草氛围」。',
          }
        : {
            intro: '转化笔记的使命是促成行动：算账对比、政策钩子、限时权益、留资到店指令，让用户「现在就问/现在就订」。',
            titleAsk: '标题公式侧重：人群 + 车型/政策 + 行动指令或利益点（如「12月政策」「补贴」「下订」），怎么把「能省多少/怎么操作」说进标题。',
            contentAsk: '内容公式侧重：政策/权益拆解 → 价格对比算账 → 购买路径与门槛 → 行动指引 的推进结构。',
            endingAsk: '文末引导侧重：留资、私信、到店预约、限时紧迫感等明确行动指令。',
            imageAsk: '配图公式侧重：政策海报式封面、数字/权益大字、对比表格等让利益点一眼可读的设计。',
          };

    const system = [
      `你是小红书内容策略分析师，为汽车经销商运营团队做笔记复盘。下面是账号矩阵中「${goal}」类笔记里表现最好的 10 篇（按 曝光+阅读+互动 综合分排序）。${goalLens.intro}`,
      '请提炼这批笔记的共性写作公式，严格输出一个 JSON 对象（双引号字符串，不要反引号/代码块），四个键：title、content、ending、images，值都是纯文本（用 \\n 换行）。',
      '每个维度第一行以【】给出共性公式命名（如【标题公式：人群+车型+行动指令】），随后 2~5 行拆解：公式构成、多篇笔记中的具体印证（引用真实标题/正文片段）、可复用要点。',
      '风格：干货拆解，具体引用输入中的真实内容，禁止空话；每个维度不超过 220 字。',
      '不要输出 JSON 以外的任何文字。',
    ].join('\n');
    const user = [
      `以下是「${goal}」目标全部 ${cands.length} 篇已发布笔记（全量篇均：曝光 ${avg((c) => c.exposure).toLocaleString()} / 阅读 ${avg((c) => c.views).toLocaleString()} / 互动 ${avg((c) => c.engage).toLocaleString()}）中综合分 Top10：`,
      '',
      dossiers.join('\n\n'),
      '',
      '四个维度的拆解要求：',
      `1. title：${goalLens.titleAsk}`,
      `2. content：${goalLens.contentAsk}`,
      `3. ending：${goalLens.endingAsk}`,
      `4. images：${goalLens.imageAsk}`,
    ].join('\n');

    const dims = await this.ai.chatJson<NoteDims>(system, user, 0.4, 2000, { brandId });
    if (!dims?.title) throw new Error('LLM 输出解析失败，请重试');

    const payload = {
      goal,
      scope: { total: cands.length },
      contrast: {
        top: {
          exposure: Math.round(top.reduce((s, t) => s + t.exposure, 0) / top.length),
          views: Math.round(top.reduce((s, t) => s + t.views, 0) / top.length),
          engage: Math.round(top.reduce((s, t) => s + t.engage, 0) / top.length),
        },
        all: { exposure: avg((c) => c.exposure), views: avg((c) => c.views), engage: avg((c) => c.engage) },
      },
      topNotes: topNotes.map((t) => ({
        noteId: t.noteId,
        title: t.title,
        kosUserName: t.kosUserName,
        topicTags: t.topicTags,
        exposure: t.exposure,
        views: t.views,
        engage: t.engage,
        score: t.score,
        publishTime: t.publishTime,
        coverUrl: t.coverUrl,
      })),
      dims,
    };
    await this.prisma.partnerPushAnalysis.upsert({
      where: { cacheKey },
      create: { brandId, cacheKey, kind: 'goal', payload, model: 'llm' },
      update: { payload, updatedAt: new Date() },
    });
    const okDossiers = topNotes.filter((t) => t.content).length;
    this.logger.log(`「${goal}」板块拆解完成 brand${brandId} 全量${cands.length}篇 Top10正文命中${okDossiers}/10`);
    return { ...payload, cached: false, generatedAt: new Date().toISOString() };
  }

  // ── AI 目标+选题分类兜底：底表未命中的已发布笔记，抓正文让 LLM 判种草/转化 + 选题写回 ──
  // 权威口径优先级：选题底表（Excel 台账）标题命中 > AI 分类；本方法只补空（goal 为空或 topicTags 为空的行）。
  // 选题体系从底表动态聚合（选题名 + 该选题的目标倾向），底表重导入后分类目标自动跟随。
  // 「未定」goal 也落库防反复重试；无 noteUrl（T+1 走查未覆盖）的行本轮跳过下轮再试。
  // 抓取防护（12-22 实测连续 ~50 页后 XHS 对服务器 IP 限流重定向 rednote.com）：2.5s 限速 + 连续 5 次抓空即中止本轮。
  // titleOnly 模式：只按标题分类不抓正文（IP 被限流时的先手覆盖），拿不准的不写库留空，
  // 待 IP 恢复后由正文模式精分（正文模式才允许落「未定」）。
  async classifyGoals(
    brandId: number,
    limit = 25,
    titleOnly = false,
  ): Promise<{ pending: number; scraped: number; classified: number; undecided: number; topics: number; throttled: boolean; remaining: number }> {
    // 队列 = 缺 goal 或缺选题的已发布活笔记（底表命中行两者都有，不会进队）
    const nullGoal = await this.prisma.partnerPushNote.findMany({
      where: {
        brandId,
        noteId: { not: null },
        isDead: false,
        OR: [{ goal: null }, { goal: '未定' }, { topicTags: { isEmpty: true } }],
      },
      select: { noteId: true, title: true, goal: true, topicTags: true },
    });
    if (!nullGoal.length) return { pending: 0, scraped: 0, classified: 0, undecided: 0, topics: 0, throttled: false, remaining: 0 };

    // 选题体系：底表按选题聚合出目标倾向（作 LLM 提示），选题名须逐字使用
    const rules = await this.prisma.partnerPushTopicRule.findMany({
      where: { brandId },
      select: { topic: true, noteGoal: true },
    });
    const topicAgg = new Map<string, { seeding: number; conversion: number }>();
    for (const r of rules) {
      if (!r.topic) continue;
      const cur = topicAgg.get(r.topic) ?? { seeding: 0, conversion: 0 };
      if (r.noteGoal === '种草') cur.seeding += 1;
      else if (r.noteGoal === '转化') cur.conversion += 1;
      topicAgg.set(r.topic, cur);
    }
    const topicList = [...topicAgg.entries()].map(([name, v]) => ({
      name,
      hint: v.seeding === v.conversion ? '目标两者皆可' : v.seeding > v.conversion ? '目标多为种草' : '目标多为转化',
    }));
    const validTopics = new Set(topicList.map((t) => t.name));

    const items: { noteId: string; title: string; content: string; curGoal: string | null; hasTags: boolean }[] = [];
    let throttled = false;
    if (titleOnly) {
      // 仅标题：不抓页面不依赖 noteUrl，直接全量进批（上限 400 防单请求过大）
      for (const r of nullGoal.slice(0, 400)) {
        items.push({ noteId: r.noteId!, title: r.title ?? '', content: '', curGoal: r.goal, hasTags: (r.topicTags ?? []).length > 0 });
      }
    } else {
      // 只抓有新鲜 noteUrl 的（直构 URL 拿不到 og meta），防无 URL 行占满 take 名额饿死可抓行
      const kox = await this.prisma.koxNote.findMany({
        where: { brandId, noteId: { in: nullGoal.map((r) => r.noteId!) }, noteUrl: { not: null } },
        select: { noteId: true },
      });
      const withUrl = new Set(kox.map((k) => k.noteId));
      const cands = nullGoal.filter((r) => withUrl.has(r.noteId!)).slice(0, limit);
      let consecutiveMiss = 0;
      for (const r of cands) {
        const scrape = await this.scrapeByNoteId(brandId, r.noteId!);
        if (scrape?.content || scrape?.title) {
          consecutiveMiss = 0;
          items.push({
            noteId: r.noteId!,
            title: scrape.title || r.title || '',
            content: (scrape.content ?? '').slice(0, 300),
            curGoal: r.goal,
            hasTags: (r.topicTags ?? []).length > 0,
          });
        } else {
          consecutiveMiss += 1;
          if (consecutiveMiss >= 5) {
            // 连续抓空 = IP 被限流（单篇偶发失败不会连着 5 次），中止本轮防止把封禁坐实
            throttled = true;
            break;
          }
        }
        await new Promise((ok) => setTimeout(ok, 2500));
      }
    }

    let classified = 0;
    let undecided = 0;
    let topicsWritten = 0;
    if (items.length) {
      const systemBase = [
        '你是小红书汽车营销笔记的内容目标与选题分类器。对每篇笔记输出两项：',
        '一、goal（内容目标）：',
        '- 种草：激发兴趣与向往。特征：场景代入、情绪共鸣、审美/体验描述（车漆颜色、内饰、生活方式），文末是轻互动（投票/求意见/收藏），基本不谈价格政策。',
        '- 转化：促成行动。特征：政策/补贴/限时权益、首付月供算账、价格数字对比、留资私信到店指令、结尾催行动。',
        '二、topic（笔记选题）：只能从下列选题中选，逐字使用选题名：',
        ...topicList.map((t) => `- ${t.name}（${t.hint}）`),
        '判断以正文为主、标题为辅；两类特征混合时看结尾在催什么。带「已知目标」的笔记 goal 照抄该值。信息不足以判断时输出「未定」；选题都不贴切时 topic 输出「未定」。',
      ].join('\n');
      for (let i = 0; i < items.length; i += 20) {
        const chunk = items.slice(i, i + 20);
        const system = `${systemBase}\n严格输出一个 JSON 对象（双引号字符串，不要反引号/代码块）：{"results":[{"idx":输入编号数字,"goal":"种草或转化或未定","topic":"选题名或未定"}]}，每篇一条共 ${chunk.length} 条，不要输出其他文字。`;
        const user = chunk
          .map(
            (it, idx) =>
              `${i + idx + 1}. [${it.noteId}]${it.curGoal === '种草' || it.curGoal === '转化' ? `（已知目标：${it.curGoal}）` : ''} 《${it.title}》\n${it.content || '（正文缺失，按标题判断）'}`,
          )
          .join('\n\n');
        try {
          const out = await this.ai.chatJson<{ results?: { idx?: number; noteId?: string; goal?: string; topic?: string }[] }>(system, user, 0.2, 2600, { brandId });
          // 序号优先（LLM 对小数字最可靠），noteId 精确匹配兜底；两者都取不到按位置对齐
          const byIdx = new Map<number, { noteId?: string; goal?: string; topic?: string }>();
          for (const r of out?.results ?? []) if (r?.idx && r.idx >= 1 && r.idx <= chunk.length) byIdx.set(r.idx, r);
          for (let j = 0; j < chunk.length; j++) {
            const r = byIdx.get(j + 1) ?? (out?.results ?? [])[j];
            const it = chunk[j];
            const noteId = r?.noteId && chunk.some((c) => c.noteId === r.noteId) ? r.noteId : it.noteId;
            const goal = r?.goal === '种草' || r?.goal === '转化' ? r.goal : '未定';
            // 选题名严格精确匹配（防幻觉新选题名）
            const topic = r?.topic && validTopics.has(r.topic) ? r.topic : null;
            // 只补空：goal 空或「未定」可写（未定可被正文升级），已有确定值不动；topicTags 已有不动
            const goalWritable = !it.curGoal || it.curGoal === '未定';
            const upd: { goal?: string; topicTags?: string[] } = {};
            if (goalWritable && goal !== '未定' && goal !== it.curGoal) upd.goal = goal;
            if (!it.hasTags && topic) upd.topicTags = [topic];
            // 仅标题模式拿不准的不写库：留空等 IP 恢复后正文精分（正文模式才落「未定」防重试）
            if (titleOnly && goal === '未定' && !topic) continue;
            if (goalWritable && !it.curGoal && !titleOnly && goal === '未定') upd.goal = '未定';
            if (!Object.keys(upd).length) continue;
            const res = await this.prisma.partnerPushNote.updateMany({ where: { brandId, noteId }, data: upd });
            if (res.count) {
              if (upd.goal && upd.goal !== '未定') classified += 1;
              else if (upd.goal === '未定') undecided += 1;
              if (upd.topicTags) topicsWritten += 1;
            }
          }
        } catch (e) {
          this.logger.warn(`AI目标分类批次失败（${chunk.length}篇）: ${(e as Error).message}`);
        }
      }
    }
    const remaining = await this.prisma.partnerPushNote.count({
      where: {
        brandId,
        noteId: { not: null },
        isDead: false,
        OR: [{ goal: null }, { goal: '未定' }, { topicTags: { isEmpty: true } }],
      },
    });
    this.logger.log(
      `AI目标选题分类 brand${brandId}: 待分类${nullGoal.length} 抓取${items.length}${throttled ? '（IP限流中止）' : ''} 目标确定${classified} 目标未定${undecided} 选题${topicsWritten} 剩余${remaining}`,
    );
    return { pending: nullGoal.length, scraped: items.length, classified, undecided, topics: topicsWritten, throttled, remaining };
  }
}

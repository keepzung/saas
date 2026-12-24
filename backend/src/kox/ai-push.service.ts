import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { withXhsProxy } from '../common/xhs-fetch';
import { NoteAnalysisService } from './note-analysis.service';

const BASE = 'https://partner.xiaohongshu.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// 素材推送页状态枚举（partner 内容管理→素材推送）
export const PUSH_STATUS_NAMES: Record<number, string> = {
  1: '草稿',
  2: '已推送',
  3: '审核中',
  4: '审核通过',
  5: '审核拒绝',
  6: '发布成功',
  7: '发布失败',
  8: '定时待发布',
};

export class PartnerPushCookieExpiredError extends Error {
  constructor() {
    super('素材推送拉取源登录态已失效，请更新 PartnerPushConfig.cookie');
    this.name = 'PartnerPushCookieExpiredError';
  }
}

interface RawRow {
  [key: string]: unknown;
}

/**
 * AI 笔记推送监测（特斯拉 brand6）：
 * partner 内容管理→素材推送 的素材行按创建账号隔离，须用 PartnerPushConfig
 * 持有的登录态（能看见目标创建人如「李璐」的素材）拉取 note/page，
 * 落库 PartnerPushNote；noteId 有值 = 已发布，可 join KoxNote 取发布表现。
 */
@Injectable()
export class AiPushService {
  private readonly logger = new Logger(AiPushService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly noteAnalysis: NoteAnalysisService,
  ) {}

  /** 调 partner /api/edith/note/page（带 401/登录态失效识别与一次重读重试） */
  private async notePage(cookie: string, body: Record<string, unknown>): Promise<{ dataList: RawRow[]; total: number; aigcCount: number }> {
    let res: Response;
    try {
      res = await fetch(`${BASE}/api/edith/note/page`, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
          'User-Agent': UA,
          Origin: BASE,
          Referer: `${BASE}/partner/materia-manage`,
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(`素材推送网络错误: ${(error as Error).message}`);
    }
    const j = (await res.json().catch(() => ({}))) as {
      code?: number;
      success?: boolean;
      msg?: string;
      data?: { dataList?: RawRow[]; total?: number; aigcCount?: number };
    };
    // partner 会话全天抖动：902/903 登录过期按 cookie 失效处理（调用方决定是否重读重试）
    if (res.status === 401 || res.status === 403 || j.code === 902 || j.code === 903 || /登[录出]|过期/.test(j.msg ?? '')) {
      throw new PartnerPushCookieExpiredError();
    }
    if (j.code !== 0 && j.success !== true) {
      throw new Error(`素材推送接口错误 code=${j.code} msg=${j.msg}（HTTP ${res.status}）`);
    }
    return {
      dataList: j.data?.dataList ?? [],
      total: j.data?.total ?? 0,
      aigcCount: j.data?.aigcCount ?? 0,
    };
  }

  // ── 字段归一化：平台行字段名未在真实数据上验证过（拉到数据前为空列表），
  //    按 UI 列名推多个候选键，原始行整体存 rawJson 以便后续无损重摊 ──
  private static pick(row: RawRow, keys: string[]): unknown {
    for (const k of keys) {
      const v = row[k];
      if (v != null && v !== '') return v;
    }
    return undefined;
  }

  private static asString(row: RawRow, keys: string[]): string | undefined {
    const v = AiPushService.pick(row, keys);
    return v == null ? undefined : String(v);
  }

  private static asInt(row: RawRow, keys: string[]): number | undefined {
    const v = AiPushService.pick(row, keys);
    const n = Number(v);
    return v == null || Number.isNaN(n) ? undefined : n;
  }

  private static asDate(row: RawRow, keys: string[]): Date | undefined {
    const v = AiPushService.pick(row, keys);
    if (v == null) return undefined;
    const n = Number(v);
    const d = n > 1e12 ? new Date(n) : n > 1e9 ? new Date(n * 1000) : new Date(String(v));
    return Number.isNaN(d.getTime()) ? undefined : d;
  }

  // 创建人字段形如「李璐(685a18fe...)」，剥掉括号内 userId 后缀
  private static creator(s?: string): string {
    return (s ?? '').replace(/\(.*$/, '').trim();
  }

  private normalize(brandId: number, row: RawRow) {
    const materialId =
      AiPushService.asString(row, ['materialId', 'agentMaterialId', 'id', 'proxyMaterialId']) ?? '';
    const materialType = AiPushService.asInt(row, ['materialType', 'contentType']);
    const userType = AiPushService.asInt(row, ['userType']);
    return {
      brandId,
      materialId,
      uploadBatchId: AiPushService.asString(row, ['uploadBatchId', 'batchCode', 'batchId']),
      title: AiPushService.asString(row, ['title', 'noteTitle', 'materialTitle'])?.trim(),
      noteId: AiPushService.asString(row, ['noteId', 'noteMaterialId', 'materialNoteId']),
      coverUrl: AiPushService.asString(row, ['coverUrl', 'noteImage', 'cover', 'coverImage']),
      contentType: materialType === 2 ? '视频' : materialType === 1 ? '图文' : undefined,
      productionType: AiPushService.asInt(row, ['productionType', 'materialProductionType']),
      pushStatus: AiPushService.asInt(row, ['pushStatus', 'status']),
      kosUserId: AiPushService.asString(row, ['kosUserId', 'kosAccountId', 'kosUserIds']),
      kosUserName: AiPushService.asString(row, ['kosUserName', 'kosAccountName', 'kosUserNames']),
      pushAccountId: AiPushService.asString(row, ['pushAccountId', 'sellerAccountId', 'accountId']),
      pushAccountName: AiPushService.asString(row, ['pushAccountName', 'accountName', 'sellerAccountName']),
      customerName: AiPushService.asString(row, ['customerName', 'customerUserName']),
      promotionIdentity: userType === 1 ? '品牌账号' : userType != null ? '员工账号' : undefined,
      preReviewStatus: AiPushService.asString(row, ['preReviewStatus', 'pretrialStatus', 'preAuditStatus']),
      scheduledTime: AiPushService.asDate(row, ['scheduledTime', 'timingPublishTime']),
      publishTime: AiPushService.asDate(row, ['publishTime', 'publishDate', 'notePublishTime']),
      creatorName: AiPushService.creator(AiPushService.asString(row, ['creatorName', 'createUser', 'creator'])),
      lastOperatorName: AiPushService.creator(AiPushService.asString(row, ['lastOperatorName', 'lastUpdateUser'])),
      lastOperateAt: AiPushService.asDate(row, ['lastOperateAt', 'lastOperateTime', 'updateTime', 'lastUpdateTime']),
      rawJson: row as object,
    };
  }

  /** 拉取并落库推送素材（只落 config.creatorName 指定创建人的素材；未配置则全量） */
  async sync(brandId = 6): Promise<{ pulled: number; upserted: number; total: number }> {
    const config = await this.prisma.partnerPushConfig.findUnique({ where: { brandId } });
    if (!config || !config.active || !config.cookie) {
      throw new Error('未配置 PartnerPushConfig（素材推送拉取源 cookie），请先配置再同步');
    }
    const statuses = ['1', '2', '3', '4', '5', '6', '7', '8'];
    const base: Record<string, unknown> = { pushStatus: statuses, pageIndex: 1, pageSize: 100 };
    if (config.creatorName) base.creatorName = config.creatorName;

    const run = async () => {
      const first = await this.notePage(config.cookie, base);
      const pages = Math.min(20, Math.ceil(first.total / 100) || 1);
      const rows = [...first.dataList];
      for (let p = 2; p <= pages; p++) {
        const r = await this.notePage(config.cookie, { ...base, pageIndex: p });
        rows.push(...r.dataList);
      }
      return { rows, total: first.total };
    };

    let rows: RawRow[];
    let total: number;
    try {
      ({ rows, total } = await run());
    } catch (e) {
      if (!(e instanceof PartnerPushCookieExpiredError)) throw e;
      // 会话抖动重试：60s TTL 的注册表不适用（独立配置表），直接重读一次再试
      const fresh = await this.prisma.partnerPushConfig.findUnique({ where: { brandId } });
      if (!fresh?.cookie || fresh.cookie === config.cookie) throw e;
      const retry = await this.notePage(fresh.cookie, base).then(async (first) => {
        const pages = Math.min(20, Math.ceil(first.total / 100) || 1);
        const rs = [...first.dataList];
        for (let p = 2; p <= pages; p++) {
          const r = await this.notePage(fresh.cookie, { ...base, pageIndex: p });
          rs.push(...r.dataList);
        }
        return { rows: rs, total: first.total };
      });
      ({ rows, total } = retry);
    }

    let upserted = 0;
    // 排除名单（如全国账户）：这些账号的推送不纳入 AI 笔记分析
    const exclude = new Set(config.excludeKosUserIds ?? []);
    // 现存行（noteId 变更检测：平台把素材改挂到新笔记时，旧判死标记不带到新笔记）
    const existingByMaterial = new Map(
      (
        await this.prisma.partnerPushNote.findMany({
          where: { brandId },
          select: { materialId: true, noteId: true, isDead: true },
        })
      ).map((e) => [e.materialId, e]),
    );
    for (const raw of rows) {
      const n = this.normalize(brandId, raw);
      if (!n.materialId) continue; // 无唯一标识的行跳过
      // 接口的 creatorName 参数实测不生效（返回代理商全量素材），本地按目标创建人过滤
      if (config.creatorName && n.creatorName !== config.creatorName) continue;
      if (n.kosUserId && exclude.has(n.kosUserId)) continue;
      const prev = existingByMaterial.get(n.materialId);
      const payload =
        prev?.isDead && prev.noteId && prev.noteId !== n.noteId
          ? { ...n, isDead: false, deadBy: null }
          : n;
      await this.prisma.partnerPushNote.upsert({
        where: { brandId_materialId: { brandId, materialId: n.materialId } },
        create: n,
        update: payload,
      });
      upserted += 1;
    }
    // 清理历史上误入的非目标创建人行（如曾未过滤全量落库）+ 排除账号的历史行
    const removed = config.creatorName
      ? await this.prisma.partnerPushNote.deleteMany({
          where: {
            brandId,
            OR: [
              { creatorName: { not: config.creatorName } },
              ...(exclude.size ? [{ kosUserId: { in: [...exclude] } }] : []),
            ],
          },
        })
      : exclude.size
        ? await this.prisma.partnerPushNote.deleteMany({ where: { brandId, kosUserId: { in: [...exclude] } } })
        : null;
    const tagged = await this.applyTopicRules(brandId);
    // AI 目标分类兜底：底表未命中的已发布笔记小批量抓正文判种草/转化（大批量回补走 classify-goals 端点）；
    // 失败不影响同步主链
    let aiClassified = 0;
    try {
      const ai = await this.noteAnalysis.classifyGoals(brandId, 12);
      aiClassified = ai.classified;
    } catch (e) {
      this.logger.warn(`AI目标分类兜底失败: ${(e as Error).message}`);
    }
    const reconciled = await this.reconcileUids(brandId);
    await this.prisma.partnerPushConfig.update({
      where: { brandId },
      data: { lastSyncAt: new Date(), lastError: null },
    });
    this.logger.log(
      `brand${brandId} 素材推送同步: 平台total=${total} 拉取=${rows.length} 落库=${upserted}${removed ? ` 清理=${removed.count}` : ''}${tagged ? ` 底表打标=${tagged}` : ''}${aiClassified ? ` AI目标分类=${aiClassified}` : ''}${reconciled.fixed ? ` UID核对修正=${reconciled.fixed}` : ''}${reconciled.dead ? ` 标死=${reconciled.dead}` : ''}`,
    );
    return { pulled: rows.length, upserted, total };
  }

  // 标题归一（去空白+小写），底表匹配与 UID 核对共用
  private static normTitle(s?: string | null): string {
    return (s ?? '').replace(/\s+/g, '').toLowerCase();
  }

  /** 未发布行的归日时间：平台行 createTime（素材创建=推送批次时间，北京时间字符串）优先，
   *  同步断档后补录也能归到真实推送日；老行 rawJson 无该字段时回退 createdAt（落库时间） */
  private static pushTimeOf(r: { rawJson?: unknown; createdAt: Date }): Date {
    const s = (r.rawJson as { createTime?: unknown } | null)?.createTime;
    if (typeof s === 'string' && s.trim()) {
      const d = new Date(`${s.trim().replace(' ', 'T')}+08:00`);
      if (!Number.isNaN(d.getTime())) return d;
    }
    return r.createdAt;
  }

  /** 底表自动打标：未打标行按标题匹配 PartnerPushTopicRule，写入选题/人群标签 + goal（种草/转化）。
   *  已打标但 goal 为空的行（goal 列后加的历史行）也重新匹配补 goal；底表 noteGoal 更新后同样自愈 */
  private async applyTopicRules(brandId: number): Promise<number> {
    const rules = await this.prisma.partnerPushTopicRule.findMany({ where: { brandId } });
    if (!rules.length) return 0;
    const byExact = new Map(rules.map((r) => [r.title, r]));
    const byNorm = new Map(rules.map((r) => [AiPushService.normTitle(r.title), r]));
    const rows = await this.prisma.partnerPushNote.findMany({
      where: { brandId, OR: [{ topicTags: { isEmpty: true } }, { goal: null }] },
      select: { id: true, title: true, topicTags: true, audienceTags: true, goal: true },
    });
    let tagged = 0;
    for (const row of rows) {
      const t = row.title ?? '';
      const rule = byExact.get(t) ?? byNorm.get(AiPushService.normTitle(t));
      if (!rule) continue;
      const freshTags = row.topicTags.length === 0;
      const freshAudience = row.audienceTags.length === 0 && !!rule.audience;
      // 底表 noteGoal 是权威口径：与现值不同即覆盖（可纠正 AI 分类的「未定」/误分）
      const freshGoal = !!rule.noteGoal && row.goal !== rule.noteGoal;
      if (!freshTags && !freshAudience && !freshGoal) continue;
      await this.prisma.partnerPushNote.update({
        where: { id: row.id },
        data: {
          ...(freshTags ? { topicTags: [rule.topic] } : {}),
          ...(freshAudience ? { audienceTags: [rule.audience!] } : {}),
          ...(freshGoal ? { goal: rule.noteGoal! } : {}),
        },
      });
      tagged += 1;
    }
    return tagged;
  }

  /** UID 核对 + 删帖判定。
   *  KOS 删除笔记后，partner 素材推送行永远停留在「发布成功」、我们的 KoxNote 表也只增不删，
   *  平台侧没有任何删除标记可拉，唯一权威信号 = 笔记从聚光「商业内容管理」列表消失：
   *  KoxContentNoteDaily 是每日走查逐笔记单日行（顶部约 3000 篇、按发布时间倒序），
   *  活笔记每个采集日都会新增一行，删帖后立即断流。分三层处理：
   *  L4（有走查行的笔记）：最后被走到日与最新采集日差 ≥2 天、账号当日仍被走查、
   *      发布 ≤20 天（走查窗口内）→ 标 isDead；差 =0 → 活（并撤历史误标，笔记复活自动恢复）。
   *  L1~L3（noteId 从未进 KoxNote 的）：KOS 删帖重发产生新 UID，partner 行仍挂旧 UID（死链 404）。
   *      L1 同账号+归一化标题精确匹配（重发未改标题）→ 取最新为活笔记；
   *      L2 同账号+归一化标题前 10 字重合（重发微调了标题）→ 取最新且未被其他素材占用；
   *      L3 都找不到且原 UID 已不在该账号视图 → 标 isDead（页面显示「已删除」，不再挂死链）。
   *  L5（XHS 直连探活，2026-12-16）：聚光列表对个别已删笔记会继续保留 0 曝光行（实测 12-14 发布
   *      的笔记 XHS 已 302→/404，但走查行连续 2 天仍在），行断流信号对此失明。
   *      对「走查行仍在 + 最新采集日单日曝光=0 + 发布满 48h」的疑点笔记（已删笔记的平台行次日冻结为
   *      0 曝光行，累计口径会漏掉删前已积累曝光的笔记），以及 gap≥1（L4 判据不足等待期）
   *      的笔记，用 PlatformSession 的 XHS 会话（家宽代理出口）直接打开笔记页复检：
   *      302→/404 errorCode=-510xxx = 已删（标 isDead+deadBy=probe，走查自愈不再撤销）；
   *      200 = 活（清 probe 误标）。会话缺失/跳登录 → 放弃本轮探活（宁可不判不误标）。
   *  保护期：noteId 时间戳在 48h 内的新笔记跳过 L3 死链判定（视图收录有 1~2 天延迟，防误判）。 */
  private async reconcileUids(brandId: number): Promise<{ checked: number; fixed: number; dead: number }> {
    const rows = await this.prisma.partnerPushNote.findMany({
      where: { brandId, noteId: { not: null } },
      select: { id: true, materialId: true, noteId: true, title: true, kosUserId: true, isDead: true, deadBy: true },
    });
    if (!rows.length) return { checked: 0, fixed: 0, dead: 0 };
    const kosIds = [...new Set(rows.map((r) => r.kosUserId).filter(Boolean))] as string[];
    const notes = await this.prisma.koxNote.findMany({
      where: { brandId, account: { authorId: { in: kosIds } } },
      select: {
        noteId: true,
        title: true,
        publishTime: true,
        exposure: true,
        noteUrl: true,
        account: { select: { authorId: true } },
      },
    });
    // 按账号分组：noteId 集合 + 归一化标题索引 + 按发布时间升序的候选列表
    interface AccNotes {
      ids: Set<string>;
      byNormTitle: Map<string, { noteId: string; at: number }[]>;
      all: { noteId: string; norm: string; at: number }[];
    }
    const byAcc = new Map<string, AccNotes>();
    const pubAtByNote = new Map<string, number>(); // noteId → 发布时间 ms（L4 走查窗口判定用）
    for (const k of notes) {
      const key = k.account?.authorId ?? '';
      const acc: AccNotes =
        byAcc.get(key) ?? { ids: new Set<string>(), byNormTitle: new Map(), all: [] };
      const norm = AiPushService.normTitle(k.title);
      acc.ids.add(k.noteId);
      const tList = acc.byNormTitle.get(norm) ?? [];
      tList.push({ noteId: k.noteId, at: k.publishTime?.getTime() ?? 0 });
      acc.byNormTitle.set(norm, tList);
      acc.all.push({ noteId: k.noteId, norm, at: k.publishTime?.getTime() ?? 0 });
      byAcc.set(key, acc);
      if (!pubAtByNote.has(k.noteId)) pubAtByNote.set(k.noteId, k.publishTime?.getTime() ?? 0);
    }
    for (const acc of byAcc.values()) {
      acc.byNormTitle.forEach((l) => l.sort((a, b) => a.at - b.at));
      acc.all.sort((a, b) => a.at - b.at);
    }

    // ── L4 删帖判定数据准备（聚光列表消失信号，见方法头注释）──
    const DAY_MS = 24 * 3600 * 1000;
    const WALK_WINDOW_MS = 20 * DAY_MS; // 每日走查=发布时间倒序顶部约3000篇，≈20天窗口
    const latestAgg = await this.prisma.koxContentNoteDaily.aggregate({
      where: { brandId },
      _max: { day: true },
    });
    const latestDay = latestAgg._max.day;
    // 采集健康门：最新采集日行数过少 = 当日走查失败/半量，此时不判不撤（防误杀）
    const dailyHealthy =
      !!latestDay &&
      (await this.prisma.koxContentNoteDaily.count({ where: { brandId, day: latestDay } })) >= 1500;
    const lastDayByNote = new Map<string, Date>();
    const coveredAccIds = new Set<string>(); // 当日仍有走查行的账号（账号未沉到走查窗口外）
    const impByNoteLatest = new Map<string, number>(); // 最新采集日单日曝光（删帖疑点判定用：已删笔记的平台行保留但次日冻结为 0 曝光行）
    if (latestDay) {
      const noteIdsAll = rows.map((r) => r.noteId!);
      for (let i = 0; i < noteIdsAll.length; i += 500) {
        const grouped = await this.prisma.koxContentNoteDaily.groupBy({
          by: ['noteId'],
          where: { brandId, noteId: { in: noteIdsAll.slice(i, i + 500) } },
          _max: { day: true },
        });
        for (const g of grouped) if (g._max.day) lastDayByNote.set(g.noteId, g._max.day);
      }
      const latestNoteIds = new Set(
        (
          await this.prisma.koxContentNoteDaily.findMany({
            where: { brandId, day: latestDay },
            select: { noteId: true },
          })
        ).map((r) => r.noteId),
      );
      for (const [accId, acc] of byAcc) {
        if (acc.all.some((n) => latestNoteIds.has(n.noteId))) coveredAccIds.add(accId);
      }
      for (let i = 0; i < noteIdsAll.length; i += 500) {
        const lr = await this.prisma.koxContentNoteDaily.findMany({
          where: { brandId, day: latestDay, noteId: { in: noteIdsAll.slice(i, i + 500) } },
          select: { noteId: true, impNum: true },
        });
        for (const b of lr) impByNoteLatest.set(b.noteId, (impByNoteLatest.get(b.noteId) ?? 0) + b.impNum);
      }
    }

    // 小红书 noteId 前 8 位 hex = 创建时间（秒级），解析失败按无穷老处理（允许死链判定）
    const noteTime = (id: string): number => {
      const n = parseInt(id.slice(0, 8), 16);
      return Number.isNaN(n) ? 0 : n * 1000;
    };
    const DEAD_GRACE_MS = 48 * 3600 * 1000;

    let fixed = 0;
    let dead = 0;
    const takenNoteIds = new Set(rows.map((r) => r.noteId!)); // 防两个素材绑到同一篇笔记
    // L5 探活候选（走查信号判不了/判不足的疑点，循环里收集，结束后复检）
    const probeCandidates: { row: (typeof rows)[number]; noteUrl: string; why: string }[] = [];
    const koxById = new Map(notes.map((k) => [k.noteId, k]));
    for (const r of rows) {
      const acc = byAcc.get(r.kosUserId ?? '');
      // L4 列表消失判定：有走查行的笔记（已收割进 KoxNote 后 KOS 再删，L1~L3 对此失明——表里行还在）
      const last = lastDayByNote.get(r.noteId!);
      if (last && latestDay && acc) {
        if (!dailyHealthy) continue; // 当日走查失败/半量：不判不撤
        const gap = Math.floor((latestDay.getTime() - last.getTime()) / DAY_MS);
        if (gap <= 0) {
          // 最近采集日仍在商业内容列表 = 活笔记；清历史误标（误标自愈，probe 权威标死除外）
          if (r.isDead && r.deadBy !== 'probe') {
            await this.prisma.partnerPushNote
              .update({ where: { id: r.id }, data: { isDead: false, deadBy: null } })
              .catch(() => undefined);
          }
          // 走查行仍在但最新采集日单日曝光=0 且发布满48h = 疑点（已删笔记的平台行保留但曝光冻结为0；
          // 累计曝光口径会漏掉删前已积累曝光的笔记），L5 探活复核
          const k = koxById.get(r.noteId!);
          const publishedAt = pubAtByNote.get(r.noteId!) ?? 0;
          if (
            !r.isDead &&
            k?.noteUrl &&
            publishedAt > 0 &&
            Date.now() - publishedAt >= DEAD_GRACE_MS &&
            !(impByNoteLatest.get(r.noteId!) ?? 0)
          ) {
            probeCandidates.push({ row: r, noteUrl: k.noteUrl, why: '走查行仍在但最新日曝光0' });
          } else if (r.isDead && r.deadBy === 'probe' && k?.noteUrl) {
            // probe 标死复检（防误标自愈：XHS 打开 200 即撤标）
            probeCandidates.push({ row: r, noteUrl: k.noteUrl, why: 'probe标死复检' });
          }
          continue;
        }
        const publishedAt = pubAtByNote.get(r.noteId!) ?? 0;
        const inWindow = publishedAt > 0 && latestDay.getTime() - publishedAt <= WALK_WINDOW_MS;
        if (gap >= 2 && inWindow && coveredAccIds.has(r.kosUserId!)) {
          // 连续≥2个采集日未出现在列表（账号当日仍被走查、笔记在走查窗口内）= 已删除
          if (!r.isDead) {
            await this.prisma.partnerPushNote.update({ where: { id: r.id }, data: { isDead: true, deadBy: 'walk' } });
            dead += 1;
            this.logger.log(
              `列表消失标死 material=${r.materialId} "${(r.title ?? '').slice(0, 24)}" ${r.noteId}（连续${gap}个采集日未在商业内容列表，KOS 删帖）`,
            );
          }
          continue; // 已标死的维持现状
        }
        // gap≥1 判据不足：L5 直连探活可提前定性（活→安心等回列表，死→立即标死）
        const k = koxById.get(r.noteId!);
        if (inWindow && coveredAccIds.has(r.kosUserId!) && !r.isDead && k?.noteUrl) {
          probeCandidates.push({ row: r, noteUrl: k.noteUrl, why: `走查行断流${gap}天` });
        }
        continue; // gap=1 判据不足：本轮不标不撤，等下一轮
      }
      if (!acc || !acc.ids.size) continue; // 账号不在监测视图范围：无法判定，保持平台 UID
      if (acc.ids.has(r.noteId!)) {
        // 平台 UID 在视图里且无走查行（走查通道启用前的老笔记）= 活笔记；清掉历史误标的 dead（probe 除外）
        if (r.isDead && r.deadBy !== 'probe') {
          await this.prisma.partnerPushNote
            .update({ where: { id: r.id }, data: { isDead: false, deadBy: null } })
            .catch(() => undefined);
        }
        continue;
      }
      // 平台 UID 不在视图：先尝试找回重发版
      const norm = AiPushService.normTitle(r.title);
      const exact = acc.byNormTitle.get(norm);
      const pickLatest = (list: { noteId: string; at: number }[]) => {
        for (let i = list.length - 1; i >= 0; i--) {
          const cand = list[i];
          if (cand.noteId !== r.noteId && !takenNoteIds.has(cand.noteId)) return cand;
        }
        return null;
      };
      let best = exact ? pickLatest(exact) : null;
      if (!best) {
        // L2 模糊：归一化标题前 10 字重合的候选（重发微调标题）
        const prefix = norm.slice(0, 10);
        if (prefix) {
          const fuzzy = acc.all.filter((c) => c.noteId !== r.noteId && !takenNoteIds.has(c.noteId) && c.norm.startsWith(prefix));
          best = pickLatest(fuzzy);
        }
      }
      if (best) {
        await this.prisma.partnerPushNote.update({
          where: { id: r.id },
          data: { noteId: best.noteId, isDead: false, deadBy: null },
        });
        takenNoteIds.add(best.noteId);
        fixed += 1;
        this.logger.log(
          `UID核对修正 material=${r.materialId} "${(r.title ?? '').slice(0, 24)}" ${r.noteId} → ${best.noteId}`,
        );
        continue;
      }
      // L3 找不到替代：新笔记在视图收录保护期内则不动（无法判定），否则标已删除
      const age = Date.now() - noteTime(r.noteId!);
      if (age < DEAD_GRACE_MS) continue;
      await this.prisma.partnerPushNote.update({ where: { id: r.id }, data: { isDead: true, deadBy: 'walk' } });
      dead += 1;
      this.logger.log(
        `UID核对标死 material=${r.materialId} "${(r.title ?? '').slice(0, 24)}" ${r.noteId}（视图已无此笔记且无重发替代）`,
      );
    }

    // ── L5 XHS 直连探活（见方法头注释）：走查信号判不了/判不足的疑点，直接打开笔记页定性 ──
    if (probeCandidates.length) {
      const probed = await this.probeXhsLiveness(probeCandidates);
      dead += probed.dead;
    }
    return { checked: rows.length, fixed, dead };
  }

  /** L5 探活执行：PlatformSession 的 XHS 会话（家宽代理出口）逐条打开笔记页。
   *  200=活（probe 误标撤除）；302→Location 含 /404 = 已删（标 isDead+deadBy=probe）；
   *  302→/login|/passport = 会话失效，立即中止本轮（宁可不判，不误标）。
   *  每轮上限 15 条 + 2.5s 间隔，防风控。 */
  private async probeXhsLiveness(
    candidates: { row: { id: number; materialId: string; title: string | null; noteId: string | null; isDead: boolean; deadBy: string | null }; noteUrl: string; why: string }[],
  ): Promise<{ dead: number }> {
    let cookie: string | null = null;
    try {
      const sess = await this.prisma.platformSession.findUnique({
        where: { platform_label: { platform: 'xhs', label: '默认' } },
        select: { status: true, storageState: true },
      });
      const st = sess?.storageState as { cookies?: { name?: string; value?: string }[] } | null;
      if (sess?.status === 'active' && st?.cookies?.length) {
        cookie = st.cookies.filter((c) => c.name && c.value).map((c) => `${c.name}=${c.value}`).join('; ');
      }
    } catch {
      cookie = null;
    }
    if (!cookie) {
      this.logger.warn(`L5探活跳过：无可用 xhs 会话（候选 ${candidates.length} 条留待走查信号判定）`);
      return { dead: 0 };
    }

    let dead = 0;
    let sessionDead = false;
    for (const cand of candidates.slice(0, 15)) {
      if (sessionDead) break;
      let verdict: 'alive' | 'dead' | 'unknown' = 'unknown';
      try {
        const res = (await fetch(cand.noteUrl, withXhsProxy(cand.noteUrl, {
          redirect: 'manual',
          signal: AbortSignal.timeout(15000),
          headers: {
            'User-Agent': UA,
            Cookie: cookie,
            Referer: 'https://www.xiaohongshu.com/',
            'Accept-Language': 'zh-CN,zh;q=0.9',
          },
        }) as Parameters<typeof fetch>[1])) as Response;
        const location = res.headers.get('location') ?? '';
        if (res.status === 200) verdict = 'alive';
        else if (res.status >= 300 && res.status < 400) {
          if (location.includes('/404')) verdict = 'dead';
          else if (/\/(login|passport)/i.test(location)) {
            sessionDead = true; // 会话失效：中止本轮，避免批量误判
            this.logger.warn(`L5探活中止：XHS 会话已失效（跳登录）`);
            break;
          }
        }
      } catch {
        verdict = 'unknown';
      }
      const r = cand.row;
      if (verdict === 'dead' && !r.isDead) {
        await this.prisma.partnerPushNote
          .update({ where: { id: r.id }, data: { isDead: true, deadBy: 'probe' } })
          .catch(() => undefined);
        dead += 1;
        this.logger.log(
          `XHS探活标死 material=${r.materialId} "${(r.title ?? '').slice(0, 24)}" ${r.noteId}（${cand.why}；笔记页 404）`,
        );
      } else if (verdict === 'dead') {
        this.logger.log(`XHS探活复检确认死 material=${r.materialId} ${r.noteId}（${cand.why}）`);
      } else if (verdict === 'alive' && r.isDead && r.deadBy === 'probe') {
        await this.prisma.partnerPushNote
          .update({ where: { id: r.id }, data: { isDead: false, deadBy: null } })
          .catch(() => undefined);
        this.logger.log(`XHS探活撤标 material=${r.materialId} ${r.noteId}（笔记页可正常打开，${cand.why}）`);
      } else if (verdict === 'alive') {
        this.logger.log(`XHS探活确认活 material=${r.materialId} ${r.noteId}（${cand.why}；0曝光疑点排除）`);
      } else if (verdict === 'unknown') {
        this.logger.log(`XHS探活未定性 material=${r.materialId} ${r.noteId}（${cand.why}；跳转/网络异常，留待下轮）`);
      }
      await new Promise((ok) => setTimeout(ok, 2500));
    }
    return { dead };
  }

  /** 同步失败留痕（session-watch 据此告警；成功同步会清掉 lastError） */
  async recordSyncError(brandId: number, message: string) {
    await this.prisma.partnerPushConfig
      .updateMany({ where: { brandId }, data: { lastError: message.slice(0, 500) } })
      .catch(() => undefined);
  }

  /** 拉取源自愈：调 assist-login-push-source.cjs 重登（账密脚本自读 backend/.env，写回 PartnerPushConfig）。
   *  此前只有 cron 包装脚本会自愈，页面「同步推送记录」按钮直接调 API 撞上失效窗口只会报错——
   *  本方法让按钮同享自愈（后端进程=root，Xvfb :99 常驻 + /root/.cache chromium 可读，依赖齐全）。
   *  六宫格验证码场景脚本会等人工作答，100s 封顶放弃（宁可不判不卡死请求），cron 仍是兜底。 */
  private reloginLock = false;
  async reloginPushSource(brandId: number): Promise<boolean> {
    if (this.reloginLock) {
      this.logger.warn('拉取源重登已在进行中，跳过并发触发');
      return false;
    }
    // dist=kox/../../..=repo根；src 同深度。env 可覆盖脚本路径
    const script =
      process.env.PARTNER_PUSH_LOGIN_SCRIPT?.trim() ||
      join(__dirname, '..', '..', '..', 'tools', 'spark', 'assist-login-push-source.cjs');
    if (!existsSync(script)) {
      this.logger.warn(`拉取源重登脚本不存在: ${script}`);
      return false;
    }
    this.reloginLock = true;
    try {
      const account = process.env.PARTNER_PUSH_USER?.trim() ?? '';
      const password = process.env.PARTNER_PUSH_PASS?.trim() ?? '';
      if (!account || !password) {
        this.logger.warn('未配置 PARTNER_PUSH_USER/PASS，无法自愈重登');
        return false;
      }
      this.logger.log(`拉取源登录态失效，API 内自动重登（brand${brandId}）...`);
      const { stdout } = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
        execFile(
          'node',
          [script, String(brandId), account, password],
          { timeout: 100_000, maxBuffer: 4 * 1024 * 1024, cwd: join(script, '..', '..') },
          (err, out, errOut) => (err ? reject(Object.assign(err, { stdout: out, stderr: errOut })) : resolve({ stdout: out, stderr: errOut })),
        );
      });
      const ok = /"ok":\s*true/.test(stdout);
      this.logger.log(`自动重登${ok ? '成功' : '失败'}: ${stdout.trim().slice(-160).replace(/\n/g, ' ')}`);
      return ok;
    } catch (e) {
      this.logger.warn(`自动重登异常: ${(e as Error).message}`);
      return false;
    } finally {
      this.reloginLock = false;
    }
  }

  /** 热门内容/笔记列表打「AI笔记」标记用的 noteId 集合 */
  async aiNoteIdSet(brandId: number): Promise<Set<string>> {
    const rows = await this.prisma.partnerPushNote.findMany({
      where: { brandId, noteId: { not: null } },
      select: { noteId: true },
    });
    return new Set(rows.map((r) => r.noteId!).filter(Boolean));
  }

  /** AI 笔记分析页数据：汇总 + 账号清单 + 笔记明细（join KoxNote 发布表现）
   *  topic：话题分类筛选（只作用于笔记列表，汇总卡/账号清单保持全量，与账号点选筛选同语义） */
  async overview(brandId = 6, start?: string, end?: string, topic?: string) {
    const [pushRows, kosAccounts, config] = await Promise.all([
      this.prisma.partnerPushNote.findMany({ where: { brandId }, orderBy: { updatedAt: 'desc' } }),
      this.prisma.kosAccount.findMany({
        where: { brandId },
        select: {
          authorId: true,
          nickname: true,
          regionName: true,
          storeName: true,
          accountTag: true,
          operatorName: true,
        },
      }),
      this.prisma.partnerPushConfig.findUnique({ where: { brandId } }),
    ]);

    const startTime = start ? new Date(`${start}T00:00:00+08:00`) : undefined;
    const endTime = end ? new Date(`${end}T23:59:59+08:00`) : undefined;
    // 无发布时间的行视为区间内（不因缺时间被漏掉）
    const inRange = (d?: Date | null): boolean => {
      if (!d) return true;
      if (startTime && d < startTime) return false;
      if (endTime && d > endTime) return false;
      return true;
    };

    const published = pushRows.filter((r) => r.noteId);
    const unpublished = pushRows.filter((r) => !r.noteId);

    // join KoxNote 发布表现（noteId 一一对应；KoxNote 指标为累计口径）
    const koxMap = new Map(
      (
        await this.prisma.koxNote.findMany({
          where: { brandId, noteId: { in: published.map((r) => r.noteId!) } },
          select: {
            noteId: true,
            exposure: true,
            views: true,
            likes: true,
            collects: true,
            comments: true,
            shares: true,
            engageCnt: true,
            followCount: true,
            coverUrl: true,
            noteUrl: true,
            publishTime: true,
            authorName: true,
          },
        })
      ).map((k) => [k.noteId, k]),
    );

    const sum = (sel: (k: NonNullable<ReturnType<typeof koxMap.get>>) => number) => {
      let t = 0;
      for (const r of published) {
        const k = koxMap.get(r.noteId!);
        if (k && inRange(k.publishTime)) t += sel(k);
      }
      return t;
    };

    // 互动量口径：优先专业号互动总量 engageCnt（MCC 断后无赞/藏/评分项），无值回退旧分项之和（12-03 前 MCC 时代笔记）
    const engageOf = (k?: { engageCnt?: number | null; likes?: number | null; comments?: number | null; shares?: number | null; collects?: number | null } | null) =>
      k ? (k.engageCnt && k.engageCnt > 0 ? k.engageCnt : (k.likes ?? 0) + (k.comments ?? 0) + (k.shares ?? 0) + (k.collects ?? 0)) : 0;

    // 发布笔记链接：优先用采集到的 KoxNote.noteUrl；刚发布（T+1 采集尚未覆盖）直接由 noteId 构造，
    // 与页面既有链接同格式（登录浏览器可开）。已删除的笔记不挂链接（页面点击提示「已被 KOS 删除」）
    const noteUrlOf = (r: { noteId: string | null; isDead: boolean }, k?: { noteUrl?: string | null } | null): string | null =>
      r.isDead || !r.noteId ? null : (k?.noteUrl ?? `https://www.xiaohongshu.com/explore/${r.noteId}`);

    // 漏斗三卡随日期区间：已发布按发布时间过滤（与已发布列表同口径，无发布时间视为区间内）；
    // 未发布行没有发布时间，按平台行 createTime（推送时间）过滤——不能用落库时间 createdAt：
    // 同步断档后补录会把整批行记到补录日（12-23 推 146 篇遇 401 断档、12-24 补录全归 12-24 即此坑），
    // 也不能用 updatedAt（每次同步 upsert 都刷新，漂移到最近同步时间）；
    // 推送素材 = 两者之和，保持 推送 = 已发布 + 未发布 的漏斗加法
    const publishedInRange = published.filter((r) => inRange(koxMap.get(r.noteId!)?.publishTime ?? r.publishTime));
    const unpublishedInRange = unpublished.filter((r) => inRange(AiPushService.pushTimeOf(r)));

    const summary = {
      pushedTotal: publishedInRange.length + unpublishedInRange.length,
      publishedCount: publishedInRange.length,
      unpublishedCount: unpublishedInRange.length,
      aigcCount: pushRows.filter((r) => r.productionType === 2).length,
      statusDist: Object.entries(
        published.concat(unpublished).reduce<Record<string, number>>((acc, r) => {
          const name = PUSH_STATUS_NAMES[r.pushStatus ?? 0] ?? `状态${r.pushStatus ?? '?'}`;
          acc[name] = (acc[name] ?? 0) + 1;
          return acc;
        }, {}),
      ).map(([name, count]) => ({ name, count })),
      lastSyncAt: config?.lastSyncAt ?? null,
      totals: {
        exposure: sum((k) => k.exposure ?? 0),
        views: sum((k) => k.views ?? 0),
        likes: sum((k) => k.likes ?? 0),
        comments: sum((k) => k.comments ?? 0),
        shares: sum((k) => k.shares ?? 0),
        collects: sum((k) => k.collects ?? 0),
        engage: sum((k) => engageOf(k)),
        follow: sum((k) => k.followCount ?? 0),
      },
    };

    // 账号清单：按 KOS 账号聚合（partner kosUserId = KosAccount.authorId，240/240 实测全匹配）；
    // 区域/门店/账号类型/KOS昵称 直接取账号底表，昵称匹配仅作无 kosUserId 行的回退
    const regionByNick = new Map(kosAccounts.map((a) => [a.nickname, a.regionName ?? '']));
    const acctByAuthorId = new Map(kosAccounts.map((a) => [a.authorId, a]));
    interface AccountAgg {
      name: string;
      uid: string;
      pushed: number;
      published: number;
      region: string;
      store: string;
      accountType: string;
      kosNick: string;
      operator: string;
      latestAt: string;
      latest: { title?: string; coverUrl?: string; noteUrl?: string } | null;
      // 展开明细：该账号全部推送素材（标题/推送时间/素材状态，账号清单行展开用）
      items: { title: string | null; pushTime: string; statusName: string; status: number; published: boolean; isDead: boolean; noteUrl: string | null }[];
    }
    const accountAgg = new Map<string, AccountAgg>();
    for (const r of pushRows) {
      const name = r.kosUserName?.split(',')[0]?.trim() || r.pushAccountName || '未分配';
      const key = r.kosUserId || name;
      const ka = r.kosUserId ? acctByAuthorId.get(r.kosUserId) : undefined;
      const cur = accountAgg.get(key) ?? {
        name,
        uid: r.kosUserId ?? '',
        pushed: 0,
        published: 0,
        region: ka?.regionName ?? regionByNick.get(name) ?? '',
        store: ka?.storeName ?? '',
        accountType: ka?.accountTag ?? '',
        // KOS昵称：账号底表昵称优先（与 partner kosUserName 实测一致，底表为权威源），回退 partner 行
        kosNick: ka?.nickname ?? name,
        operator: ka?.operatorName ?? '',
        latestAt: '',
        latest: null,
        items: [],
      };
      cur.pushed += 1;
      if (r.noteId) cur.published += 1;
      // updatedAt 倒序取最新素材行；发布过的行优先做封面来源（KoxNote 封面稳定）
      const k = r.noteId ? koxMap.get(r.noteId) : undefined;
      cur.items.push({
        title: r.title ?? null,
        pushTime: r.updatedAt.toISOString(),
        statusName: PUSH_STATUS_NAMES[r.pushStatus ?? 0] ?? `状态${r.pushStatus ?? '?'}`,
        status: r.pushStatus ?? 0,
        published: !!r.noteId,
        isDead: r.isDead,
        noteUrl: noteUrlOf(r, k),
      });
      const cand = {
        title: r.title ?? undefined,
        coverUrl: k?.coverUrl ?? r.coverUrl ?? undefined,
        noteUrl: k?.noteUrl ?? undefined,
        published: !!r.noteId,
      };
      const at = r.updatedAt.toISOString();
      const better =
        !cur.latest ||
        (cand.published && !cur.latest.noteUrl) || // 有真实笔记链接的优先
        (cand.published === !!cur.latest.noteUrl && at > cur.latestAt);
      if (better && (cand.coverUrl || cand.title)) {
        cur.latest = { title: cand.title, coverUrl: cand.coverUrl, noteUrl: cand.noteUrl };
        cur.latestAt = at;
      }
      accountAgg.set(key, cur);
    }
    const accounts = [...accountAgg.values()]
      .map((a) => ({
        name: a.name,
        uid: a.uid,
        pushed: a.pushed,
        published: a.published,
        region: a.region,
        store: a.store,
        accountType: a.accountType,
        kosNick: a.kosNick,
        operator: a.operator,
        latestNote: a.latest,
        items: [...a.items].sort((x, y) => y.pushTime.localeCompare(x.pushTime)),
      }))
      .sort((a, b) => b.published - a.published || b.pushed - a.pushed);

    const notes = published
      .map((r) => {
        const k = koxMap.get(r.noteId!) ?? null;
        return {
          materialId: r.materialId,
          title: r.title,
          noteId: r.noteId,
          coverUrl: k?.coverUrl ?? r.coverUrl ?? null,
          noteUrl: noteUrlOf(r, k),
          kosUserName: r.kosUserName,
          topicTags: r.topicTags,
          audienceTags: r.audienceTags,
          goal: r.goal,
          isDead: r.isDead,
          pushStatus: r.pushStatus,
          statusName: PUSH_STATUS_NAMES[r.pushStatus ?? 0] ?? `状态${r.pushStatus ?? '?'}`,
          publishTime: (k?.publishTime ?? r.publishTime)?.toISOString() ?? null,
          metrics: k
            ? {
                exposure: k.exposure ?? 0,
                views: k.views ?? 0,
                likes: k.likes ?? 0,
                comments: k.comments ?? 0,
                shares: k.shares ?? 0,
                collects: k.collects ?? 0,
                engage: engageOf(k),
                follow: k.followCount ?? 0,
              }
            : null,
        };
      })
      .filter((n) => inRange(n.publishTime ? new Date(n.publishTime) : null))
      .filter((n) => !topic || (n.topicTags ?? []).includes(topic))
      .sort((a, b) => (b.publishTime ?? '').localeCompare(a.publishTime ?? ''));

    const unpublishedList = unpublishedInRange
      .map((r) => ({
        materialId: r.materialId,
        title: r.title,
        kosUserName: r.kosUserName,
        topicTags: r.topicTags,
        audienceTags: r.audienceTags,
        pushStatus: r.pushStatus,
        statusName: PUSH_STATUS_NAMES[r.pushStatus ?? 0] ?? `状态${r.pushStatus ?? '?'}`,
        updatedAt: r.updatedAt.toISOString(),
      }))
      .filter((n) => !topic || (n.topicTags ?? []).includes(topic));

    // 话题分类 facet（底表导入后自动出现；含各话题笔记数）
    const topicCount = new Map<string, number>();
    for (const r of pushRows) {
      for (const t of r.topicTags ?? []) {
        if (t) topicCount.set(t, (topicCount.get(t) ?? 0) + 1);
      }
    }
    const topics = [...topicCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));

    // 内容目标总结（口径=全部已发布笔记的当前累计表现，不受本页日期/话题/账号筛选影响）
    // goal=种草/转化 来自选题底表 noteGoal 按标题匹配，与内容工厂 AI 生产侧（WritingStrategy.goal）口径一致；
    // 未匹配底表的笔记归「未分类」，两个板块各自只统计自己目标下的笔记
    const mkGoalBreakdown = (goal: string) => {
      const m = new Map<string, { notes: number; exposure: number; reads: number; interacts: number }>();
      for (const r of published) {
        if (r.goal !== goal) continue;
        const k = koxMap.get(r.noteId!);
        const tags = (r.topicTags ?? []).filter(Boolean);
        for (const t of tags.length ? tags : ['未分类']) {
          const cur = m.get(t) ?? { notes: 0, exposure: 0, reads: 0, interacts: 0 };
          cur.notes += 1;
          cur.exposure += k?.exposure ?? 0;
          cur.reads += k?.views ?? 0;
          cur.interacts += engageOf(k);
          m.set(t, cur);
        }
      }
      return [...m.entries()]
        .map(([name, v]) => ({ name, notes: v.notes, exposure: v.exposure, reads: v.reads, interacts: v.interacts, avgReads: v.notes ? v.reads / v.notes : 0 }))
        .sort((a, b) => b.reads - a.reads || b.notes - a.notes);
    };
    const goalStats = (goal: string) => {
      let notes = 0;
      let exposure = 0;
      let reads = 0;
      let interacts = 0;
      for (const r of published) {
        if (r.goal !== goal) continue;
        const k = koxMap.get(r.noteId!);
        notes += 1;
        exposure += k?.exposure ?? 0;
        reads += k?.views ?? 0;
        interacts += engageOf(k);
      }
      return { notes, exposure, reads, interacts, avgReads: notes ? Math.round(reads / notes) : 0 };
    };

    const num = (n: number) => Math.round(n).toLocaleString('zh-CN');
    const mkGoalInsight = (goal: string, rows: ReturnType<typeof mkGoalBreakdown>, stats: ReturnType<typeof goalStats>): string => {
      if (!stats.notes) return `${goal}笔记：底表暂未匹配到该目标的笔记（选题底表更新并同步后自动出现）。`;
      const top = rows[0];
      const lead = `${goal}笔记 ${stats.notes} 篇，覆盖 ${rows.length} 个选题方向`;
      if (stats.reads <= 0) {
        return `${lead}。表现数据待回填（T+1），篇数最多的是「${top?.name ?? '-'}」${top?.notes ?? 0} 篇。`;
      }
      const pct = Math.round(((top?.reads ?? 0) / stats.reads) * 100);
      const parts = [
        `「${top.name}」是主要阅读来源：${top.notes} 篇带来 ${num(top.reads)} 次阅读（占 ${pct}%，篇均 ${num(top.avgReads)}）`,
      ];
      const topInteract = [...rows].sort((a, b) => b.interacts - a.interacts)[0];
      if (topInteract && topInteract.interacts > 0 && topInteract.name !== top.name) {
        parts.push(`互动集中在「${topInteract.name}」（${num(topInteract.interacts)} 次）`);
      }
      return lead + '：' + parts.join('；') + '。';
    };
    const goalBreakdowns = { seeding: mkGoalBreakdown('种草'), conversion: mkGoalBreakdown('转化') };
    const goalSummary = {
      seeding: goalStats('种草'),
      conversion: goalStats('转化'),
      unclassified: published.filter((r) => r.goal !== '种草' && r.goal !== '转化').length,
    };
    const goalInsight = {
      seeding: mkGoalInsight('种草', goalBreakdowns.seeding, goalSummary.seeding),
      conversion: mkGoalInsight('转化', goalBreakdowns.conversion, goalSummary.conversion),
    };

    return {
      summary, accounts, notes, unpublishedList, topics, configured: !!config?.cookie,
      goalSummary, goalInsight, goalBreakdowns,
    };
  }
}

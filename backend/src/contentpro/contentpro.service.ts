import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { ZipArchive } from 'archiver';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from './ai.service';
import { QuotaService } from './quota.service';
import { DesignPlatformClient } from './design-platform.client';
import { sparkImageConfigured, sparkImageGenerate } from '../hotspot/spark.tts';
import { CaseDto, CoverSceneDto, HookDto, PersonaDto, RuleDto, TemplateDto } from './dto/contentpro.dto';

@Injectable()
export class ContentproService {
  private readonly logger = new Logger('ContentproService');
  constructor(
    private prisma: PrismaService,
    private ai: AiService,
    private quota: QuotaService,
    private design: DesignPlatformClient,
  ) {}

  /** 上传根目录（与 contentpro.controller.ts 保持一致；zip 打包本地 /uploads/ 文件用） */
  private uploadRoot(): string {
    return process.env.UPLOAD_ROOT
      ? process.env.UPLOAD_ROOT
      : require('path').resolve(__dirname, '..', '..', 'uploads');
  }

  /** 解析图片来源：外链走 fetch，本站 /uploads/ 直接读磁盘（含路径越界防护） */
  private async fetchImageBuffer(url: string): Promise<Buffer | null> {
    if (url.startsWith('/uploads/')) {
      const fs = await import('fs');
      const path = await import('path');
      const root = path.resolve(this.uploadRoot());
      // 注意：path.resolve(base, '/abs') 会丢弃 base——必须拼相对段（10-12 起的回归即此处）
      const target = path.join(root, url.replace(/^\/uploads\//, ''));
      if (target !== root && !target.startsWith(root + path.sep)) return null;
      try {
        return fs.readFileSync(target);
      } catch {
        return null;
      }
    }
    if (!/^https?:\/\//.test(url)) return null;
    const res = await fetch(url);
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }

  // ─── 素材库 ────────────────────────────────────────────────────────
  async tags(brandId: number) {
    const [list, counts] = await Promise.all([
      this.prisma.materialTypeTag.findMany({
        where: { brandId },
        orderBy: { id: 'asc' },
      }),
      this.prisma.materialImage.groupBy({
        by: ['typeId'],
        where: { brandId, typeId: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const countMap = new Map(counts.map((c) => [c.typeId, c._count._all]));
    return {
      list: list.map((t) => ({ ...t, image_count: countMap.get(t.id) ?? 0 })),
      total: list.length,
    };
  }

  async createTag(brandId: number, dto: { name: string; parentId?: number; status?: number }) {
    const exists = await this.prisma.materialTypeTag.findFirst({ where: { brandId, name: dto.name } });
    if (exists) throw new BadRequestException('同名标签已存在');
    return this.prisma.materialTypeTag.create({
      data: { brandId, name: dto.name, parentId: dto.parentId ?? 0, status: dto.status ?? 1 },
    });
  }

  async updateTag(id: number, dto: { name?: string; status?: number }) {
    await this.prisma.materialTypeTag.update({ where: { id }, data: dto });
    return { id };
  }

  async deleteTags(ids: number[]) {
    await this.prisma.materialTypeTag.deleteMany({ where: { id: { in: ids } } });
    return { deleted: ids.length };
  }

  async sets(brandId: number) {
    const [list, counts] = await Promise.all([
      this.prisma.materialImageSet.findMany({ where: { brandId }, orderBy: { id: 'asc' } }),
      this.prisma.materialImage.groupBy({
        by: ['setId'],
        where: { brandId, setId: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const countMap = new Map(counts.map((c) => [c.setId, c._count._all]));
    return {
      list: list.map((s) => ({ ...s, image_count: countMap.get(s.id) ?? 0 })),
      total: list.length,
    };
  }

  async createSet(brandId: number, dto: { name: string; status?: number }) {
    const exists = await this.prisma.materialImageSet.findFirst({ where: { brandId, name: dto.name } });
    if (exists) throw new BadRequestException('同名套图已存在');
    return this.prisma.materialImageSet.create({ data: { brandId, name: dto.name, status: dto.status ?? 1 } });
  }

  async updateSet(id: number, dto: { name?: string; status?: number }) {
    await this.prisma.materialImageSet.update({ where: { id }, data: dto });
    return { id };
  }

  async deleteSets(ids: number[]) {
    await this.prisma.materialImageSet.deleteMany({ where: { id: { in: ids } } });
    return { deleted: ids.length };
  }

  async images(query: {
    brandId: number;
    setId?: string;
    typeId?: string;
    unassigned?: string;
    keyword?: string;
    productNodeId?: string;
    /** 多选产品：逗号分隔的产品节点 id（对比笔记素材池），优先于 productNodeId */
    productNodeIds?: string;
    /** 1=仅已打类型标签的图（精准编排可用性检查用） */
    typeTagged?: string;
    /** 1=仅未归属任何产品的图（素材库产品 tab 之外的入口） */
    noProduct?: string;
    /** 1=产品过滤时连带未归属素材（产品内容只配本产品图+未归属补位） */
    includeUnassigned?: string;
    page?: string;
    pageSize?: string;
  }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Number(query.pageSize ?? 30) || 30);
    const where: Prisma.MaterialImageWhereInput = { brandId: query.brandId };
    if (query.setId) where.setId = Number(query.setId);
    if (query.typeId) where.typeId = Number(query.typeId);
    // 多选产品（写作页对比笔记）：逗号分隔的产品节点 id 列表，优先于单值 productNodeId
    const nodeIds = query.productNodeIds
      ? query.productNodeIds.split(',').map(Number).filter((x) => Number.isInteger(x) && x > 0)
      : [];
    if (query.noProduct === '1') {
      where.productNodeId = null;
    } else if (nodeIds.length && query.includeUnassigned === '1') {
      where.OR = [{ productNodeId: { in: nodeIds } }, { productNodeId: null }];
    } else if (nodeIds.length) {
      where.productNodeId = { in: nodeIds };
    } else if (query.productNodeId && query.includeUnassigned === '1') {
      where.OR = [{ productNodeId: Number(query.productNodeId) }, { productNodeId: null }];
    } else if (query.productNodeId) {
      where.productNodeId = Number(query.productNodeId);
    }
    if (query.typeTagged === '1') where.typeId = { not: null };
    if (query.unassigned === '1') where.AND = [{ setId: null }, { typeId: null }];
    if (query.keyword) where.name = { contains: query.keyword, mode: 'insensitive' };
    const [total, rows] = await Promise.all([
      this.prisma.materialImage.count({ where }),
      this.prisma.materialImage.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { set: { select: { name: true } }, type: { select: { name: true } } },
      }),
    ]);
    return {
      list: rows.map((r) => ({
        id: r.id,
        url: r.url,
        name: r.name,
        set_id: r.setId,
        set_name: r.set?.name ?? null,
        type_id: r.typeId,
        type_name: r.type?.name ?? null,
        product_node_id: r.productNodeId,
        created_at: r.createdAt,
      })),
      total,
      page,
      page_size: pageSize,
    };
  }

  async importImages(brandId: number, dto: { urls: string[]; setId?: number | null; typeId?: number | null; productNodeId?: number | null }) {
    let added = 0;
    for (const url of dto.urls) {
      // 接受外链 http(s) 与本站上传的 /uploads/ 相对路径（上传接口返回相对路径，此前被静默跳过导致"上传成功但不入库"）
      const normalized = String(url ?? '').trim();
      const isExternal = /^https?:\/\//.test(normalized);
      const isLocalUpload = normalized.startsWith('/uploads/');
      if (!isExternal && !isLocalUpload) continue;
      const exists = await this.prisma.materialImage.findFirst({ where: { brandId, url: normalized } });
      if (exists) continue;
      await this.prisma.materialImage.create({
        data: {
          brandId,
          url: normalized,
          name: decodeURIComponent(normalized.split('/').pop() ?? '素材图').slice(0, 80),
          setId: dto.setId ?? null,
          typeId: dto.typeId ?? null,
          productNodeId: dto.productNodeId ?? null,
        },
      });
      added++;
    }
    return { added };
  }

  async updateImage(id: number, dto: { name?: string; setId?: number | null; typeId?: number | null; productNodeId?: number | null }) {
    await this.prisma.materialImage.update({ where: { id }, data: dto });
    return { id };
  }

  async deleteImages(ids: number[]) {
    await this.prisma.materialImage.deleteMany({ where: { id: { in: ids } } });
    return { deleted: ids.length };
  }

  async assignImages(dto: { ids: number[]; setId?: number | null; typeId?: number | null; productNodeId?: number | null }) {
    const data: { setId?: number | null; typeId?: number | null; productNodeId?: number | null } = {};
    if (dto.setId !== undefined) data.setId = dto.setId;
    if (dto.typeId !== undefined) data.typeId = dto.typeId;
    if (dto.productNodeId !== undefined) data.productNodeId = dto.productNodeId;
    for (const id of dto.ids) {
      await this.prisma.materialImage.update({ where: { id }, data });
    }
    return { updated: dto.ids.length };
  }

  // ─── 创作策略 ──────────────────────────────────────────────────────
  /** 仿写范文入参归一：[{title, content}]，留有正文的项，标题可空；最多 10 篇防误粘整库 */
  private normalizeSampleNotes(raw: unknown): { title: string; content: string }[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((x) => {
        const o = (x ?? {}) as { title?: unknown; content?: unknown };
        const content = String(o.content ?? '').trim();
        return { title: String(o.title ?? '').trim().slice(0, 100), content: content.slice(0, 4000) };
      })
      .filter((n) => n.content)
      .slice(0, 10);
  }

  async strategies(brandId: number) {
    const list = await this.prisma.writingStrategy.findMany({
      where: { brandId },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    return {
      list: list.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        goal: s.goal ?? null,
        topic: s.topic ?? null,
        persona: (s.persona as unknown as string[]) ?? [],
        selling_points: (s.sellingPoints as unknown as string[]) ?? [],
        audience: (s.audience as unknown as string[]) ?? [],
        content_directions: (s.contentDirections as unknown as { name: string; description?: string }[]) ?? [],
        prompt: s.prompt ?? '',
        mode: s.mode ?? 'open',
        format_text: s.formatText ?? '',
        sample_notes: this.normalizeSampleNotes(s.sampleNotes),
        required_tags: (s.requiredTags as unknown as string[]) ?? [],
        forbidden_text: s.forbiddenText ?? '',
        tone: (s.tone as unknown as string[]) ?? [],
        visual: (s.visual as unknown) ?? null,
        bound_product_ids: (s.boundProductIds as unknown as number[]) ?? [],
        enabled: s.enabled,
        sort: s.sort,
        product_id: s.productId,
      })),
      total: list.length,
    };
  }

  // 大方向标签归一：种草/转化，其余值一律按未分类(null)处理
  private static normGoal(v: unknown): string | null {
    const s = String(v ?? '').trim();
    return s === '种草' || s === '转化' ? s : null;
  }

  async createStrategy(brandId: number, dto: Record<string, unknown>, userId: number) {
    return this.prisma.writingStrategy.create({
      data: {
        brandId,
        name: String(dto.name),
        description: (dto.description as string) ?? null,
        goal: ContentproService.normGoal(dto.goal),
        topic: String(dto.topic ?? '').trim() || null,
        persona: (dto.persona as string[]) ?? [],
        sellingPoints: (dto.selling_points as string[]) ?? (dto.sellingPoints as string[]) ?? [],
        audience: (dto.audience as string[]) ?? [],
        contentDirections: (dto.content_directions as unknown) ?? (dto.contentDirections as unknown) ?? [],
        prompt: (dto.prompt as string) ?? null,
        mode: (dto.mode as string) === 'precise' ? 'precise' : 'open',
        formatText: ((dto.format_text ?? dto.formatText) as string) ?? null,
        sampleNotes: this.normalizeSampleNotes(dto.sample_notes ?? dto.sampleNotes) as unknown as Prisma.InputJsonValue,
        requiredTags: (dto.required_tags ?? dto.requiredTags ?? []) as unknown as Prisma.InputJsonValue,
        forbiddenText: ((dto.forbidden_text ?? dto.forbiddenText) as string) ?? null,
        tone: (dto.tone ?? dto.tone ?? []) as unknown as Prisma.InputJsonValue,
        visual: (dto.visual ?? null) as unknown as Prisma.InputJsonValue,
        boundProductIds: (dto.bound_product_ids ?? dto.boundProductIds ?? []) as unknown as Prisma.InputJsonValue,
        enabled: dto.enabled === undefined ? true : Boolean(dto.enabled),
        sort: Number(dto.sort ?? 99),
        productId: dto.productId ? Number(dto.productId) : null,
        createdById: userId,
      },
    });
  }

  async updateStrategy(id: number, dto: Record<string, unknown>) {
    const data: Prisma.WritingStrategyUpdateInput = {};
    if (dto.name !== undefined) data.name = String(dto.name);
    if (dto.description !== undefined) data.description = String(dto.description);
    if (dto.goal !== undefined) data.goal = ContentproService.normGoal(dto.goal);
    if (dto.topic !== undefined) data.topic = String(dto.topic ?? '').trim() || null;
    if (dto.persona !== undefined) data.persona = dto.persona as string[];
    if (dto.selling_points !== undefined || dto.sellingPoints !== undefined) {
      data.sellingPoints = (dto.selling_points ?? dto.sellingPoints) as string[];
    }
    if (dto.audience !== undefined) data.audience = dto.audience as string[];
    if (dto.content_directions !== undefined || dto.contentDirections !== undefined) {
      data.contentDirections = (dto.content_directions ?? dto.contentDirections) as unknown as Prisma.InputJsonValue;
    }
    if (dto.prompt !== undefined) data.prompt = String(dto.prompt);
    if (dto.mode !== undefined) data.mode = (dto.mode as string) === 'precise' ? 'precise' : 'open';
    if (dto.format_text !== undefined || dto.formatText !== undefined) data.formatText = (dto.format_text ?? dto.formatText) as string;
    if (dto.sample_notes !== undefined || dto.sampleNotes !== undefined) {
      data.sampleNotes = this.normalizeSampleNotes(dto.sample_notes ?? dto.sampleNotes) as unknown as Prisma.InputJsonValue;
    }
    if (dto.required_tags !== undefined || dto.requiredTags !== undefined) {
      data.requiredTags = (dto.required_tags ?? dto.requiredTags) as unknown as Prisma.InputJsonValue;
    }
    if (dto.forbidden_text !== undefined || dto.forbiddenText !== undefined) data.forbiddenText = (dto.forbidden_text ?? dto.forbiddenText) as string;
    if (dto.tone !== undefined) data.tone = (dto.tone ?? dto.tone) as unknown as Prisma.InputJsonValue;
    if (dto.visual !== undefined) data.visual = dto.visual as unknown as Prisma.InputJsonValue;
    if (dto.bound_product_ids !== undefined || dto.boundProductIds !== undefined) {
      data.boundProductIds = (dto.bound_product_ids ?? dto.boundProductIds) as unknown as Prisma.InputJsonValue;
    }
    if (dto.enabled !== undefined) data.enabled = Boolean(dto.enabled);
    if (dto.sort !== undefined) data.sort = Number(dto.sort);
    await this.prisma.writingStrategy.update({ where: { id }, data });
    return { id };
  }

  async deleteStrategy(id: number) {
    await this.prisma.writingStrategy.delete({ where: { id } });
    return { id };
  }

  // ─── 配图打包下载（zip） ───────────────────────────────────────────
  /** 服务端抓取图片列表并打包为 zip，绕开浏览器跨域下载限制（最多 20 张；支持外链与本站 /uploads/ 文件） */
  async downloadImagesZip(dto: { urls: string[] }): Promise<Buffer> {
    const urls = (dto?.urls ?? [])
      .map((u) => String(u ?? '').trim())
      .filter((u) => /^https?:\/\//.test(u) || u.startsWith('/uploads/'))
      .slice(0, 20);
    if (!urls.length) throw new BadRequestException('无可下载的图片');
    const archive = new ZipArchive({ level: 9 });
    const chunks: Buffer[] = [];
    archive.on('data', (c: Buffer) => chunks.push(c));
    const ended = new Promise<void>((resolve, reject) => {
      archive.on('end', resolve);
      archive.on('error', reject);
    });
    let added = 0;
    for (let i = 0; i < urls.length; i += 1) {
      try {
        const buf = await this.fetchImageBuffer(urls[i]);
        if (!buf?.length) continue;
        const ext = (urls[i].match(/\.(png|jpe?g|webp)(?:$|\?)/i)?.[1] ?? 'jpg').toLowerCase();
        archive.append(buf, { name: `image-${i + 1}.${ext === 'jpeg' ? 'jpg' : ext}` });
        added += 1;
      } catch {
        /* 单张失败跳过 */
      }
    }
    if (!added) throw new BadRequestException('图片全部下载失败，请稍后重试');
    await archive.finalize();
    await ended;
    return Buffer.concat(chunks);
  }

  // ─── 生成历史 ──────────────────────────────────────────────────────
  async history(query: {
    brandId: number;
    keyword?: string;
    status?: string;
    taskId?: string;
    batchTaskId?: string;
    batchOnly?: string;
    unpackaged?: string;
    packaged?: string;
    reviewStatus?: string;
    packageId?: string;
    page?: string;
    pageSize?: string;
  }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(50, Number(query.pageSize ?? 20) || 20);
    const where: Prisma.XhsHistoryWhereInput = { brandId: query.brandId };
    if (query.keyword) where.title = { contains: query.keyword };
    if (query.status === 'draft' || query.status === '0') where.status = 0;
    if (query.status === 'published' || query.status === '1') where.status = 1;
    if (query.taskId) where.contentTaskId = Number(query.taskId);
    if (query.batchTaskId) where.batchTaskId = Number(query.batchTaskId);
    if (query.batchOnly === '1') where.batchTaskId = { not: null };
    if (query.reviewStatus) {
      const statuses = query.reviewStatus.split(',').map((s) => s.trim()).filter(Boolean);
      where.reviewStatus = statuses.length > 1 ? { in: statuses } : statuses[0];
    }
    if (query.packageId) where.packageId = Number(query.packageId);
    if (query.unpackaged === '1') where.packageId = null;
    if (query.packaged === '1') where.packageId = { not: null };
    const [total, rows] = await Promise.all([
      this.prisma.xhsHistory.count({ where }),
      this.prisma.xhsHistory.findMany({
        where,
        orderBy: { uploadTime: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    // 待处理列表标注哪些底稿已有素材包副本（复制语义的"已入库"徽标）
    let copySourceIds = new Set<number>();
    if (rows.length) {
      const copies = await this.prisma.xhsHistory.findMany({
        where: {
          brandId: query.brandId,
          copiedFromId: { in: rows.map((r) => r.id) },
          packageId: { not: null },
        },
        select: { copiedFromId: true },
      });
      copySourceIds = new Set(copies.map((c) => c.copiedFromId).filter((x): x is number => x != null));
    }
    return {
      list: rows.map((h) => ({ ...this.mapHistory(h), has_copy: copySourceIds.has(h.id), copied_from_id: h.copiedFromId ?? null })),
      total,
      page,
      page_size: pageSize,
    };
  }

  /** XhsHistory → 前端契约（含内容包审核/领用字段） */
  private mapHistory(
    h: {
      id: number;
      title: string;
      content: string;
      tags: string[];
      imgList: string[];
      coverUrl: string | null;
      source: string;
      status: number;
      contentTaskId: number | null;
      batchTaskId: number | null;
      contentForm: string;
      strategyId: number | null;
      directionName: string | null;
      noteKind: string | null;
      style: string | null;
      aiScore: number | null;
      aiAudit: Prisma.JsonValue | null;
      scriptJson: Prisma.JsonValue | null;
      packageId: number | null;
      reviewStatus: string;
      rejectReason: string | null;
      claimedById: number | null;
      claimedAt: Date | null;
      dispatchedToId: number | null;
      dispatchedAt: Date | null;
      uploadTime: Date;
    },
    packageName?: string | null,
  ) {
    return {
      id: h.id,
      title: h.title,
      content: h.content,
      tags: h.tags,
      img_list: h.imgList,
      cover_url: h.coverUrl,
      source: h.source,
      status: h.status,
      content_task_id: h.contentTaskId,
      batch_task_id: h.batchTaskId,
      content_form: h.contentForm,
      strategy_id: h.strategyId,
      direction_name: h.directionName,
      note_kind: h.noteKind,
      style: h.style,
      ai_score: h.aiScore,
      ai_audit: h.aiAudit,
      script_json: h.scriptJson,
      package_id: h.packageId,
      package_name: packageName ?? null,
      review_status: h.reviewStatus,
      reject_reason: h.rejectReason,
      claimed_by_id: h.claimedById,
      claimed_at: h.claimedAt,
      dispatched_to_id: h.dispatchedToId,
      dispatched_at: h.dispatchedAt,
      upload_time: h.uploadTime,
    };
  }

  async historyDetail(brandId: number, id: number) {
    const h = await this.prisma.xhsHistory.findUnique({ where: { id } });
    if (!h || h.brandId !== brandId) throw new NotFoundException('记录不存在');
    return this.mapHistory(h);
  }

  async saveHistory(brandId: number, dto: {
    id?: number | null;
    title: string;
    content: string;
    tags?: string[];
    imgList?: string[];
    coverUrl?: string | null;
    source?: string;
    status?: number;
    contentTaskId?: number | null;
    batchTaskId?: number | null;
    noteKind?: string | null;
    style?: string | null;
    aiScore?: number | null;
    aiAudit?: Record<string, unknown> | null;
    scriptJson?: Record<string, unknown> | null;
  }, userId: number) {
    // 任务归属校验（同品牌）
    let contentTaskId: number | null = null;
    if (dto.contentTaskId) {
      const task = await this.prisma.contentTask.findUnique({
        where: { id: dto.contentTaskId },
      });
      if (task && task.brandId === brandId) contentTaskId = task.id;
    }
    const data = {
      title: dto.title,
      content: dto.content,
      tags: dto.tags ?? [],
      imgList: dto.imgList ?? [],
      coverUrl: dto.coverUrl ?? null,
      source: dto.source ?? 'ai',
      status: dto.status ?? 0,
      contentTaskId,
      noteKind: dto.noteKind ?? null,
      style: dto.style ?? null,
      aiScore: dto.aiScore ?? null,
      aiAudit: (dto.aiAudit as Prisma.InputJsonValue) ?? null,
      scriptJson: (dto.scriptJson as Prisma.InputJsonValue) ?? null,
    };
    // 带 id = 更新（H5 接力发布回写草稿）
    if (dto.id) {
      const existing = await this.prisma.xhsHistory.findUnique({ where: { id: dto.id } });
      if (!existing || existing.brandId !== brandId) throw new NotFoundException('草稿不存在');
      await this.prisma.xhsHistory.update({ where: { id: dto.id }, data });
      return { id: dto.id, status: data.status, content_task_id: contentTaskId };
    }
    return this.prisma.xhsHistory.create({
      data: {
        brandId,
        ...data,
        batchTaskId: dto.batchTaskId ?? null,
        createdById: userId,
      },
    }).then((row) => ({
      id: row.id,
      status: row.status,
      content_task_id: row.contentTaskId,
    }));
  }

  async deleteHistory(id: number) {
    await this.prisma.xhsHistory.delete({ where: { id } });
    return { id };
  }

  // ─── AI 生成 ───────────────────────────────────────────────────────
  async generate(input: {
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
  }, userId?: number) {
    // 多选归一：productIds 优先；两个都没有 = 没选产品，显式 400（ai 层只兜「传了但查无此产品」）
    if (!input.productIds?.length && !input.productId) {
      throw new BadRequestException('请选择产品');
    }
    // 策略归属校验（与批量链同款）：传了别家策略直接报错，不在 ai.service 里静默降级成无策略生成——
    // 静默降级会把「看似成功但人设/卖点全错」的稿发给用户，显式 400 才好排查
    if (input.strategyId) {
      const owned = await this.prisma.writingStrategy.count({
        where: { id: input.strategyId, brandId: input.brandId },
      });
      if (!owned) throw new BadRequestException('包含其他工作区的创作策略');
    }
    await this.quota.assertEnough(input.brandId, 1);
    await this.quota.consume(input.brandId, 1, userId, '单篇生成');
    try {
      const result = await this.ai.generateArticle({
        ...input,
        productIds: input.productIds?.length
          ? input.productIds
          : input.productId
            ? [input.productId]
            : undefined,
      });
      // AI 预审闸门：仅「合规规则命中」或「score<70」才带问题清单自动改写一次；
      // 70-74 分的轻度瑕疵不再重写（曾 <75 即重写，导致多数请求走 4 次串行 LLM 调用、延迟翻倍），改不掉才进人工终审
      let audit = await this.ai.preReview({
        brandId: input.brandId,
        title: result.titles[0] ?? '',
        content: result.content,
        noteKind: input.noteKind,
      });
      if (audit.score < 70 || audit.ruleHits.length) {
        const blockedWords = audit.ruleHits.filter((h) => h.action === 'block').map((h) => h.matched);
        const avoidHint = blockedWords.length
          ? `以下词语禁止出现（命中会被拦截）：${blockedWords.join('、')}；请换用合规表述`
          : '';
        // 命中词连同规则里的替代表达（replyHint）一起注入，模型才知道换成什么而不是绕着写
        const hitGuide = audit.ruleHits
          .map((h) => `${h.matched}→${(h.replyHint ?? '').split(/[；;]/)[0]?.trim() || '删除或换合规表述'}`)
          .join('；');
        const retryExtra = [
          input.extra,
          avoidHint,
          hitGuide ? `命中词替换指引（重写时按「原词→替代表达」执行）：${hitGuide}` : '',
          `上一版质检问题（务必规避）：${audit.issues.join('；')}`,
        ]
          .filter(Boolean)
          .join('\n');
        try {
          const retry = await this.ai.generateArticle({ ...input, extra: retryExtra });
          const retryAudit = await this.ai.preReview({
            brandId: input.brandId,
            title: retry.titles[0] ?? '',
            content: retry.content,
            noteKind: input.noteKind,
          });
          if (retryAudit.score > audit.score) {
            return { ...retry, aiScore: retryAudit.score, aiAudit: retryAudit as unknown as Prisma.JsonObject };
          }
        } catch {
          // 重写失败保留首版
        }
      }
      return { ...result, aiScore: audit.score, aiAudit: audit as unknown as Prisma.JsonObject };
    } catch (e) {
      await this.quota.refund(input.brandId, 1, userId, '单篇生成失败退回');
      throw e;
    }
  }

  aiHealth() {
    return this.ai.health();
  }

  /** AI 封面场景（换背景）：产品图重绘场景。计费按文档"图片生成 2 算力/张"；
   *  每用户每日次数限额见 aiPoster*（生成失败不占当日次数、退算力） */
  async generateCoverScene(brandId: number, userId: number, dto: CoverSceneDto) {
    const base = (process.env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
    const abs = /^https?:\/\//.test(dto.imageUrl) ? dto.imageUrl : base ? `${base}${dto.imageUrl}` : '';
    if (!/^https?:\/\//.test(abs)) throw new BadRequestException('素材地址无法被生成服务访问，请先上传素材后再试');
    await this.quota.aiPosterConsume(brandId, userId);
    await this.quota.assertEnough(brandId, 2);
    await this.quota.consume(brandId, 2, userId, 'AI 封面场景生成');
    try {
      // 通道一：sparkhub 图片模型（免费模型上架后配 SPARKHUB_IMAGE_MODEL 即切换）
      if (sparkImageConfigured()) {
        try {
          const buf = await sparkImageGenerate(dto.prompt.trim(), { imageUrl: abs });
          const url = this.writeAiCoverBuffer(buf, brandId);
          return { url, channel: 'sparkhub', source_url: null, cost: null };
        } catch (e) {
          this.logger.warn(`sparkhub 图片通道失败，回退设计平台: ${e?.message ?? e}`);
        }
      }
      // 通道二：设计平台（api.lk888.ai / tt-image-2.6）
      const gen = await this.design.generateScene({
        prompt: dto.prompt.trim(),
        referenceImageUrl: abs,
        width: dto.width ?? 1080,
        height: dto.height ?? 1440,
      });
      const localUrl = await this.design.downloadToUploads(gen.url, brandId);
      return { url: localUrl, channel: 'design-platform', source_url: gen.url, cost: gen.cost ?? null };
    } catch (e) {
      await this.quota.refund(brandId, 2, userId, 'AI 封面场景生成失败退回');
      await this.quota.aiPosterRelease(brandId, userId);
      throw e;
    }
  }

  /** AI 生图每日限额：当前用户状态 + 是否有设置权限 */
  async coverSceneLimitStatus(brandId: number, userId: number) {
    const [st, canManage] = await Promise.all([
      this.quota.aiPosterStatus(brandId, userId),
      this.quota.aiPosterCanManage(userId),
    ]);
    return { ...st, canManage };
  }

  async coverSceneSetLimit(brandId: number, userId: number, limit: number) {
    if (!(await this.quota.aiPosterCanManage(userId))) throw new ForbiddenException('无限额设置权限');
    return this.quota.aiPosterSetLimit(brandId, limit, userId);
  }

  // ─── AI 海报自定义场景预设 ─────────────────────────────────────────
  async posterScenes(brandId: number) {
    const list = await this.prisma.posterScene.findMany({
      where: { brandId, enabled: true },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    return { list: list.map((p) => ({ id: p.id, name: p.name, scene: p.scene })) };
  }

  async savePosterScene(brandId: number, userId: number, dto: { name?: string; scene?: string }, id?: number) {
    if (!(await this.quota.aiPosterCanManage(userId))) throw new ForbiddenException('无场景管理权限');
    if (id) {
      const data: Prisma.PosterSceneUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.scene !== undefined) data.scene = dto.scene;
      await this.prisma.posterScene.update({ where: { id }, data });
      return { id };
    }
    if (!dto.name?.trim() || !dto.scene?.trim()) throw new BadRequestException('场景名与场景描述不能为空');
    const row = await this.prisma.posterScene.create({
      data: {
        brandId,
        name: dto.name.trim().slice(0, 12),
        scene: dto.scene.trim(),
        createdById: userId,
      },
    });
    return { id: row.id };
  }

  async deletePosterScene(brandId: number, userId: number, id: number) {
    if (!(await this.quota.aiPosterCanManage(userId))) throw new ForbiddenException('无场景管理权限');
    await this.prisma.posterScene.delete({ where: { id } });
    return { id };
  }

  // ─── 海报模板（管理员自定义：底图 + 图层；前台选模板填字本地合成）────
  /** 普通用户只看启用模板；有管理权限者看全部 */
  async posterTemplates(brandId: number, userId: number) {
    const canManage = await this.quota.aiPosterCanManage(userId);
    const list = await this.prisma.posterTemplate.findMany({
      where: { brandId, ...(canManage ? {} : { enabled: true }) },
      orderBy: [{ sort: 'asc' }, { id: 'desc' }],
    });
    return {
      canManage,
      list: list.map((t) => ({
        id: t.id,
        name: t.name,
        category: t.category,
        backgroundUrl: t.backgroundUrl,
        bgColor: t.bgColor,
        scenePrompt: t.scenePrompt,
        allowAiBg: t.allowAiBg,
        layers: t.layers,
        previewUrl: t.previewUrl,
        enabled: t.enabled,
        sort: t.sort,
      })),
    };
  }

  /** 图层清洗：数值夹取、白名单样式、长度截断——渲染端与后台编辑器共用同一份结构 */
  private normalizeLayers(raw: unknown): Prisma.InputJsonValue {
    if (!Array.isArray(raw)) throw new BadRequestException('图层数据无效');
    const clamp = (v: unknown, d: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
    };
    const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
    const TEXT_STYLES = ['plain', 'stroke', 'band', 'highlight', 'gold', 'shadow3d', 'neon', 'hollow'];
    const out = raw.slice(0, 30).map((item, i) => {
      if (!item || typeof item !== 'object') throw new BadRequestException('图层数据无效');
      const L = item as Record<string, unknown>;
      const id = str(L.id, 40) || `l${i + 1}`;
      if (L.kind === 'image') {
        return {
          id,
          kind: 'image' as const,
          label: str(L.label, 12) || `图片${i + 1}`,
          url: str(L.url, 500),
          dynamic: L.dynamic === true,
          x: clamp(L.x, 0.5, 0, 1),
          y: clamp(L.y, 0.6, 0, 1),
          w: clamp(L.w, 0.5, 0.05, 1),
          h: clamp(L.h, 0.3, 0.05, 1),
          radius: clamp(L.radius, 0.02, 0, 0.5),
          rotation: clamp(L.rotation, 0, -180, 180),
          opacity: clamp(L.opacity, 1, 0.1, 1),
          fit: L.fit === 'contain' ? ('contain' as const) : ('cover' as const),
        };
      }
      const style = String(L.style ?? 'plain');
      const align = String(L.align ?? 'center');
      const color = String(L.color ?? '#ffffff');
      return {
        id,
        kind: 'text' as const,
        label: str(L.label, 12) || `文字${i + 1}`,
        text: str(L.text, 120),
        font: str(L.font, 60) || '"Microsoft YaHei"',
        size: clamp(L.size, 0.08, 0.02, 0.3),
        color: /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#ffffff',
        style: TEXT_STYLES.includes(style) ? style : 'plain',
        x: clamp(L.x, 0.5, 0, 1),
        y: clamp(L.y, 0.5, 0, 1),
        align: ['center', 'left', 'right'].includes(align) ? align : 'center',
        maxWidth: clamp(L.maxWidth, 0.86, 0.2, 1),
        maxLines: Math.round(clamp(L.maxLines, 3, 1, 6)),
        lineHeight: clamp(L.lineHeight, 1.3, 1, 2),
        rotation: clamp(L.rotation, 0, -180, 180),
        opacity: clamp(L.opacity, 1, 0.1, 1),
      };
    });
    return out as unknown as Prisma.InputJsonValue;
  }

  async savePosterTemplate(
    brandId: number,
    userId: number,
    dto: {
      name?: string;
      category?: string;
      backgroundUrl?: string;
      bgColor?: string;
      scenePrompt?: string;
      allowAiBg?: boolean;
      layers?: unknown;
      previewUrl?: string;
      enabled?: boolean;
      sort?: number;
    },
    id?: number,
  ) {
    if (!(await this.quota.aiPosterCanManage(userId))) throw new ForbiddenException('无模板管理权限');
    const name = (dto.name ?? '').trim().slice(0, 30);
    const isUrl = (v: string) => /^\/uploads\//.test(v) || /^https?:\/\//.test(v);
    if (id) {
      const row = await this.prisma.posterTemplate.findFirst({ where: { id, brandId } });
      if (!row) throw new BadRequestException('模板不存在');
      const data: Prisma.PosterTemplateUpdateInput = {};
      if (dto.name !== undefined) {
        if (!name) throw new BadRequestException('模板名不能为空');
        data.name = name;
      }
      if (dto.category !== undefined) data.category = (dto.category ?? '').trim().slice(0, 12) || null;
      if (dto.backgroundUrl !== undefined)
        data.backgroundUrl = dto.backgroundUrl && isUrl(dto.backgroundUrl) ? dto.backgroundUrl : null;
      if (dto.bgColor !== undefined) data.bgColor = /^#[0-9a-fA-F]{3,8}$/.test(dto.bgColor) ? dto.bgColor : '#0f172a';
      if (dto.scenePrompt !== undefined) data.scenePrompt = (dto.scenePrompt ?? '').trim().slice(0, 500) || null;
      if (dto.allowAiBg !== undefined) data.allowAiBg = dto.allowAiBg === true;
      if (dto.layers !== undefined) data.layers = this.normalizeLayers(dto.layers);
      if (dto.previewUrl !== undefined) data.previewUrl = dto.previewUrl && isUrl(dto.previewUrl) ? dto.previewUrl : null;
      if (dto.enabled !== undefined) data.enabled = dto.enabled !== false;
      if (dto.sort !== undefined) data.sort = Math.round(Number(dto.sort)) || 99;
      await this.prisma.posterTemplate.update({ where: { id }, data });
      return { id };
    }
    if (!name) throw new BadRequestException('模板名不能为空');
    const row = await this.prisma.posterTemplate.create({
      data: {
        brandId,
        name,
        category: (dto.category ?? '').trim().slice(0, 12) || null,
        backgroundUrl: dto.backgroundUrl && isUrl(dto.backgroundUrl) ? dto.backgroundUrl : null,
        bgColor: dto.bgColor && /^#[0-9a-fA-F]{3,8}$/.test(dto.bgColor) ? dto.bgColor : '#0f172a',
        scenePrompt: (dto.scenePrompt ?? '').trim().slice(0, 500) || null,
        allowAiBg: dto.allowAiBg === true,
        layers: this.normalizeLayers(dto.layers),
        previewUrl: dto.previewUrl && isUrl(dto.previewUrl) ? dto.previewUrl : null,
        enabled: dto.enabled !== false,
        sort: Math.round(Number(dto.sort ?? 99)) || 99,
        createdById: userId,
      },
    });
    return { id: row.id };
  }

  async deletePosterTemplate(brandId: number, userId: number, id: number) {
    if (!(await this.quota.aiPosterCanManage(userId))) throw new ForbiddenException('无模板管理权限');
    const row = await this.prisma.posterTemplate.findFirst({ where: { id, brandId } });
    if (!row) throw new BadRequestException('模板不存在');
    await this.prisma.posterTemplate.delete({ where: { id } });
    return { id };
  }

  // ─── 特效配色（压字/AI海报标题特效的颜色参数）────────────────────
  /** 未配置时返回 null 让前端走默认；canManage 供前端显隐配色编辑器 */
  async effectTheme(brandId: number, userId: number) {
    const [row, canManage] = await Promise.all([
      this.prisma.effectTheme.findUnique({ where: { brandId } }),
      this.quota.aiPosterCanManage(userId),
    ]);
    return { config: row?.config ?? null, canManage };
  }

  async saveEffectTheme(brandId: number, userId: number, config: Record<string, unknown>) {
    if (!(await this.quota.aiPosterCanManage(userId))) throw new ForbiddenException('无配色管理权限');
    if (!config || typeof config !== 'object') throw new BadRequestException('配色配置无效');
    const row = await this.prisma.effectTheme.upsert({
      where: { brandId },
      create: { brandId, config: config as Prisma.InputJsonValue, updatedById: userId },
      update: { config: config as Prisma.InputJsonValue, updatedById: userId },
    });
    return { brandId: row.brandId, config: row.config };
  }

  /** AI 生成图落盘到 /uploads/ai-cover/{brandId}/，返回站内相对路径 */
  private writeAiCoverBuffer(buf: Buffer, brandId: number): string {
    const fsSync = require('fs');
    const pathSync = require('path');
    const dir = pathSync.join(this.uploadRoot(), 'ai-cover', String(brandId));
    fsSync.mkdirSync(dir, { recursive: true });
    const filename = `gen_${Date.now()}_${randomUUID().slice(0, 6)}.png`;
    fsSync.writeFileSync(pathSync.join(dir, filename), buf);
    return `/uploads/ai-cover/${brandId}/${filename}`;
  }

  // ─── 算力配额 ──────────────────────────────────────────────────────
  /** KOS 填空 → AI 生成写作策略草稿（透传 AI 服务，不扣算力） */
  generateStrategyDraft(input: {
    brandId: number;
    productId?: number | null;
    angle?: string;
    viewpoint?: string;
    keyPoints?: string;
  }) {
    return this.ai.generateStrategyDraft(input);
  }

  quotaSummary(brandId: number) {
    return this.quota.summary(brandId);
  }

  async quotaGrant(brandId: number, amount: number, operator: { id: number; role: string }, remark?: string) {
    if (operator.role !== 'ADMIN') throw new ForbiddenException('仅超级管理员可调整算力');
    return this.quota.grant(brandId, amount, operator.id, remark);
  }

  async coverEditStatus(brandId: number, userId: number) {
    return this.quota.coverEditStatus(brandId, userId);
  }

  async coverEditUse(brandId: number, userId: number) {
    return this.quota.coverEditConsume(brandId, userId);
  }

  // ─── 创客贴（CHUANGKIT_APP_KEY 配置后启用）──────────────────────────
  chuangkitConfig() {
    return {
      enabled: Boolean(process.env.CHUANGKIT_APP_KEY),
      editor_url: process.env.CHUANGKIT_EDITOR_URL ?? '',
    };
  }

  /** 创客贴导出图转存本地（外链有时效，落库转 /uploads） */
  async chuangkitImport(brandId: number, dto: { url: string }) {
    if (!/^https?:\/\//.test(dto.url)) throw new BadRequestException('URL 不合法');
    const res = await fetch(dto.url);
    if (!res.ok) throw new BadRequestException(`下载失败 http ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new BadRequestException('下载内容为空');
    const path = await import('path');
    const fs = await import('fs');
    const root = process.env.UPLOAD_ROOT
      ? process.env.UPLOAD_ROOT
      : path.resolve(__dirname, '..', '..', 'uploads');
    const dir = path.join(root, 'materials', String(brandId));
    fs.mkdirSync(dir, { recursive: true });
    const filename = `chuangkit_${randomUUID()}.png`;
    fs.writeFileSync(path.join(dir, filename), buf);
    return { url: `/uploads/materials/${brandId}/${filename}` };
  }

  randomImages(brandId: number, query: { productId?: string; productIds?: string; num?: string; strategyId?: string }) {
    // 多选产品（逗号分隔）优先；传 strategyId 时按策略视觉编排取图（编排数量优先于 num），返回体保持数组兼容旧前端
    const multiIds = query.productIds
      ? query.productIds.split(',').map(Number).filter((x) => Number.isInteger(x) && x > 0)
      : [];
    return this.ai
      .pickImages(
        brandId,
        multiIds.length ? multiIds : query.productId ? Number(query.productId) : undefined,
        query.strategyId ? Number(query.strategyId) : null,
        query.num ? Number(query.num) : 6,
      )
      .then((r) => r.list);
  }

  // ─── 人设资源池 ─────────────────────────────────────────────────────
  async personas(brandId: number) {
    const list = await this.prisma.writingPersona.findMany({
      where: { brandId },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    return {
      list: list.map((p) => ({ id: p.id, name: p.name, content: p.content ?? '', enabled: p.enabled, sort: p.sort })),
    };
  }

  async savePersona(brandId: number, dto: PersonaDto, id?: number) {
    if (id) {
      const data: Prisma.WritingPersonaUpdateInput = { name: dto.name };
      if (dto.content !== undefined) data.content = dto.content;
      if (dto.enabled !== undefined) data.enabled = dto.enabled;
      if (dto.sort !== undefined) data.sort = dto.sort;
      await this.prisma.writingPersona.update({ where: { id }, data });
      return { id };
    }
    const row = await this.prisma.writingPersona.create({
      data: {
        brandId,
        name: dto.name,
        content: dto.content ?? null,
        enabled: dto.enabled === undefined ? true : dto.enabled,
        sort: dto.sort ?? 99,
      },
    });
    return { id: row.id };
  }

  async deletePersona(id: number) {
    await this.prisma.writingPersona.delete({ where: { id } });
    return { id };
  }

  // ─── 钩子资源池 ─────────────────────────────────────────────────────
  async hooks(brandId: number) {
    const list = await this.prisma.writingHook.findMany({
      where: { brandId },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    return {
      list: list.map((h) => ({
        id: h.id,
        text: h.text,
        position: h.position,
        enabled: h.enabled,
        sort: h.sort,
      })),
    };
  }

  async saveHook(brandId: number, dto: HookDto, id?: number) {
    const position = dto.position === 'opening' || dto.position === 'closing' ? dto.position : 'any';
    if (id) {
      const data: Prisma.WritingHookUpdateInput = { text: dto.text, position };
      if (dto.enabled !== undefined) data.enabled = dto.enabled;
      if (dto.sort !== undefined) data.sort = dto.sort;
      await this.prisma.writingHook.update({ where: { id }, data });
      return { id };
    }
    const row = await this.prisma.writingHook.create({
      data: {
        brandId,
        text: dto.text,
        position,
        enabled: dto.enabled === undefined ? true : dto.enabled,
        sort: dto.sort ?? 99,
      },
    });
    return { id: row.id };
  }

  async deleteHook(id: number) {
    await this.prisma.writingHook.delete({ where: { id } });
    return { id };
  }

  /**
   * 批量图文：创建 BatchTask 后台顺序生成，逐条落 XhsHistory 并回写计数。
   * 支持策略矩阵 items[]（策略×内容方向×数量×字数×配图方式），兼容旧单策略入参。
   * 算力：每篇 1 算力，创建前预检、逐篇扣减、失败退回。
   */
  async batchGenerate(brandId: number, dto: {
    productId: number;
    strategyId?: number | null;
    targetQuantity?: number;
    taskName?: string;
    extra?: string;
    imageMode?: string;
    noteKind?: string | null;
    style?: string | null;
    form?: string | null;
    withImages?: boolean;
    items?: { strategyId?: number | null; directionName?: string | null; count: number; wordCount?: string | null }[];
  }, userId: number) {
    let product = await this.prisma.product.findUnique({ where: { id: dto.productId } });
    if (!product) {
      product = await this.prisma.product.findFirst({
        where: { brandId, configType: 'product' },
        orderBy: { id: 'asc' },
      });
    }
    if (!product) throw new NotFoundException('该工作区尚无产品，请先在资料库配置产品树');

    // 归一化生成计划：items 优先，回退旧单策略×数量
    const items = (dto.items?.length ? dto.items : [{
      strategyId: dto.strategyId ?? null,
      directionName: null,
      count: Math.min(20, Math.max(1, dto.targetQuantity ?? 5)),
      wordCount: null,
    }])
      .map((it) => ({ ...it, count: Math.min(20, Math.max(1, Number(it.count) || 1)) }))
      .filter((it) => it.strategyId || it.directionName || true);
    const totalQty = Math.min(50, items.reduce((s, it) => s + it.count, 0));

    // 校验策略归属品牌 + 组装任务名称
    const strategyIds = [...new Set(items.map((it) => it.strategyId).filter((x): x is number => !!x))];
    if (strategyIds.length) {
      const found = await this.prisma.writingStrategy.count({ where: { id: { in: strategyIds }, brandId } });
      if (found < strategyIds.length) throw new BadRequestException('包含其他工作区的创作策略');
    }
    const strategyNameMap = new Map(
      (strategyIds.length
        ? await this.prisma.writingStrategy.findMany({ where: { id: { in: strategyIds } }, select: { id: true, name: true } })
        : []
      ).map((s) => [s.id, s.name]),
    );

    // 算力预检（操作文档计费分档：纯文章 1/篇，带图 3/篇）
    const withImages = dto.withImages !== false;
    const pointsPer = withImages ? 3 : 1;
    await this.quota.assertEnough(brandId, totalQty * pointsPer);
    // 带图档前置守卫：素材池为空时按 3/篇计费却不挂图（货不对板），直接拦下让用户先传素材或改纯文案
    if (withImages) {
      const poolCount = await this.ai.materialPoolCount(brandId, product.id);
      if (!poolCount)
        throw new BadRequestException(
          '素材库暂无可用图片，无法按「带图」档生成：请先到素材库上传图片（建议归属到产品并打类型标签），或改选「纯文案」档（1算力/篇）',
        );
    }

    const task = await this.prisma.batchTask.create({
      data: {
        taskName:
          dto.taskName?.trim() ||
          (items.length === 1 && items[0].strategyId
            ? `${strategyNameMap.get(items[0].strategyId!)} × ${items[0].count} 篇`
            : `${product.displayName ?? product.name} × ${totalQty} 篇`),
        status: 'pending',
        productId: product.id,
        targetQty: totalQty,
        model: 'random',
        config: {
          imageMode: withImages ? (dto.imageMode ?? 'auto_match') : 'none',
          extra: dto.extra ?? '',
          items: items.map((it) => ({
            strategy_id: it.strategyId ?? null,
            strategy_name: it.strategyId ? (strategyNameMap.get(it.strategyId) ?? null) : null,
            direction_name: it.directionName ?? null,
            count: it.count,
            word_count: it.wordCount ?? null,
          })),
        } as unknown as Prisma.InputJsonValue,
        brandId,
        pointsTotal: totalQty * pointsPer,
        createdById: userId,
      },
    });
    this.runBatch(task.id, brandId, { ...dto, productId: product.id, items }, userId).catch(() => undefined);
    return { id: task.id, status: 'pending', target_quantity: totalQty, points_total: totalQty * pointsPer };
  }

  private async runBatch(taskId: number, brandId: number, dto: {
    productId: number;
    strategyId?: number | null;
    extra?: string;
    noteKind?: string | null;
    style?: string | null;
    form?: string | null;
    items?: { strategyId?: number | null; directionName?: string | null; count: number; wordCount?: string | null }[];
  }, userId: number) {
    await this.prisma.batchTask.update({ where: { id: taskId }, data: { status: 'running' } });
    const task = await this.prisma.batchTask.findUnique({ where: { id: taskId } });
    // 计费分档（操作文档）：纯文章(imageMode=none) 1/篇不挂图；带图 3/篇挂图
    const cfg = (task?.config ?? null) as { imageMode?: string } | null;
    const pointsPer = cfg?.imageMode === 'none' ? 1 : 3;
    const withImages = pointsPer === 3;
    const items = dto.items?.length
      ? dto.items
      : [{ strategyId: dto.strategyId ?? null, directionName: null, count: task?.targetQty ?? 1, wordCount: null }];
    let done = 0;
    for (const item of items) {
      for (let i = 0; i < item.count; i++) {
        try {
          let result = await this.ai.generateArticle({
            brandId,
            productId: dto.productId,
            strategyId: item.strategyId,
            directionName: item.directionName ?? undefined,
            wordCount: item.wordCount ?? undefined,
            extra: dto.extra,
            noteKind: dto.noteKind,
            style: dto.style,
            form: dto.form,
          });
          // AI 预审（出厂闸门）：失败不影响落库
          let audit = await this.ai.preReview({
            brandId,
            title: result.titles[i % result.titles.length] ?? result.titles[0],
            content: result.content,
            noteKind: dto.noteKind,
          }).catch(() => null);
          // 批量链路此前命中拦截级词也照常落库；现对 block 命中补一次带替换指引的重写
          const blockHits = audit?.ruleHits?.filter((h) => h.action === 'block') ?? [];
          if (blockHits.length) {
            const hitGuide = blockHits
              .map((h) => `${h.matched}→${(h.replyHint ?? '').split(/[；;]/)[0]?.trim() || '删除'}`)
              .join('；');
            try {
              const retry = await this.ai.generateArticle({
                brandId,
                productId: dto.productId,
                strategyId: item.strategyId,
                directionName: item.directionName ?? undefined,
                wordCount: item.wordCount ?? undefined,
                extra: [dto.extra, `以下词命中拦截级合规规则，必须按「原词→替代表达」改写或删除：${hitGuide}`]
                  .filter(Boolean)
                  .join('\n'),
                noteKind: dto.noteKind,
                style: dto.style,
                form: dto.form,
              });
              const retryAudit = await this.ai.preReview({
                brandId,
                title: retry.titles[i % retry.titles.length] ?? retry.titles[0],
                content: retry.content,
                noteKind: dto.noteKind,
              }).catch(() => null);
              const stillBlocked = retryAudit?.ruleHits?.some((h) => h.action === 'block');
              if (!stillBlocked && (retryAudit?.score ?? 0) >= (audit?.score ?? 0)) {
                result = retry;
                audit = retryAudit;
              }
            } catch {
              // 重写失败保留首版
            }
          }
          // 带图档：按策略视觉编排取图，策略未配编排时回退智能随机；纯文章档不挂图
          const imgs = withImages
            ? await this.ai.pickImages(brandId, dto.productId, item.strategyId, 4)
            : { list: [] };
          await this.quota.consume(brandId, pointsPer, userId, `批量生成 #${taskId}`);
          await this.prisma.xhsHistory.create({
            data: {
              brandId,
              title: result.titles[i % result.titles.length] ?? result.titles[0],
              content: result.content,
              tags: result.tags,
              imgList: imgs.list.map((x) => x.url),
              source: `batch:${result.source}`,
              batchTaskId: taskId,
              strategyId: item.strategyId ?? null,
              directionName: item.directionName ?? null,
              reviewStatus: 'draft',
              createdById: userId,
              noteKind: dto.noteKind ?? null,
              style: dto.style ?? null,
              aiScore: audit?.score ?? null,
              aiAudit: (audit as unknown as Prisma.InputJsonValue) ?? null,
              scriptJson: (result.script as unknown as Prisma.InputJsonValue) ?? null,
            },
          });
          done += 1;
          await this.prisma.batchTask.update({
            where: { id: taskId },
            data: { successCount: { increment: 1 }, status: done >= (task?.targetQty ?? 1) ? 'completed' : 'running' },
          });
        } catch (e) {
          // 生成失败：算力退回（按档位），记录原因便于排查
          this.logger.warn(`批量生成 #${taskId} 单篇失败: ${e?.message ?? e}`);
          await this.quota.refund(brandId, pointsPer, userId, `批量生成失败退回 #${taskId}`);
          await this.prisma.batchTask.update({
            where: { id: taskId },
            data: {
              failedCount: { increment: 1 },
              pointsRefunded: { increment: 1 },
              status: 'running',
            },
          });
        }
      }
    }
    const finished = await this.prisma.batchTask.findUnique({ where: { id: taskId } });
    if (finished && finished.status !== 'cancelled') {
      const status = finished.successCount > 0 ? 'completed' : 'failed';
      await this.prisma.batchTask.update({ where: { id: taskId }, data: { status } });
    }
  }

  async batchTasks(brandId: number, query: { page?: string; page_size?: string; status?: string }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(50, Number(query.page_size ?? 20) || 20);
    const where: Prisma.BatchTaskWhereInput = { brandId };
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.batchTask.count({ where }),
      this.prisma.batchTask.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { product: { select: { id: true, displayName: true, name: true } } },
      }),
    ]);
    return {
      list: rows.map((t) => ({
        id: t.id,
        task_name: t.taskName,
        status: t.status,
        product_id: t.productId,
        product_name: t.product?.displayName ?? t.product?.name ?? null,
        target_quantity: t.targetQty,
        success_count: t.successCount,
        failed_count: t.failedCount,
        points_total: t.pointsTotal,
        points_refunded: t.pointsRefunded,
        created_at: t.createdAt,
      })),
      total,
      page,
      page_size: pageSize,
    };
  }

  // ─── 内容包 Pro（生成 → 审核 → 领用/分发 闭环）──────────────────────

  /** 包内六态统计（对齐旧系统 stats：total/draft/pending/approved/rejected/used） */
  private async packageStats(packageId: number) {
    const grouped = await this.prisma.xhsHistory.groupBy({
      by: ['reviewStatus'],
      where: { packageId, reviewStatus: { not: 'discarded' } },
      _count: { _all: true },
    });
    const get = (k: string) => grouped.find((g) => g.reviewStatus === k)?._count._all ?? 0;
    const draft = get('draft') + get('rejected');
    const pending = get('pending');
    const approved = get('approved');
    const used = await this.prisma.packageClaim.count({ where: { packageId } });
    return {
      total: draft + pending + approved,
      draft,
      pending,
      approved,
      rejected: get('rejected'),
      used,
    };
  }

  /** 产品名映射（FactoryPackage.productId 无关联，统一批量查） */
  private async productNameMap(brandId: number, productIds: (number | null)[]) {
    const ids = [...new Set(productIds.filter((x): x is number => !!x))];
    if (!ids.length) return new Map<number, string>();
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids }, brandId },
      select: { id: true, displayName: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName ?? r.name]));
  }

  async packagesList(brandId: number, query: { scope?: string; keyword?: string; userId?: number }) {
    const where: Prisma.FactoryPackageWhereInput = { brandId, deletedAt: null };
    if (query.scope === 'mine' && query.userId) where.createdById = query.userId;
    if (query.keyword) where.name = { contains: query.keyword };
    const rows = await this.prisma.factoryPackage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    const pNames = await this.productNameMap(brandId, rows.map((p) => p.productId));
    const list = await Promise.all(
      rows.map(async (p) => ({
        id: p.id,
        uid: p.uid,
        name: p.name,
        description: p.description,
        product_id: p.productId,
        product_name: p.productId ? (pNames.get(p.productId) ?? null) : null,
        open_flag: p.openFlag,
        claim_once: p.claimOnce,
        review_mode: p.reviewMode,
        creator_user_id: p.createdById,
        created_at: p.createdAt,
        stats: await this.packageStats(p.id),
      })),
    );
    return { list, total: list.length };
  }

  async createPackage(brandId: number, dto: {
    name: string;
    description?: string;
    productId?: number | null;
    openFlag?: boolean;
    claimOnce?: boolean;
    reviewMode?: number;
  }, userId: number) {
    const p = await this.prisma.factoryPackage.create({
      data: {
        brandId,
        uid: randomUUID(),
        name: dto.name.trim(),
        description: dto.description ?? null,
        productId: dto.productId ?? null,
        openFlag: dto.openFlag ?? true,
        claimOnce: dto.claimOnce ?? true,
        reviewMode: dto.reviewMode ?? 1,
        createdById: userId,
      },
    });
    return { id: p.id, uid: p.uid };
  }

  async updatePackage(brandId: number, id: number, dto: {
    name?: string;
    description?: string | null;
    openFlag?: boolean;
    claimOnce?: boolean;
    reviewMode?: number;
    productId?: number | null;
  }) {
    const p = await this.prisma.factoryPackage.findFirst({ where: { id, brandId, deletedAt: null } });
    if (!p) throw new NotFoundException('内容包不存在');
    await this.prisma.factoryPackage.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.openFlag !== undefined ? { openFlag: dto.openFlag } : {}),
        ...(dto.claimOnce !== undefined ? { claimOnce: dto.claimOnce } : {}),
        ...(dto.reviewMode !== undefined ? { reviewMode: dto.reviewMode } : {}),
        ...(dto.productId !== undefined ? { productId: dto.productId } : {}),
      },
    });
    return { id };
  }

  async deletePackage(brandId: number, id: number) {
    const p = await this.prisma.factoryPackage.findFirst({ where: { id, brandId, deletedAt: null } });
    if (!p) throw new NotFoundException('内容包不存在');
    // 包内仍有内容时禁止删除
    const cnt = await this.prisma.xhsHistory.count({ where: { packageId: id, reviewStatus: { not: 'discarded' } } });
    if (cnt > 0) throw new BadRequestException(`包内还有 ${cnt} 条内容，请先移出或废弃`);
    await this.prisma.factoryPackage.update({ where: { id }, data: { deletedAt: new Date() } });
    return { id };
  }

  /** 包详情：素材列表（状态页签筛选 + 指派/领用信息） */
  async packageDetail(brandId: number, id: number, query: { tab?: string; keyword?: string; page?: string; pageSize?: string }) {
    const p = await this.prisma.factoryPackage.findFirst({ where: { id, brandId, deletedAt: null } });
    if (!p) throw new NotFoundException('内容包不存在');
    const pNames = await this.productNameMap(brandId, [p.productId]);
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(50, Number(query.pageSize ?? 20) || 20);
    const where: Prisma.XhsHistoryWhereInput = { packageId: id, reviewStatus: { not: 'discarded' } };
    if (query.tab === 'draft') where.reviewStatus = { in: ['draft', 'rejected'] };
    if (query.tab === 'pending') where.reviewStatus = 'pending';
    if (query.tab === 'approved') where.reviewStatus = 'approved';
    if (query.tab === 'rejected') where.reviewStatus = 'rejected';
    if (query.keyword) where.title = { contains: query.keyword };
    const [total, rows] = await Promise.all([
      this.prisma.xhsHistory.count({ where }),
      this.prisma.xhsHistory.findMany({ where, orderBy: { uploadTime: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    const userIds = [
      ...rows.map((r) => r.claimedById).filter((x): x is number => !!x),
      ...rows.map((r) => r.dispatchedToId).filter((x): x is number => !!x),
    ];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, nickname: true } })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u.nickname]));
    return {
      id: p.id,
      uid: p.uid,
      name: p.name,
      description: p.description,
      product_id: p.productId,
      product_name: p.productId ? (pNames.get(p.productId) ?? null) : null,
      open_flag: p.openFlag,
      claim_once: p.claimOnce,
      review_mode: p.reviewMode,
      creator_user_id: p.createdById,
      created_at: p.createdAt,
      stats: await this.packageStats(p.id),
      items: rows.map((h) => ({
        ...this.mapHistory(h),
        claimed_by_name: h.claimedById ? (userMap.get(h.claimedById) ?? null) : null,
        dispatched_to_name: h.dispatchedToId ? (userMap.get(h.dispatchedToId) ?? null) : null,
      })),
      total,
      page,
      page_size: pageSize,
    };
  }

  /** 批量移入内容包（待处理 → 包内草稿；已废弃不可移） */
  /** 移入素材包 = 复制（底稿留在工作区作审计依据，操作文档 4.2），可移出（删副本）回退 */
  async moveToPackage(brandId: number, packageId: number, historyIds: number[], userId?: number) {
    if (!historyIds.length) throw new BadRequestException('请选择要移动的内容');
    const pkg = await this.prisma.factoryPackage.findFirst({ where: { id: packageId, brandId, deletedAt: null } });
    if (!pkg) throw new NotFoundException('内容包不存在');
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const movable = rows.filter((r) => r.reviewStatus !== 'discarded');
    if (!movable.length) throw new BadRequestException('所选内容均已废弃，不可入库');
    for (const r of movable) {
      await this.prisma.xhsHistory.create({
        data: {
          brandId,
          title: r.title,
          content: r.content,
          tags: r.tags,
          imgList: r.imgList,
          coverUrl: r.coverUrl,
          batchTaskId: r.batchTaskId,
          status: r.status,
          source: `${r.source}:copied`,
          contentForm: r.contentForm,
          strategyId: r.strategyId,
          directionName: r.directionName,
          noteKind: r.noteKind,
          style: r.style,
          aiScore: r.aiScore,
          aiAudit: r.aiAudit as Prisma.InputJsonValue ?? undefined,
          scriptJson: r.scriptJson as Prisma.InputJsonValue ?? undefined,
          packageId,
          reviewStatus: 'draft',
          rejectReason: null,
          copiedFromId: r.id,
          createdById: userId ?? r.createdById,
        },
      });
    }
    return { moved: movable.length };
  }

  /** 从内容包移出 = 删除包内副本回退（底稿仍在工作区，编辑内容不保留） */
  async moveOutOfPackage(brandId: number, historyIds: number[]) {
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const removable = rows.filter((r) => r.packageId && ['draft', 'rejected'].includes(r.reviewStatus));
    if (!removable.length) throw new BadRequestException('仅包内草稿/被驳回副本可移出');
    await this.prisma.xhsHistory.deleteMany({ where: { id: { in: removable.map((r) => r.id) } } });
    return { moved: removable.length };
  }

  /** 批量废弃（待处理/包内草稿可废弃；已进入审核或被领用的不可废弃） */
  async discardHistories(brandId: number, historyIds: number[]) {
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const ok = rows.filter((r) => ['draft'].includes(r.reviewStatus));
    if (!ok.length) throw new BadRequestException('仅草稿/待处理内容可废弃');
    await this.prisma.xhsHistory.updateMany({
      where: { id: { in: ok.map((r) => r.id) } },
      data: { reviewStatus: 'discarded' },
    });
    return { discarded: ok.length };
  }

  /** 废弃恢复（已废弃 → 待处理；操作文档 4.2：已废弃 Tab 点恢复即回到待处理） */
  async restoreHistories(brandId: number, historyIds: number[]) {
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const ok = rows.filter((r) => r.reviewStatus === 'discarded');
    if (!ok.length) throw new BadRequestException('仅已废弃内容可恢复');
    await this.prisma.xhsHistory.updateMany({
      where: { id: { in: ok.map((r) => r.id) } },
      data: { reviewStatus: 'draft', packageId: null },
    });
    return { restored: ok.length };
  }

  /** 轻量编辑（批量结果/包内编辑：只更新内容字段，不动状态与任务归属） */
  async updateHistoryContent(brandId: number, id: number, dto: {
    title?: string;
    content?: string;
    tags?: string[];
    imgList?: string[];
    coverUrl?: string | null;
  }) {
    const h = await this.prisma.xhsHistory.findFirst({ where: { id, brandId } });
    if (!h) throw new NotFoundException('内容不存在');
    if (!['draft', 'rejected'].includes(h.reviewStatus)) {
      throw new BadRequestException('当前状态不可编辑');
    }
    await this.prisma.xhsHistory.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
        ...(dto.imgList !== undefined ? { imgList: dto.imgList } : {}),
        ...(dto.coverUrl !== undefined ? { coverUrl: dto.coverUrl } : {}),
      },
    });
    return { id };
  }

  /** 提交审核：包内草稿/被驳回 → 待审核 */
  async submitAudit(brandId: number, historyIds: number[]) {
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const ok = rows.filter((r) => r.packageId && ['draft', 'rejected'].includes(r.reviewStatus));
    if (!ok.length) throw new BadRequestException('仅包内草稿/被驳回内容可提交审核');
    await this.prisma.xhsHistory.updateMany({
      where: { id: { in: ok.map((r) => r.id) } },
      data: { reviewStatus: 'pending', rejectReason: null },
    });
    return { submitted: ok.length };
  }

  /** 审核通过：待审核 → 过审待领用 */
  async approveHistory(brandId: number, historyIds: number[]) {
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const ok = rows.filter((r) => r.reviewStatus === 'pending');
    if (!ok.length) throw new BadRequestException('仅待审核内容可通过');
    await this.prisma.xhsHistory.updateMany({
      where: { id: { in: ok.map((r) => r.id) } },
      data: { reviewStatus: 'approved', rejectReason: null },
    });
    return { approved: ok.length };
  }

  /** 审核驳回：待审核 → 被驳回（可改后重新提交） */
  async rejectHistory(brandId: number, historyIds: number[], reason?: string) {
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const ok = rows.filter((r) => r.reviewStatus === 'pending');
    if (!ok.length) throw new BadRequestException('仅待审核内容可驳回');
    await this.prisma.xhsHistory.updateMany({
      where: { id: { in: ok.map((r) => r.id) } },
      data: { reviewStatus: 'rejected', rejectReason: reason ?? '不符合要求' },
    });
    return { rejected: ok.length };
  }

  /** 跨包待审核列表（内容审核页） */
  async auditList(brandId: number, query: { packageId?: string; keyword?: string; page?: string; pageSize?: string }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(50, Number(query.pageSize ?? 20) || 20);
    const where: Prisma.XhsHistoryWhereInput = { brandId, reviewStatus: 'pending', packageId: { not: null } };
    if (query.packageId) where.packageId = Number(query.packageId);
    if (query.keyword) where.title = { contains: query.keyword };
    const [total, rows] = await Promise.all([
      this.prisma.xhsHistory.count({ where }),
      this.prisma.xhsHistory.findMany({
        where,
        orderBy: { uploadTime: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { package: { select: { name: true } } },
      }),
    ]);
    return {
      list: rows.map((h) => this.mapHistory(h, h.package?.name ?? null)),
      total,
      page,
      page_size: pageSize,
    };
  }

  /** 分发：把过审内容指派给指定 KOS 用户（H5 可见） */
  async dispatchHistory(brandId: number, historyIds: number[], targetUserId: number) {
    const rows = await this.prisma.xhsHistory.findMany({ where: { id: { in: historyIds }, brandId } });
    const ok = rows.filter((r) => r.reviewStatus === 'approved' && r.packageId);
    if (!ok.length) throw new BadRequestException('仅「过审待领用」的内容可分发');
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!target) throw new NotFoundException('目标用户不存在');
    await this.prisma.xhsHistory.updateMany({
      where: { id: { in: ok.map((r) => r.id) } },
      data: { dispatchedToId: targetUserId, dispatchedAt: new Date() },
    });
    return { dispatched: ok.length, to: target.nickname };
  }

  /** 领用：从开放包领一条过审内容（每人限领一次的包做幂等校验；分发给自己的优先） */
  async claimFromPackage(brandId: number, userId: number, packageId: number, source = 'h5') {
    const pkg = await this.prisma.factoryPackage.findFirst({ where: { id: packageId, brandId, deletedAt: null } });
    if (!pkg) throw new NotFoundException('内容包不存在');
    if (!pkg.openFlag) throw new BadRequestException('该内容包未开放领用');
    if (pkg.claimOnce) {
      const claimed = await this.prisma.packageClaim.findFirst({ where: { packageId, userId } });
      if (claimed) throw new BadRequestException('你已领用过该内容包的内容');
    }
    // 分发给自己的优先，否则取最早过审的未领用内容
    const candidate =
      (await this.prisma.xhsHistory.findFirst({
        where: { packageId, reviewStatus: 'approved', claimedById: null, dispatchedToId: userId },
        orderBy: { dispatchedAt: 'asc' },
      })) ??
      (await this.prisma.xhsHistory.findFirst({
        where: { packageId, reviewStatus: 'approved', claimedById: null },
        orderBy: { uploadTime: 'asc' },
      }));
    if (!candidate) throw new BadRequestException('包内暂无可领用内容');
    await this.prisma.xhsHistory.update({
      where: { id: candidate.id },
      data: { claimedById: userId, claimedAt: new Date() },
    });
    await this.prisma.packageClaim.create({
      data: { packageId, historyId: candidate.id, userId, source },
    });
    return { history_id: candidate.id, package_id: packageId };
  }

  /** 我的领用 + 分发给我未领用的内容（H5 领用中心） */
  async myClaims(brandId: number, userId: number) {
    const claims = await this.prisma.packageClaim.findMany({
      where: { userId, package: { brandId, deletedAt: null } },
      orderBy: { createdAt: 'desc' },
      include: {
        history: true,
        package: { select: { id: true, name: true } },
      },
    });
    const dispatched = await this.prisma.xhsHistory.findMany({
      where: { brandId, dispatchedToId: userId, claimedById: null, reviewStatus: 'approved', packageId: { not: null } },
      include: { package: { select: { id: true, name: true } } },
      orderBy: { dispatchedAt: 'desc' },
    });
    return {
      claims: claims
        .filter((c) => c.history)
        .map((c) => ({
          ...this.mapHistory(c.history!, c.package.name),
          claim_id: c.id,
          claimed_source: c.source,
          claim_time: c.createdAt,
          package_id: c.package.id,
          package_name: c.package.name,
        })),
      dispatched: dispatched.map((h) => this.mapHistory(h, h.package?.name ?? null)),
    };
  }

  /** 可领用包列表（H5：开放中 + 有可领内容） */
  async mobilePackages(brandId: number, userId: number) {
    const pkgs = await this.prisma.factoryPackage.findMany({
      where: { brandId, deletedAt: null, openFlag: true },
      orderBy: { createdAt: 'desc' },
    });
    const myClaimsByPkg = new Map<number, number>();
    const myClaims = await this.prisma.packageClaim.groupBy({
      by: ['packageId'],
      where: { userId, package: { brandId } },
      _count: { _all: true },
    });
    myClaims.forEach((c) => myClaimsByPkg.set(c.packageId, c._count._all));
    const list = [];
    for (const p of pkgs) {
      const [claimable, mine] = await Promise.all([
        this.prisma.xhsHistory.count({ where: { packageId: p.id, reviewStatus: 'approved', claimedById: null } }),
        this.prisma.xhsHistory.count({
          where: { packageId: p.id, reviewStatus: 'approved', claimedById: null, dispatchedToId: userId },
        }),
      ]);
      if (!claimable) continue;
      list.push({
        id: p.id,
        uid: p.uid,
        name: p.name,
        description: p.description,
        claimable,
        dispatched_to_me: mine,
        my_claimed: myClaimsByPkg.get(p.id) ?? 0,
        claim_once: p.claimOnce,
        created_at: p.createdAt,
      });
    }
    return { list, total: list.length };
  }

  /** 领用记录流水（领用记录页） */
  async claimLog(brandId: number, query: { packageId?: string; page?: string; pageSize?: string }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Number(query.pageSize ?? 20) || 20);
    const where: Prisma.PackageClaimWhereInput = { package: { brandId, deletedAt: null } };
    if (query.packageId) where.packageId = Number(query.packageId);
    const [total, rows] = await Promise.all([
      this.prisma.packageClaim.count({ where }),
      this.prisma.packageClaim.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          history: { select: { id: true, title: true, status: true, coverUrl: true } },
          package: { select: { id: true, name: true } },
        },
      }),
    ]);
    const userIds = [...new Set(rows.map((r) => r.userId))];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nickname: true } })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u.nickname]));
    return {
      list: rows.map((c) => ({
        id: c.id,
        package_id: c.package.id,
        package_name: c.package.name,
        history_id: c.history?.id ?? null,
        title: c.history?.title ?? '(已删除)',
        cover_url: c.history?.coverUrl ?? null,
        published: (c.history?.status ?? 0) === 1,
        user_id: c.userId,
        user_name: userMap.get(c.userId) ?? `用户${c.userId}`,
        source: c.source,
        claimed_at: c.createdAt,
      })),
      total,
      page,
      page_size: pageSize,
    };
  }

  // ─── 内容创作任务（任务分发）───────────────────────────────────────
  /** 开放领取的工作区：SALES 员工可见并领取该工作区全部未作废任务（含已截止的历史任务），
   *  不受派发对象限制、不写 ContentTaskTarget —— 任务完成度口径完全不变。
   *  背景：派发对象创建后不可修改，新建 KOS 在原机制下看不到存量任务 */
  private static readonly TASK_OPEN_CLAIM_BRANDS = new Set([7]);

  /** 任务有效状态：voided > expired(已截止) > active */
  private effectiveStatus(t: { status: string; endTime: Date }) {
    if (t.status === 'voided') return 'voided';
    if (t.endTime.getTime() < Date.now()) return 'expired';
    return 'active';
  }

  /** 任务候选人：工作区内全部成员（前端按姓名/手机号搜索） */
  async taskCandidates(brandId: number) {
    const members = await this.prisma.brandMember.findMany({ where: { brandId }, select: { userId: true } });
    const ids = [...new Set(members.map((m) => m.userId))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, nickname: true, phone: true },
      orderBy: { id: 'asc' },
    });
    return { list: users.map((u) => ({ id: u.id, name: u.nickname || u.phone, phone: u.phone })) };
  }

  async contentTasks(query: {
    brandId: number;
    keyword?: string;
    status?: string;
    hideVoided?: string;
    page?: string;
    page_size?: string;
  }, user?: { id: number; role: string }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(50, Number(query.page_size ?? 20) || 20);
    const where: Prisma.ContentTaskWhereInput = { brandId: query.brandId };
    if (query.keyword) where.name = { contains: query.keyword };
    if (query.hideVoided !== '0') where.status = { not: 'voided' };
    if (query.status === 'voided') where.status = 'voided';

    // 员工（SALES）只看到派给自己的任务：指派给我的(userId) ∪ 指派给我绑定矩阵号的(accountId)。
    // 开放领取的工作区（如东风奕境）例外：不过滤派发对象，新账号直接可见全部未作废任务
    let scoped = false;
    let unbound = false;
    if (user?.role === 'SALES') {
      scoped = true;
      if (!ContentproService.TASK_OPEN_CLAIM_BRANDS.has(query.brandId)) {
        const kos = await this.prisma.kosAccount.findFirst({
          where: { brandId: query.brandId, userId: user.id },
          select: { id: true },
        });
        const myTargets = await this.prisma.contentTaskTarget.findMany({
          where: { OR: [...(kos ? [{ accountId: kos.id }] : []), { userId: user.id }] },
          select: { taskId: true },
        });
        unbound = !kos;
        where.id = { in: [...new Set(myTargets.map((t) => t.taskId))] };
      }
    }

    const [total, rows] = await Promise.all([
      this.prisma.contentTask.count({ where }),
      this.prisma.contentTask.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const list = await Promise.all(
      rows.map(async (t) => {
        const progress = await this.taskProgress(t.id, t.startTime, t.endTime);
        return {
          id: t.id,
          name: t.name,
          platform: t.platform,
          scope_type: t.scopeType,
          regions: t.regions,
          account_types: t.accountTypes,
          start_time: t.startTime,
          end_time: t.endTime,
          example_images: t.exampleImages,
          example_link: t.exampleLink,
          instructions: t.instructions,
          reward: t.reward,
          status: t.status,
          effective_status: this.effectiveStatus(t),
          created_at: t.createdAt,
          ...progress,
        };
      }),
    );
    return { list, total, page, page_size: pageSize, scoped, unbound };
  }

  /**
   * H5「我的任务」：员工视角，派给我的 = 指定员工的(userId) ∪ 指派给我绑定矩阵号的(accountId)。
   * 未绑定矩阵号且无直接指派的员工不再回退全量：返回 unbound=true，前端显示绑定引导。
   * 管理员（未绑定）保持 scoped=false，前端回退全量列表便于管理者预览。
   */
  async mobileMyTasks(brandId: number, userId: number, query: { page?: string; page_size?: string }, role?: string) {
    const openClaim = ContentproService.TASK_OPEN_CLAIM_BRANDS.has(brandId);
    const kos = await this.prisma.kosAccount.findFirst({
      where: { brandId, userId },
      select: { id: true, nickname: true, storeName: true, accountTag: true },
    });
    const myUserTargets = await this.prisma.contentTaskTarget.findMany({
      where: { userId },
      select: { taskId: true },
    });
    if (!kos && !myUserTargets.length) {
      if (role === 'SALES' && !openClaim) {
        return { scoped: true, unbound: true, my_account: null, list: [], total: 0, page: 1, page_size: 0 };
      }
      if (role !== 'SALES') {
        return { scoped: false, my_account: null, list: [], total: 0, page: 1, page_size: 0 };
      }
      // 开放领取的工作区：无绑定无指派的 KOS 也继续，走下方全量任务（含历史已截止）
    }

    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(50, Number(query.page_size ?? 20) || 20);
    const targets = openClaim
      ? []
      : await this.prisma.contentTaskTarget.findMany({
          where: { OR: [...(kos ? [{ accountId: kos.id }] : []), { userId }] },
          select: { taskId: true },
        });
    const taskIds = [...new Set(targets.map((t) => t.taskId))];
    // 开放领取的工作区 → 不过滤指派对象，展示全部未作废任务（与 PC 端 contentTasks 口径一致）
    const where: Prisma.ContentTaskWhereInput = {
      brandId,
      status: { not: 'voided' },
    };
    if (!openClaim) where.id = { in: taskIds };
    const [total, rows] = await Promise.all([
      this.prisma.contentTask.count({ where }),
      this.prisma.contentTask.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const list = await Promise.all(
      rows.map(async (t) => {
        const progress = await this.taskProgress(t.id, t.startTime, t.endTime);
        // 完成口径与任务进度一致：绑定账号取其发布笔记数；未绑定回退系统内提交草稿数；话题任务需标题含话题
        const hashtags = t.hashtags ?? [];
        const kosNoteRows = kos
          ? await this.prisma.koxNote.findMany({
              where: { accountId: kos.id, publishTime: { gte: t.startTime, lte: t.endTime } },
              select: { title: true, topics: true },
            })
          : [];
        const mySubRows = kos
          ? []
          : await this.prisma.xhsHistory.findMany({
              where: { contentTaskId: t.id, createdById: userId, uploadTime: { gte: t.startTime, lte: t.endTime } },
              select: { title: true, tags: true },
            });
        const myNotes = [...kosNoteRows, ...mySubRows]
          .filter((n) => this.noteMatchesHashtags({ title: n.title, topics: (n as { topics?: string[] }).topics ?? (n as { tags?: string[] }).tags }, hashtags))
          .length;
        return {
          id: t.id,
          name: t.name,
          platform: t.platform,
          start_time: t.startTime,
          end_time: t.endTime,
          instructions: t.instructions,
          reward: t.reward,
          status: t.status,
          effective_status: this.effectiveStatus(t),
          ...progress,
          my_finished: myNotes > 0,
          my_note_count: myNotes,
        };
      }),
    );
    return {
      scoped: true,
      my_account: kos
        ? { id: kos.id, nickname: kos.nickname, storeName: kos.storeName, accountTag: kos.accountTag }
        : null,
      list,
      total,
      page,
      page_size: pageSize,
    };
  }

  /** 话题完成口径：笔记话题标签或标题包含任一指定话题（大小写不敏感）；任务未设置话题 = 发布即算 */
  private noteMatchesHashtags(note: { topics?: string[] | null; title?: string | null }, hashtags: string[] | null | undefined): boolean {
    if (!hashtags?.length) return true;
    const t = String(note.title ?? '');
    const topics = note.topics ?? [];
    return hashtags.some((h) => topics.includes(h) || t.toLowerCase().includes(h.toLowerCase()));
  }

  private titleMatchesHashtags(title: string | null | undefined, hashtags: string[] | null | undefined): boolean {
    if (!hashtags?.length) return true;
    const t = String(title ?? '');
    return hashtags.some((h) => t.toLowerCase().includes(h.toLowerCase()));
  }

  private async taskHashtags(taskId: number): Promise<string[]> {
    const t = await this.prisma.contentTask.findUnique({ where: { id: taskId }, select: { hashtags: true } });
    return t?.hashtags ?? [];
  }

  /** 按话题口径统计（account 维度）：返回总数与有产出的账号集合 */
  private async countAccountNotes(accountIds: number[], hashtags: string[], start: Date, end: Date) {
    if (!accountIds.length) return { total: 0, doneAccounts: new Set<number>() };
    if (hashtags.length) {
      const notes = await this.prisma.koxNote.findMany({
        where: { accountId: { in: accountIds }, publishTime: { gte: start, lte: end } },
        select: { accountId: true, title: true, topics: true },
      });
      const doneAccounts = new Set<number>();
      let total = 0;
      for (const n of notes) {
        if (!this.noteMatchesHashtags(n, hashtags)) continue;
        total += 1;
        doneAccounts.add(n.accountId!);
      }
      return { total, doneAccounts };
    }
    const grouped = await this.prisma.koxNote.groupBy({
      by: ['accountId'],
      where: { accountId: { in: accountIds }, publishTime: { gte: start, lte: end } },
      _count: { _all: true },
    });
    return {
      total: grouped.reduce((s, g) => s + g._count._all, 0),
      doneAccounts: new Set(grouped.map((g) => g.accountId)),
    };
  }

  /** 完成度：统一口径 = 参与矩阵号在任务周期内的小红书发布笔记数；
   *  指定员工的目标取其绑定账号的发布数据（未绑定回退系统内提交草稿数）；
   *  任务设置话题时：笔记标题需包含任一话题才算完成 */
  private async taskProgress(taskId: number, startTime: Date, endTime: Date) {
    const targets = await this.prisma.contentTaskTarget.findMany({
      where: { taskId },
      include: { account: { select: { id: true } }, user: { select: { id: true } }, task: { select: { brandId: true } } },
    });
    const brandId = targets[0]?.task?.brandId ?? 0;
    const hashtags = await this.taskHashtags(taskId);
    const accountIds = targets.filter((x) => x.accountId && x.account).map((x) => x.account!.id);
    const userIds = [...new Set(targets.filter((x) => x.userId && x.user).map((x) => x.user!.id))];
    if (!accountIds.length && !userIds.length) {
      return { account_total: 0, account_finished: 0, note_total: 0, completion_rate: 0 };
    }
    const { total: accountNoteTotal, doneAccounts } = await this.countAccountNotes(accountIds, hashtags, startTime, endTime);
    // 员工维度：优先绑定账号的发布数据（与账号口径一致，去重避免与账号目标重复计数）
    const boundKos = userIds.length
      ? await this.prisma.kosAccount.findMany({
          where: { brandId, userId: { in: userIds } },
          select: { id: true, userId: true },
        })
      : [];
    const boundMap = new Map(boundKos.map((b) => [b.userId, b.id]));
    const boundKosIds = [...new Set(boundKos.map((b) => b.id))].filter((id) => !accountIds.includes(id));
    const boundStat = await this.countAccountNotes(boundKosIds, hashtags, startTime, endTime);
    const boundDoneUserIds = boundKos
      .filter((b) => boundStat.doneAccounts.has(b.id))
      .map((b) => b.userId);
    // 未绑定矩阵号的员工：回退按系统内提交草稿数（同话题口径）
    const unboundUserIds = userIds.filter((id) => !boundMap.has(id));
    let userSubTotal = 0;
    const userDoneSet = new Set<number>();
    if (unboundUserIds.length) {
      const subs = await this.prisma.xhsHistory.findMany({
        where: {
          contentTaskId: taskId,
          createdById: { in: unboundUserIds },
          uploadTime: { gte: startTime, lte: endTime },
        },
        select: { createdById: true, title: true, tags: true },
      });
      for (const s of subs) {
        if (!this.noteMatchesHashtags({ title: s.title, topics: s.tags }, hashtags)) continue;
        userSubTotal += 1;
        userDoneSet.add(s.createdById!);
      }
    }
    const finished = doneAccounts.size + boundDoneUserIds.length + userDoneSet.size;
    // 人员去重：user 目标中绑定账号已属于账号目标的，不重复计入总人数
    const effectiveUserIds = userIds.filter((uid) => {
      const kosId = boundMap.get(uid);
      return !(kosId && accountIds.includes(kosId));
    });
    const accountTotal = accountIds.length + effectiveUserIds.length;
    return {
      account_total: accountTotal,
      account_finished: finished,
      note_total: accountNoteTotal + boundStat.total + userSubTotal,
      completion_rate: accountTotal ? Math.round((finished / accountTotal) * 10000) / 100 : 0,
    };
  }

  async createContentTask(brandId: number, dto: {
    name: string;
    startTime: string;
    endTime: string;
    platform?: string;
    scopeType?: string;
    regions?: string[];
    accountTypes?: string[];
    exampleImages?: string[];
    exampleLink?: string;
    instructions?: string;
    reward?: string;
    userIds?: number[];
    hashtags?: string[];
    requireMinWords?: number | null;
    requireMinImages?: number | null;
  }, userId: number, role?: string) {
    if (role && !['ADMIN', 'MANAGER'].includes(role)) {
      throw new ForbiddenException('仅管理员可创建任务');
    }
    const start = new Date(dto.startTime);
    const end = new Date(dto.endTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('任务时间不合法');
    }
    if (end <= start) throw new BadRequestException('结束时间必须晚于开始时间');

    // 指定员工（姓名/手机号挑选的登录账号）：需属于当前工作区
    const targetUserIds = [...new Set((dto.userIds ?? []).map(Number).filter(Boolean))];
    const scopeType = dto.scopeType ?? 'all';
    const accountWhere: Prisma.KosAccountWhereInput = { brandId, status: 'enabled' };
    const types = (dto.accountTypes ?? []).filter((x) => x && x !== '不限');
    if (types.length) accountWhere.accountType = { in: types };
    if (scopeType === 'regions') {
      const regions = dto.regions ?? [];
      if (!regions.length) throw new BadRequestException('指定大区模式下至少选择一个大区');
      accountWhere.regionName = { in: regions };
    }
    const accounts = scopeType === 'users'
      ? []
      : await this.prisma.kosAccount.findMany({
          where: accountWhere,
          select: { id: true },
        });
    // 全量派发语义（全部大区）：矩阵号之外，自动覆盖品牌全体 KOS 员工成员（含未绑矩阵号者，按 userId 挂目标）
    if (scopeType === 'all') {
      const members = await this.prisma.brandMember.findMany({
        where: { brandId, roleKey: 'kos_operator' },
        select: { userId: true },
      });
      for (const m of members) {
        if (!targetUserIds.includes(m.userId)) targetUserIds.push(m.userId);
      }
    }
    let validUsers: { id: number }[] = [];
    if (targetUserIds.length) {
      validUsers = await this.prisma.user.findMany({
        where: { id: { in: targetUserIds }, brandMembers: { some: { brandId } } },
        select: { id: true },
      });
    }
    if (!accounts.length && !validUsers.length) {
      throw new BadRequestException('请至少选择一个派发对象（矩阵号或员工）');
    }

    const task = await this.prisma.contentTask.create({
      data: {
        brandId,
        name: dto.name,
        platform: dto.platform ?? 'xhs',
        scopeType: scopeType === 'users' ? 'users' : scopeType,
        regions: dto.regions ?? [],
        accountTypes: dto.accountTypes ?? [],
        startTime: start,
        endTime: end,
        exampleImages: dto.exampleImages ?? [],
        exampleLink: dto.exampleLink ?? null,
        instructions: dto.instructions ?? null,
        reward: dto.reward ?? null,
        hashtags: (dto.hashtags ?? []).map((h) => String(h).trim().replace(/^#/, '')).filter(Boolean),
        requireMinWords: dto.requireMinWords ?? null,
        requireMinImages: dto.requireMinImages ?? null,
        createdById: userId,
      },
    });
    if (accounts.length) {
      // 分批插入，避免单条 SQL 参数过多
      for (let i = 0; i < accounts.length; i += 500) {
        await this.prisma.contentTaskTarget.createMany({
          data: accounts.slice(i, i + 500).map((a) => ({ taskId: task.id, accountId: a.id })),
          skipDuplicates: true,
        });
      }
    }
    if (validUsers.length) {
      for (let i = 0; i < validUsers.length; i += 500) {
        await this.prisma.contentTaskTarget.createMany({
          data: validUsers.slice(i, i + 500).map((u) => ({ taskId: task.id, userId: u.id })),
          skipDuplicates: true,
        });
      }
    }
    return { id: task.id, account_total: accounts.length, user_total: validUsers.length };
  }

  async contentTaskDetail(brandId: number, id: number) {
    const t = await this.prisma.contentTask.findUnique({ where: { id } });
    if (!t || t.brandId !== brandId) throw new NotFoundException('任务不存在');
    const progress = await this.taskProgress(t.id, t.startTime, t.endTime);
    const targets = await this.prisma.contentTaskTarget.findMany({
      where: { taskId: t.id },
      include: {
        account: {
          select: { id: true, nickname: true, accountType: true, regionName: true, storeName: true, authorId: true, operatorName: true, user: { select: { nickname: true } } },
        },
        user: { select: { id: true, nickname: true, phone: true } },
      },
    });
    const hashtags = await this.taskHashtags(t.id);
    const ids = targets.filter((x) => x.accountId && x.account).map((x) => x.account!.id);
    // 话题口径：拉窗口内笔记，标题匹配任一话题才计数
    const accNotes = ids.length
      ? await this.prisma.koxNote.findMany({
          where: { accountId: { in: ids }, publishTime: { gte: t.startTime, lte: t.endTime } },
          select: {
            accountId: true,
            noteId: true,
            title: true,
            topics: true,
            noteUrl: true,
            publishTime: true,
            exposure: true,
            views: true,
            likes: true,
            comments: true,
            shares: true,
            collects: true,
          },
        })
      : [];
    const noteMap = new Map<number, number>();
    // 单条笔记明细（同一话题口径），供一键导出汇总
    const noteDetailMap = new Map<number, {
      note_id: string;
      title: string;
      note_url: string | null;
      publish_time: Date | null;
      exposure: number;
      views: number;
      likes: number;
      comments: number;
      shares: number;
      collects: number;
    }[]>();
    for (const n of accNotes) {
      if (!this.noteMatchesHashtags(n, hashtags)) continue;
      noteMap.set(n.accountId!, (noteMap.get(n.accountId!) ?? 0) + 1);
      const list = noteDetailMap.get(n.accountId!) ?? [];
      // 键风格与 accounts 同为 snake_case（手工构造的响应体）
      list.push({
        note_id: n.noteId,
        title: n.title,
        note_url: n.noteUrl,
        publish_time: n.publishTime,
        exposure: n.exposure,
        views: n.views,
        likes: n.likes,
        comments: n.comments,
        shares: n.shares,
        collects: n.collects,
      });
      noteDetailMap.set(n.accountId!, list);
    }
    // 员工维度：完成口径= 其绑定矩阵号的发布笔记数（未绑定回退系统内提交草稿数）
    const userTargets = targets.filter((x) => x.userId && x.user);
    const userIds = userTargets.map((x) => x.user!.id);
    const boundKos = userIds.length
      ? await this.prisma.kosAccount.findMany({
          where: { brandId: t.brandId, userId: { in: userIds } },
          select: { id: true, userId: true },
        })
      : [];
    const boundMap = new Map(boundKos.map((b) => [b.userId, b.id]));
    const boundKosIds = [...new Set(boundKos.map((b) => b.id))].filter((id) => !ids.includes(id));
    const boundNotes = boundKosIds.length
      ? await this.prisma.koxNote.findMany({
          where: { accountId: { in: boundKosIds }, publishTime: { gte: t.startTime, lte: t.endTime } },
          select: { accountId: true, title: true, topics: true },
        })
      : [];
    const boundNoteMap = new Map<number, number>();
    for (const n of boundNotes) {
      if (!this.noteMatchesHashtags(n, hashtags)) continue;
      boundNoteMap.set(n.accountId!, (boundNoteMap.get(n.accountId!) ?? 0) + 1);
    }
    const unboundUserIds = userIds.filter((id) => !boundMap.has(id));
    const userSubRows = unboundUserIds.length
      ? await this.prisma.xhsHistory.findMany({
          where: { contentTaskId: t.id, createdById: { in: unboundUserIds }, uploadTime: { gte: t.startTime, lte: t.endTime } },
          select: { createdById: true, title: true, tags: true },
        })
      : [];
    const userSubMap = new Map<number, number>();
    for (const s of userSubRows) {
      if (!this.noteMatchesHashtags({ title: s.title, topics: s.tags }, hashtags)) continue;
      userSubMap.set(s.createdById!, (userSubMap.get(s.createdById!) ?? 0) + 1);
    }
    // H5 扫码接力的产出笔记（挂任务的生成历史）
    const h5Notes = await this.prisma.xhsHistory.findMany({
      where: { contentTaskId: t.id },
      orderBy: { uploadTime: 'desc' },
      take: 50,
      select: { id: true, title: true, coverUrl: true, status: true, uploadTime: true },
    });
    return {
      id: t.id,
      name: t.name,
      platform: t.platform,
      scope_type: t.scopeType,
      regions: t.regions,
      account_types: t.accountTypes,
      start_time: t.startTime,
      end_time: t.endTime,
      example_images: t.exampleImages,
      example_link: t.exampleLink,
      instructions: t.instructions,
      reward: t.reward,
      status: t.status,
      effective_status: this.effectiveStatus(t),
      created_at: t.createdAt,
      creator: t.createdById,
      hashtags: t.hashtags ?? [],
      require_min_words: t.requireMinWords ?? null,
      require_min_images: t.requireMinImages ?? null,
      ...progress,
      h5_note_total: h5Notes.length,
      h5_notes: h5Notes,
      accounts: targets
        .filter((x) => x.accountId && x.account)
        .map((x) => ({
          account_id: x.account!.id,
          uid: x.account!.authorId,
          owner: x.account!.user?.nickname ?? x.account!.operatorName ?? '',
          nickname: x.account!.nickname,
          account_type: x.account!.accountType,
          region: x.account!.regionName,
          store: x.account!.storeName,
          note_count: noteMap.get(x.account!.id) ?? 0,
          finished: (noteMap.get(x.account!.id) ?? 0) > 0,
          notes: noteDetailMap.get(x.account!.id) ?? [],
        })),
      users: userTargets.map((x) => {
        const myKosId = boundMap.get(x.user!.id);
        const noteCount = myKosId ? boundNoteMap.get(myKosId) ?? 0 : userSubMap.get(x.user!.id) ?? 0;
        return {
          user_id: x.user!.id,
          nickname: x.user!.nickname,
          phone: x.user!.phone,
          note_count: noteCount,
          finished: noteCount > 0,
        };
      }),
    };
  }

  /** 修改任务（任务信息 + 追加派发对象；派发对象只加不减、状态不可改；作废任务拒改） */
  async updateContentTask(brandId: number, id: number, dto: {
    name?: string;
    startTime?: string;
    endTime?: string;
    platform?: string;
    hashtags?: string[];
    requireMinWords?: number | null;
    requireMinImages?: number | null;
    exampleImages?: string[];
    exampleLink?: string;
    instructions?: string;
    reward?: string;
    appendUserIds?: number[];
    appendAccountIds?: number[];
  }, role?: string) {
    if (role && !['ADMIN', 'MANAGER'].includes(role)) {
      throw new ForbiddenException('仅管理员可修改任务');
    }
    const t = await this.prisma.contentTask.findUnique({ where: { id } });
    if (!t || t.brandId !== brandId) throw new NotFoundException('任务不存在');
    if (t.status === 'voided') throw new BadRequestException('已作废任务不可修改');

    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    let start = t.startTime;
    let end = t.endTime;
    if (dto.startTime !== undefined) {
      start = new Date(dto.startTime);
      if (Number.isNaN(start.getTime())) throw new BadRequestException('开始时间不合法');
      data.startTime = start;
    }
    if (dto.endTime !== undefined) {
      end = new Date(dto.endTime);
      if (Number.isNaN(end.getTime())) throw new BadRequestException('结束时间不合法');
      data.endTime = end;
    }
    if (end <= start) throw new BadRequestException('结束时间必须晚于开始时间');
    if (dto.platform !== undefined) data.platform = dto.platform;
    if (dto.hashtags !== undefined) {
      data.hashtags = dto.hashtags.map((h) => String(h).trim().replace(/^#/, '')).filter(Boolean);
    }
    if (dto.requireMinWords !== undefined) data.requireMinWords = dto.requireMinWords || null;
    if (dto.requireMinImages !== undefined) data.requireMinImages = dto.requireMinImages || null;
    if (dto.exampleImages !== undefined) data.exampleImages = dto.exampleImages;
    if (dto.exampleLink !== undefined) data.exampleLink = dto.exampleLink || null;
    if (dto.instructions !== undefined) data.instructions = dto.instructions || null;
    if (dto.reward !== undefined) data.reward = dto.reward || null;

    await this.prisma.contentTask.update({ where: { id }, data });

    // 追加派发对象（只加不减）：校验属于本工作区，无效项静默忽略（与创建口径一致）
    let appended = 0;
    if (dto.appendUserIds?.length) {
      const ids = [...new Set(dto.appendUserIds.map(Number).filter(Boolean))];
      const valid = await this.prisma.user.findMany({
        where: { id: { in: ids }, brandMembers: { some: { brandId } } },
        select: { id: true },
      });
      if (valid.length) {
        const r = await this.prisma.contentTaskTarget.createMany({
          data: valid.map((u) => ({ taskId: id, userId: u.id })),
          skipDuplicates: true,
        });
        appended += r.count;
      }
    }
    if (dto.appendAccountIds?.length) {
      const ids = [...new Set(dto.appendAccountIds.map(Number).filter(Boolean))];
      const valid = await this.prisma.kosAccount.findMany({
        where: { id: { in: ids }, brandId },
        select: { id: true },
      });
      if (valid.length) {
        const r = await this.prisma.contentTaskTarget.createMany({
          data: valid.map((a) => ({ taskId: id, accountId: a.id })),
          skipDuplicates: true,
        });
        appended += r.count;
      }
    }
    return { id, updated: true, appended };
  }

  async voidContentTask(brandId: number, id: number, role?: string) {
    if (role && !['ADMIN', 'MANAGER'].includes(role)) {
      throw new ForbiddenException('仅管理员可作废任务');
    }
    const t = await this.prisma.contentTask.findUnique({ where: { id } });
    if (!t || t.brandId !== brandId) throw new NotFoundException('任务不存在');
    if (t.status === 'voided') throw new BadRequestException('任务已作废');
    await this.prisma.contentTask.update({ where: { id }, data: { status: 'voided' } });
    return { id, status: 'voided' };
  }

  // ─── 品牌模板库（话术规范/车型内容模板/合规模板/门店人设）──────────
  async templateList(brandId: number, kind?: string) {
    const where: Prisma.BrandTemplateWhereInput = { brandId, ...(kind ? { kind } : {}) };
    const [list, total] = await Promise.all([
      this.prisma.brandTemplate.findMany({ where, orderBy: [{ kind: 'asc' }, { id: 'desc' }] }),
      this.prisma.brandTemplate.count({ where }),
    ]);
    return { list, total };
  }

  async createTemplate(brandId: number, dto: TemplateDto) {
    return this.prisma.brandTemplate.create({
      data: {
        brandId,
        kind: dto.kind,
        productId: dto.productId ?? null,
        name: dto.name,
        summary: dto.summary ?? null,
        content: dto.content as Prisma.InputJsonValue,
        status: dto.status ?? 1,
        remark: dto.remark ?? null,
      },
    });
  }

  async updateTemplate(id: number, dto: Partial<TemplateDto>) {
    const data: Prisma.BrandTemplateUpdateInput = {};
    if (dto.kind !== undefined) data.kind = dto.kind;
    if (dto.productId !== undefined) data.productId = dto.productId;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.summary !== undefined) data.summary = dto.summary;
    if (dto.content !== undefined) data.content = dto.content as Prisma.InputJsonValue;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.remark !== undefined) data.remark = dto.remark;
    await this.prisma.brandTemplate.update({ where: { id }, data });
    return { id };
  }

  async deleteTemplates(ids: number[]) {
    await this.prisma.brandTemplate.deleteMany({ where: { id: { in: ids } } });
    return { deleted: ids.length };
  }

  // ─── 知识库规则（评论/私信/分流/合规红线）──────────────────────────
  async ruleList(brandId: number, category?: string) {
    const where: Prisma.KnowledgeRuleWhereInput = { brandId, ...(category ? { category } : {}) };
    const [list, total] = await Promise.all([
      this.prisma.knowledgeRule.findMany({ where, orderBy: [{ category: 'asc' }, { id: 'desc' }] }),
      this.prisma.knowledgeRule.count({ where }),
    ]);
    return { list, total };
  }

  async createRule(brandId: number, dto: RuleDto) {
    return this.prisma.knowledgeRule.create({
      data: {
        brandId,
        category: dto.category,
        name: dto.name,
        pattern: dto.pattern,
        action: dto.action ?? 'flag',
        replyHint: dto.replyHint ?? null,
        enabled: dto.enabled ?? true,
      },
    });
  }

  async updateRule(id: number, dto: Partial<RuleDto>) {
    const data: Prisma.KnowledgeRuleUpdateInput = {};
    if (dto.category !== undefined) data.category = dto.category;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.pattern !== undefined) data.pattern = dto.pattern;
    if (dto.action !== undefined) data.action = dto.action;
    if (dto.replyHint !== undefined) data.replyHint = dto.replyHint;
    if (dto.enabled !== undefined) data.enabled = dto.enabled;
    await this.prisma.knowledgeRule.update({ where: { id }, data });
    return { id };
  }

  async deleteRules(ids: number[]) {
    await this.prisma.knowledgeRule.deleteMany({ where: { id: { in: ids } } });
    return { deleted: ids.length };
  }

  // ─── 案例库（爆款/拆解/竞品，可从灵感引擎一键收藏）────────────────
  async caseList(brandId: number, category?: string) {
    const where: Prisma.KnowledgeCaseWhereInput = { brandId, ...(category ? { category } : {}) };
    const [list, total] = await Promise.all([
      this.prisma.knowledgeCase.findMany({ where, orderBy: { id: 'desc' } }),
      this.prisma.knowledgeCase.count({ where }),
    ]);
    return { list, total };
  }

  async createCase(brandId: number, dto: CaseDto) {
    return this.prisma.knowledgeCase.create({
      data: {
        brandId,
        title: dto.title,
        category: dto.category ?? 'hot',
        platform: dto.platform ?? null,
        summary: dto.summary ?? null,
        structureJson: (dto.structureJson as Prisma.InputJsonValue) ?? null,
        hotContentId: dto.hotContentId ?? null,
        tags: dto.tags ?? [],
        enabled: dto.enabled ?? true,
      },
    });
  }

  /** 从灵感引擎 HotContent（含拆解结果）一键收藏入案例库 */
  async favoriteCaseFromHotspot(brandId: number, hotContentId: number) {
    const hc = await this.prisma.hotContent.findUnique({ where: { id: hotContentId } });
    if (!hc) throw new NotFoundException('灵感引擎内容不存在');
    const breakdown = await this.prisma.contentBreakdown.findFirst({
      where: { hotContentId },
    });
    const exist = await this.prisma.knowledgeCase.findFirst({
      where: { brandId, hotContentId },
    });
    if (exist) return exist;
    const summaryLines: string[] = [];
    if (breakdown?.hook) summaryLines.push(`钩子：${breakdown.hook.slice(0, 160)}`);
    const meta = [hc.authorName ? `作者：${hc.authorName}` : '', `${hc.likeCount ?? 0} 赞`].filter(Boolean).join(' / ');
    if (meta) summaryLines.push(meta);
    return this.prisma.knowledgeCase.create({
      data: {
        brandId,
        title: hc.title?.slice(0, 120) ?? `案例 #${hotContentId}`,
        category: breakdown ? 'breakdown' : 'hot',
        platform: hc.platform,
        summary: summaryLines.join('\n').slice(0, 500) || null,
        structureJson: (breakdown
          ? {
              hook: breakdown.hook ?? null,
              structure: breakdown.structure ?? null,
              sellingPoints: breakdown.sellingPoints ?? null,
              cta: breakdown.cta ?? null,
              styleTags: breakdown.styleTags ?? null,
            }
          : null) as Prisma.InputJsonValue,
        hotContentId,
        tags: [],
        enabled: true,
      },
    });
  }

  async updateCase(id: number, dto: Partial<CaseDto>) {
    const data: Prisma.KnowledgeCaseUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.category !== undefined) data.category = dto.category;
    if (dto.platform !== undefined) data.platform = dto.platform;
    if (dto.summary !== undefined) data.summary = dto.summary;
    if (dto.structureJson !== undefined) data.structureJson = dto.structureJson as Prisma.InputJsonValue;
    if (dto.tags !== undefined) data.tags = dto.tags;
    if (dto.enabled !== undefined) data.enabled = dto.enabled;
    await this.prisma.knowledgeCase.update({ where: { id }, data });
    return { id };
  }

  async deleteCases(ids: number[]) {
    await this.prisma.knowledgeCase.deleteMany({ where: { id: { in: ids } } });
    return { deleted: ids.length };
  }

  /** 手动重审：对已落库的历史重新跑 AI 预审（审核页用） */
  async preReviewHistory(brandId: number, historyId: number) {
    const h = await this.prisma.xhsHistory.findUnique({ where: { id: historyId } });
    if (!h || h.brandId !== brandId) throw new NotFoundException('记录不存在');
    const audit = await this.ai.preReview({
      brandId,
      title: h.title,
      content: h.content,
      noteKind: h.noteKind,
    });
    await this.prisma.xhsHistory.update({
      where: { id: historyId },
      data: { aiScore: audit.score, aiAudit: audit as unknown as Prisma.InputJsonValue },
    });
    return audit;
  }
}

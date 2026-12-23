const dayKey08 = (d: Date) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);

// 特斯拉聚光子账户「特斯拉KOS项目-8-官号投放」：投放口径剔除官号（客户 2026-10-31 确认）
const OFFICIAL_VSELLER_ID = '6aa0d6db34bfab0015bec346';

// 词云停用词：虚词/泛词（特斯拉在品牌工作区内全篇出现，无区分度；model 裸词由车型原子化处理）
const NOTES_WC_STOPWORDS = new Set(
  [
    '的', '了', '是', '在', '我', '有', '和', '就', '不', '都', '一', '上', '也', '很', '到', '说',
    '要', '进', '去', '你', '们', '这', '那', '吗', '什么', '没', '还', '自己', '我们', '觉得',
    '然后', '可以', '这个', '那个', '就是', '一个', '已经', '现在', '直接', '怎么', '这么', '那么',
    '出来', '起来', '如果', '因为', '所以', '但是', '大家', '好的', '谢谢', '需要', '时间', '问题',
    '今天', '明天', '昨天', '以及', '还是', '不是', '一下', '一般', '真的', '好多', '多少', '其他',
    '特斯拉', 'model', '中国', '请问', '回复', '知道', '希望', '喜欢', '支持', '体验', '分享',
    '没有', '还有', '哪里', '什么时候', '怎么样', '怎么样了',
  ].filter((w) => w.length >= 1),
);

// MDD(5) 内容类型自动打标（童装/服装业务；笔记 category 字段为空，按标题关键词动态归类）
const MDD_CATEGORY_RULES: [RegExp, string][] = [
  [/穿搭|上身|ootd|搭配|穿法|叠穿|穿衣|外套|马甲|套装|开衫|卫衣|连衣裙|羽绒服/i, '穿搭展示'],
  [/面料|羊绒|羊毛|材质|含棉|亲肤|保暖|双面呢|羊羔绒/i, '面料材质'],
  [/上新|新款|新品|秋冬款|春款|上架|首发/i, '上新预告'],
  [/教程|怎么穿|技巧|指南|避坑|知识点|攻略/i, '穿搭教程'],
  [/活动|优惠|折扣|促销|福利|直播|钜惠/i, '活动促销'],
  [/工厂|源头|品牌|morgandada|门店|专柜|skp/i, '品牌故事'],
  [/儿童|宝宝|亲子|男孩|女孩|baby|童/i, '亲子童装'],
];
export const MDD_CATEGORY_LIST = ['穿搭展示', '面料材质', '上新预告', '穿搭教程', '活动促销', '品牌故事', '亲子童装', '日常分享'];
export const mddCategoryOf = (title: string | null | undefined) => {
  const s = (title ?? '').toLowerCase();
  for (const [re, cat] of MDD_CATEGORY_RULES) if (re.test(s)) return cat;
  return '日常分享';
};

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BrandProfilesService } from '../brand/brand-profiles.service';
import { calcCes, classifyTier, KOS_TIERS, KosTierMeta } from './kos-tier.service';
import { extractKeywords } from '../common/text-keywords';
import { ProMatrixService, ProMatrixResult, PRO_STAFF_DAY_DATE_TYPE } from '../pro/pro-matrix.service';

export interface AccountDto {
  nickname: string;
  platform?: string;
  accountType?: string;
  fans?: number;
  regionName?: string;
  saleArea?: string;
  areaName?: string;
  storeName?: string;
  accountTag?: string;
  operatorName?: string;
  operatorMobile?: string;
  authorUrl?: string;
  brandId?: number;
}

export interface AccountManageDto {
  accountType?: string;
  regionName?: string;
  saleArea?: string;
  storeName?: string;
  operatorName?: string;
  operatorMobile?: string;
  accountTag?: string;
  status?: string;
}

export interface TaskDto {
  taskTitle: string;
  platform?: string;
  taskAccountType?: string;
  startTime: string;
  endTime: string;
  accountIds?: number[];
}

export interface ImportAccountRow {
  authorId?: string | number;
  nickname?: string;
  accountType?: string;
  regionName?: string;
  saleArea?: string;
  region?: string;
  province?: string;
  city?: string;
  storeName?: string;
  authorUrl?: string;
  fans?: string | number;
  operatorName?: string;
  operatorMobile?: string;
  accountTag?: string;
  brandId?: string | number;
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

@Injectable()
export class KoxService {
  constructor(
    private prisma: PrismaService,
    private proMatrixSvc: ProMatrixService,
    private brandProfiles: BrandProfilesService,
  ) {}

  async accounts(query: {
    platform?: string;
    accountType?: string;
    status?: string;
    regionName?: string;
    saleArea?: string;
    accountTag?: string;
    unlinked?: string;
    createdAtStart?: string;
    createdAtEnd?: string;
    keyword?: string;
    brandId?: string;
    page?: string;
    page_size?: string;
    sort?: string;
    order?: string;
  }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.page_size ?? 20) || 20));
    const where: Prisma.KosAccountWhereInput = {};
    if (query.platform) where.platform = query.platform;
    if (query.accountType) where.accountType = query.accountType;
    if (query.status) where.status = query.status;
    if (query.regionName) where.regionName = query.regionName;
    if (query.saleArea) where.saleArea = query.saleArea;
    if (query.accountTag) where.accountTag = query.accountTag;
    if (query.brandId) where.brandId = Number(query.brandId);
    // 未关联门店：storeName 为空（供客户导出比对、补全归属）
    if (query.unlinked === '1' || query.unlinked === 'true') {
      where.OR = [{ storeName: null }, { storeName: '' }];
    }
    if (query.createdAtStart || query.createdAtEnd) {
      where.createdAt = {
        ...(query.createdAtStart ? { gte: new Date(query.createdAtStart) } : {}),
        ...(query.createdAtEnd ? { lte: new Date(query.createdAtEnd) } : {}),
      };
    }
    if (query.keyword) {
      where.OR = [
        { nickname: { contains: query.keyword, mode: 'insensitive' } },
        { storeName: { contains: query.keyword, mode: 'insensitive' } },
        { operatorName: { contains: query.keyword, mode: 'insensitive' } },
        { authorId: { contains: query.keyword, mode: 'insensitive' } },
      ];
    }
    const SORT_FIELDS = ['id', 'nickname', 'fans', 'storeName', 'createdAt'];
    const sort = SORT_FIELDS.includes(query.sort ?? '') ? query.sort! : 'id';
    const order: Prisma.SortOrder = query.order === 'desc' ? 'desc' : 'asc';

    // 筛选项只统计未停用账号（disabled=非大区刷新对照表基线）
    const facetWhere: Prisma.KosAccountWhereInput = { ...where, status: { not: 'disabled' } };
    const [total, rows, regionFacets, tagFacets] = await Promise.all([
      this.prisma.kosAccount.count({ where }),
      this.prisma.kosAccount.findMany({
        where,
        orderBy: { [sort]: order },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.kosAccount.groupBy({ by: ['regionName'], where: facetWhere }).then(
        (g) =>
          g
            .map((x) => x.regionName)
            .filter((x): x is string => !!x)
            .sort((a, b) => a.localeCompare(b, 'zh')),
      ),
      this.prisma.kosAccount.groupBy({ by: ['accountTag'], where: facetWhere }).then(
        (g) =>
          g
            .map((x) => x.accountTag)
            .filter((x): x is string => !!x)
            .sort((a, b) => a.localeCompare(b, 'zh')),
      ),
    ]);
    return {
      list: rows.map((a) => ({
        id: a.id,
        author_id: a.authorId,
        nickname: a.nickname,
        platform: a.platform,
        account_type: a.accountType,
        fans: a.fans,
        region_name: a.regionName,
        sale_area: a.saleArea,
        area_name: a.areaName,
        store_name: a.storeName,
        account_tag: a.accountTag,
        operator_name: a.operatorName,
        operator_mobile: a.operatorMobile,
        author_url: a.authorUrl,
        status: a.status,
        add_time: a.createdAt,
      })),
      total,
      page,
      page_size: pageSize,
      region_facets: regionFacets,
      tag_facets: tagFacets,
    };
  }

  async createAccount(dto: AccountDto) {
    const account = await this.prisma.kosAccount.create({
      data: {
        authorId: `kos_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        nickname: dto.nickname,
        platform: dto.platform ?? 'xhs',
        accountType: dto.accountType ?? 'KOS',
        fans: dto.fans ?? 0,
        regionName: dto.regionName,
        saleArea: dto.saleArea,
        areaName: dto.areaName,
        storeName: dto.storeName,
        accountTag: dto.accountTag,
        operatorName: dto.operatorName,
        operatorMobile: dto.operatorMobile,
        authorUrl: dto.authorUrl,
        ...(dto.brandId ? { brandId: dto.brandId } : {}),
      },
    });
    return { id: account.id };
  }

  async updateAccount(id: number, dto: AccountManageDto) {
    const account = await this.prisma.kosAccount.findUnique({ where: { id } });
    if (!account) throw new NotFoundException('账号不存在');
    await this.prisma.kosAccount.update({
      where: { id },
      data: {
        ...(dto.accountType !== undefined ? { accountType: dto.accountType } : {}),
        ...(dto.regionName !== undefined ? { regionName: dto.regionName } : {}),
        ...(dto.saleArea !== undefined ? { saleArea: dto.saleArea } : {}),
        ...(dto.storeName !== undefined ? { storeName: dto.storeName } : {}),
        ...(dto.operatorName !== undefined ? { operatorName: dto.operatorName } : {}),
        ...(dto.operatorMobile !== undefined ? { operatorMobile: dto.operatorMobile } : {}),
        ...(dto.accountTag !== undefined ? { accountTag: dto.accountTag } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });
    return { id };
  }

  async deleteAccount(id: number) {
    await this.prisma.kosAccount.delete({ where: { id } }).catch(() => {
      throw new NotFoundException('账号不存在');
    });
    return { id };
  }

  async overview(query: {
    start?: string;
    end?: string;
    platform?: string;
    brandId?: string;
    accountTag?: string;
    regionName?: string;
  }) {
    // 时间边界按东八区解析（与周度快照口径一致）；UTC 解析会导致结束日 08:00 后的数据被截掉
    const asDayStart = (s: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000+08:00`) : new Date(s);
    const asDayEnd = (s: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:59.999+08:00`) : new Date(s);
    const end = query.end ? asDayEnd(query.end) : new Date();
    const start = query.start
      ? asDayStart(query.start)
      : new Date(end.getTime() - 29 * 24 * 3600 * 1000);
    const platform = query.platform || 'all';
    const brandId = query.brandId ? Number(query.brandId) : undefined;
    // 账号标签多选：逗号分隔（与账号表现分析/笔记列表口径一致）
    const accountTag = (query.accountTag ?? '').split(',').map((t) => t.trim()).filter(Boolean);
    const regionName = query.regionName || '';

    const where: Prisma.KoxDailyStatWhereInput = {
      platform,
      statDate: { gte: start, lte: end },
      ...(brandId !== undefined ? { brandId } : {}),
    };
    const accountWhere: Prisma.KosAccountWhereInput = {
      ...(brandId ? { brandId } : {}),
      ...(accountTag.length ? { accountTag: { in: accountTag } } : {}),
      ...(regionName ? { regionName } : {}),
      // 字段1：账号基线 = 大区刷新对照表（192 户），非对照表账号置 disabled 不计入
      status: 'enabled',
    };
    const campaignWhere: Prisma.KoxCampaignDailyStatWhereInput = {
      statDate: { gte: start, lte: end },
      ...(brandId ? { brandId } : {}),
    };
    // 标签/大区筛选传导到笔记：按账号关联（accountId）或作者昵称兜底
    let noteWhere: Prisma.KoxNoteWhereInput = {
      publishTime: { gte: start, lte: end },
      ...(brandId ? { brandId } : {}),
    };
    let filteredAccounts: { id: number; nickname: string; authorId?: string | null }[] | null = null;
    // 仅监控账号内容(格力/特斯拉,组织视图含大量非监控作者,查询层隐藏;同 noteFilters 口径)——档案 notes.monitorScopeOnly
    if (this.brandProfiles.getProfile(brandId).notes.monitorScopeOnly) {
      const scope = brandId === 6 ? await this.teslaAuthorScope() : await this.greeAuthorScope();
      noteWhere = {
        ...noteWhere,
        OR: [
          { accountId: { in: scope.ids } },
          { authorName: { in: scope.nicknames } },
        ],
      };
    }
    if (accountTag.length || regionName) {
      filteredAccounts = await this.prisma.kosAccount.findMany({
        where: accountWhere,
        select: { id: true, nickname: true, authorId: true },
      });
      noteWhere = {
        ...noteWhere,
        OR: [
          { account: { id: { in: filteredAccounts.map((a) => a.id) } } },
          { authorName: { in: filteredAccounts.map((a) => a.nickname) } },
        ],
      };
    }
    const noteRowsP: Promise<{
      authorName: string | null;
      views: number;
      exposure: number;
      likes: number;
      comments: number;
      shares: number;
      collects: number;
      followCount: number;
      pmInquiries: number;
      pmOpenings: number;
      pmLeads: number;
      isRtbAdver: boolean | null;
      publishTime: Date | null;
    }[]> =
      // KoxNote 主表弃用的品牌(特斯拉,档案 notes.masterDeprecated):星火 partner 通道停更,
      // 内容指标走专业号员工矩阵
      this.brandProfiles.getProfile(brandId).notes.masterDeprecated
        ? Promise.resolve([])
        : this.prisma.koxNote.findMany({
            where: noteWhere,
            select: {
              authorName: true,
              views: true,
              exposure: true,
              likes: true,
              comments: true,
              shares: true,
              collects: true,
              followCount: true,
              pmInquiries: true,
              pmOpenings: true,
              pmLeads: true,
              isRtbAdver: true,
              publishTime: true,
            },
          });
    const [rows, accountAgg, campaignRows, noteRows] = await Promise.all([
      this.prisma.koxDailyStat.findMany({ where, orderBy: { statDate: 'asc' } }),
      this.prisma.kosAccount.groupBy({
        by: ['accountType'],
        where: accountWhere,
        _count: { _all: true },
      }),
      // 特斯拉（brand6）2026-10-31 起改读聚光全渠道投放日表（partner_vseller）。
      // 经客户「投放数据源」文件笔记级核对（65,316 行）：原「标准投笔记报表」口径仅为全量的
      // ~34%（10 月底）；历史缺口由 data-import/tesla-adsource-import.cjs 用客户 Excel 回补
      // （virtualSellerId='excel-backfill'）。⚠️ 必须过滤 partner_vseller：表里另有乐允时代
      // kos_author 旧行（9 月 ~92 行/天），不过滤会双重计数。
      // 客户 2026-10-31 确认：投放剔除官号——排除「特斯拉KOS项目-8-官号投放」子账户
      // （6aa0d6db34bfab0015bec346，占比 ~0.5%）；9-01~10-16 回补聚合行无法拆分子账户，
      // 仍含官号（客户文件本身无子账户维度，后续文件建议按子账户拆分导出）
      brandId === 6
        ? this.prisma.koxCampaignDailyStat.findMany({
            where: {
              ...campaignWhere,
              accountKind: 'partner_vseller',
              virtualSellerId: { not: OFFICIAL_VSELLER_ID },
            },
            orderBy: { statDate: 'asc' },
          })
        : this.prisma.koxCampaignDailyStat.findMany({
            where: campaignWhere,
            orderBy: { statDate: 'asc' },
          }),
      noteRowsP,
    ]);

    const sum = (f: (r: (typeof rows)[number]) => number) =>
      rows.reduce((acc, r) => acc + f(r), 0);

    const itemCnt = sum((r) => r.itemCnt);
    const interactionSum = sum((r) => r.interactionSum);
    const viewSum = sum((r) => r.viewSum);
    const exposureSum = sum((r) => r.exposureSum);
    const authorNum = rows.length ? rows[rows.length - 1].authorNum : 0;
    const adCost = sum((r) => num(r.adCost));
    const adViewSum = sum((r) => r.adViewSum);
    const adConversions = sum((r) => r.adConversions);
    const liveTotalLeads = sum((r) => r.liveTotalLeads);
    const liveWatchUv = sum((r) => r.liveWatchUv);
    const liveToolClickCnt = sum((r) => r.liveToolClickCnt);
    const liveCost = sum((r) => num(r.liveCost));
    const liveCount = sum((r) => r.liveCount);

    const typeCount = (t: string) =>
      accountAgg.find((g) => g.accountType === t)?._count._all ?? 0;

    const r2 = (v: number) => Math.round(v * 100) / 100;

    // 发布区块：其他品牌星火笔记明细优先，无数据时回退 KoxDailyStat；特斯拉在矩阵快照就绪后覆盖
    const noteAuthors = new Set(
      noteRows.map((n) => n.authorName).filter((a): a is string => !!a),
    );
    const noteSum = (f: (n: (typeof noteRows)[number]) => number) =>
      noteRows.reduce((acc, n) => acc + f(n), 0);
    const noteViewSum = noteSum((n) => n.views);
    const noteExposureSum = noteSum((n) => n.exposure);
    const noteInteractionSum = noteSum(
      (n) => n.likes + n.comments + n.shares + n.collects + n.followCount,
    );
    const hasNotes = noteRows.length > 0;

    let publish = hasNotes
      ? {
          author_num: noteAuthors.size,
          item_cnt: noteRows.length,
          crazy_item_cnt: noteRows.filter((n) => n.views >= 10000).length,
          item_author_ratio: noteAuthors.size
            ? r2(noteRows.length / noteAuthors.size)
            : 0,
          follow_count_sum: noteSum((n) => n.followCount),
          exposure_sum: noteExposureSum,
          view_sum: noteViewSum,
          interaction_sum: noteInteractionSum,
          interaction_rate: noteViewSum
            ? r2((noteInteractionSum / noteViewSum) * 100)
            : 0,
          tool_item_cnt_sum: 0,
        }
      : {
          author_num: authorNum,
          item_cnt: itemCnt,
          crazy_item_cnt: sum((r) => r.crazyItemCnt),
          item_author_ratio: authorNum ? r2(itemCnt / authorNum) : 0,
          follow_count_sum: sum((r) => r.followCountSum),
          exposure_sum: exposureSum,
          view_sum: viewSum,
          interaction_sum: interactionSum,
          interaction_rate: viewSum ? r2((interactionSum / viewSum) * 100) : 0,
          tool_item_cnt_sum: sum((r) => r.toolItemCntSum),
        };

    // 广告区块：星火投放真实数据（KoxCampaignDailyStat）优先，无数据时回退 KoxDailyStat
    const campaignFee = campaignRows.reduce((acc, r) => acc + Number(r.fee), 0);
    const campaignImp = campaignRows.reduce((acc, r) => acc + r.impression, 0);
    const campaignClick = campaignRows.reduce((acc, r) => acc + r.click, 0);
    const hasCampaign = campaignRows.length > 0;

    // 账号总览两卡 + 大区分布 + 大区内容发布数：随大区/标签筛选联动（与前端 tooltip 口径一致）
    // 字段1：账号基线 = 大区刷新对照表（disabled 账号不计入）
    const globalAccountWhere: Prisma.KosAccountWhereInput = {
      ...(filteredAccounts
        ? { id: { in: filteredAccounts.map((a) => a.id) } }
        : brandId
          ? { brandId }
          : {}),
      status: 'enabled',
    };
    const gNotesP: Promise<{
      accountId: number | null;
      authorName: string | null;
      exposure: number;
      views: number;
      likes: number;
      comments: number;
      shares: number;
      collects: number;
      pmLeads: number;
    }[]> =
      brandId === 6
        ? Promise.resolve([])
        : this.prisma.koxNote.findMany({
            where: noteWhere,
            select: {
              accountId: true,
              authorName: true,
              exposure: true,
              views: true,
              likes: true,
              comments: true,
              shares: true,
              collects: true,
              pmLeads: true,
            },
          });
    const [gAccs, gNotes] = await Promise.all([
      this.prisma.kosAccount.findMany({
        where: globalAccountWhere,
        select: { id: true, nickname: true, regionName: true, storeName: true, fans: true, noteQuality: true, accountTag: true, authorId: true },
      }),
      gNotesP,
    ]);

    // 客户周度表快照（KoxWeeklySnapshot）已停用；brand6 指标口径（客户指定，2026-10）：
    // 发布数 = 聚光「商业内容管理」逐笔记（KoxContentNoteDaily，notePublishTime∈窗口去重）；
    // 曝光/阅读(点击)/互动 = 专业号「数据中心-员工数据」（dateType=4 逐日求和优先、三档快照回退）；
    // 大区内容分布按指标拆源：发布=A、三数=E、私信=G（获客工具统计，与账号表现分析同口径）。
    let proContent: {
      item_cnt: number;
      exposure_sum: number;
      view_sum: number;
      interaction_sum: number;
      author_num: number;
      date_type: number;
      stat_date: Date;
      region_content: { region: string; item_cnt: number; exposure_sum: number; view_sum: number; interaction_sum: number; pm_leads: number }[];
    } | null = null;

    // —— A：发布数（窗口内发布笔记去重 + 作者数 + 逐日发布线 + 账号归属计数）——
    const contentPubRows = brandId === 6
      ? await this.prisma.koxContentNoteDaily.findMany({
          where: { brandId: 6, day: { gte: start, lte: end } },
          select: { noteId: true, authorName: true, notePublishTime: true },
        })
      : [];
    const pubWinStart = dayKey08(start);
    const pubWinEnd = dayKey08(end);
    const pubAuthorOf = new Map<string, string | null>();
    const pubNoteIds = new Set<string>();
    const pubDayOf = new Map<string, string>();
    for (const c of contentPubRows) {
      if (!pubAuthorOf.has(c.noteId)) pubAuthorOf.set(c.noteId, c.authorName);
      if (!c.notePublishTime) continue;
      const pd = dayKey08(c.notePublishTime);
      if (pd < pubWinStart || pd > pubWinEnd) continue;
      pubNoteIds.add(c.noteId);
      pubDayOf.set(c.noteId, pd);
    }
    // noteId→KoxNote.accountId 映射（accountId 优先、作者名兜底归属基线账号）
    const pubAccId = new Map<string, number | null>();
    const pubIds = [...pubAuthorOf.keys()];
    for (let i = 0; i < pubIds.length; i += 500) {
      const chunk = pubIds.slice(i, i + 500);
      const metaRows = await this.prisma.koxNote.findMany({
        where: { brandId: 6, noteId: { in: chunk } },
        select: { noteId: true, accountId: true },
      });
      for (const m of metaRows) pubAccId.set(m.noteId, m.accountId);
    }
    const gAccById = new Map(gAccs.map((a) => [a.id, a]));
    const gAccByNick = new Map(gAccs.map((a) => [a.nickname, a]));
    // 员工行关联：userId↔authorId 精确匹配优先（平台端昵称会变更，昵称匹配会丢数据），昵称兜底
    const gAccByUid = new Map(gAccs.filter((a) => a.authorId).map((a) => [a.authorId as string, a]));
    const gAccOfStaff = (s: { userId: string; nickName: string }) => {
      const byId = s.userId ? gAccByUid.get(s.userId) : undefined;
      return byId ?? gAccByNick.get(s.nickName);
    };
    // 内容发布数统一口径（2026-10 客户确认）：仅统计匹配 210 基线账号的笔记——
    // 与 KOS数据进度/账号表现分析/区域数据完全一致（未匹配作者名/官号不入统计）
    const pubCntByAcc = new Map<number, number>();
    const pubDayMatched = new Map<string, number>();
    for (const noteId of pubNoteIds) {
      const accId = pubAccId.get(noteId);
      const acc =
        (accId != null ? gAccById.get(accId) : undefined) ??
        gAccByNick.get(pubAuthorOf.get(noteId) ?? '');
      if (!acc) continue; // 未匹配基线账号（含官号）不入统计
      pubCntByAcc.set(acc.id, (pubCntByAcc.get(acc.id) ?? 0) + 1);
      const pd = pubDayOf.get(noteId);
      if (pd) pubDayMatched.set(pd, (pubDayMatched.get(pd) ?? 0) + 1);
    }
    const pubItemCnt = [...pubCntByAcc.values()].reduce((a, b) => a + b, 0);
    const pubAuthorNum = pubCntByAcc.size;

    // —— E：员工矩阵（曝光/阅读/互动；发布数不用矩阵，保持 A 口径）——
    let staffUse: ProMatrixResult['rows'] = [];
    let matrixMeta: { source: string; dateType: number; statDate: Date } | null = null;
    if (brandId === 6) {
      const proMatrix = await this.proMatrixSvc.proMatrix(6, start, end);
      if (proMatrix) {
        staffUse = proMatrix.rows;
        matrixMeta = { source: proMatrix.source, dateType: proMatrix.dateType, statDate: proMatrix.statDate };
        if (accountTag.length || regionName) {
          staffUse = proMatrix.rows.filter((s) => {
            const a = gAccOfStaff(s);
            return (
              !!a &&
              (!accountTag.length || (a.accountTag != null && accountTag.includes(a.accountTag))) &&
              (!regionName || a.regionName === regionName)
            );
          });
        }
      }
    }
    const eSum = (f: (s: (typeof staffUse)[number]) => number) => staffUse.reduce((acc, s) => acc + f(s), 0);
    const eExposure = eSum((s) => s.socImpCnt);
    const eView = eSum((s) => s.socClickCnt);
    const eInter = eSum((s) => s.socEnageCnt);

    // —— G：私信三数（逐账号 + 大区分桶；供 proContent.pm_leads 与 lead_funnel 共用）——
    const clueByUid = new Map<string, { enter: number; open: number; leads: number }>();
    let proClueFunnel: { enter: number; open: number; leads: number } | null = null;
    if (brandId === 6) {
      const clueUids = gAccs.map((a) => a.authorId).filter(Boolean);
      if (clueUids.length) {
        const toolRows = await this.prisma.proClueToolStatDaily.findMany({
          where: {
            brandId: 6,
            day: { gte: start, lte: end },
            belongUserId: { in: clueUids as string[] },
          },
          select: {
            belongUserId: true, consultUserCnt: true, msgChatUserCnt: true, msgLeadsUserCnt: true,
            serviceCardLeadsUserCnt: true, qwAddLeadsUserCnt: true, bookCompLeadsUserCnt: true,
            landingPageLeadsUserCnt: true, wechatLeadsUserCnt: true, appCardLeadsUserCnt: true,
            otherLeadsUserCnt: true,
          },
        });
        for (const r of toolRows) {
          const cur = clueByUid.get(r.belongUserId) ?? { enter: 0, open: 0, leads: 0 };
          cur.enter += r.consultUserCnt;
          cur.open += r.msgChatUserCnt;
          cur.leads +=
            r.msgLeadsUserCnt + r.serviceCardLeadsUserCnt +
            r.bookCompLeadsUserCnt + r.wechatLeadsUserCnt;
          clueByUid.set(r.belongUserId, cur);
        }
        const totals = { enter: 0, open: 0, leads: 0 };
        for (const v of clueByUid.values()) {
          totals.enter += v.enter;
          totals.open += v.open;
          totals.leads += v.leads;
        }
        proClueFunnel = totals;
      }
    }

    // —— 组装 proContent（大区内容分布拆源）——
    if (brandId === 6) {
      const regionAgg = new Map<
        string,
        { item_cnt: number; exposure_sum: number; view_sum: number; interaction_sum: number; pm_leads: number }
      >();
      const bumpRegion = (region: string | null | undefined) => {
        if (!region) return null; // 匹配不上大区的不进区域图（保持大区横轴）
        const cur =
          regionAgg.get(region) ??
          { item_cnt: 0, exposure_sum: 0, view_sum: 0, interaction_sum: 0, pm_leads: 0 };
        regionAgg.set(region, cur);
        return cur;
      };
      for (const [accId, cnt] of pubCntByAcc) {
        const cur = bumpRegion(gAccById.get(accId)?.regionName);
        if (cur) cur.item_cnt += cnt;
      }
      for (const s of staffUse) {
        const cur = bumpRegion(gAccOfStaff(s)?.regionName);
        if (!cur) continue;
        cur.exposure_sum += s.socImpCnt;
        cur.view_sum += s.socClickCnt;
        cur.interaction_sum += s.socEnageCnt;
      }
      for (const a of gAccs) {
        if (!a.authorId) continue;
        const v = clueByUid.get(a.authorId);
        if (!v) continue;
        const cur = bumpRegion(a.regionName);
        if (cur) cur.pm_leads += v.leads;
      }
      proContent = {
        item_cnt: pubItemCnt,
        exposure_sum: eExposure,
        view_sum: eView,
        interaction_sum: eInter,
        author_num: pubAuthorNum,
        date_type: matrixMeta?.dateType ?? 0,
        stat_date: matrixMeta?.statDate ?? start,
        region_content: [...regionAgg.entries()]
          .map(([region, v]) => ({ region, ...v }))
          .sort((a, b) => b.item_cnt - a.item_cnt),
      };
    }

    // 发布区块（特斯拉）：发布=A；曝光/阅读/互动=E；新增粉丝=B（商业内容管理按日合计）
    const csSum = brandId === 6
      ? await this.prisma.koxContentStatDaily.aggregate({
          where: { brandId: 6, day: { gte: start, lte: end } },
          _sum: { followCnt: true },
        })
      : null;
    const followCntSum = Number(csSum?._sum.followCnt ?? 0);
    if (brandId === 6) {
      publish = {
        author_num: pubAuthorNum,
        item_cnt: pubItemCnt,
        crazy_item_cnt: 0,
        item_author_ratio: pubAuthorNum ? r2(pubItemCnt / pubAuthorNum) : 0,
        follow_count_sum: followCntSum,
        exposure_sum: eExposure,
        view_sum: eView,
        interaction_sum: eInter,
        interaction_rate: eView ? r2((eInter / eView) * 100) : 0,
        tool_item_cnt_sum: 0,
      };
    }

    const regionOfId = new Map<number, string>();
    const regionOfName = new Map<string, string>();
    for (const a of gAccs) {
      const r = a.regionName ?? a.storeName ?? '未知区域';
      regionOfId.set(a.id, r);
      if (a.nickname && !regionOfName.has(a.nickname)) regionOfName.set(a.nickname, r);
    }
    const kosByRegion = new Map<string, number>();
    for (const a of gAccs) {
      const r = a.regionName ?? a.storeName ?? '未知区域';
      kosByRegion.set(r, (kosByRegion.get(r) ?? 0) + 1);
    }
    interface RegionContent {
      item_cnt: number;
      exposure_sum: number;
      view_sum: number;
      interaction_sum: number;
      pm_leads: number;
    }
    const contentByRegion = new Map<string, RegionContent>();
    for (const n of gNotes) {
      const r =
        (n.accountId != null ? regionOfId.get(n.accountId) : undefined) ??
        (n.authorName ? regionOfName.get(n.authorName) : undefined) ??
        '未匹配';
      const cur =
        contentByRegion.get(r) ??
        { item_cnt: 0, exposure_sum: 0, view_sum: 0, interaction_sum: 0, pm_leads: 0 };
      cur.item_cnt += 1;
      cur.exposure_sum += n.exposure;
      cur.view_sum += n.views;
      cur.interaction_sum += n.likes + n.comments + n.shares + n.collects;
      cur.pm_leads += n.pmLeads;
      contentByRegion.set(r, cur);
    }
    const globalBlock = {
      kos_num: gAccs.length,
      store_num: new Set(gAccs.filter((a) => a.storeName).map((a) => a.storeName)).size,
      fans_sum: gAccs.reduce((s, a) => s + a.fans, 0),
      quality_num: gAccs.filter((a) => (a.noteQuality ?? 0) >= 30).length,
      region_kos: [...kosByRegion.entries()]
        .map(([region, cnt]) => ({ region, kos_cnt: cnt }))
        .sort((a, b) => b.kos_cnt - a.kos_cnt),
      region_content:
        brandId === 6
          ? (proContent?.region_content ?? [])
          : [...contentByRegion.entries()]
              .map(([region, v]) => ({ region, ...v }))
              .sort((a, b) => b.item_cnt - a.item_cnt),
    };

    const ad = hasCampaign
      ? {
          ad_cost: r2(campaignFee),
          ad_view_sum: campaignImp,
          ad_ctr: campaignImp ? r2((campaignClick / campaignImp) * 100) : 0,
          ad_cpc: campaignClick ? r2(campaignFee / campaignClick) : 0,
          ad_cpm: campaignImp ? r2((campaignFee / campaignImp) * 1000) : 0,
          ad_conversions: campaignClick,
          ad_conversion_cost: campaignClick ? r2(campaignFee / campaignClick) : 0,
          ad_conversion_rate: campaignImp
            ? r2((campaignClick / campaignImp) * 100)
            : 0,
        }
      : {
          ad_cost: r2(adCost),
          ad_view_sum: adViewSum,
          ad_ctr: adViewSum ? r2((adConversions / adViewSum) * 1000) / 10 : 0,
          ad_cpc: adConversions ? r2(adCost / adConversions) : 0,
          ad_cpm: adViewSum ? r2((adCost / adViewSum) * 1000) : 0,
          ad_conversions: adConversions,
          ad_conversion_cost: adConversions ? r2(adCost / adConversions) : 0,
          ad_conversion_rate: adViewSum
            ? r2((adConversions / adViewSum) * 10000) / 100
            : 0,
        };

    // 特斯拉线索口径（proClueFunnel）已在上方 G 块计算：专业号「客户管理（旧版）获客工具统计」
    // 严格单源——窗口内无数据如实显示 0，不再回退 ProKosOverview 快照/周度表（客户确认，2026-10）

    // KOS/KOB/KOC/覆盖门店数 计数：荣威(2)=客户「账号清单」行口径（KOS 行=员工号绑定 / KOB 行=主账户 /
    // 门店=清单去重 F经销商简称），与客户报表数字一致，2026-10 客户确认；其他品牌=账号表按类型计数
    let kosNum = typeCount('KOS');
    let kobNum = typeCount('KOB');
    let kocNum = typeCount('KOC');
    let storeNum = await this.prisma.kosAccount.groupBy({
      by: ['storeName'],
      where: { storeName: { not: null }, ...accountWhere },
    }).then((g) => g.length);
    if (brandId === 2) {
      const rosterGroups = await this.prisma.kosRosterEntry.groupBy({
        by: ['rowType'],
        where: { brandId: 2 },
        _count: { _all: true },
      });
      kosNum = rosterGroups.find((g) => g.rowType === 'KOS')?._count._all ?? 0;
      kobNum = rosterGroups.find((g) => g.rowType === 'KOB')?._count._all ?? 0;
      kocNum = 0;
      storeNum = await this.prisma.kosRosterEntry.groupBy({
        by: ['storeName'],
        where: { brandId: 2, storeName: { not: null } },
      }).then((g) => g.length);
    }

    return {
      global: globalBlock,
      store_num: storeNum,
      kos_num: kosNum,
      kob_num: kobNum,
      koc_num: kocNum,
      publish,
      publish_source: brandId === 6
        ? pubItemCnt > 0
          ? 'content_manage_notes'
          : 'content_manage_no_data'
        : hasNotes
          ? 'spark_notes'
          : 'kox_daily_stat',
      lead: {
        total_pm_inquiries_sum: sum((r) => r.totalPmInquiries),
        total_pm_openings_sum: sum((r) => r.totalPmOpenings),
        total_pm_leads_sum: sum((r) => r.totalPmLeads),
        tool_click_cnt_sum: sum((r) => r.toolClickCnt),
        form_leads_sum: sum((r) => r.formLeads),
        lead_rate: viewSum
          ? r2((sum((r) => r.totalPmLeads) / viewSum) * 10000) / 100
          : 0,
      },
      ad,
      live: {
        live_account_num: rows.length
          ? rows[rows.length - 1].liveAccountNum
          : 0,
        live_count: liveCount,
        live_valid_duration: sum((r) => r.liveValidDuration),
        live_exposure_uv: sum((r) => r.liveExposureUv),
        live_watch_uv: liveWatchUv,
        live_tool_click_cnt: liveToolClickCnt,
        live_total_leads: liveTotalLeads,
        live_form_leads: sum((r) => r.liveFormLeads),
        live_lead_rate: liveWatchUv
          ? r2((liveTotalLeads / liveWatchUv) * 10000) / 100
          : 0,
        live_tool_click_rate: liveWatchUv
          ? r2((liveToolClickCnt / liveWatchUv) * 10000) / 100
          : 0,
        live_cost: r2(liveCost),
        live_conversion_cost: liveTotalLeads ? r2(liveCost / liveTotalLeads) : 0,
      },
        ad_source: brandId === 6
          ? 'juguang_note_report'
          : hasCampaign
            ? 'spark_campaign'
            : 'kox_daily_stat',
      // 特斯拉版汇总条（账号标签/大区筛选联动）：KOS数/门店数/粉丝覆盖/内容四指标/账均发布
      // 特斯拉口径（客户指定）：发布=A 商业内容管理逐笔记；曝光/阅读/互动=E 员工数据（逐日求和/三档快照）；
      // 新增粉丝=B 商业内容管理按日合计；点击率=E 点击/曝光；其他品牌=商业内容管理同步的笔记窗口数据
      summary: await (async () => {
        const [fansAgg, storeGroups, accountTotal] = await Promise.all([
          this.prisma.kosAccount.aggregate({ where: accountWhere, _sum: { fans: true } }),
          this.prisma.kosAccount.groupBy({
            by: ['storeName'],
            where: { storeName: { not: null }, ...accountWhere },
          }),
          this.prisma.kosAccount.count({ where: accountWhere }),
        ]);
        const itemCntN = brandId === 6 ? pubItemCnt : noteRows.length;
        const exposureN = brandId === 6 ? eExposure : noteExposureSum;
        const viewN = brandId === 6 ? eView : noteViewSum;
        const interN = brandId === 6 ? eInter : noteInteractionSum;
        return {
          kos_num: accountTotal,
          store_num: storeGroups.length,
          fans_sum: fansAgg._sum.fans ?? 0,
          item_cnt: itemCntN,
          exposure_sum: exposureN,
          view_sum: viewN,
          interaction_sum: interN,
          // 互动率 = 互动量/阅读量（与 interaction_sum/view_sum 同口径）
          interaction_rate: viewN
            ? r2((interN / viewN) * 100)
            : 0,
          // 新增粉丝数：特斯拉=商业内容管理 followCnt 窗口加总；其他品牌=聚光种草人群/笔记涨粉
          follow_count_sum: brandId === 6
            ? followCntSum
            : noteRows.reduce((acc, n) => acc + n.followCount, 0),
          // 点击率（特斯拉）= 员工数据 点击/曝光
          ...(brandId === 6
            ? (eExposure > 0 ? { ctr: r2((eView / eExposure) * 100) } : {})
            : {}),
          avg_publish: accountTotal ? r2(itemCntN / accountTotal) : 0,
        };
      })(),
      content_source: brandId === 6
        ? `juguang_content_publish + pro_staff_${matrixMeta?.source ?? 'no_partition'}(窗口 ${dayKey08(start)}~${dayKey08(end)})`
        : 'content_manage_notes(笔记窗口数据)',
      // 特斯拉口径明细（员工矩阵来源/分区）
      pro_content: proContent,
      // 特斯拉版线索转化漏斗：专业号「线索经营」KOS 口径（权威，覆盖周度快照/线下表）> 周度快照 > 投放+自然 > 专业号总数据
      lead_funnel: await (async () => {
        if (proClueFunnel && (proClueFunnel.enter > 0 || proClueFunnel.leads > 0)) {
          const { enter, open, leads } = proClueFunnel;
          return {
            pm_inquiries: enter,
            pm_openings: open,
            pm_leads: leads,
            total_leads: leads,
            open_rate: enter ? r2((open / enter) * 100) : 0,
            lead_rate: enter ? r2((leads / enter) * 100) : 0,
            campaign: { enter: 0, open: 0, leads: 0 },
            organic: { inquiries: 0, openings: 0, leads: 0 },
            scope_note: '线索=小红书专业号·客户管理（旧版）获客工具统计（KOS 口径，剔除官号「特斯拉」；按日×归属账号求和，与账号表现分析一致；行为时间落窗口内）',
            source: 'pro_clue',
          };
        }
        // 客户周度表快照分支已移除（KoxWeeklySnapshot 停用，2026-10-08 客户确认）
        // 漏斗口径由品牌档案驱动(brand/brand-profiles.ts,架构蓝图 v2):
        // clue_tool=MCC 线索分析(数据缺失按档案 fallback 回退,奕境 2026-11-24 起、MDD 2026-10-21 起);
        // note_pm=投放逐日聚合+自然笔记私信(G2,荣威/格力); pro_clue=专业号·客户管理(特斯拉,上方分支)。
        // 分支内部公式与切换前一致;口径定义/切换依据见档案文件注释
        const funnelProfile = this.brandProfiles.getProfile(brandId);
        let clueActive = false;
        if (funnelProfile.funnel.caliber === 'clue_tool') {
          // 奕境背景：笔记报表私信三数自 2026-10-13 平台侧断供（周度进线 106→79→68→0 断崖），
          // 进线/开口=线索分析·获客工具统计按日求和；留资=线索分析（按线索生成日落窗，含广告/自然拆分）；
          // 自然=总数−聚光投放日报私信三数；大区/账号筛选经账号 authorId 归属传导到线索行
          const clueReady = await this.prisma.clueAnalysisDaily.count({ where: { brandId } });
          if (clueReady > 0) {
            clueActive = true;
            const clueDayWhere = { brandId, day: { gte: start, lte: end } };
            const [acqRows, clueRows] = await Promise.all([
              this.prisma.clueAcqToolDaily.findMany({
                where: clueDayWhere,
                select: { subUserId: true, consultCnt: true, chatCnt: true },
              }),
              this.prisma.clueAnalysisDaily.findMany({
                where: clueDayWhere,
                select: { subUserId: true, clueCnt: true, adsClueCnt: true, natureClueCnt: true },
              }),
            ]);
            const uidSet = filteredAccounts
              ? new Set(filteredAccounts.map((a) => a.authorId ?? '').filter(Boolean))
              : null;
            const inScope = (uid: string) => !uidSet || uidSet.has(uid);
            let acqConsult = 0;
            let acqChat = 0;
            for (const r of acqRows) {
              if (!inScope(r.subUserId)) continue;
              acqConsult += r.consultCnt;
              acqChat += r.chatCnt;
            }
            let clueTotal = 0;
            let clueNature = 0;
            for (const r of clueRows) {
              if (!inScope(r.subUserId)) continue;
              clueTotal += r.clueCnt;
              clueNature += r.natureClueCnt;
            }
            const funnelCampaign = { enter: 0, open: 0, leads: 0 };
            for (const r of campaignRows) {
              funnelCampaign.enter += r.messageConsult;
              funnelCampaign.open += r.msgChatUserCnt;
              funnelCampaign.leads += r.msgLeadsNum;
            }
            const inquiries = acqConsult;
            const openings = acqChat;
            return {
              pm_inquiries: inquiries,
              pm_openings: openings,
              pm_leads: clueTotal,
              open_rate: inquiries ? r2((openings / inquiries) * 100) : 0,
              lead_rate: inquiries ? r2((clueTotal / inquiries) * 100) : 0,
              campaign: funnelCampaign,
              organic: {
                inquiries: Math.max(0, acqConsult - funnelCampaign.enter),
                openings: Math.max(0, acqChat - funnelCampaign.open),
                leads: clueNature,
              },
              scope_note:
                '线索=MCC线索管理·线索分析（2026-11-24 切换，原笔记私信口径因平台 10-13 起断供弃用）：进线/开口=获客工具统计按日求和；留资按线索生成日落窗，自然=总−聚光投流',
            };
          }
        }
        // G2(note_pm 口径):档案 caliber==='note_pm',或 clue_tool 且线索表空且档案声明了 note_pm 回退。
        // pro_clue(特斯拉)永不进入——严格单源,获客统计无数据时如实 0
        const notePmActive =
          funnelProfile.funnel.caliber === 'note_pm' ||
          (funnelProfile.funnel.caliber === 'clue_tool' &&
            !clueActive &&
            funnelProfile.funnel.fallback === 'note_pm');
        if (notePmActive) {
          // G2:线索=投放逐日聚合（乐允报表+partner T+1）+ 自然笔记私信
          let funnelCampaign = { enter: 0, open: 0, leads: 0 };
          const campNickSet = filteredAccounts ? new Set(filteredAccounts.map((a) => a.nickname)) : null;
          for (const r of campaignRows) {
            if (campNickSet && !(r.brandUserName && campNickSet.has(r.brandUserName))) continue;
            funnelCampaign.enter += r.messageConsult;
            funnelCampaign.open += r.msgChatUserCnt;
            funnelCampaign.leads += r.msgLeadsNum;
          }
          let organic = { inquiries: 0, openings: 0, leads: 0 };
          for (const n of noteRows) {
            if (n.isRtbAdver === true) continue;
            organic.inquiries += n.pmInquiries;
            organic.openings += n.pmOpenings;
            organic.leads += n.pmLeads;
          }
          if (campaignRows.length > 0 || organic.inquiries > 0 || organic.leads > 0) {
            const inquiries = funnelCampaign.enter + organic.inquiries;
            const openings = funnelCampaign.open + organic.openings;
            const leads = funnelCampaign.leads + organic.leads;
            return {
              pm_inquiries: inquiries,
              pm_openings: openings,
              pm_leads: leads,
              open_rate: inquiries ? r2((openings / inquiries) * 100) : 0,
              lead_rate: inquiries ? r2((leads / inquiries) * 100) : 0,
              campaign: funnelCampaign,
              organic,
              scope_note: `线索=星火聚光投放逐日 T+1 + 自然笔记私信，随区间与大区/标签筛选变化`,
            };
          }
        }
        // 特斯拉严格单源：G（获客工具统计）无数据时如实 0，不再回退专业号快照
        return {
          pm_inquiries: 0,
          pm_openings: 0,
          pm_leads: 0,
          open_rate: 0,
          lead_rate: 0,
          campaign: { enter: 0, open: 0, leads: 0 },
          organic: { inquiries: 0, openings: 0, leads: 0 },
          scope_note: '所选区间无线索数据',
        };
      })(),
      trend: await (async () => {
        const campByDate = new Map<
          string,
          {
            fee: number;
            impression: number;
            click: number;
            msg_leads: number;
            msg_enter: number;
            msg_open: number;
          }
        >();
        for (const c of campaignRows) {
          const key = dayKey08(c.statDate);
          const cur =
            campByDate.get(key) ?? {
              fee: 0,
              impression: 0,
              click: 0,
              msg_leads: 0,
              msg_enter: 0,
              msg_open: 0,
            };
          cur.fee += Number(c.fee);
          cur.impression += c.impression;
          cur.click += c.click;
          cur.msg_leads += c.msgLeadsNum;
          cur.msg_enter += c.messageConsult;
          cur.msg_open += c.msgChatUserCnt;
          campByDate.set(key, cur);
        }
        const noteByDate = new Map<
          string,
          {
            item_cnt: number;
            view_sum: number;
            exposure_sum: number;
            interaction_sum: number;
            ces_sum: number;
          }
        >();
        for (const n of noteRows) {
          if (!n.publishTime) continue;
          const key = dayKey08(n.publishTime);
          const cur =
            noteByDate.get(key) ?? {
              item_cnt: 0,
              view_sum: 0,
              exposure_sum: 0,
              interaction_sum: 0,
              ces_sum: 0,
            };
          cur.item_cnt += 1;
          cur.view_sum += n.views;
          cur.exposure_sum += n.exposure;
          cur.interaction_sum += n.likes + n.comments + n.shares + n.collects;
          cur.ces_sum += calcCes(
            n.likes,
            n.collects,
            n.comments,
            n.shares,
            n.followCount,
            brandId,
          );
          noteByDate.set(key, cur);
        }
        const byDate = new Map<
          string,
          {
            item_cnt: number;
            view_sum: number;
            exposure_sum: number;
            interaction_sum: number;
            ces_sum: number;
            total_pm_leads: number;
            ad_cost: number;
            ad_impression: number;
            ad_click: number;
            ad_msg_leads: number;
            ad_msg_enter: number;
            ad_msg_open: number;
          }
        >();
        const emptyRow = () => ({
          item_cnt: 0,
          view_sum: 0,
          exposure_sum: 0,
          interaction_sum: 0,
          ces_sum: 0,
          total_pm_leads: 0,
        });
        const campPart = (camp?: {
          fee: number;
          impression: number;
          click: number;
          msg_leads: number;
          msg_enter: number;
          msg_open: number;
        }) => ({
          ad_cost: r2(camp?.fee ?? 0),
          ad_impression: camp?.impression ?? 0,
          ad_click: camp?.click ?? 0,
          ad_msg_leads: camp?.msg_leads ?? 0,
          ad_msg_enter: camp?.msg_enter ?? 0,
          ad_msg_open: camp?.msg_open ?? 0,
        });
        for (const r of rows) {
          const key = dayKey08(r.statDate);
          const camp = campByDate.get(key);
          byDate.set(key, {
            item_cnt: r.itemCnt,
            view_sum: r.viewSum,
            exposure_sum: r.exposureSum,
            interaction_sum: r.interactionSum,
            ces_sum: 0,
            total_pm_leads: r.totalPmLeads,
            ...campPart(camp),
          });
        }
        for (const [key, v] of noteByDate) {
          if (!byDate.has(key)) {
            byDate.set(key, {
              ...emptyRow(),
              item_cnt: v.item_cnt,
              view_sum: v.view_sum,
              exposure_sum: v.exposure_sum,
              interaction_sum: v.interaction_sum,
              ces_sum: v.ces_sum,
              ...campPart(campByDate.get(key)),
            });
          }
        }
        for (const [key, camp] of campByDate) {
          if (!byDate.has(key)) {
            byDate.set(key, { ...emptyRow(), ...campPart(camp) });
          }
        }
        // 特斯拉趋势口径（客户指定，2026-10）：
        // 发布线 = A 商业内容管理逐日发布数（notePublishTime 当日去重）；
        // 曝光/阅读/互动线 = E 员工数据日档（dateType=4）逐日求和；窗口无日档分区 → 回退 A 逐日；
        // 投放三线（进线/开口/留资）= C 聚光标准投笔记报表逐日（与周期报表同口径）
        if (brandId === 6) {
          for (const [key, cnt] of pubDayMatched) {
            const cur = byDate.get(key) ?? { ...emptyRow(), ...campPart(campByDate.get(key)) };
            cur.item_cnt = cnt;
            byDate.set(key, cur);
          }
          const eDayRows = await this.prisma.proKosStaff.findMany({
            where: {
              brandId: 6,
              dateType: PRO_STAFF_DAY_DATE_TYPE,
              statDate: {
                gte: new Date(`${pubWinStart}T00:00:00`),
                lte: new Date(`${pubWinEnd}T23:59:59.999`),
              },
            },
            select: { statDate: true, socImpCnt: true, socClickCnt: true, socEnageCnt: true },
          });
          const eByDay = new Map<string, { imp: number; click: number; inter: number }>();
          for (const r of eDayRows) {
            const k = dayKey08(r.statDate);
            const cur = eByDay.get(k) ?? { imp: 0, click: 0, inter: 0 };
            cur.imp += r.socImpCnt;
            cur.click += r.socClickCnt;
            cur.inter += r.socEnageCnt;
            eByDay.set(k, cur);
          }
          if (eByDay.size > 0) {
            for (const [key, v] of eByDay) {
              const cur = byDate.get(key) ?? { ...emptyRow(), ...campPart(campByDate.get(key)) };
              cur.exposure_sum = v.imp;
              cur.view_sum = v.click;
              cur.interaction_sum = v.inter;
              byDate.set(key, cur);
            }
    } else {
            // 回退：窗口无 E 日档分区（回填未覆盖的历史）→ A 逐日（商业内容管理逐笔记表现）
            const aDaily = await this.prisma.koxContentNoteDaily.groupBy({
              by: ['day'],
              where: { brandId: 6, day: { gte: start, lte: end } },
              _sum: { impNum: true, readFeedNum: true, engageCnt: true },
              orderBy: { day: 'asc' },
            });
            for (const d of aDaily) {
              const key = dayKey08(d.day);
              const cur = byDate.get(key) ?? { ...emptyRow(), ...campPart(campByDate.get(key)) };
              cur.exposure_sum = Number(d._sum.impNum ?? 0);
              cur.view_sum = Number(d._sum.readFeedNum ?? 0);
              cur.interaction_sum = Number(d._sum.engageCnt ?? 0);
              byDate.set(key, cur);
            }
          }
          // 投放三线（进线/开口/留资）已随 campaignRows 切至 C（campByDate 自带 C 的 msg 三数），此处无需再覆盖
        }
        // 横轴按查询区间逐日铺满（无数据天补 0），上限 366 天
        const padDay = (n: number) => String(n).padStart(2, '0');
        const dayKeyOf = (d: Date) => `${d.getFullYear()}-${padDay(d.getMonth() + 1)}-${padDay(d.getDate())}`;
        const trendStart = new Date(start.getFullYear(), start.getMonth(), start.getDate());
        const trendEndKey = dayKeyOf(end);
        const trendOut: Record<string, unknown>[] = [];
        for (let guard = 0; guard < 366; guard++) {
          const key = dayKeyOf(trendStart);
          const v = byDate.get(key);
          trendOut.push({ date: key, ...(v ?? { ...emptyRow(), ...campPart(campByDate.get(key)) }) });
          if (key === trendEndKey) break;
          trendStart.setDate(trendStart.getDate() + 1);
        }
        return trendOut;
      })(),
    };
  }

  async tasks(query: { page?: string; page_size?: string; status?: string }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(50, Number(query.page_size ?? 20) || 20);
    const where: Prisma.KoxTaskWhereInput = {};
    if (query.status) where.status = query.status;

    const [total, rows] = await Promise.all([
      this.prisma.koxTask.count({ where }),
      this.prisma.koxTask.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          authors: { select: { id: true, finished: true } },
          createdBy: { select: { nickname: true, name: true, phone: true } },
        },
      }),
    ]);

    return {
      list: rows.map((t) => ({
        id: t.id,
        task_title: t.taskTitle,
        platform: t.platform,
        task_account_type: t.taskAccountType,
        start_time: t.startTime,
        end_time: t.endTime,
        time_range: `${dayKey08(t.startTime)} ~ ${dayKey08(t.endTime)}`,
        status: t.status,
        created_user: t.createdBy?.nickname ?? t.createdBy?.name ?? t.createdBy?.phone ?? '-',
        author_count: t.authors.length,
        finished_count: t.authors.filter((a) => a.finished).length,
      })),
      total,
      page,
      page_size: pageSize,
    };
  }

  async createTask(dto: TaskDto, userId: number) {
    if (!dto.taskTitle?.trim()) throw new BadRequestException('请填写任务名称');
    const task = await this.prisma.koxTask.create({
      data: {
        taskTitle: dto.taskTitle,
        platform: dto.platform ?? 'xhs',
        taskAccountType: dto.taskAccountType ?? 'KOS',
        startTime: new Date(dto.startTime),
        endTime: new Date(dto.endTime),
        status: 'ongoing',
        createdById: userId,
        ...(dto.accountIds?.length
          ? {
              authors: {
                create: dto.accountIds.map((id) => ({ accountId: id })),
              },
            }
          : {}),
      },
    });
    return { id: task.id };
  }

  async taskDetail(id: number) {
    const task = await this.prisma.koxTask.findUnique({
      where: { id },
      include: {
        authors: {
          include: {
            account: {
              select: {
                nickname: true,
                accountType: true,
                regionName: true,
                areaName: true,
                storeName: true,
              },
            },
          },
        },
      },
    });
    if (!task) throw new NotFoundException('任务不存在');

    const regionMap = new Map<
      string,
      {
        saas_company_num: number;
        task_author_num: number;
        finish: number;
        valid: number;
        ces: number;
        view: number;
        display: number;
        violation: number;
      }
    >();
    for (const rec of task.authors) {
      const region = rec.account.regionName ?? rec.account.areaName ?? '未知';
      const cur =
        regionMap.get(region) ??
        {
          saas_company_num: 0,
          task_author_num: 0,
          finish: 0,
          valid: 0,
          ces: 0,
          view: 0,
          display: 0,
          violation: 0,
        };
      cur.task_author_num += 1;
      if (rec.finished) cur.finish += 1;
      cur.valid += rec.validItemCount;
      cur.ces += rec.ces;
      cur.view += rec.viewCount;
      cur.display += rec.displayCount;
      cur.violation += rec.violationCount;
      regionMap.set(region, cur);
    }
    const dealerSet = new Map<string, Set<string>>();
    for (const rec of task.authors) {
      const region = rec.account.regionName ?? rec.account.areaName ?? '未知';
      const dealer = rec.account.storeName ?? '未知';
      if (!dealerSet.has(region)) dealerSet.set(region, new Set());
      dealerSet.get(region)!.add(dealer);
    }

    const region_ranking = [...regionMap.entries()]
      .map(([region, v]) => ({
        region,
        saas_company_num: dealerSet.get(region)?.size ?? 0,
        task_author_num: v.task_author_num,
        task_finish_author_num: v.finish,
        task_finish_rate: v.task_author_num
          ? Math.round((v.finish / v.task_author_num) * 100)
          : 0,
        task_valid_item_num: v.valid,
        task_ces: v.ces,
        task_view_all: v.view,
        task_display_all: v.display,
        task_violation_item_num: v.violation,
      }))
      .sort((a, b) => b.task_ces - a.task_ces);

    const author_ranking = task.authors
      .map((rec, i) => ({
        rank: i + 1,
        nickname: rec.account.nickname,
        account_type: rec.account.accountType,
        store_name: rec.account.storeName,
        progress: rec.finished ? 100 : Math.min(99, rec.validItemCount * 20),
        finished: rec.finished,
        valid_item_count: rec.validItemCount,
        task_interaction: rec.interaction,
        task_view: rec.viewCount,
        task_ces: rec.ces,
      }))
      .sort((a, b) => b.task_ces - a.task_ces)
      .map((r, i) => ({ ...r, rank: i + 1 }));

    return {
      id: task.id,
      task_title: task.taskTitle,
      platform: task.platform,
      task_account_type: task.taskAccountType,
      start_time: task.startTime,
      end_time: task.endTime,
      status: task.status,
      author_count: task.authors.length,
      region_ranking,
      author_ranking,
    };
  }

  async stopTask(id: number) {
    const task = await this.prisma.koxTask.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('任务不存在');
    if (task.status !== 'ongoing') throw new BadRequestException('任务已结束');
    await this.prisma.koxTask.update({
      where: { id },
      data: { status: 'stopped' },
    });
    return { id, status: 'stopped' };
  }

  async modelSales(query: { month?: string }) {
    const month =
      query.month ?? new Date().toISOString().slice(0, 7);
    const rows = await this.prisma.koxDealerSales.findMany({
      where: { month },
      orderBy: [{ totalSales: 'desc' }],
    });
    const months = await this.prisma.koxDealerSales.groupBy({
      by: ['month'],
      _sum: { totalSales: true, leadsCount: true },
    });
    return {
      month,
      list: rows.map((r, i) => ({
        rank: i + 1,
        dealer_name: r.dealerName,
        model_name: r.modelName,
        total_sales: r.totalSales,
        leads_count: r.leadsCount,
      })),
      months: months
        .map((m) => ({
          month: m.month,
          total_sales: m._sum.totalSales ?? 0,
          leads_count: m._sum.leadsCount ?? 0,
        }))
        .sort((a, b) => b.month.localeCompare(a.month)),
    };
  }

  /**
   * 荣威(brand 2) 经销商排行 · 真实门店口径（2026-10 客户确认接真实数据）：
   * 内容发布/曝光/互动 = KoxNote 真实笔记（publishTime∈窗口，accountId→authorName 归属）
   * 留资/进线/开口     = 专业号「客户管理-获客工具统计」按日×归属账号（ProClueToolStatDaily，
   *   留资=私信+服务卡+企微+预约试驾+落地页+微信+APP卡片+其他 8 组件求和，与特斯拉经销商排行同口径）；
   *   无专业号数据时回退 MCC「员工矩阵」（SparkStaffUserDaily：私信留资/开口/引导开口，cookie 直连）
   * 目标（特斯拉同款周度口径折算到门店）：每门店 = 账号数 × 周3篇(内容) / 周5条(留资) × days/7
   * 综合得分 = 内容完成度 40% + 留资完成度 60%
   * 说明：留资依赖 ProClueToolStatDaily（sync-pro-clues --brand 2 接入前为 0，诚实展示）；
   *       笔记依赖 MCC 星火同步（SPARK_ACCOUNT_B2 账密接入前止于断更日，诚实展示）
   */
  private async rankingRealStore(query: {
    start?: string;
    end?: string;
    brandId?: string;
    metric?: string;
    page?: string;
    page_size?: string;
  }) {
    const brandId = 2;
    // 东八区窗口解析（与 noteFilters 同口径，避免服务器时区漂移）
    const end =
      query.end && /^\d{4}-\d{2}-\d{2}$/.test(query.end)
        ? new Date(`${query.end}T23:59:59.999+08:00`)
        : new Date();
    const start =
      query.start && /^\d{4}-\d{2}-\d{2}$/.test(query.start)
        ? new Date(`${query.start}T00:00:00.000+08:00`)
        : new Date(end.getTime() - 29 * 86400000);
    const days = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / 86400000) + 1,
    );
    const METRICS = [
      'item_cnt',
      'exposure_sum',
      'view_sum',
      'interaction_sum',
      'digg_sum',
      'follow_sum',
      'pm_leads',
    ] as const;
    type MetricKey = (typeof METRICS)[number];
    const metric: MetricKey = (METRICS as readonly string[]).includes(
      query.metric ?? '',
    )
      ? (query.metric as MetricKey)
      : 'view_sum';

    const accounts = await this.prisma.kosAccount.findMany({
      where: { brandId, status: 'enabled' },
      select: {
        id: true,
        authorId: true,
        nickname: true,
        regionName: true,
        storeName: true,
        accountType: true,
        authorUrl: true,
      },
    });
    const storeOf = (a: { storeName: string | null }) =>
      a.storeName ?? '未知门店';

    interface RealAgg {
      accountIds: Set<number>;
      regionName: string | null;
      item_cnt: number;
      exposure_sum: number;
      view_sum: number;
      interaction_sum: number;
      digg_sum: number;
      follow_sum: number;
      ces: number;
      pm_leads: number;
      pm_inquiries: number;
      pm_openings: number;
    }
    const blankAgg = (regionName: string | null): RealAgg => ({
      accountIds: new Set<number>(),
      regionName,
      item_cnt: 0,
      exposure_sum: 0,
      view_sum: 0,
      interaction_sum: 0,
      digg_sum: 0,
      follow_sum: 0,
      ces: 0,
      pm_leads: 0,
      pm_inquiries: 0,
      pm_openings: 0,
    });
    const curMap = new Map<string, RealAgg>();
    // 门店 → 账号明细（前端展开行：该店有哪些账号及其发布/曝光）
    const storeAccounts = new Map<
      string,
      Map<number, { nickname: string; account_type: string; author_url: string | null; item_cnt: number; exposure: number }>
    >();
    const bump = (
      store: string,
      regionName: string | null,
      accId: number,
      fn: (g: RealAgg) => void,
    ) => {
      const g = curMap.get(store) ?? blankAgg(regionName);
      g.accountIds.add(accId);
      if (!g.regionName && regionName) g.regionName = regionName;
      fn(g);
      curMap.set(store, g);
    };

    // 1) 内容指标：真实笔记窗口聚合（accountId 精确归属优先，authorName 兜底）
    const acctById = new Map(accounts.map((a) => [a.id, a]));
    const acctByNickname = new Map(accounts.map((a) => [a.nickname, a]));
    const notes = await this.prisma.koxNote.findMany({
      where: { brandId, publishTime: { gte: start, lte: end } },
      select: {
        accountId: true,
        authorName: true,
        exposure: true,
        views: true,
        likes: true,
        collects: true,
        comments: true,
        shares: true,
        followCount: true,
      },
    });
    for (const n of notes) {
      const acct =
        (n.accountId != null ? acctById.get(n.accountId) : undefined) ??
        (n.authorName ? acctByNickname.get(n.authorName) : undefined);
      if (!acct) continue;
      bump(storeOf(acct), acct.regionName, acct.id, (g) => {
        g.item_cnt += 1;
        g.exposure_sum += n.exposure;
        g.view_sum += n.views;
        g.interaction_sum += n.likes + n.collects + n.comments + n.shares;
        g.digg_sum += n.likes;
        g.follow_sum += n.followCount;
        g.ces += calcCes(n.likes, n.collects, n.comments, n.shares, n.followCount, brandId);
      });
      // 门店账号明细（前端展开行）：账号 → 发布数/曝光；无 authorUrl 时用创作者 UID 拼小红书主页链接
      const profileUrl = /^[\da-f]{16,}$/i.test(acct.authorId)
        ? `https://www.xiaohongshu.com/user/profile/${acct.authorId}`
        : null;
      const storeKey = storeOf(acct);
      const perAcc =
        storeAccounts.get(storeKey) ??
        new Map<number, { nickname: string; account_type: string; author_url: string | null; item_cnt: number; exposure: number }>();
      const cur = perAcc.get(acct.id) ?? {
        nickname: acct.nickname,
        account_type: acct.accountType,
        author_url: acct.authorUrl || profileUrl,
        item_cnt: 0,
        exposure: 0,
      };
      cur.item_cnt += 1;
      cur.exposure += n.exposure;
      perAcc.set(acct.id, cur);
      storeAccounts.set(storeKey, perAcc);
    }

    // 2) 留资/进线/开口：获客工具统计按日×归属账号求和
    const authorToAcc = new Map(
      accounts.filter((a) => a.authorId).map((a) => [a.authorId, a]),
    );
    const toolRows = await this.prisma.proClueToolStatDaily.findMany({
      where: {
        brandId,
        day: { gte: start, lte: end },
        belongUserId: { not: '' },
      },
      select: {
        belongUserId: true,
        consultUserCnt: true,
        msgChatUserCnt: true,
        msgLeadsUserCnt: true,
        serviceCardLeadsUserCnt: true,
        qwAddLeadsUserCnt: true,
        bookCompLeadsUserCnt: true,
        landingPageLeadsUserCnt: true,
        wechatLeadsUserCnt: true,
        appCardLeadsUserCnt: true,
        otherLeadsUserCnt: true,
      },
    });
    const toolAgg = new Map<
      string,
      { enter: number; open: number; leads: number }
    >();
    for (const r of toolRows) {
      const cur =
        toolAgg.get(r.belongUserId) ?? { enter: 0, open: 0, leads: 0 };
      cur.enter += r.consultUserCnt;
      cur.open += r.msgChatUserCnt;
      cur.leads +=
        r.msgLeadsUserCnt +
        r.serviceCardLeadsUserCnt +
        r.bookCompLeadsUserCnt +
        r.wechatLeadsUserCnt;
      toolAgg.set(r.belongUserId, cur);
    }
    for (const [belong, v] of toolAgg) {
      const acct = authorToAcc.get(belong);
      if (!acct) continue;
      bump(storeOf(acct), acct.regionName, acct.id, (g) => {
        g.pm_inquiries += v.enter;
        g.pm_openings += v.open;
        g.pm_leads += v.leads;
      });
      // 归属账号同样进展开明细（保证 账号数=展开数）
      const profileUrl = /^[\da-f]{16,}$/i.test(acct.authorId)
        ? `https://www.xiaohongshu.com/user/profile/${acct.authorId}`
        : null;
      const storeKey = storeOf(acct);
      const perAcc =
        storeAccounts.get(storeKey) ??
        new Map<number, { nickname: string; account_type: string; author_url: string | null; item_cnt: number; exposure: number }>();
      const cur =
        perAcc.get(acct.id) ?? {
          nickname: acct.nickname,
          account_type: acct.accountType,
          author_url: acct.authorUrl || profileUrl,
          item_cnt: 0,
          exposure: 0,
        };
      perAcc.set(acct.id, cur);
      storeAccounts.set(storeKey, perAcc);
    }

    // 2b) 获客工具统计无数据时（未接专业号），回退 MCC「员工矩阵」口径：
    //     私信留资 msgLeadsNum / 私信开口 messageOpenCnt / 引导开口 messageDrivingOpenCnt（≈进线），
    //     MCC cookie 直连无需专业号登录态；nickname 归属 KosAccount → 门店
    let leadsSource = 'pro_clue_tool';
    if (toolRows.length === 0) {
      const staffRows = await this.prisma.sparkStaffUserDaily.findMany({
        where: { brandId, statDate: { gte: start, lte: end } },
        select: {
          nickname: true,
          messageOpenCnt: true,
          messageDrivingOpenCnt: true,
          msgLeadsNum: true,
        },
      });
      for (const s of staffRows) {
        const acct = s.nickname ? acctByNickname.get(s.nickname) : undefined;
        if (!acct) continue;
        bump(storeOf(acct), acct.regionName, acct.id, (g) => {
          g.pm_leads += s.msgLeadsNum;
          g.pm_openings += s.messageOpenCnt;
          g.pm_inquiries += s.messageDrivingOpenCnt;
        });
        // 留资/开口归属的账号同样进展开明细（笔记数可为 0，保证 账号数=展开数）
        const profileUrl = /^[\da-f]{16,}$/i.test(acct.authorId)
          ? `https://www.xiaohongshu.com/user/profile/${acct.authorId}`
          : null;
        const storeKey = storeOf(acct);
        const perAcc =
          storeAccounts.get(storeKey) ??
          new Map<number, { nickname: string; account_type: string; author_url: string | null; item_cnt: number; exposure: number }>();
        const cur =
          perAcc.get(acct.id) ?? {
            nickname: acct.nickname,
            account_type: acct.accountType,
            author_url: acct.authorUrl || profileUrl,
            item_cnt: 0,
            exposure: 0,
          };
        perAcc.set(acct.id, cur);
        storeAccounts.set(storeKey, perAcc);
      }
      if (staffRows.length > 0) leadsSource = 'mcc_staff_matrix';
    }

    // 3) 目标（特斯拉同款周度口径折算到门店）：周3篇内容 / 周5条留资 × days/7 × 账号数
    const rows = [...curMap.entries()]
      .map(([store, g]) => {
        const account_num = g.accountIds.size;
        const item_target = Math.max(
          1,
          Math.round(account_num * ((3 * days) / 7)),
        );
        const leads_target = Math.max(
          1,
          Math.round(account_num * ((5 * days) / 7)),
        );
        const item_pct = Math.min(
          100,
          Math.round((g.item_cnt / item_target) * 100),
        );
        const leads_pct = Math.min(
          100,
          Math.round((g.pm_leads / leads_target) * 100),
        );
        const accounts = [...(storeAccounts.get(store)?.values() ?? [])]
          .sort((a, b) => b.item_cnt - a.item_cnt)
          .map((a) => ({ ...a }));
        return {
          name: store,
          region_name: g.regionName,
          account_num,
          store_num: account_num,
          item_cnt: g.item_cnt,
          exposure_sum: g.exposure_sum,
          view_sum: g.view_sum,
          interaction_sum: g.interaction_sum,
          digg_sum: g.digg_sum,
          follow_sum: g.follow_sum,
          ces: g.ces,
          pm_leads: g.pm_leads,
          pm_inquiries: g.pm_inquiries,
          pm_openings: g.pm_openings,
          item_target,
          leads_target,
          item_pct,
          leads_pct,
          accounts,
          growth: null as number | null,
        };
      })
      .sort((a, b) => (b[metric] as number) - (a[metric] as number));

    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Number(query.page_size ?? 20) || 20),
    );
    const sum = (pick: (r: (typeof rows)[number]) => number) =>
      rows.reduce((s, r) => s + pick(r), 0);
    const summary = {
      account_num: new Set([...curMap.values()].flatMap((g) => [...g.accountIds]))
        .size,
      item_cnt: sum((r) => r.item_cnt),
      exposure_sum: sum((r) => r.exposure_sum),
      view_sum: sum((r) => r.view_sum),
      interaction_sum: sum((r) => r.interaction_sum),
      pm_leads: sum((r) => r.pm_leads),
      group_num: rows.length,
    };

    return {
      dimension: 'store',
      metric,
      metric_source: `real_notes+${leadsSource}`,
      start: dayKey08(start),
      end: dayKey08(end),
      summary,
      list: rows
        .slice((page - 1) * pageSize, page * pageSize)
        .map((r, i) => ({ rank: (page - 1) * pageSize + i + 1, ...r })),
      total: rows.length,
      page,
      page_size: pageSize,
    };
  }

  async ranking(query: {
    dimension?: string;
    start?: string;
    end?: string;
    accountType?: string;
    platform?: string;
    brandId?: string;
    metric?: string;
    page?: string;
    page_size?: string;
  }) {
    // 荣威(2)经销商排行（门店维度）走真实数据口径，其余调用保持原口径
    if (Number(query.brandId) === 2 && query.dimension === 'store') {
      return this.rankingRealStore(query);
    }
    const DIMENSIONS = ['region', 'saleArea', 'store', 'account', 'tag'];
    const dimension = DIMENSIONS.includes(query.dimension ?? '')
      ? query.dimension!
      : 'region';
    const METRICS = [
      'item_cnt',
      'exposure_sum',
      'view_sum',
      'interaction_sum',
      'digg_sum',
      'follow_sum',
      'pm_leads',
    ] as const;
    type MetricKey = (typeof METRICS)[number];
    const metric: MetricKey = (METRICS as readonly string[]).includes(
      query.metric ?? '',
    )
      ? (query.metric as MetricKey)
      : 'view_sum';

    const end = query.end ? new Date(query.end) : new Date();
    end.setHours(23, 59, 59, 999);
    const start = query.start
      ? new Date(query.start)
      : new Date(end.getTime() - 29 * 24 * 3600 * 1000);
    start.setHours(0, 0, 0, 0);
    const days = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / 86400000) + 1,
    );
    const prevEnd = new Date(start.getTime() - 1);
    prevEnd.setHours(23, 59, 59, 999);
    const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86400000);
    prevStart.setHours(0, 0, 0, 0);

    const accountWhere: Prisma.KosAccountWhereInput = {};
    if (query.accountType) accountWhere.accountType = query.accountType;
    if (query.platform) accountWhere.platform = query.platform;
    if (query.brandId) accountWhere.brandId = Number(query.brandId);

    const [curRows, prevRows] = await Promise.all([
      this.prisma.koxAccountDailyStat.findMany({
        where: { statDate: { gte: start, lte: end }, account: accountWhere },
        include: {
          account: {
            select: {
              id: true,
              authorId: true,
              nickname: true,
              accountType: true,
              regionName: true,
              saleArea: true,
              areaName: true,
              storeName: true,
              accountTag: true,
            },
          },
        },
      }),
      this.prisma.koxAccountDailyStat.findMany({
        where: {
          statDate: { gte: prevStart, lte: prevEnd },
          account: accountWhere,
        },
        include: {
          account: {
            select: {
              id: true,
              nickname: true,
              regionName: true,
              saleArea: true,
              areaName: true,
              storeName: true,
              accountTag: true,
            },
          },
        },
      }),
    ]);

    const dimOf = (a: {
      nickname: string;
      regionName: string | null;
      saleArea: string | null;
      areaName: string | null;
      storeName: string | null;
      accountTag?: string | null;
    }): string => {
      switch (dimension) {
        case 'saleArea':
          return a.saleArea ?? a.areaName ?? '未知区域';
        case 'store':
          return a.storeName ?? '未知店铺';
        case 'account':
          return a.nickname;
        case 'tag':
          return a.accountTag ?? '未标签';
        default:
          return a.regionName ?? a.areaName ?? '未知大区';
      }
    };

    type Agg = {
      name: string;
      accountIds: Set<number>;
      storeNames: Set<string>;
      item_cnt: number;
      exposure_sum: number;
      view_sum: number;
      interaction_sum: number;
      digg_sum: number;
      follow_sum: number;
      pm_leads: number;
      pm_inquiries: number;
      pm_openings: number;
      fee_alloc: number;
    };
    const newAgg = (name: string): Agg => ({
      name,
      accountIds: new Set(),
      storeNames: new Set(),
      item_cnt: 0,
      exposure_sum: 0,
      view_sum: 0,
      interaction_sum: 0,
      digg_sum: 0,
      follow_sum: 0,
      pm_leads: 0,
      pm_inquiries: 0,
      pm_openings: 0,
      fee_alloc: 0,
    });
    const addRow = (
      map: Map<string, Agg>,
      account: {
        id: number;
        nickname: string;
        regionName: string | null;
        saleArea: string | null;
        areaName: string | null;
        storeName: string | null;
        accountTag?: string | null;
      },
      s: {
        itemCnt: number;
        exposureSum: number;
        viewSum: number;
        interactionSum: number;
        diggSum: number;
        followCountSum: number;
        pmLeads: number;
      },
    ) => {
      const key = dimOf(account);
      const agg = map.get(key) ?? newAgg(key);
      agg.accountIds.add(account.id);
      if (account.storeName) agg.storeNames.add(account.storeName);
      agg.item_cnt += s.itemCnt;
      agg.exposure_sum += s.exposureSum;
      agg.view_sum += s.viewSum;
      agg.interaction_sum += s.interactionSum;
      agg.digg_sum += s.diggSum;
      agg.follow_sum += s.followCountSum;
      agg.pm_leads += s.pmLeads;
      map.set(key, agg);
    };

    // 日统计新鲜度：窗口内最新日统计早于窗口终点 2 天以上视为断供
    // （如占位种子到期、同步停更），强制改走 KoxNote 真实累计口径，
    // 避免默认窗口混入冻结的旧日统计数据
    const latestDaily = curRows.reduce<Date | null>(
      (m, r) => (!m || r.statDate > m ? r.statDate : m),
      null,
    );
    const dailyStale =
      !!latestDaily && latestDaily.getTime() < end.getTime() - 2 * 86400000;
    const preferNotes =
      !!query.brandId && (curRows.length === 0 || dailyStale);

    const curMap = new Map<string, Agg>();
    const prevMap = new Map<string, Agg>();

    // 笔记累计回退：无日统计或日统计断供时用 KoxNote 累计口径聚合
    let metricSource: 'daily' | 'notes_cumulative' = 'daily';
    let fallbackAccounts: {
      id: number;
      nickname: string;
      regionName: string | null;
      saleArea: string | null;
      areaName: string | null;
      storeName: string | null;
      accountTag: string | null;
      authorId: string;
      accountType: string;
    }[] = [];
    let usedNotes = false;
    if (preferNotes) {
      const brandIdNum = Number(query.brandId);
      // 笔记回退同样遵循查询日期窗口（东八区解析，与 noteFilters 同口径），
      // 否则筛选近7天/近30天/自定义区间时数据恒为累计值、毫无变化
      const noteWindow = {
        brandId: brandIdNum,
        publishTime: {
          gte:
            query.start && /^\d{4}-\d{2}-\d{2}$/.test(query.start)
              ? new Date(`${query.start}T00:00:00.000+08:00`)
              : start,
          lte:
            query.end && /^\d{4}-\d{2}-\d{2}$/.test(query.end)
              ? new Date(`${query.end}T23:59:59.999+08:00`)
              : end,
        },
      };
      const noteCount = await this.prisma.koxNote.count({ where: noteWindow });
      if (noteCount > 0) {
        usedNotes = true;
        metricSource = 'notes_cumulative';
        // 账号基线带 accountWhere（accountType/platform 筛选在此路径同样生效，2026-10-16 修复）
        const accounts = await this.prisma.kosAccount.findMany({
          where: { brandId: brandIdNum, ...accountWhere },
          select: {
            id: true,
            nickname: true,
            regionName: true,
            saleArea: true,
            areaName: true,
            storeName: true,
            accountTag: true,
            authorId: true,
            accountType: true,
          },
        });
        fallbackAccounts = accounts;
        const acctByNickname = new Map(accounts.map((a) => [a.nickname, a]));
        const notes = await this.prisma.koxNote.findMany({
          where: noteWindow,
          select: {
            accountId: true,
            authorName: true,
            exposure: true,
            views: true,
            likes: true,
            collects: true,
            comments: true,
            shares: true,
            followCount: true,
            pmLeads: true,
          },
        });
        const acctById = new Map(accounts.map((a) => [a.id, a]));
        for (const n of notes) {
          const acct =
            (n.accountId != null ? acctById.get(n.accountId) : undefined) ??
            (n.authorName ? acctByNickname.get(n.authorName) : undefined);
          if (!acct) continue;
          const key = dimOf(acct);
          const g = curMap.get(key) ?? newAgg(key);
          g.accountIds.add(acct.id);
          if (acct.storeName) g.storeNames.add(acct.storeName);
          g.item_cnt += 1;
          g.exposure_sum += n.exposure;
          g.view_sum += n.views;
          g.interaction_sum += n.likes + n.collects + n.comments + n.shares;
          g.digg_sum += n.likes;
          g.follow_sum += n.followCount;
          g.pm_leads += n.pmLeads;
          curMap.set(key, g);
        }
      }
    }
    if (!usedNotes) {
      // 日统计口径（含旧占位、真实日同步两种来源）；笔记回退失败时也照旧展示日统计
      for (const r of curRows) addRow(curMap, r.account, r);
      for (const r of prevRows) addRow(prevMap, r.account, r);
    }

    // Morgandada(5)：私信三数叠加（星火员工矩阵按账号 → 维度聚合）+ 投流花费按账号 UID 真实归属（rtbIncomeAmt）
    if (Number(query.brandId) === 5) {
      const staffRows = await this.prisma.sparkStaffUserDaily.findMany({
        where: { brandId: 5, statDate: { gte: start, lte: end } },
        select: {
          userId: true,
          staffName: true,
          nickname: true,
          messageOpenCnt: true,
          messageDrivingOpenCnt: true,
          msgLeadsNum: true,
          rtbIncomeAmt: true,
        },
      });
      const mddAccounts = await this.prisma.kosAccount.findMany({
        where: { brandId: 5 },
        select: {
          id: true,
          nickname: true,
          operatorName: true,
          storeName: true,
          regionName: true,
          saleArea: true,
          areaName: true,
          accountTag: true,
          authorUrl: true,
        },
      });
      // uid（小红书 userid）→ 账号：客户底表 UID↔门店对应关系的库内映射
      const mddUidToAcc = new Map<string, (typeof mddAccounts)[number]>();
      for (const a of mddAccounts) {
        const uid = (a.authorUrl ?? '').match(/\/profile\/([0-9a-zA-Z]+)$/)?.[1];
        if (uid) mddUidToAcc.set(uid, a);
      }
      const mddNickToAcc = new Map(mddAccounts.map((a) => [a.nickname, a]));
      const mddOpToAcc = new Map(
        mddAccounts.filter((a) => a.operatorName).map((a) => [a.operatorName as string, a]),
      );
      for (const r of staffRows) {
        const acct =
          mddUidToAcc.get(r.userId) ??
          (r.nickname ? mddNickToAcc.get(r.nickname) : undefined) ??
          (r.staffName ? mddNickToAcc.get(r.staffName) : undefined) ??
          (r.staffName ? mddOpToAcc.get(r.staffName) : undefined);
        if (!acct) continue;
        const key = dimOf(acct);
        const g = curMap.get(key) ?? newAgg(key);
        g.accountIds.add(acct.id);
        if (acct.storeName) g.storeNames.add(acct.storeName);
        g.pm_inquiries += r.messageOpenCnt;
        g.pm_openings += r.messageDrivingOpenCnt;
        g.pm_leads += r.msgLeadsNum;
        g.fee_alloc += Number(r.rtbIncomeAmt ?? 0);
        curMap.set(key, g);
      }
    }

    const accountInfo = new Map<
      string,
      {
        author_id: string;
        account_type: string;
        store_name: string | null;
        region_name: string | null;
        sale_area: string | null;
      }
    >();
    if (dimension === 'account') {
      for (const r of curRows) {
        accountInfo.set(r.account.nickname, {
          author_id: r.account.authorId,
          account_type: r.account.accountType,
          store_name: r.account.storeName,
          region_name: r.account.regionName,
          sale_area: r.account.saleArea,
        });
      }
      for (const a of fallbackAccounts) {
        if (!accountInfo.has(a.nickname)) {
          accountInfo.set(a.nickname, {
            author_id: a.authorId,
            account_type: a.accountType,
            store_name: a.storeName,
            region_name: a.regionName,
            sale_area: a.saleArea,
          });
        }
      }
    }

    const growth = (cur: number, prev: number): number | null => {
      if (!prev) return null;
      return Math.round(((cur - prev) / prev) * 1000) / 10;
    };

    const groups = [...curMap.values()]
      .map((g) => {
        const prev = prevMap.get(g.name);
        const base = {
          name: g.name,
          account_num: g.accountIds.size,
          store_num: g.storeNames.size,
          item_cnt: g.item_cnt,
          exposure_sum: g.exposure_sum,
          view_sum: g.view_sum,
          interaction_sum: g.interaction_sum,
          digg_sum: g.digg_sum,
          follow_sum: g.follow_sum,
          pm_leads: g.pm_leads,
          pm_inquiries: g.pm_inquiries,
          pm_openings: g.pm_openings,
          fee_alloc: g.fee_alloc,
          growth: growth(g[metric], prev ? prev[metric] : 0),
          ...(dimension === 'account' ? accountInfo.get(g.name) ?? {} : {}),
        };
        return base;
      })
      .sort((a, b) => (b[metric] as number) - (a[metric] as number));

    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.page_size ?? 20) || 20));

    const summary = groups.reduce(
      (acc, g) => ({
        account_num: acc.account_num + g.account_num,
        item_cnt: acc.item_cnt + g.item_cnt,
        exposure_sum: acc.exposure_sum + g.exposure_sum,
        view_sum: acc.view_sum + g.view_sum,
        interaction_sum: acc.interaction_sum + g.interaction_sum,
        pm_leads: acc.pm_leads + g.pm_leads,
      }),
      {
        account_num: 0,
        item_cnt: 0,
        exposure_sum: 0,
        view_sum: 0,
        interaction_sum: 0,
        pm_leads: 0,
      },
    );
    // 笔记累计口径下 curRows 为旧日统计行，参与账号数须取自聚合结果
    const accountTotal = usedNotes
      ? new Set(
          [...curMap.values()].flatMap((g) => [...g.accountIds]),
        ).size
      : new Set(curRows.map((r) => r.account.id)).size;

    return {
      dimension,
      metric,
      metric_source: metricSource,
      start: dayKey08(start),
      end: dayKey08(end),
      summary: { ...summary, account_num: accountTotal, group_num: groups.length },
      list: groups
        .slice((page - 1) * pageSize, page * pageSize)
        .map((g, i) => ({ rank: (page - 1) * pageSize + i + 1, ...g })),
      total: groups.length,
      page,
      page_size: pageSize,
    };
  }

  private async noteFilters(query: {
    brandId?: string;
    start?: string;
    end?: string;
    noteType?: string;
    category?: string;
    modelTag?: string;
    keyword?: string;
    author?: string;
    isRtbAdver?: string;
    accountTag?: string;
    regionName?: string;
  }): Promise<{
    where: Prisma.KoxNoteWhereInput;
    base: Prisma.KoxNoteWhereInput;
    start: Date;
    end: Date;
  }> {
    // 日期字符串按东八区解析，避免服务器时区差异导致统计窗口漂移
    const end = query.end
      ? /^\d{4}-\d{2}-\d{2}$/.test(query.end)
        ? new Date(`${query.end}T23:59:59.999+08:00`)
        : new Date(query.end)
      : new Date();
    if (!query.end) end.setHours(23, 59, 59, 999);
    const start = query.start
      ? /^\d{4}-\d{2}-\d{2}$/.test(query.start)
        ? new Date(`${query.start}T00:00:00.000+08:00`)
        : new Date(query.start)
      : new Date(end.getTime() - 29 * 86400000);
    if (!query.start) start.setHours(0, 0, 0, 0);

    const base: Prisma.KoxNoteWhereInput = {
      publishTime: { gte: start, lte: end },
      ...(query.brandId ? { brandId: Number(query.brandId) } : {}),
    };
    // Morgandada(5)：仅基线账号的内容（历史同步混入过其他组织的笔记，查询层隐藏）
    if (Number(query.brandId) === 5) {
      const scope = await this.mddAuthorScope();
      base.OR = [{ accountId: { in: scope.ids } }, { authorName: { in: scope.nicknames } }];
    }
    // 格力(8)：仅监控账号的内容——MCC 组织为全国经销商大组织，笔记分析视图含全行业
    // 数千作者（2026-11-20 实测 5,845 篇/3,031 作者，监控账号仅 660 篇），查询层隐藏非监控范围
    if (Number(query.brandId) === 8) {
      const scope = await this.greeAuthorScope();
      base.OR = [{ accountId: { in: scope.ids } }, { authorName: { in: scope.nicknames } }];
    }
    // 特斯拉(6)：仅监控清单(380 enabled KOS)的内容——聚光 MCC 组织视图含门店号/销售个人号/
    // 外部 KOC 数千作者（2026-12-23 客户拍板只看 KOS），查询层隐藏非监控范围；解除监控(disabled)不展示
    if (Number(query.brandId) === 6) {
      const scope = await this.teslaAuthorScope();
      base.OR = [{ accountId: { in: scope.ids } }, { authorName: { in: scope.nicknames } }];
    }
    // 东风(7)/荣威(2)/大众(4)：仅底表账号的内容——syncNotes 全来源，聚光笔记报表会混入
    // 组织内非底表作者（2026-11-23 东风实测混入 4 篇个人提车笔记：沐予崽/喵苗淼妙等），
    // 与 MDD/格力同口径，查询层隐藏（不删库）
    if ([2, 4, 7].includes(Number(query.brandId))) {
      const scope = await this.baselineAuthorScope(Number(query.brandId));
      base.OR = [{ accountId: { in: scope.ids } }, { authorName: { in: scope.nicknames } }];
    }
    const where: Prisma.KoxNoteWhereInput = { ...base };
    if (query.noteType) where.noteType = query.noteType;
    // Morgandada：分类为动态打标（不入库），筛选在内存进行
    if (query.category && Number(query.brandId) !== 5) where.category = query.category;
    if (query.modelTag) where.modelTag = query.modelTag;
    if (query.isRtbAdver === 'true' || query.isRtbAdver === 'false') {
      where.isRtbAdver = query.isRtbAdver === 'true';
    }
    if (query.keyword)
      where.title = { contains: query.keyword, mode: 'insensitive' };
    // 作者搜索 / 账号标签 / 品牌作者范围（base.OR）统一 AND 合并——作者搜索若直接覆盖
    // where.OR 会绕过 b5/b8/b2/b4/b7 的基线范围过滤（2026-11-23 堵口）
    const andConds: Prisma.KoxNoteWhereInput[] = [];
    if (query.author)
      andConds.push({
        OR: [
          { authorName: { contains: query.author, mode: 'insensitive' } },
          { account: { nickname: { contains: query.author, mode: 'insensitive' } } },
        ],
      });
    if (query.accountTag || query.regionName) {
      const scoped = { ...(query.accountTag ? { accountTag: { in: query.accountTag.split(',').map((t) => t.trim()).filter(Boolean) } } : {}), ...(query.regionName ? { regionName: query.regionName } : {}) };
      const accs = await this.prisma.kosAccount.findMany({
        where: scoped,
        select: { id: true, nickname: true },
      });
      andConds.push({
        OR: [
          { account: { id: { in: accs.map((a) => a.id) } } },
          { authorName: { in: accs.map((a) => a.nickname) } },
        ],
      });
    }
    if (where.OR) andConds.push({ OR: where.OR as Prisma.KoxNoteWhereInput[] });
    if (andConds.length) {
      const prevAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
      where.AND = [...prevAnd, ...andConds];
      delete where.OR;
    }
    return { where, base, start, end };
  }

  /** 内容表现分析 · 词云（title=笔记标题话题 / comments=用户评论意图）；
   *  分词用 Node 原生 Intl.Segmenter（零依赖），过滤：单字/纯数字/标点符号emoji/停用词；车型词原子化保留 */
  async notesWordcloud(query: {
    brandId?: string;
    start?: string;
    end?: string;
    category?: string;
    modelTag?: string;
    author?: string;
    keyword?: string;
    source?: string;
  }) {
    const source = query.source === 'comments' ? 'comments' : 'title';
    const brandId = query.brandId ? Number(query.brandId) : 6;
    const { where, start, end } = await this.noteFilters(query);
    const seg = new (Intl as any).Segmenter('zh-CN', { granularity: 'word' });

    const agg = new Map<string, { count: number; engagement: number }>();
    const MODEL_RE = /(cybertruck|model\s?(?:3p|yl|yp|3|y|s|x))/gi;
    const addToken = (raw: string, engagement: number) => {
      let w = raw.trim().toLowerCase().replace(/\s+/g, ' ');
      if (!w || w.length < 2) return; // 单字/单字母
      if (/^[\d\s.]+$/.test(w)) return; // 纯数字
      if (/^[\p{P}\p{S}\p{Zs}\p{C}]+$/u.test(w)) return; // 标点/符号/emoji
      if (/^model\s?[a-z0-9]*$/.test(w)) w = w.replace(/\s+/g, ''); // 车型词归一（model 3/model3 → model3）
      if (NOTES_WC_STOPWORDS.has(w)) return;
      const cur = agg.get(w) || { count: 0, engagement: 0 };
      cur.count += 1;
      cur.engagement += engagement;
      agg.set(w, cur);
    };
    const addText = (text: string, engagement: number) => {
      if (!text) return;
      const clean = text.replace(/\[[^\]]{1,8}\]/g, ' '); // 去掉 [偷笑] 等表情名
      const models = clean.match(MODEL_RE) || [];
      for (const m of models) addToken(m, engagement);
      for (const s of seg.segment(clean.replace(MODEL_RE, ' '))) {
        if (!(s as any).isWordLike) continue;
        addToken(s.segment, engagement);
      }
    };

    let totalTexts = 0;
    if (source === 'comments') {
      // 评论词云：来鼓评论（当前仅 brand6 有评论接入）；页面笔记级筛选（车型/作者等）不影响评论维度
      const rows = await this.prisma.laiguComment.findMany({
        where: { brandId, createdAt: { gte: start, lte: end } },
        select: { content: true },
      });
      totalTexts = rows.length;
      for (const r of rows) addText(r.content || '', 1);
    } else {
      const rows = await this.prisma.koxNote.findMany({
        where,
        select: { title: true, likes: true, collects: true, comments: true, shares: true },
      });
      totalTexts = rows.length;
      for (const n of rows) addText(n.title || '', n.likes + n.collects + n.comments + n.shares);
    }

    const words = [...agg.entries()]
      .map(([word, v]) => ({ word, count: v.count, engagement: v.engagement }))
      .sort((a, b) => b.count - a.count || b.engagement - a.engagement)
      .slice(0, 120);
    return { source, start, end, total_texts: totalTexts, words };
  }

  /** 笔记级内容指标（brand6 笔记排行/内容表现/热门内容口径）：
   *  曝光=ΣimpNum、阅读=ΣreadFeedNum ← 聚光「商业内容管理」逐笔记（A，全量笔记覆盖）；
   *  私信三数已改由获客工具统计 G 按作者账号归属（见 clueToolByAccount），不再取聚光笔记报表 */
  private async juguangNoteMap(brandId: number) {
    const empty = new Map<string, { imp: number; click: number; inter: number }>();
    if (brandId !== 6) return empty;
    const contentRows = await this.prisma.koxContentNoteDaily.groupBy({
      by: ['noteId'],
      where: { brandId: 6 },
      _sum: { impNum: true, readFeedNum: true, engageCnt: true },
    });
    const map = new Map<string, { imp: number; click: number; inter: number }>();
    for (const r of contentRows) {
      map.set(r.noteId, {
        imp: Number(r._sum.impNum ?? 0),
        click: Number(r._sum.readFeedNum ?? 0),
        inter: Number(r._sum.engageCnt ?? 0),
      });
    }
    return map;
  }

  /** G 账号级私信三数（brand6）：窗口 × 基线账号（belongUserId=authorId 归属，与账号表现分析同口径）。
   *  供笔记排行汇总卡（全量合计）与列表行（按作者账号归属）使用——与是否投流无关（2026-10 客户确认） */
  private async clueToolByAccount(start: Date, end: Date) {
    const byAcc = new Map<number, { enter: number; open: number; leads: number }>();
    const byNick = new Map<string, { enter: number; open: number; leads: number }>();
    const totals = { enter: 0, open: 0, leads: 0 };
    const toolRows = await this.prisma.proClueToolStatDaily.findMany({
      where: { brandId: 6, day: { gte: start, lte: end }, belongUserId: { not: '' } },
      select: {
        belongUserId: true, consultUserCnt: true, msgChatUserCnt: true, msgLeadsUserCnt: true,
        serviceCardLeadsUserCnt: true, qwAddLeadsUserCnt: true, bookCompLeadsUserCnt: true,
        landingPageLeadsUserCnt: true, wechatLeadsUserCnt: true, appCardLeadsUserCnt: true,
        otherLeadsUserCnt: true,
      },
    });
    if (!toolRows.length) return { byAcc, byNick, totals };
    const kos = await this.prisma.kosAccount.findMany({
      where: { brandId: 6, status: 'enabled' },
      select: { id: true, authorId: true, nickname: true },
    });
    const accByUid = new Map(kos.filter((k) => k.authorId).map((k) => [k.authorId as string, k]));
    for (const r of toolRows) {
      const acc = accByUid.get(r.belongUserId);
      if (!acc) continue;
      const cur = byAcc.get(acc.id) ?? { enter: 0, open: 0, leads: 0 };
      cur.enter += r.consultUserCnt;
      cur.open += r.msgChatUserCnt;
      cur.leads +=
        r.msgLeadsUserCnt + r.serviceCardLeadsUserCnt +
        r.bookCompLeadsUserCnt + r.wechatLeadsUserCnt;
      byAcc.set(acc.id, cur);
    }
    for (const k of kos) {
      const v = byAcc.get(k.id);
      if (v && k.nickname) byNick.set(k.nickname, v);
    }
    for (const v of byAcc.values()) {
      totals.enter += v.enter;
      totals.open += v.open;
      totals.leads += v.leads;
    }
    return { byAcc, byNick, totals };
  }

  async notes(query: {
    brandId?: string;
    start?: string;
    end?: string;
    noteType?: string;
    category?: string;
    modelTag?: string;
    keyword?: string;
    author?: string;
    isRtbAdver?: string;
    accountTag?: string;
    regionName?: string;
    metric?: string;
    order?: string;
    page?: string;
    page_size?: string;
  }) {
    const { where, base, start: nfStart, end: nfEnd } = await this.noteFilters(query);
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(500, Math.max(1, Number(query.page_size ?? 20) || 20));
    const brandId = query.brandId ? Number(query.brandId) : undefined;

    const METRICS: Record<string, Prisma.KoxNoteOrderByWithRelationInput> = {
      views: { views: 'desc' },
      likes: { likes: 'desc' },
      comments: { comments: 'desc' },
      shares: { shares: 'desc' },
      collects: { collects: 'desc' },
      exposure: { exposure: 'desc' },
      formLeads: { formLeads: 'desc' },
      pmLeads: { pmLeads: 'desc' },
      publishTime: { publishTime: 'desc' },
    };
    // order=asc 时按所选指标升序（列头升序排列用，2026-10-27）
    const dir = query.order === 'asc' ? 'asc' : 'desc';
    const metricKey = query.metric ?? '';
    const orderBy = METRICS[metricKey] ? { [metricKey]: dir } : METRICS.views;

    const accountInclude = {
      account: {
        select: { nickname: true, accountType: true, storeName: true, authorId: true },
      },
    };
    // brand6：剔除官号（特斯拉）笔记 + 已删笔记（walk 断流标死，2026-12-23）
    if (brandId === 6) {
      where.authorName = { not: '特斯拉' };
      where.isDead = false;
    }
    // brand6：曝光/阅读以商业内容管理逐笔记加总为准（A）；
    // 私信三数 = 获客工具统计 G 按作者账号归属（与投流无关，2026-10 客户确认）
    const gNote = brandId === 6 ? await this.clueToolByAccount(nfStart, nfEnd) : null;
    const jug = await this.juguangNoteMap(brandId ?? 0);
    let rows;
    let total;
    if (jug.size) {
      const all = await this.prisma.koxNote.findMany({ where, include: accountInclude });
      total = all.length;
      const field = (query.metric ?? 'views') as string;
      const eff = (n: (typeof all)[number]) => {
        const jv = jug.get(n.noteId);
        let pm = { enter: 0, open: 0, leads: 0 };
        if (gNote) {
          pm =
            (n.accountId != null ? gNote.byAcc.get(n.accountId) : undefined) ??
            ((n.account?.nickname ?? n.authorName) ? gNote.byNick.get((n.account?.nickname ?? n.authorName) as string) : undefined) ??
            { enter: 0, open: 0, leads: 0 };
        }
        const base2 = jv
          ? { ...n, exposure: jv.imp, views: jv.click }
          : n;
        return { ...base2, pmInquiries: pm.enter, pmOpenings: pm.open, pmLeads: pm.leads };
      };
      rows = all
        .map(eff)
        .sort((a, b) => {
          if (field === 'publishTime') {
            return (b.publishTime?.getTime() ?? 0) - (a.publishTime?.getTime() ?? 0);
          }
          const k = (field === 'exposure' ? 'exposure' : field === 'pmLeads' ? 'pmLeads' : field) as keyof (typeof all)[number];
          return Number(b[k] ?? 0) - Number(a[k] ?? 0);
        })
        .slice((page - 1) * pageSize, page * pageSize);
    } else {
      const r = await Promise.all([
        this.prisma.koxNote.count({ where }),
        this.prisma.koxNote.findMany({
          where,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: accountInclude,
        }),
      ]);
      total = r[0];
      rows = r[1];
    }
    const categoryFacets = await this.prisma.koxNote.groupBy({ by: ['category'], where: base });
    const modelFacets = await this.prisma.koxNote.groupBy({ by: ['modelTag'], where: base });

    return {
      list: rows.map((n) => ({
        id: n.id,
        note_id: n.noteId,
        note_type: n.noteType,
        title: n.title,
        content: n.content,
        cover_url: n.coverUrl,
        note_url: n.noteUrl,        publish_time: n.publishTime,
        author_name: n.account?.nickname ?? n.authorName ?? '-',
        author_uid: n.account?.authorId ?? null,
        account_type: n.account?.accountType ?? n.accountType ?? 'KOS',
        store_name: n.account?.storeName ?? null,
        is_rtb_adver: n.isRtbAdver === true,
        category: brandId === 5 ? mddCategoryOf(n.title) : n.category,
        model_tag: n.modelTag,
        exposure: n.exposure,
        views: n.views,
        likes: n.likes,
        collects: n.collects,
        comments: n.comments,
        shares: n.shares,
        follow_count: n.followCount,
        pm_inquiries: n.pmInquiries,
        pm_openings: n.pmOpenings,
        pm_leads: n.pmLeads,
        form_leads: n.formLeads,
      })),
      total,
      page,
      page_size: pageSize,
      category_facets:
        brandId === 5
          ? MDD_CATEGORY_LIST
          : categoryFacets
              .map((g) => g.category)
              .filter((c): c is string => !!c),
      model_facets: modelFacets
        .map((g) => g.modelTag)
        .filter((m): m is string => !!m),
    };
  }

  async notesSummary(query: {
    brandId?: string;
    start?: string;
    end?: string;
    noteType?: string;
    category?: string;
    modelTag?: string;
    keyword?: string;
    author?: string;
    accountTag?: string;
    regionName?: string;
  }) {
    const { where, start, end } = await this.noteFilters(query);
    const brandId6 = (query.brandId ? Number(query.brandId) : 0) === 6;
    // Morgandada(5)：互动量=四项（赞+藏+评+享）+涨粉，与星火笔记分析·互动量、运营总览·总互动量一致（2026-10-22 客户拍板）
    const brandId5 = (query.brandId ? Number(query.brandId) : 0) === 5;
    const rowsQ = await this.prisma.koxNote.findMany({
      where,
      select: {
        noteId: true,
        title: true,
        likes: true,
        comments: true,
        collects: true,
        shares: true,
        formLeads: true,
        followCount: true,
        views: true,
        exposure: true,
        pmInquiries: true,
        pmOpenings: true,
        pmLeads: true,
        category: true,
        modelTag: true,
        keyword: true,
        accountId: true,
        authorName: true,
      },
    });
    // brand6：曝光/阅读以商业内容管理逐笔记加总为准（A）；
    // 私信三数 = 获客工具统计 G 按作者账号归属（2026-10 客户确认：笔记排行私信与投流无关，统一 G 口径）
    const jug = await this.juguangNoteMap(query.brandId ? Number(query.brandId) : 0);
    const g = brandId6 ? await this.clueToolByAccount(start, end) : null;
    const gOf = (n: { accountId: number | null; authorName: string | null }) =>
      (n.accountId != null ? g?.byAcc.get(n.accountId) : undefined) ??
      (n.authorName ? g?.byNick.get(n.authorName) : undefined) ??
      { enter: 0, open: 0, leads: 0 };
    const rows = brandId6
      ? rowsQ.map((n) => {
          const jv = jug.get(n.noteId);
          const g2 = gOf(n);
          return {
            ...n,
            exposure: jv ? jv.imp : n.exposure,
            views: jv ? jv.click : n.views,
            pmInquiries: g2.enter,
            pmOpenings: g2.open,
            pmLeads: g2.leads,
          };
        })
      : rowsQ;

    const totals = rows.reduce(
      (acc, n) => ({
        note_cnt: acc.note_cnt + 1,
        interaction_sum:
          acc.interaction_sum +
          n.likes +
          n.comments +
          (brandId5 ? n.collects + n.shares + n.followCount : 0),
        follow_sum: acc.follow_sum + n.followCount,
        view_sum: acc.view_sum + n.views,
        exposure_sum: acc.exposure_sum + n.exposure,
        pm_inquiries_sum: acc.pm_inquiries_sum + n.pmInquiries,
        pm_openings_sum: acc.pm_openings_sum + n.pmOpenings,
        pm_leads_sum: acc.pm_leads_sum + n.pmLeads,
      }),
      {
        note_cnt: 0,
        interaction_sum: 0,
        follow_sum: 0,
        view_sum: 0,
        exposure_sum: 0,
        pm_inquiries_sum: 0,
        pm_openings_sum: 0,
        pm_leads_sum: 0,
      },
    );
    // 汇总卡私信三数 = 筛选结果中去重作者的 G 值加总（随筛选缩小；无筛选 = 全部基线账号）
    if (g) {
      const authorKeys = new Set(
        rows.map((n) => (n.accountId != null ? `a:${n.accountId}` : `n:${n.authorName ?? ''}`)),
      );
      let enter = 0;
      let open = 0;
      let leads = 0;
      for (const key of authorKeys) {
        const v = key.startsWith('a:') ? g.byAcc.get(Number(key.slice(2))) : g.byNick.get(key.slice(2));
        if (v) {
          enter += v.enter;
          open += v.open;
          leads += v.leads;
        }
      }
      totals.pm_inquiries_sum = enter;
      totals.pm_openings_sum = open;
      totals.pm_leads_sum = leads;
    }
    // Morgandada(5)：私信三数口径 = MCC 笔记分析「笔记明细分析」（员工笔记）私信咨询/开口/留资数，
    // 全量快照累计，不随日期筛选联动（2026-10-20 客户确认统一口径）
    let pmScopeNote: string | null = null;
    // Morgandada：广告线索=线索分析「新增线索」按查询窗口合计（顶层字段，2026-10-23 三数合一）
    let clueTotalSum: number | null = null;
    if ((query.brandId ? Number(query.brandId) : 0) === 5) {
      const pmAgg = await this.prisma.koxNote.aggregate({
        where: { brandId: 5 },
        _sum: { pmInquiries: true, pmOpenings: true, pmLeads: true },
      });
      totals.pm_inquiries_sum = pmAgg._sum.pmInquiries ?? 0;
      totals.pm_openings_sum = pmAgg._sum.pmOpenings ?? 0;
      totals.pm_leads_sum = pmAgg._sum.pmLeads ?? 0;
      const clueAgg = await this.prisma.clueAnalysisDaily.aggregate({
        where: { brandId: 5, day: { gte: start, lte: end } },
        _sum: { clueCnt: true },
      });
      clueTotalSum = clueAgg._sum.clueCnt ?? 0;
      pmScopeNote = '来源=MCC 笔记分析·私信咨询/开口/留资数（员工笔记，全量累计口径），不随日期筛选联动；私信线索=线索分析·新增线索按查询窗口合计';
    }

    const byCategory = new Map<string, { inter: number; leads: number }>();
    const byModel = new Map<string, number>();
    const kwFreq = new Map<string, number>();
    for (const n of rows) {
      const cat = (query.brandId ? Number(query.brandId) : 0) === 5 ? mddCategoryOf(n.title) : (n.category ?? '未分类');
      const cur = byCategory.get(cat) ?? { inter: 0, leads: 0 };
      cur.inter += n.likes + n.comments;
      cur.leads += n.formLeads;
      byCategory.set(cat, cur);

      const model = n.modelTag ?? '未提及';
      byModel.set(model, (byModel.get(model) ?? 0) + 1);

      const kw = n.keyword ?? n.modelTag ?? n.category;
      if (kw) kwFreq.set(kw, (kwFreq.get(kw) ?? 0) + 1);
    }

    return {
      totals,
      clue_total_sum: clueTotalSum,
      pm_scope_note: pmScopeNote,
      type_efficiency: [...byCategory.entries()].map(([category, v]) => ({
        category,
        inter: v.inter,
        leads: v.leads,
      })),
      model_distribution: [...byModel.entries()]
        .map(([model, cnt]) => ({ model, cnt }))
        .sort((a, b) => b.cnt - a.cnt),
      keywords:
        kwFreq.size > 0
          ? [...kwFreq.entries()]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 42)
              .map(([text, count]) => ({ text, count }))
          : extractKeywords(rows.map((r) => r.title), 42),
    };
  }

  /** ─── Morgandada(5) 基线账号集合（笔记归属过滤用，缓存 5 分钟） ─── */
  /** ─── Morgandada(5) MCC 笔记分析「汇总分析」卡片实时客户端（纯 fetch）。
   *  员工笔记 + 笔记发布日期窗口，与平台页面完全一致；10min 缓存，失败返回 null。 ─── */
  private mccNoteCardCache = new Map<string, { at: number; data: Record<string, number> }>();
  private async mccNoteCardLive(brandId: number, start: string, end: string): Promise<Record<string, number> | null> {
    const key = `${brandId}|${start}|${end}`;
    const hit = this.mccNoteCardCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const cfg = await this.prisma.sparkOrgConfig.findUnique({ where: { brandId }, select: { cookie: true } });
        if (!cfg?.cookie) return null;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        type CardResp = { code?: number; data?: { cardListVo?: { cardVos?: { targetVos?: { targetCode: string; targetValue?: string }[] }[] } } };
        let j: CardResp | null = null;
        try {
          const res = await fetch('https://mcc.xiaohongshu.com/api/vision/mcc_dashboard/target_card', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: cfg.cookie,
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Origin: 'https://mcc.xiaohongshu.com',
              Referer: 'https://mcc.xiaohongshu.com/micro/note-data',
            },
            body: JSON.stringify({
              chartAlias: 'mcc_assets_creativityContent_noteAnalysisView-statisticCard',
              frontFilterList: [
                { filterField: 'time_dim', filterFieldName: '时间维度', filterType: 20, selectFilter: { selectType: 10, selectShowType: 0, valueSource: 0, selectLabels: [{ selected: 1, labelValue: 'all_key', labelName: '合计' }] } },
                { filterField: 'note_publish_date', filterFieldName: '笔记发布日期', filterType: 10, timeFilter: { pattern: 10, timeShowType: 11, disableRange: 1, limitMax: 366, quickDates: [6, 16, 21, 36, 41, 46, 51], values: [start, end] } },
                { filterField: 'content_type', filterFieldName: '笔记来源', filterType: 20, selectFilter: { selectType: 20, selectShowType: 0, valueSource: 1, selectLabels: [{ selected: 1, labelValue: '员工笔记', labelName: '员工笔记' }] } },
              ],
            }),
            signal: ctrl.signal,
          });
          j = (await res.json().catch(() => null)) as CardResp | null;
        } finally {
          clearTimeout(timer);
        }
        if (j?.code !== 0) continue;
        const card = j?.data?.cardListVo?.cardVos?.[0];
        const vos = card?.targetVos ?? [];
        if (!vos.length) continue;
        const data: Record<string, number> = {};
        for (const v of vos) {
          const n = Number(v.targetValue);
          if (Number.isFinite(n)) data[v.targetCode] = n;
        }
        this.mccNoteCardCache.set(key, { at: Date.now(), data });
        return data;
      } catch {
        /* retry */
      }
    }
    return null;
  }

  /** ─── Morgandada(5) 专业号线索「区间直查」实时客户端（2026-10-20 探针验证纯 fetch 可用）。
   *  与平台「用户列表」页同接口：进线/开口/留资 = 各事件类型的区间客户总数（与平台页面一致），
   *  卡片 11/12 = 进线的广告/自然流量拆分。结果内存缓存 10 分钟；任何失败返回 null（调用方回退日表聚合）。 ─── */
  private proClueLiveCache = new Map<string, { at: number; data: { enter: number | null; open: number | null; leads: number | null; ad: number | null; organic: number | null; stageEnter: number | null; stageOpen: number | null; stageLeads: number | null } }>();
  private async proClueLive(brandId: number, start: string, end: string): Promise<{ enter: number | null; open: number | null; leads: number | null; ad: number | null; organic: number | null; stageEnter: number | null; stageOpen: number | null; stageLeads: number | null } | null> {
    const key = `${brandId}|${start}|${end}`;
    const hit = this.proClueLiveCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
    // 首次冷调用偶发超时（ statistic 慢），失败重试一次
    for (let attempt = 0; attempt < 2; attempt++) {
      const data = await this.proClueLiveOnce(brandId, start, end, key);
      if (data) return data;
    }
    return null;
  }

  private async proClueLiveOnce(
    brandId: number,
    start: string,
    end: string,
    key: string,
  ): Promise<{ enter: number | null; open: number | null; leads: number | null; ad: number | null; organic: number | null; stageEnter: number | null; stageOpen: number | null; stageLeads: number | null } | null> {
    try {
      const cfg = await this.prisma.proOrgConfig.findUnique({ where: { brandId }, select: { storageState: true } });
      if (!cfg?.storageState) return null;
      const cookies = (JSON.parse(cfg.storageState).cookies as { name: string; value: string; domain: string }[])
        .filter((c) => /xiaohongshu\.com$/.test(c.domain))
        .map((c) => `${c.name}=${c.value}`)
        .join('; ');
      const post = async (p: string, body: Record<string, unknown>) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const res = await fetch('https://pro.xiaohongshu.com/ads/api/clue/' + p, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: cookies,
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Origin: 'https://pro.xiaohongshu.com',
              Referer: 'https://pro.xiaohongshu.com/enterprise/data/new-clue-management',
            },
            body: JSON.stringify(body),
            signal: ctrl.signal,
          });
          const j = (await res.json().catch(() => null)) as { code?: number; data?: Record<string, unknown> } | null;
          return j?.code === 0 ? j.data : null;
        } finally {
          clearTimeout(timer);
        }
      };
      const R = { startTime: start, endTime: end };
      const total = async (ev: number[]): Promise<number | null> => {
        const j = (await post('user/list', { ...R, clueEventTypeList: ev, pageNum: 1, pageSize: 1 })) as { cluePageInfo?: { total?: number } } | null;
        return j?.cluePageInfo?.total ?? null;
      };
      const [enter, open, leads] = await Promise.all([total([1]), total([2]), total([3])]);
      const st = (await post('user/statistic', { startTime: start, endTime: end, sysTagIds: ['2', '3', '4', '11', '12'], userTagIds: [] })) as { tagStatList?: { tagId: number; count?: number }[] } | null;
      const tags = new Map((st?.tagStatList ?? []).map((t) => [t.tagId, t.count ?? 0]));
      const data = {
        enter, open, leads,
        ad: tags.has(11) ? tags.get(11)! : null,
        organic: tags.has(12) ? tags.get(12)! : null,
        // 阶段卡片（按客户去重，与线索管理首页「数据概览」一致）：进线未开口/开口未留资/留资完成
        stageEnter: tags.has(2) ? tags.get(2)! : null,
        stageOpen: tags.has(3) ? tags.get(3)! : null,
        stageLeads: tags.has(4) ? tags.get(4)! : null,
      };
      this.proClueLiveCache.set(key, { at: Date.now(), data });
      return data;
    } catch {
      return null;
    }
  }

  private mddScopeCache: { ids: number[]; nicknames: string[]; at: number } | null = null;  private async mddAuthorScope(): Promise<{ ids: number[]; nicknames: string[] }> {
    if (this.mddScopeCache && Date.now() - this.mddScopeCache.at < 5 * 60_000) {
      return this.mddScopeCache;
    }
    const accs = await this.prisma.kosAccount.findMany({
      where: { brandId: 5 },
      select: { id: true, nickname: true },
    });
    const scope = {
      ids: accs.map((a) => a.id),
      nicknames: accs.map((a) => a.nickname).filter(Boolean),
      at: Date.now(),
    };
    this.mddScopeCache = scope;
    return scope;
  }

  /** 格力(8) 监控账号范围（笔记/运营总览查询层过滤用；同 MDD 基线账号模式） */
  private greeScopeCache: { ids: number[]; nicknames: string[]; at: number } | null = null;
  private teslaScopeCache: { ids: number[]; nicknames: string[]; at: number } | null = null;

  // 特斯拉(6)监控清单范围：KosAccount enabled（380 个 KOS；disabled=解除监控不展示）
  private async teslaAuthorScope(): Promise<{ ids: number[]; nicknames: string[] }> {
    if (this.teslaScopeCache && Date.now() - this.teslaScopeCache.at < 5 * 60_000) {
      return this.teslaScopeCache;
    }
    const accs = await this.prisma.kosAccount.findMany({
      where: { brandId: 6, status: 'enabled' },
      select: { id: true, nickname: true },
    });
    const scope = {
      ids: accs.map((a) => a.id),
      nicknames: accs.map((a) => a.nickname).filter(Boolean),
      at: Date.now(),
    };
    this.teslaScopeCache = scope;
    return scope;
  }
  private async greeAuthorScope(): Promise<{ ids: number[]; nicknames: string[] }> {
    if (this.greeScopeCache && Date.now() - this.greeScopeCache.at < 5 * 60_000) {
      return this.greeScopeCache;
    }
    const accs = await this.prisma.kosAccount.findMany({
      where: { brandId: 8 },
      select: { id: true, nickname: true },
    });
    const scope = {
      ids: accs.map((a) => a.id),
      nicknames: accs.map((a) => a.nickname).filter(Boolean),
      at: Date.now(),
    };
    this.greeScopeCache = scope;
    return scope;
  }

  /** 通用基线账号范围（brandId → KosAccount 全量；笔记查询层过滤非底表作者用，同 MDD/格力模式） */
  private authorScopeCache = new Map<number, { ids: number[]; nicknames: string[]; at: number }>();
  private async baselineAuthorScope(brandId: number): Promise<{ ids: number[]; nicknames: string[] }> {
    const hit = this.authorScopeCache.get(brandId);
    if (hit && Date.now() - hit.at < 5 * 60_000) {
      return hit;
    }
    const accs = await this.prisma.kosAccount.findMany({
      where: { brandId },
      select: { id: true, nickname: true },
    });
    const scope = {
      ids: accs.map((a) => a.id),
      nicknames: accs.map((a) => a.nickname).filter(Boolean),
      at: Date.now(),
    };
    this.authorScopeCache.set(brandId, scope);
    return scope;
  }

  /** ─── Morgandada(5) 运营总览（客户看板版，2026-10 口径改造）：
   *      内容/阅读/互动 = 笔记明细分析行求和（KoxNote 快照，仅员工笔记；自然三数=明细分析自然流量效果列，媒体级）
   *      进线/开口 = 线索管理→线索分析·获客工具统计（ClueAcqToolDaily 窗口逐日求和；自然=总数−聚光日报私信咨询/开口）
   *      留资 = 线索管理→线索分析（ClueAnalysisDaily，含广告/自然拆分）
   *      消耗/曝光/点击 = 聚光账户日报（仅 advertiserId=10847045，子账户「Morgan DaDa-种草」）
   *      caliber: total=汇总 | natural=自然流 | juguang=聚光投放；爆文数 + 账号标签 facets；环比=上一等长周期 ─── */
  async mddOverview(query: { start?: string; end?: string; accountTag?: string; caliber?: string }) {
    const brandId = 5;
    const caliber = query.caliber === 'natural' || query.caliber === 'juguang' ? query.caliber : 'total';
    // 10847045 = 子账户「Morgan DaDa-种草」（代理商：上海卓薯数字科技，平台标签「KOS投放账户」）
    // —— MDD 唯一 KOS 投放账户（2026-10-22 客户确认：投放数据仅出自此账户，聚光端口笔记报表核对消耗/线索）
    const mddAdvertiserId = (process.env.SPARK_MDD_ADVERTISER_ID ?? '10847045').trim();
    /** 爆文阈值：单篇互动量（赞+藏+评+享）≥ 500 */
    const NOTE_HIT_INTERACTION = 500;
    const asDay = (s: string | undefined, endOfDay = false) =>
      s && /^\d{4}-\d{2}-\d{2}$/.test(s)
        ? new Date(`${s}${endOfDay ? 'T23:59:59.999' : 'T00:00:00.000'}+08:00`)
        : undefined;
    const end = asDay(query.end, true) ?? new Date();
    const start = asDay(query.start) ?? new Date(end.getTime() - 29 * 86400000);
    if (!query.start) start.setHours(0, 0, 0, 0);
    if (!query.end) end.setHours(23, 59, 59, 999);
    const windowDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
    // 上一等长周期（环比）
    const prevEnd = new Date(start.getTime() - 86400000);
    prevEnd.setHours(23, 59, 59, 999);
    const prevStart = new Date(prevEnd.getTime() - (windowDays - 1) * 86400000);
    prevStart.setHours(0, 0, 0, 0);

    // 账号（账号标签筛选联动：账号/内容类指标随标签过滤）
    const kosAccounts = await this.prisma.kosAccount.findMany({
      where: { brandId, status: 'enabled', ...(query.accountTag ? { accountTag: { in: query.accountTag.split(',').map((t) => t.trim()).filter(Boolean) } } : {}) },
      select: { id: true, nickname: true, storeName: true, fans: true, accountTag: true },
    });
    const tagRows = await this.prisma.kosAccount.findMany({
      where: { brandId, accountTag: { not: null } },
      select: { accountTag: true },
      distinct: ['accountTag'],
    });
    const tagFacetList = [...new Set(tagRows.map((x) => x.accountTag).filter(Boolean))] as string[];
    const ids = kosAccounts.map((a) => a.id);
    const nicknames = kosAccounts.map((a) => a.nickname).filter(Boolean) as string[];
    // 口径 → 投流标记过滤（undefined = 不过滤）
    const rtbFilter: boolean | undefined =
      caliber === 'natural' ? false : caliber === 'juguang' ? true : undefined;
    const noteBase = (wStart: Date, wEnd: Date): Prisma.KoxNoteWhereInput => ({
      brandId,
      publishTime: { gte: wStart, lte: wEnd },
      ...(rtbFilter !== undefined ? { isRtbAdver: rtbFilter } : {}),
      OR: [{ accountId: { in: ids } }, { authorName: { in: nicknames } }],
    });
    // 笔记×日行（MCC 笔记分析日维度）：内容指标权威口径
    const dailyBase = (wStart: Date, wEnd: Date): Prisma.KoxNoteDailyStatWhereInput => ({
      brandId,
      day: { gte: wStart, lte: wEnd },
      ...(rtbFilter !== undefined ? { isRtbAdver: rtbFilter } : {}),
      OR: [{ accountId: { in: ids } }, { authorName: { in: nicknames } }],
    });
    // 专业号-线索经营日表（ProClueDaily/ProClueUserDay）保留同步与备份，2026-10-20 起页面私信三数不再使用

    const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
    const n = (v: unknown) => Number(v ?? 0) || 0;
    const r2 = (v: number) => (Math.round(v * 100) / 100) || 0;

    // 单窗口聚合（cur/prev 复用）。专业号流量标签：sysTagId 11=广告流量 12=自然流量
    const aggWindow = async (wStart: Date, wEnd: Date) => {
      const [notes, camps, acq] = await Promise.all([
        this.prisma.koxNote.findMany({
          where: noteBase(wStart, wEnd),
          select: { exposure: true, views: true, likes: true, collects: true, comments: true, shares: true, followCount: true, naturalExposure: true, naturalViews: true, rtbEngage: true, pmInquiries: true, pmOpenings: true, pmLeads: true, isRtbAdver: true },
        }),
        this.prisma.koxCampaignDailyStat.findMany({
          where: { brandId, statDate: { gte: wStart, lte: wEnd }, advertiserId: mddAdvertiserId },
          select: { fee: true, impression: true, click: true, interaction: true, msgLeadsNum: true, messageConsult: true, msgChatUserCnt: true },
        }),
        this.prisma.clueAcqToolDaily.aggregate({
          where: { brandId, day: { gte: wStart, lte: wEnd } },
          _sum: { consultCnt: true, chatCnt: true },
        }),
      ]);
      const itemCnt = notes.length;
      // 内容指标 = 笔记明细分析行（KoxNote 快照，员工笔记）求和——与内容表现/账号表现同口径（2026-10-21 客户拍板）
      const viewSum = sum(notes.map((x) => x.views));
      const exposureSum = sum(notes.map((x) => x.exposure));
      const interactionSum = sum(notes.map((x) => x.likes + x.collects + x.comments + x.shares));
      const followSum = sum(notes.map((x) => x.followCount));
      const campImpression = sum(camps.map((x) => n(x.impression)));
      const campClick = sum(camps.map((x) => n(x.click)));
      const campInteraction = sum(camps.map((x) => n(x.interaction)));

      // ── 进线/开口 = MCC 线索管理→线索分析·获客工具统计（窗口逐日求和，总数含商流+自然流，2026-10-22 客户口径）；
      //    自然进线/开口 = 总数 − 聚光投放日报私信咨询/开口（账户 10847045）；聚光口径 = 聚光日报值。
      //    线索数（留资）= 线索管理→线索分析（按线索生成时间窗口，含广告/自然拆分，2026-10-21 客户拍板）。
      //    线索表空窗时回退笔记私信留资快照值。
      const campConsult = sum(camps.map((x) => n(x.messageConsult)));
      const campChat = sum(camps.map((x) => n(x.msgChatUserCnt)));
      const acqConsult = acq._sum.consultCnt ?? 0;
      const acqChat = acq._sum.chatCnt ?? 0;
      const notePmAgg = await this.prisma.koxNote.aggregate({
        where: { brandId },
        _sum: { pmLeads: true },
      });
      const clueAgg = await this.prisma.clueAnalysisDaily.aggregate({
        where: { brandId, day: { gte: wStart, lte: wEnd } },
        _sum: { clueCnt: true, adsClueCnt: true, natureClueCnt: true },
      });
      const clueTotal = clueAgg._sum.clueCnt ?? 0;
      const leadsFallback = notePmAgg._sum.pmLeads ?? 0;
      const lead = {
        pm_inquiries:
          caliber === 'natural'
            ? Math.max(0, acqConsult - campConsult)
            : caliber === 'juguang'
              ? campConsult
              : acqConsult,
        pm_openings:
          caliber === 'natural'
            ? Math.max(0, acqChat - campChat)
            : caliber === 'juguang'
              ? campChat
              : acqChat,
        pm_leads:
          caliber === 'natural'
            ? (clueAgg._sum.natureClueCnt ?? 0) || leadsFallback
            : caliber === 'juguang'
              ? (clueAgg._sum.adsClueCnt ?? 0) || leadsFallback
              : clueTotal || leadsFallback,
        total_leads: 0 as number | null,
        clue_ad: clueAgg._sum.adsClueCnt ?? 0,
        clue_nature: clueAgg._sum.natureClueCnt ?? 0,
      };
      lead.total_leads = lead.pm_leads;

      return {
        item_cnt: itemCnt,
        exposure_sum: exposureSum,
        view_sum: viewSum,
        interaction_sum: interactionSum,
        follow_sum: followSum,
        hit_notes: notes.filter((x) => x.likes + x.collects + x.comments + x.shares >= NOTE_HIT_INTERACTION).length,
        avg_publish: kosAccounts.length ? r2(itemCnt / kosAccounts.length) : 0,
        lead,
        ad: {
          cost: caliber === 'natural' ? 0 : r2(sum(camps.map((x) => n(x.fee)))),
          impression: caliber === 'natural' ? 0 : sum(camps.map((x) => n(x.impression))),
          click: caliber === 'natural' ? 0 : sum(camps.map((x) => n(x.click))),
          interaction: caliber === 'natural' ? 0 : sum(camps.map((x) => n(x.interaction))),
          msg_leads: sum(camps.map((x) => n(x.msgLeadsNum))),
        },
        // 自然三数（媒体级拆分，2026-10-22 客户拍板切笔记明细分析自然流量效果列）：
        // 自然曝光=「自然曝光量」列求和、自然点击=「自然阅读量」列求和（ziran_imp_cnt/ziran_read_cnt），
        // 自然互动=总互动量（赞+藏+评+享+涨粉）−「竞价推广互动量」列（视图无自然互动列；
        // MDD 推广全部为竞价——tuiguang_imp_cnt==ads_rtb_imp_cnt 实测相等，故减竞价即减全部推广）。
        // 原「总−投放(聚光日报)」公式因聚光日报含非员工笔记且窗口语义错配已弃用
        organic:
          caliber === 'total'
            ? {
                exposure: sum(notes.map((x) => x.naturalExposure)),
                view: sum(notes.map((x) => x.naturalViews)),
                interaction: Math.max(0, interactionSum + followSum - sum(notes.map((x) => x.rtbEngage))),
              }
            : null,
      };
    };

    const [cur, prev] = await Promise.all([aggWindow(start, end), aggWindow(prevStart, prevEnd)]);

    // 账号/门店/粉丝
    const kosNum = kosAccounts.length;
    const storeNames = [...new Set(kosAccounts.map((a) => (a.storeName ?? '').trim()).filter(Boolean))];
    const fansSum = sum(kosAccounts.map((a) => a.fans ?? 0));

    // 趋势（东八区日键；内容指标走笔记日维度表，进线/开口走获客工具统计日表，线索线走线索分析日表）
    const [trendDaily, trendNotes, trendCamps, trendClues, trendAcq] = await Promise.all([
      this.prisma.koxNoteDailyStat.findMany({
        where: dailyBase(start, end),
        select: { day: true, views: true, exposure: true, likes: true, collects: true, comments: true, shares: true },
      }),
      this.prisma.koxNote.findMany({
        where: noteBase(start, end),
        select: { publishTime: true },
      }),
      this.prisma.koxCampaignDailyStat.findMany({
        where: { brandId, statDate: { gte: start, lte: end }, advertiserId: mddAdvertiserId },
        select: { statDate: true, fee: true, messageConsult: true, msgChatUserCnt: true },
      }),
      this.prisma.clueAnalysisDaily.findMany({
        where: { brandId, day: { gte: start, lte: end } },
        select: { day: true, clueCnt: true, adsClueCnt: true, natureClueCnt: true },
      }),
      this.prisma.clueAcqToolDaily.findMany({
        where: { brandId, day: { gte: start, lte: end } },
        select: { day: true, consultCnt: true, chatCnt: true },
      }),
    ]);
    const days: string[] = [];
    for (let t = new Date(`${dayKey08(start)}T00:00:00+08:00`).getTime(); t <= new Date(`${dayKey08(end)}T00:00:00+08:00`).getTime(); t += 86400000) {
      days.push(new Date(t).toISOString().slice(0, 10));
    }
    const trendMap = new Map(
      days.map((d) => [
        d,
        { date: d, item_cnt: 0, view_sum: 0, exposure_sum: 0, interaction_sum: 0, ad_cost: 0, lead_enter: 0, lead_open: 0, lead_leads: 0 },
      ]),
    );
    for (const x of trendDaily) {
      const row = trendMap.get(dayKey08(x.day));
      if (row) {
        row.view_sum += x.views;
        row.exposure_sum += x.exposure;
        row.interaction_sum += x.likes + x.collects + x.comments + x.shares;
      }
    }
    // 线索线 = 线索分析日表（新增线索数；自然/聚光口径取自然/广告线索）
    for (const x of trendClues) {
      const row = trendMap.get(dayKey08(x.day));
      if (!row) continue;
      row.lead_leads =
        caliber === 'natural' ? x.natureClueCnt : caliber === 'juguang' ? x.adsClueCnt : x.clueCnt;
    }
    for (const x of trendNotes) {
      if (!x.publishTime) continue;
      const row = trendMap.get(dayKey08(x.publishTime));
      if (row) row.item_cnt += 1;
    }
    for (const x of trendCamps) {
      const row = trendMap.get(dayKey08(x.statDate));
      if (row && caliber !== 'natural') row.ad_cost += n(x.fee);
    }
    // 进线/开口线 = 获客工具统计日表（总数，含商流+自然流）；聚光/自然口径按聚光日报私信咨询/开口拆分
    const campByDay = new Map(
      trendCamps.map((x) => [dayKey08(x.statDate), { consult: n(x.messageConsult), chat: n(x.msgChatUserCnt) }]),
    );
    for (const x of trendAcq) {
      const row = trendMap.get(dayKey08(x.day));
      if (!row) continue;
      row.lead_enter = x.consultCnt;
      row.lead_open = x.chatCnt;
    }
    if (caliber === 'juguang') {
      for (const [d, c] of campByDay) {
        const row = trendMap.get(d);
        if (row) {
          row.lead_enter = c.consult;
          row.lead_open = c.chat;
        }
      }
    } else if (caliber === 'natural') {
      for (const row of trendMap.values()) {
        const c = campByDay.get(row.date);
        if (c) {
          row.lead_enter = Math.max(0, row.lead_enter - c.consult);
          row.lead_open = Math.max(0, row.lead_open - c.chat);
        }
      }
    }

    const caliberScopeNote =
      caliber === 'natural'
        ? '自然流口径：内容/阅读/互动仅非投流笔记（笔记明细分析·员工笔记）；进线/开口=获客工具统计总数−聚光日报私信咨询/开口；线索数=线索分析·新增自然线索'
        : caliber === 'juguang'
          ? '聚光投放口径：内容/阅读/互动仅投流笔记（笔记明细分析·员工笔记）；进线/开口=聚光投放日报私信咨询/开口（10847045）；线索数=线索分析·新增广告线索；消耗=聚光账户日报（10847045）'
          : '汇总口径：账号=小红书 KOS 员工/门店账号（官号不进看板）；内容指标=笔记明细分析行求和（员工笔记，发布时间在筛选区间的累计快照）；自然曝光/自然点击=笔记明细分析「自然曝光量/自然阅读量」列求和（媒体级拆分），自然互动=总互动量−「竞价推广互动量」列；爆文=单篇互动（赞+藏+评+享）≥500；进线/开口=线索管理→线索分析·获客工具统计（窗口逐日求和，含商流+自然流），自然进线/开口=总数−聚光日报私信咨询/开口；线索数=线索管理→线索分析（按线索生成时间，含广告/自然线索拆分）；投放=聚光账户日报（10847045）';

    return {
      start: dayKey08(start),
      end: dayKey08(end),
      caliber,
      days,
      global: { kos_num: kosNum, store_num: storeNames.length, fans_sum: fansSum },
      summary: {
        kos_num: kosNum,
        store_num: storeNames.length,
        fans_sum: fansSum,
        item_cnt: cur.item_cnt,
        exposure_sum: cur.exposure_sum,
        view_sum: cur.view_sum,
        interaction_sum: cur.interaction_sum,
        follow_sum: cur.follow_sum,
        hit_notes: cur.hit_notes,
        avg_publish: cur.avg_publish,
        ctr: cur.exposure_sum ? r2((cur.view_sum / cur.exposure_sum) * 100) : 0,
        interaction_rate: cur.view_sum ? r2((cur.interaction_sum / cur.view_sum) * 100) : 0,
        organic_exposure: cur.organic?.exposure ?? null,
        organic_view: cur.organic?.view ?? null,
        organic_interaction: cur.organic?.interaction ?? null,
      },
      lead_funnel: {
        pm_inquiries: cur.lead.pm_inquiries,
        pm_openings: cur.lead.pm_openings,
        pm_leads: cur.lead.pm_leads,
        pm_leads_ad: cur.lead.clue_ad,
        pm_leads_nature: cur.lead.clue_nature,
        open_rate: cur.lead.pm_inquiries && cur.lead.pm_openings != null ? r2((cur.lead.pm_openings / cur.lead.pm_inquiries) * 100) : null,
        lead_rate: cur.lead.pm_inquiries ? r2((cur.lead.pm_leads / cur.lead.pm_inquiries) * 100) : 0,
        total_leads: cur.lead.total_leads,
        scope_note:
          '进线/开口=线索管理→线索分析·获客工具统计（窗口逐日求和，含商流+自然流）；自然进线/开口=总数−聚光投放日报私信咨询/开口（10847045）；线索数（留资）=线索管理→线索分析（按线索生成时间，含广告/自然线索拆分）',
      },
      ad: {
        cost: cur.ad.cost,
        impression: cur.ad.impression,
        click: cur.ad.click,
        msg_leads: cur.ad.msg_leads,
        cpc: cur.ad.click ? r2(cur.ad.cost / cur.ad.click) : 0,
        cpm: cur.ad.impression ? r2((cur.ad.cost / cur.ad.impression) * 1000) : 0,
        leads_cost: cur.lead.total_leads ? r2(cur.ad.cost / cur.lead.total_leads) : 0,
      },
      prev: {
        summary: {
          item_cnt: prev.item_cnt,
          exposure_sum: prev.exposure_sum,
          view_sum: prev.view_sum,
          interaction_sum: prev.interaction_sum,
          follow_sum: prev.follow_sum,
          hit_notes: prev.hit_notes,
          avg_publish: prev.avg_publish,
        },
        // 进线/开口/留资均已窗口化，环比=上一等长周期
        lead_funnel: {
          pm_inquiries: prev.lead.pm_inquiries,
          pm_openings: prev.lead.pm_openings,
          pm_leads: prev.lead.pm_leads,
          total_leads: prev.lead.total_leads,
        },
        ad: prev.ad,
        organic: prev.organic,
      },
      tag_facets: tagFacetList,
      trend: [...trendMap.values()],
      scope_note: caliberScopeNote,
    };
  }

  /** ─── Morgandada(5) 笔记合规检测：违禁词库扫描 title+content，返回逐篇命中 ─── */
  async mddNoteCompliance(query: { start?: string; end?: string; state?: string }) {
    const brandId = 5;
    const asDay = (s: string | undefined, endOfDay = false) =>
      s && /^\d{4}-\d{2}-\d{2}$/.test(s)
        ? new Date(`${s}${endOfDay ? 'T23:59:59.999' : 'T00:00:00.000'}+08:00`)
        : undefined;
    const end = asDay(query.end, true) ?? new Date();
    const start = asDay(query.start) ?? new Date(end.getTime() - 29 * 86400000);

    // 违禁词库（广告法向）：绝对化用语 / 权威背书 / 夸大承诺 / 金融敏感
    const GROUPS: { group: string; words: string[] }[] = [
      { group: '绝对化用语', words: ['最好', '最优', '最佳', '最强', '第一', 'NO.1', 'TOP1', '顶级', '极致', '绝无仅有', '独一无二', '史上', '全网最低', '全网第一', '销量冠军', '行业领先', '领先者', '之首', '全球首发', '全国首发'] },
      { group: '权威背书', words: ['国家级', '国家认证', '官方认证', '质量免检', '免检', '专利', '驰名商标', '国家×', '专家推荐', '权威', '监督抽查'] },
      { group: '夸大承诺', words: ['百分之百', '100%', '稳赚', '必涨', '必买', '闭眼入', '无脑冲', '永久', '终身', '包治', '根治', '立竿见影', '秒杀', '疯抢', '最后一天', '仅此一天', '错过再无'] },
      { group: '金融敏感', words: ['零首付', '免息', '低息', '返现', '返利', '抽奖', '中签', '理财', '稳赚不赔', '保本'] },
    ];

    const complianceAuthorScope = await this.mddAuthorScope();
    const rows = await this.prisma.koxNote.findMany({
      where: {
        brandId,
        publishTime: { gte: start, lte: end },
        OR: [{ accountId: { in: complianceAuthorScope.ids } }, { authorName: { in: complianceAuthorScope.nicknames } }],
      },
      select: {
        noteId: true, title: true, content: true, coverUrl: true, noteUrl: true,
        noteType: true, publishTime: true, authorName: true, accountType: true,
        exposure: true, views: true, likes: true, collects: true, comments: true, shares: true, followCount: true,
      },
      orderBy: { publishTime: 'desc' },
    });

    const scanned = rows.map((x) => {
      const text = `${x.title ?? ''}\n${x.content ?? ''}`;
      const hits: { group: string; word: string }[] = [];
      for (const g of GROUPS) {
        for (const w of g.words) {
          if (text.toUpperCase().includes(w.toUpperCase())) hits.push({ group: g.group, word: w });
        }
      }
      // 去重（同词同组只记一次）
      const seen = new Set<string>();
      const violations = hits.filter((h) => {
        const k = `${h.group}|${h.word}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      return {
        note_id: x.noteId,
        title: x.title,
        cover_url: x.coverUrl,
        note_url: x.noteUrl,
        note_type: x.noteType,
        publish_time: x.publishTime,
        author_name: x.authorName,
        account_type: x.accountType,
        exposure: x.exposure,
        views: x.views,
        interaction: x.likes + x.collects + x.comments + x.shares + x.followCount,
        violations,
        violation_cnt: violations.length,
        state: violations.length ? 'violation' : 'ok',
      };
    });

    const want = query.state === 'ok' || query.state === 'violation' ? query.state : null;
    const filtered = want ? scanned.filter((x) => x.state === want) : scanned;
    const violationCnt = scanned.filter((x) => x.state === 'violation').length;
    return {
      start: dayKey08(start),
      end: dayKey08(end),
      total: scanned.length,
      violation_cnt: violationCnt,
      ok_cnt: scanned.length - violationCnt,
      groups: GROUPS.map((g) => ({ group: g.group, words: g.words.length })),
      list: filtered,
      scope_note: '合规检测=违禁词库规则扫描（标题+正文）；命中仅供参考，最终以平台审核为准',
    };
  }

  /** 特斯拉·区域/账号标签聚合双表（需求3 区域排行 + 需求8 区域数据分析共用） */
  async regionAnalysis(query: {
    brandId?: string;
    start?: string;
    end?: string;
    accountType?: string;
  }) {
    const end = query.end ? new Date(`${query.end}T23:59:59.999+08:00`) : new Date();
    const start = query.start
      ? new Date(`${query.start}T00:00:00.000+08:00`)
      : new Date(end.getTime() - 6 * 86400000);
    const brandId = query.brandId ? Number(query.brandId) : undefined;
    const days = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / 86400000),
    );

    const accountWhere: Prisma.KosAccountWhereInput = {
      ...(brandId ? { brandId } : {}),
      ...(query.accountType ? { accountType: query.accountType } : {}),
      status: 'enabled', // 账号基线=大区刷新对照表；禁用账号不进区域/标签聚合
    };
    const accounts = await this.prisma.kosAccount.findMany({
      where: accountWhere,
      select: {
        id: true,
        nickname: true,
        accountType: true,
        accountTag: true,
        regionName: true,
        areaName: true,
        storeName: true,
        operatorName: true,
        authorUrl: true,
        authorId: true,
      },
    });
    const notes = brandId === 6
      ? []
      : await this.prisma.koxNote.findMany({
          where: {
            publishTime: { gte: start, lte: end },
            ...(brandId ? { brandId } : {}),
            // 仅统计基线账号（enabled）的笔记：非基线作者（对照表外新账号/官号）不进区域与标签聚合
            OR: [
              { accountId: { in: accounts.map((a) => a.id) } },
              { authorName: { in: accounts.map((a) => a.nickname) } },
            ],
          },
          select: {
            accountId: true,
            authorName: true,
            exposure: true,
            views: true,
            likes: true,
            collects: true,
            comments: true,
            shares: true,
            followCount: true,
            pmInquiries: true,
            pmOpenings: true,
            pmLeads: true,
            isRtbAdver: true,
          },
        });

    // 笔记 → 账号键（accountId 优先，authorName 兜底）
    const idToAcc = new Map(accounts.map((a) => [a.id, a]));
    const nameToAcc = new Map(accounts.map((a) => [a.nickname, a]));
    const authorIdToAcc = new Map(accounts.filter((a) => a.authorId).map((a) => [a.authorId as string, a]));
    interface Agg {
      kos: Set<number>;
      published: Set<number>;
      note_cnt: number;
      exposure: number;
      view: number;
      interaction: number;
      ces: number;
      pm_inquiries: number;
      pm_openings: number;
      pm_leads: number;
      organic_leads: number;
      ads_leads: number;
      clue_total: number;
      fee_alloc: number;
    }
    const newAgg = (): Agg => ({
      kos: new Set(),
      published: new Set(),
      note_cnt: 0,
      exposure: 0,
      view: 0,
      interaction: 0,
      ces: 0,
      pm_inquiries: 0,
      pm_openings: 0,
      pm_leads: 0,
      organic_leads: 0,
      ads_leads: 0,
      clue_total: 0,
      fee_alloc: 0,
    });
    const groups = new Map<string, Agg>();
    const tagGroups = new Map<string, Agg>();
    const bucketOf = (m: Map<string, Agg>, key: string) => {
      let g = m.get(key);
      if (!g) {
        g = newAgg();
        m.set(key, g);
      }
      return g;
    };
    // 账号先入桶（未发布账号也计入 KOS 数）；区域/标签两套分桶
    // Morgandada(5)：大区桶=账号归属城市（areaName，客户底表 UID↔城市；2026-10-23 客户口径），
    // 其余品牌维持 regionName→storeName
    const regionOf = (a: (typeof accounts)[number]) =>
      brandId === 5
        ? a.areaName ?? '未分配'
        : a.regionName ?? a.storeName ?? '未知区域';
    const tagOf = (a: (typeof accounts)[number]) => a.accountTag ?? '未标签';
    for (const a of accounts) {
      bucketOf(groups, regionOf(a)).kos.add(a.id);
      bucketOf(tagGroups, tagOf(a)).kos.add(a.id);
    }
    const r2 = (v: number) => Math.round(v * 100) / 100;
    if (brandId === 6) {
      // 特斯拉口径（客户指定，2026-10）：
      // 笔记数量/有发布 = 聚光「商业内容管理」逐笔记（A，notePublishTime∈窗口去重；归属=noteId→KoxNote.accountId 优先、
      // authorName→基线昵称兜底，未匹配不入桶）；
      // 曝光/阅读/互动 = 专业号「数据中心-员工数据」（E，dateType=4 逐日求和优先、三档快照回退）→ 基线账号大区/标签分桶；
      // 私信三数 = 获客工具统计（G，与账号表现分析同口径）
      const contentNotes = await this.prisma.koxContentNoteDaily.findMany({
        where: { brandId: 6, day: { gte: start, lte: end } },
        select: {
          noteId: true, authorName: true, notePublishTime: true,
        },
      });
      const noteIds = [...new Set(contentNotes.map((c) => c.noteId))];
      const noteAccId = new Map<string, number | null>();
      for (let i = 0; i < noteIds.length; i += 500) {
        const chunk = noteIds.slice(i, i + 500);
        const metaRows = await this.prisma.koxNote.findMany({
          where: { brandId: 6, noteId: { in: chunk } },
          select: { noteId: true, accountId: true },
        });
        for (const m of metaRows) noteAccId.set(m.noteId, m.accountId);
      }
      const winStartDay = dayKey08(start);
      const winEndDay = dayKey08(end);
      const authorOf = new Map<string, string | null>();
      const publishedNotes = new Set<string>();
      for (const c of contentNotes) {
        if (!authorOf.has(c.noteId)) authorOf.set(c.noteId, c.authorName);
        if (c.notePublishTime) {
          const pd = dayKey08(c.notePublishTime);
          if (pd >= winStartDay && pd <= winEndDay) publishedNotes.add(c.noteId);
        }
      }
      for (const noteId of publishedNotes) {
        const accId = noteAccId.get(noteId);
        const acc =
          (accId != null ? idToAcc.get(accId) : undefined) ??
          nameToAcc.get(authorOf.get(noteId) ?? '');
        if (!acc) continue; // 未匹配基线账号的笔记不入桶
        const g = bucketOf(groups, regionOf(acc));
        const tg = bucketOf(tagGroups, tagOf(acc));
        for (const bucket of [g, tg]) {
          bucket.published.add(acc.id);
          bucket.note_cnt += 1;
        }
      }
      // 曝光/阅读/互动：员工数据窗口（E）按账号→大区/标签分桶（userId↔authorId 精确匹配优先，昵称兜底）
      const proMatrix = await this.proMatrixSvc.proMatrix(6, start, end);
      if (proMatrix) {
        for (const s of proMatrix.rows) {
          const acc =
            (s.userId ? authorIdToAcc.get(s.userId) : undefined) ??
            (s.nickName ? nameToAcc.get(s.nickName) : undefined);
          if (!acc) continue;
          const g = bucketOf(groups, regionOf(acc));
          const tg = bucketOf(tagGroups, tagOf(acc));
          for (const bucket of [g, tg]) {
            bucket.exposure += s.socImpCnt;
            bucket.view += s.socClickCnt;
            bucket.interaction += s.socEnageCnt;
          }
        }
      }
      // 私信进线/开口/留资 = 专业号「客户管理（旧版）获客工具统计」按日×归属账号求和（与账号表现分析同口径）
      const toolRows = await this.prisma.proClueToolStatDaily.findMany({
        where: { brandId: 6, day: { gte: start, lte: end }, belongUserId: { not: '' } },
        select: {
          belongUserId: true, consultUserCnt: true, msgChatUserCnt: true, msgLeadsUserCnt: true,
          serviceCardLeadsUserCnt: true, qwAddLeadsUserCnt: true, bookCompLeadsUserCnt: true,
          landingPageLeadsUserCnt: true, wechatLeadsUserCnt: true, appCardLeadsUserCnt: true,
          otherLeadsUserCnt: true,
        },
      });
      const accByAuthor = new Map(accounts.filter((a) => a.authorId).map((a) => [a.authorId, a]));
      const toolAgg = new Map<string, { enter: number; open: number; leads: number }>();
      for (const r of toolRows) {
        const cur = toolAgg.get(r.belongUserId) ?? { enter: 0, open: 0, leads: 0 };
        cur.enter += r.consultUserCnt;
        cur.open += r.msgChatUserCnt;
        cur.leads +=
          r.msgLeadsUserCnt + r.serviceCardLeadsUserCnt +
          r.bookCompLeadsUserCnt + r.wechatLeadsUserCnt;
        toolAgg.set(r.belongUserId, cur);
      }
      for (const [belong, v] of toolAgg) {
        const acc = accByAuthor.get(belong);
        if (!acc) continue;
        const g = bucketOf(groups, regionOf(acc));
        const tg = bucketOf(tagGroups, tagOf(acc));
        for (const b of [g, tg]) {
          b.pm_inquiries += v.enter;
          b.pm_openings += v.open;
          b.pm_leads += v.leads;
        }
      }
    } else {
      for (const n of notes) {
        const acc = n.accountId != null ? idToAcc.get(n.accountId) : undefined;
        const byName = acc ?? (n.authorName ? nameToAcc.get(n.authorName) : undefined);
        const rKey = byName ? regionOf(byName) : '未匹配账号';
        const tKey = byName ? tagOf(byName) : '未标签';
        const g = bucketOf(groups, rKey);
        const tg = bucketOf(tagGroups, tKey);
        for (const bucket of [g, tg]) {
          if (byName) bucket.published.add(byName.id);
          bucket.note_cnt += 1;
          bucket.exposure += n.exposure;
          bucket.view += n.views;
          bucket.interaction += n.likes + n.comments + n.shares + n.collects;
          bucket.ces += calcCes(
            n.likes,
            n.collects,
            n.comments,
            n.shares,
            n.followCount,
            brandId,
          );
          // Morgandada(5)：私信三数由下方员工矩阵叠加层单独累计（此处再加会双计——历史 bug，
          // metric_note 只声明员工矩阵口径）；私信线索=线索分析（叠加层）
          if (brandId !== 5) {
            bucket.pm_inquiries += n.pmInquiries;
            bucket.pm_openings += n.pmOpenings;
            bucket.pm_leads += n.pmLeads;
          }
          if (n.isRtbAdver !== true) bucket.organic_leads += n.pmLeads;
        }
      }
    }

    // Morgandada(5)：私信三数叠加（星火员工矩阵按账号→门店/标签分桶）+ 投流花费按曝光占比分摊
    if (brandId === 5) {
      const staffRows = await this.prisma.sparkStaffUserDaily.findMany({
        where: { brandId: 5, statDate: { gte: start, lte: end } },
        select: {
          userId: true,
          staffName: true,
          nickname: true,
          messageOpenCnt: true,
          messageDrivingOpenCnt: true,
          msgLeadsNum: true,
          rtbIncomeAmt: true,
        },
      });
      const nickToAcc = new Map(accounts.map((a) => [a.nickname, a]));
      const opToAcc = new Map(
        accounts.filter((a) => a.operatorName).map((a) => [a.operatorName as string, a]),
      );
      // uid（小红书 userid）→ 账号：客户底表 UID↔门店对应关系的库内映射
      const uidToAcc = new Map<string, (typeof accounts)[number]>();
      for (const a of accounts) {
        const uid = (a.authorUrl ?? '').match(/\/profile\/([0-9a-zA-Z]+)$/)?.[1];
        if (uid) uidToAcc.set(uid, a);
      }
      for (const r of staffRows) {
        const acc =
          uidToAcc.get(r.userId) ??
          (r.nickname ? nickToAcc.get(r.nickname) : undefined) ??
          (r.staffName ? nickToAcc.get(r.staffName) : undefined) ??
          (r.staffName ? opToAcc.get(r.staffName) : undefined);
        if (!acc) continue;
        const g = bucketOf(groups, regionOf(acc));
        const tg = bucketOf(tagGroups, tagOf(acc));
        for (const b of [g, tg]) {
          b.pm_inquiries += r.messageOpenCnt;
          b.pm_openings += r.messageDrivingOpenCnt;
          b.pm_leads += r.msgLeadsNum;
        }
      }
      // 投流花费：星火员工矩阵按账号 UID 真实归属（rtbIncomeAmt=该账号投流金额），
      // UID → KosAccount（authorUrl 主页 id，客户底表 UID↔门店对应）→ 门店/城市汇总
      for (const r of staffRows) {
        const acc = uidToAcc.get(r.userId);
        if (!acc) continue;
        const g = bucketOf(groups, regionOf(acc));
        const tg = bucketOf(tagGroups, tagOf(acc));
        for (const b of [g, tg]) {
          b.fee_alloc += Number(r.rtbIncomeAmt ?? 0);
        }
      }
      // 广告/自然线索（账号维度）= MCC 线索管理→线索分析 按归属账户（2026-10-22 客户拍板：
      // 自然流数据来源=线索分析；取代原「未投流笔记留资」推导口径——上方 notes 循环写入的
      // organic_leads 为笔记推导值，先清零再用线索分析值覆盖）
      for (const b of [...groups.values(), ...tagGroups.values()]) {
        b.organic_leads = 0;
      }
      const clueRowsR = await this.prisma.clueAnalysisDaily.findMany({
        where: { brandId: 5, day: { gte: start, lte: end } },
        select: { subUserId: true, subUserName: true, adsClueCnt: true, natureClueCnt: true },
      });
      const authorIdToAccC = new Map(accounts.filter((a) => a.authorId).map((a) => [a.authorId as string, a]));
      const nickToAccC = new Map(accounts.map((a) => [a.nickname, a]));
      const storeToAccC = new Map(accounts.filter((a) => a.storeName).map((a) => [a.storeName as string, a]));
      // MorganDaDa 官号（主账户）单列一行：线索分析的账号维度含主账户行、不归属任何城市/经销商，
      // 此前被丢弃导致页面合计比平台少（2026-10-23 客户要求官号单独成行）；官号 UID 存在停用的主账号上
      const officialUidR = (
        await this.prisma.kosAccount.findFirst({
          where: { brandId: 5, nickname: 'MorganDaDa' },
          select: { authorId: true },
        })
      )?.authorId;
      for (const r of clueRowsR) {
        const acc =
          (r.subUserId ? authorIdToAccC.get(r.subUserId) : undefined) ??
          (r.subUserName ? nickToAccC.get(r.subUserName) : undefined) ??
          (r.subUserName ? storeToAccC.get(r.subUserName) : undefined);
        if (!acc && !(officialUidR && r.subUserId === officialUidR)) continue;
        const g = bucketOf(groups, acc ? regionOf(acc) : 'MorganDaDa官号');
        const tg = bucketOf(tagGroups, acc ? tagOf(acc) : '官号');
        for (const b of [g, tg]) {
          b.organic_leads += r.natureClueCnt;
          b.ads_leads += r.adsClueCnt;
          // 私信线索=线索分析「新增线索」合计（广告+自然，按归属账户；2026-10-23 客户拍板，
          // 取代原「私信留资」（笔记私信快照/员工矩阵口径）列）
          b.clue_total += r.adsClueCnt + r.natureClueCnt;
        }
      }
      // 官号进线/开口：员工数据明细无主账户行，取线索分析·获客工具统计（与运营总览漏斗进线同源）
      if (officialUidR) {
        const acqOff = await this.prisma.clueAcqToolDaily.aggregate({
          where: { brandId: 5, subUserId: officialUidR, day: { gte: start, lte: end } },
          _sum: { consultCnt: true, chatCnt: true, msgLeads: true },
        });
        if ((acqOff._sum.consultCnt ?? 0) || (acqOff._sum.chatCnt ?? 0) || (acqOff._sum.msgLeads ?? 0)) {
          const g = bucketOf(groups, 'MorganDaDa官号');
          const tg = bucketOf(tagGroups, '官号');
          for (const b of [g, tg]) {
            b.pm_inquiries += acqOff._sum.consultCnt ?? 0;
            b.pm_openings += acqOff._sum.chatCnt ?? 0;
            b.pm_leads += acqOff._sum.msgLeads ?? 0;
          }
        }
      }
    }

    const mapRow = ([name, g]: [string, Agg]) => {
      const kosCnt = g.kos.size;
      return {
        name,
        kos_cnt: kosCnt,
        published_cnt: g.published.size,
        unpublished_cnt: kosCnt - g.published.size,
        note_cnt: g.note_cnt,
        exposure_sum: g.exposure,
        view_sum: g.view,
        interaction_sum: g.interaction,
        ces_sum: g.ces,
        avg_notes: kosCnt ? r2(g.note_cnt / kosCnt) : 0,
        avg_exposure: g.note_cnt ? r2(g.exposure / g.note_cnt) : 0,
        avg_ces: g.note_cnt ? r2(g.ces / g.note_cnt) : 0,
        pm_inquiries: g.pm_inquiries,
        pm_openings: g.pm_openings,
        organic_leads: g.organic_leads,
        ads_leads: g.ads_leads,
        clue_total: g.clue_total,
        pm_leads: g.pm_leads,
        fee_alloc: g.fee_alloc,
      };
    };
    type RegionRow = ReturnType<typeof mapRow>;
    // 排序（客户指定 2026-10）：MDD 按私信线索（线索分析合计，2026-10-23）；
    // 其余品牌按私信留资（线索分析管道仅 brand5 有数据，clue_total 恒 0 不可作排序键）；「全国」行恒置底
    const leadKey = (r: RegionRow) => (brandId === 5 ? r.clue_total : r.pm_leads);
    const sortRows = (rows: RegionRow[]) =>
      rows.sort((a, b) => {
        if (a.name === '全国') return 1;
        if (b.name === '全国') return -1;
        return leadKey(b) - leadKey(a) || b.kos_cnt - a.kos_cnt;
      });

    return {
      start,
      end,
      days,
      metric_note:
        brandId === 6
          ? '笔记数量/有发布=聚光「商业内容管理」按发布时间窗口去重（A）；曝光/阅读/互动=专业号「数据中心-员工数据」按窗口取数（E，逐日求和优先/三档快照回退）；私信进线/开口/留资=客户管理（旧版）获客工具统计按日×账号求和（G，留资含全部组件）；区域/标签归属按 210 账号基线，未匹配不入表；排序默认留资数从多到少，「全国」置底'
            : brandId === 5
              ? '私信进线/开口=员工矩阵→员工数据明细按窗口逐日求和（2026-10-22 口径）；私信线索=线索管理→线索分析「新增线索」合计（广告+自然，按归属账户 UID，2026-10-23 口径）；广告/自然线索=同源拆分（2026-10-22 口径）；Morgandada 区域行=按账号归属城市聚合，MorganDaDa 官号主账户行单独成行；CES=赞1+藏1+评4+享4+关注8'
              : `私信进线/开口/留资=聚光笔记报表私信字段按窗口求和；自然线索=未投流笔记私信留资推导（广告线索无独立管道）；CES=赞1+藏1+评4+享4+关注${brandId === 7 ? '4（东风口径 2026-10-27）' : '8'}`,
      regions: sortRows([...groups.entries()].map(mapRow)),
      tags: sortRows([...tagGroups.entries()].map(mapRow)),
      tier_meta: KOS_TIERS.map((t) => ({
        key: t.key,
        label: t.label,
        min: t.min,
        color: t.color,
      })),
    };
  }

  /** 特斯拉·账号排行（留资分层排序，需求4；总览底部 mini 榜共用 metric 切换） */
  async accountRanking(query: {
    brandId?: string;
    start?: string;
    end?: string;
    accountType?: string;
    regionName?: string;
    tag?: string;
    accountTag?: string;
    keyword?: string;
    metric?: string;
    order?: string;
    page?: string;
    page_size?: string;
  }) {
    const end = query.end ? new Date(`${query.end}T23:59:59.999+08:00`) : new Date();
    const start = query.start
      ? new Date(`${query.start}T00:00:00.000+08:00`)
      : new Date(end.getTime() - 6 * 86400000);
    const brandId = query.brandId ? Number(query.brandId) : undefined;
    const days = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / 86400000),
    );
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query.page_size ?? 20) || 20));

    const accountWhere: Prisma.KosAccountWhereInput = {
      ...(brandId ? { brandId } : {}),
      ...(query.accountType ? { accountType: query.accountType } : {}),
      ...(query.regionName ? { regionName: query.regionName } : {}),
      ...((query.tag || query.accountTag)
        ? { accountTag: { in: (query.tag || query.accountTag || '').split(',').map((t) => t.trim()).filter(Boolean) } }
        : {}),
      ...(query.keyword
        ? { nickname: { contains: query.keyword, mode: 'insensitive' } }
        : {}),
      // 账号基线=大区刷新对照表；账号表现分析与总览口径一致（192 户）
      status: 'enabled',
    };
    const accounts = await this.prisma.kosAccount.findMany({
      where: accountWhere,
      select: {
        id: true,
        authorId: true,
        nickname: true,
        avatar: true,
        accountType: true,
        accountTag: true,
        regionName: true,
        areaName: true,
        storeName: true,
        storeCode: true,
        noteQuality: true,
        fans: true,
        authorUrl: true,
        operatorName: true,
      },
    });

    // 账号表现分析口径（brand6）：内容指标=专业号员工矩阵窗口快照；进线/开口/留资=专业号「线索经营」按归属账号聚合（KOS-only 按客户去重）
    // KoxNote 笔记口径弃用（星火 partner 通道停更）；其他品牌维持星火笔记 + 乐允投放报表口径
    let metric_source = brandId === 6 ? 'pro_staff' : 'spark_notes';
    // MorganDaDa 官号（主账户）行线索（brand5 专用，2026-10-23 客户要求单列官号行）
    let officialClue = 0;
    const notes = brandId === 6
      ? []
      : await this.prisma.koxNote.findMany({
      where: {
        publishTime: { gte: start, lte: end },
        ...(brandId ? { brandId } : {}),
      },
      select: {
        accountId: true,
        authorName: true,
        exposure: true,
        views: true,
        likes: true,
        collects: true,
        comments: true,
        shares: true,
        followCount: true,
        pmInquiries: true,
        pmOpenings: true,
        pmLeads: true,
      },
    });

    interface AccAgg {
      item_cnt: number;
      exposure: number;
      view: number;
      interaction: number;
      likes: number;
      collects: number;
      comments: number;
      shares: number;
      ces: number;
      fans_gained: number;
      pm_inquiries: number;
      pm_openings: number;
      pm_leads: number;
      pm_leads_ad: number;
      pm_leads_nature: number;
      pm_leads_total: number;
    }
    const aggById = new Map<number, AccAgg>();
    const idSet = new Set(accounts.map((a) => a.id));
    const blank = (): AccAgg => ({
      item_cnt: 0,
      exposure: 0,
      view: 0,
      interaction: 0,
      likes: 0,
      collects: 0,
      comments: 0,
      shares: 0,
      ces: 0,
      fans_gained: 0,
      pm_inquiries: 0,
      pm_openings: 0,
      pm_leads: 0,
      pm_leads_ad: 0,
      pm_leads_nature: 0,
      pm_leads_total: 0,
    });
    const bump = (accountId: number, fn: (a: AccAgg) => void) => {
      let cur = aggById.get(accountId);
      if (!cur) {
        cur = blank();
        aggById.set(accountId, cur);
      }
      fn(cur);
    };
    // 员工矩阵/笔记聚合前的公共映射
    const nameToId = new Map(accounts.map((a) => [a.nickname, a.id]));
    // 账号表现分析口径（客户确认）：
    // ①发布数 = 聚光「商业内容管理」逐笔记×逐日（时段发布口径：窗口内发布的员工笔记数）
    //   归属：noteId→KoxNote.accountId 优先、authorName→基线昵称兜底；未匹配不入统计
    // ②曝光/阅读（点击）/互动 = 专业号「数据中心-员工数据」窗口快照（socImpCnt/socClickCnt/socEnageCnt）
    // ③私信三数 = 专业号「客户管理（旧版）获客工具统计」（下方 toolRows 块）
    if (brandId === 6) {
      const contentNotes = await this.prisma.koxContentNoteDaily.findMany({
        where: { brandId: 6, day: { gte: start, lte: end } },
        select: {
          noteId: true,
          authorName: true,
          notePublishTime: true,
        },
      });
      const cAcc = new Map<string, number | null>();
      const cIds = [...new Set(contentNotes.map((c) => c.noteId))];
      for (let i = 0; i < cIds.length; i += 500) {
        const chunk = cIds.slice(i, i + 500);
        const metaRows = await this.prisma.koxNote.findMany({
          where: { brandId: 6, noteId: { in: chunk } },
          select: { noteId: true, accountId: true },
        });
        for (const m of metaRows) cAcc.set(m.noteId, m.accountId);
      }
      const idToAccR = new Map(accounts.map((a) => [a.id, a]));
      const wStart = dayKey08(start);
      const wEnd = dayKey08(end);
      const cAuthor = new Map<string, string | null>();
      const cPublished = new Set<string>();
      for (const c of contentNotes) {
        if (!cAuthor.has(c.noteId)) cAuthor.set(c.noteId, c.authorName);
        if (c.notePublishTime) {
          const pd = dayKey08(c.notePublishTime);
          if (pd >= wStart && pd <= wEnd) cPublished.add(c.noteId);
        }
      }
      for (const noteId of cPublished) {
        const accIdFromNote = cAcc.get(noteId);
        const accIdResolved =
          accIdFromNote != null ? accIdFromNote : nameToId.get(cAuthor.get(noteId) ?? '') ?? null;
        const acc = accIdResolved != null ? idToAccR.get(accIdResolved) : undefined;
        if (!acc) continue;
        bump(acc.id, (a) => {
          a.item_cnt += 1;
        });
      }
      // 曝光/阅读（点击）/互动：专业号员工数据窗口（dateType=4 逐日求和优先、三档快照回退）；
      // 员工行关联 = userId↔authorId 精确匹配优先（平台端昵称会变更），昵称兜底
      const authorToIdE = new Map(accounts.filter((a) => a.authorId).map((a) => [a.authorId as string, a.id]));
      const proMatrix = await this.proMatrixSvc.proMatrix(6, start, end);
      if (proMatrix) {
        for (const s of proMatrix.rows) {
          const accId =
            (s.userId ? authorToIdE.get(s.userId) : undefined) ??
            (s.nickName ? nameToId.get(s.nickName) : null);
          if (accId == null) continue;
          bump(accId, (a) => {
            a.exposure += s.socImpCnt;
            a.view += s.socClickCnt;
            a.interaction += s.socEnageCnt;
          });
        }
        metric_source = `juguang_content_publish + pro_staff_${proMatrix.source}(dateType=${proMatrix.dateType}, statDate=${dayKey08(proMatrix.statDate)})`;
      } else {
        metric_source = 'juguang_content_publish + pro_staff(no_partition)';
      }
    }
    for (const n of notes) {
      let accId: number | null = null;
      if (n.accountId != null && idSet.has(n.accountId)) accId = n.accountId;
      else if (n.authorName) accId = nameToId.get(n.authorName) ?? null;
      if (accId == null) continue;
      bump(accId, (a) => {
        a.item_cnt += 1;
        a.exposure += n.exposure;
        a.view += n.views;
        a.interaction += n.likes + n.comments + n.shares + n.collects;
        a.pm_inquiries += n.pmInquiries;
        a.pm_openings += n.pmOpenings;
        a.pm_leads += n.pmLeads;
        a.likes += n.likes;
        a.collects += n.collects;
        a.comments += n.comments;
        a.shares += n.shares;
        a.fans_gained += n.followCount;
        a.ces += calcCes(n.likes, n.collects, n.comments, n.shares, n.followCount, brandId);
      });
    }

    // 私信进线/开口/留资：brand6 = 专业号「客户管理（旧版）获客工具统计」按日×归属账号求和（客户指定口径，2026-10-08 起）
    // 留资 = 私信留资+服务卡+企微+预约组件+落地页+个微复制+交易卡+其他；官方账号自然排除（仅基线账号有行）；其他品牌走乐允投放报表
    if (brandId === 6) {
        const toolRows = await this.prisma.proClueToolStatDaily.findMany({
          where: { brandId: 6, day: { gte: start, lte: end }, belongUserId: { not: '' } },
          select: {
            belongUserId: true, consultUserCnt: true, msgChatUserCnt: true, msgLeadsUserCnt: true,
            serviceCardLeadsUserCnt: true, qwAddLeadsUserCnt: true, bookCompLeadsUserCnt: true,
            landingPageLeadsUserCnt: true, wechatLeadsUserCnt: true, appCardLeadsUserCnt: true,
            otherLeadsUserCnt: true,
          },
        });
        const authorToId = new Map(
          accounts.filter((a) => a.authorId).map((a) => [a.authorId, a.id]),
        );
        const toolAgg = new Map<string, { enter: number; open: number; leads: number }>();
        for (const r of toolRows) {
          const cur = toolAgg.get(r.belongUserId) ?? { enter: 0, open: 0, leads: 0 };
          cur.enter += r.consultUserCnt;
          cur.open += r.msgChatUserCnt;
          cur.leads +=
            r.msgLeadsUserCnt + r.serviceCardLeadsUserCnt +
            r.bookCompLeadsUserCnt + r.wechatLeadsUserCnt;
          toolAgg.set(r.belongUserId, cur);
        }
        let clueHit = 0;
        for (const [belong, v] of toolAgg) {
          const accId = authorToId.get(belong);
          if (accId == null || !idSet.has(accId)) continue;
          clueHit += 1;
          bump(accId, (a) => {
            a.pm_inquiries = v.enter;
            a.pm_openings = v.open;
            a.pm_leads = v.leads;
          });
        }
        if (clueHit) metric_source += '+pro_clue_tool_stat';

      // 点赞/收藏/评论/分享/CES：聚光「商业内容管理」按笔记累计口径（KoxNote 行由
      // tools/spark/sync-juguang-content.cjs 经 partner→聚光 链路覆盖式维护，不随日期窗口变化）
      const cumNotes = await this.prisma.koxNote.findMany({
        where: { brandId: 6 },
        select: {
          accountId: true,
          authorName: true,
          likes: true,
          collects: true,
          comments: true,
          shares: true,
          followCount: true,
        },
      });
      const cumAgg = new Map<
        number,
        { likes: number; collects: number; comments: number; shares: number; ces: number }
      >();
      for (const n of cumNotes) {
        const accId =
          n.accountId != null && idSet.has(n.accountId)
            ? n.accountId
            : n.authorName
              ? nameToId.get(n.authorName) ?? null
              : null;
        if (accId == null) continue;
        const cur = cumAgg.get(accId) ?? { likes: 0, collects: 0, comments: 0, shares: 0, ces: 0 };
        cur.likes += n.likes;
        cur.collects += n.collects;
        cur.comments += n.comments;
        cur.shares += n.shares;
        cur.ces += calcCes(n.likes, n.collects, n.comments, n.shares, n.followCount);
        cumAgg.set(accId, cur);
      }
      for (const [accId, v] of cumAgg) {
        if (!idSet.has(accId)) continue;
        bump(accId, (a) => {
          a.likes = v.likes;
          a.collects = v.collects;
          a.comments = v.comments;
          a.shares = v.shares;
          a.ces = v.ces;
        });
      }
      if (cumAgg.size) metric_source += '+notes_cum_likes';
    } else if (brandId === 5) {
      // Morgandada(5)：
      // 私信进线/开口/留资 = MCC 员工矩阵→员工数据明细（SparkStaffUserDaily 逐日×员工号求和，
      // 2026-10-22 客户拍板，与区域数据分析同源；日增量行，平台 T+1 出数，库存自 2026-10-06 起）。
      // 归属：userId↔authorUrl 主页 uid 优先，昵称/员工名/运营人兜底（23/23 全覆盖）。
      const staffRows = await this.prisma.sparkStaffUserDaily.findMany({
        where: { brandId: 5, statDate: { gte: start, lte: end } },
        select: {
          userId: true, staffName: true, nickname: true,
          messageOpenCnt: true, messageDrivingOpenCnt: true, msgLeadsNum: true,
        },
      });
      const uidToIdS = new Map<string, number>();
      for (const a of accounts) {
        const uid = (a.authorUrl ?? '').match(/\/profile\/([0-9a-zA-Z]+)$/)?.[1];
        if (uid) uidToIdS.set(uid, a.id);
      }
      const nickToIdS = new Map(accounts.map((a) => [a.nickname, a.id]));
      const opToIdS = new Map(
        accounts.filter((a) => a.operatorName).map((a) => [a.operatorName as string, a.id]),
      );
      const staffByAcc = new Map<number, { enter: number; open: number; leads: number }>();
      let staffHit = 0;
      for (const r of staffRows) {
        const accId =
          uidToIdS.get(r.userId) ??
          (r.nickname ? nickToIdS.get(r.nickname) : undefined) ??
          (r.staffName ? nickToIdS.get(r.staffName) : undefined) ??
          (r.staffName ? opToIdS.get(r.staffName) : undefined) ??
          null;
        if (accId == null || !idSet.has(accId)) continue;
        staffHit += 1;
        const cur = staffByAcc.get(accId) ?? { enter: 0, open: 0, leads: 0 };
        cur.enter += r.messageOpenCnt;
        cur.open += r.messageDrivingOpenCnt;
        cur.leads += r.msgLeadsNum;
        staffByAcc.set(accId, cur);
      }
      for (const [accId, v] of staffByAcc) {
        bump(accId, (a) => {
          // 覆盖上方 notes 循环的笔记私信快照累计值（快照口径保留给总览/投流 hero）
          a.pm_inquiries = v.enter;
          a.pm_openings = v.open;
          a.pm_leads = v.leads;
        });
      }
      if (staffHit) metric_source += '+staff_matrix_belong';

      // 广告/自然线索拆分 = 线索管理→线索分析 按归属账户（留资主列已切员工数据明细口径）
      const clueRows = await this.prisma.clueAnalysisDaily.findMany({
        where: { brandId: 5, day: { gte: start, lte: end } },
        select: { subUserId: true, subUserName: true, clueCnt: true, adsClueCnt: true, natureClueCnt: true },
      });
      const authorToIdC = new Map(
        accounts.filter((a) => a.authorId).map((a) => [a.authorId as string, a.id]),
      );
      const nickToIdC = new Map(accounts.map((a) => [a.nickname, a.id]));
      const storeToIdC = new Map(
        accounts.filter((a) => a.storeName).map((a) => [a.storeName as string, a.id]),
      );
      let clueHit = 0;
      // MorganDaDa 官号（主账户）行：线索分析的账号维度含主账户行、不归属任何 KOS 账号，
      // 单独计数供代理商总览/员工矩阵补「官号」行（2026-10-23 客户要求）；官号 UID 存在停用的主账号上
      const officialUid = (
        await this.prisma.kosAccount.findFirst({
          where: { brandId: 5, nickname: 'MorganDaDa' },
          select: { authorId: true },
        })
      )?.authorId;
      const clueByAcc = new Map<number, { c: number; ad: number; nature: number }>();
      for (const r of clueRows) {
        const accId =
          (r.subUserId ? authorToIdC.get(r.subUserId) : undefined) ??
          (r.subUserName ? nickToIdC.get(r.subUserName) : undefined) ??
          (r.subUserName ? storeToIdC.get(r.subUserName) : undefined) ??
          null;
        if (accId == null || !idSet.has(accId)) {
          if (officialUid && r.subUserId === officialUid) officialClue += r.clueCnt;
          continue;
        }
        const cur = clueByAcc.get(accId) ?? { c: 0, ad: 0, nature: 0 };
        cur.c += r.clueCnt;
        cur.ad += r.adsClueCnt;
        cur.nature += r.natureClueCnt;
        clueByAcc.set(accId, cur);
      }
      for (const [accId, v] of clueByAcc) {
        clueHit += 1;
        bump(accId, (a) => {
          // 广告线索=商业+自然（线索分析「新增线索」合计，2026-10-23 客户拍板三数合一）
          a.pm_leads_total = v.c;
          a.pm_leads_ad = v.ad;
          a.pm_leads_nature = v.nature;
        });
      }
      if (clueHit) metric_source += '+clue_analysis_belong';
    } else {
      const campRows = await this.prisma.koxCampaignDailyStat.findMany({
        where: {
          brandId,
          accountKind: 'kos_author',
          statDate: { gte: start, lte: end },
        },
        select: { brandUserName: true, messageConsult: true, msgChatUserCnt: true, msgLeadsNum: true },
      });
      const campAgg = new Map<number, { inq: number; open: number; leads: number }>();
      for (const r of campRows) {
        const accId = r.brandUserName ? nameToId.get(r.brandUserName) : null;
        if (accId == null || !idSet.has(accId)) continue;
        const cur = campAgg.get(accId) ?? { inq: 0, open: 0, leads: 0 };
        cur.inq += r.messageConsult;
        cur.open += r.msgChatUserCnt;
        cur.leads += r.msgLeadsNum;
        campAgg.set(accId, cur);
      }
      for (const [accId, v] of campAgg) {
        bump(accId, (a) => {
          a.pm_inquiries = v.inq;
          a.pm_openings = v.open;
          a.pm_leads = v.leads;
        });
      }
      if (campRows.length) {
        metric_source += '+leyoon_daily';
      }
    }

    const rows = accounts.map((a) => {
      const g = aggById.get(a.id) ?? blank();
      const tier: KosTierMeta = classifyTier(g.pm_leads, days);
      return {
        account_id: a.id,
        author_id: a.authorId,
        nickname: a.nickname,
        avatar: a.avatar,
        account_type: a.accountType,
        account_tag: a.accountTag,
        region_name: a.regionName,
        province_name: (a.areaName ?? '').split('·')[0] || null,
        store_name: a.storeName,
        store_code: a.storeCode,
        note_quality: a.noteQuality,
        fans: a.fans,
        author_url: a.authorUrl,
        item_cnt: g.item_cnt,
        exposure_sum: g.exposure,
        view_sum: g.view,
        interaction_sum: g.interaction,
        likes_sum: g.likes,
        collects_sum: g.collects,
        comments_sum: g.comments,
        shares_sum: g.shares,
        ces: g.ces,
        fans_gained: g.fans_gained,
        fans_rate: g.view ? Math.round((g.fans_gained / g.view) * 10000) / 100 : 0,
        pm_inquiries: g.pm_inquiries,
        pm_openings: g.pm_openings,
        pm_leads: g.pm_leads,
        pm_leads_ad: g.pm_leads_ad,
        pm_leads_nature: g.pm_leads_nature,
        pm_leads_total: g.pm_leads_total,
        total_leads: null,
        service_card_leads: null,
        wecom_copy_leads: null,
        weekly_leads: Math.round((g.pm_leads / (days / 7)) * 100) / 100,
        tier_key: tier.key,
        tier_label: tier.label,
        tier_rank: tier.rank,
        tier_color: tier.color,
      };
    });

    const METRICS = [
      'pm_leads',
      'pm_leads_total',
      'pm_inquiries',
      'pm_openings',
      'exposure_sum',
      'view_sum',
      'interaction_sum',
      'ces',
      'item_cnt',
      'likes_sum',
      'collects_sum',
      'comments_sum',
      'shares_sum',
      'note_quality',
      'fans_gained',
    ] as const;
    // Morgandada 默认指标=广告线索（商业+自然合计，2026-10-23 客户拍板三数合一）；其余品牌默认留资数
    const defaultMetric = brandId === 5 ? 'pm_leads_total' : 'pm_leads';
    const metric = (METRICS as readonly string[]).includes(query.metric ?? '')
      ? (query.metric as (typeof METRICS)[number])
      : (defaultMetric as (typeof METRICS)[number]);
    // 列头点击排序（2026-10-27）：metric 命中白名单即按其排序，order 支持 asc/desc（默认降序）；
    // 未传 metric 时维持原口径「留资数从多到少」纯降序
    const order = query.order === 'asc' ? 'asc' : 'desc';
    const explicitSort = (query.metric ?? '') !== '' && (METRICS as readonly string[]).includes(query.metric ?? '');
    rows.sort((a, b) => {
      if (!explicitSort) {
        return metric === 'pm_leads' || metric === 'pm_leads_total'
          ? b[metric] - a[metric] || a.tier_rank - b.tier_rank
          : (b[metric] ?? 0) - (a[metric] ?? 0) || b.pm_leads - a.pm_leads;
      }
      const diff =
        order === 'asc'
          ? (a[metric] ?? 0) - (b[metric] ?? 0)
          : (b[metric] ?? 0) - (a[metric] ?? 0);
      return diff || b.pm_leads - a.pm_leads;
    });

    const tierStat = KOS_TIERS.map((t) => ({
      key: t.key,
      label: t.label,
      color: t.color,
      count: rows.filter((r) => r.tier_key === t.key).length,
    }));

    return {
      start,
      end,
      days,
      metric,
      metric_source,
      total: rows.length,
      page,
      page_size: pageSize,
      tier_stat: tierStat,
      official_pm_leads_total: officialClue,
      region_facets: [
        ...new Set(
          accounts.map((a) => a.regionName).filter((r): r is string => !!r),
        ),
      ].sort(),
      tag_facets: [
        ...new Set(
          accounts.map((a) => a.accountTag).filter((t): t is string => !!t),
        ),
      ],
      metric_note: metric_source.startsWith('weekly_snapshot')
        ? '本周数据为客户周度表权威口径快照（总留资=私信留资+服务卡留资+个微复制留资；消耗=笔记投流消耗）；分层为周表留资分层'
          : metric_source.includes('staff_matrix_belong')
          ? '私信进线/开口=员工矩阵→员工数据明细按所选区间逐日求和（2026-10-22 客户拍板；员工号数据平台 T+1 出数，2026-10-06 起有数）；私信线索=商业线索+自然线索（线索管理→线索分析按归属账户合计，2026-10-23 客户拍板三数合一，私信留资不再单列）；内容指标=笔记周期累计口径；分层=周度留资折算'
          : metric_source.includes('leyoon_daily')
          ? `私信进线/开口/留资=乐允投放报表按所选区间逐日聚合（数据自 2026-01-07 起，随区间真实变化）${metric_source.includes('pro_staff') ? '；内容指标=专业号窗口快照' : '；内容指标=笔记周期累计口径'}；分层=周度留资折算`
            : metric_source.startsWith('pro_staff')
              ? `内容指标=专业号员工矩阵窗口快照（发布/曝光/阅读/互动，快照 ${metric_source.match(/statDate=([\d-]+)/)?.[1] || '无匹配分区'}，每日自动同步）；进线/开口/留资=客户管理获客工具统计按日×账号求和（留资含私信+服务卡+企微+落地页+个微复制等全部组件）；赞/藏/评/CES=聚光「商业内容管理」按笔记累计口径；分层=周度留资折算`
            : '留资=笔记私信留资（含投流）；分层=S级头部按月度留资≥200（任意周期归一月度）；其余头部/高潜/腰部/尾部按周度留资折算',
      list: rows.slice((page - 1) * pageSize, page * pageSize),
    };
  }

  /** 东风·经销商快照排行（旧系统导出聚合，真实完成度/得分） */
  async dealerSnapshot(query: { brandId?: string; statMonth?: string; mode?: string }) {
    if (query.mode === 'live') return this.dealerLive(query);
    const brandId = query.brandId ? Number(query.brandId) : 7;
    const months = await this.prisma.koxDealerSnapshot.findMany({
      where: { brandId },
      distinct: ['statMonth'],
      select: { statMonth: true },
      orderBy: { statMonth: 'desc' },
    });
    const statMonth = query.statMonth || months[0]?.statMonth || undefined;
    const rows = await this.prisma.koxDealerSnapshot.findMany({
      where: { brandId, ...(statMonth ? { statMonth } : {}) },
      orderBy: { score: 'desc' },
    });
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
    const tierCount: Record<string, number> = { 头部: 0, 腰部: 0, 尾部: 0, 沉默: 0 };
    for (const r of rows) {
      const t = r.tier ?? '沉默';
      tierCount[t] = (tierCount[t] ?? 0) + 1;
    }
    const wavg = (f: (r: (typeof rows)[number]) => number | null) => {
      const valid = rows.filter((r) => f(r) != null);
      const total = valid.reduce((s, r) => s + r.accountCnt, 0);
      return total ? Math.round((valid.reduce((s, r) => s + (f(r) ?? 0) * r.accountCnt, 0) / total) * 10) / 10 : 0;
    };
    return {
      stat_month: statMonth ?? null,
      stat_months: months.map((m) => m.statMonth).filter((m): m is string => !!m),
      tier_stat: tierCount,
      summary: {
        dealer_cnt: rows.length,
        account_cnt: sum((r) => r.accountCnt),
        publish_cnt: sum((r) => r.publishCnt),
        content_pct: wavg((r) => (r.contentPct != null ? Number(r.contentPct) : null)),
        exposure: sum((r) => r.exposure),
        inquiries: sum((r) => r.inquiries),
        openings: sum((r) => r.openings),
        leads: sum((r) => r.leads),
        deals: sum((r) => r.deals),
        avg_exposure_per_note: sum((r) => r.publishCnt)
          ? Math.round((sum((r) => r.exposure) / sum((r) => r.publishCnt)) * 10) / 10
          : 0,
        interaction_rate: 0,
      },
      list: rows.map((r, i) => ({
        rank: i + 1,
        dealer_name: r.dealerName,
        region_name: r.regionName,
        city_name: r.cityName,
        tier: r.tier,
        score: r.score != null ? Number(r.score) : 0,
        account_cnt: r.accountCnt,
        publish_cnt: r.publishCnt,
        content_pct: r.contentPct != null ? Number(r.contentPct) : 0,
        exposure: r.exposure,
        exposure_pct: r.exposurePct != null ? Number(r.exposurePct) : 0,
        inquiries: r.inquiries,
        openings: r.openings,
        leads: r.leads,
        leads_pct: r.leadsPct != null ? Number(r.leadsPct) : 0,
        deals: r.deals,
        deals_pct: r.dealsPct != null ? Number(r.dealsPct) : 0,
      })),
    };
  }

  /**
   * 经销商排行·实时聚合（星火笔记 × 门店账号，按自然月窗口）
   * 分层（月度留资）：头部 ≥20 ｜ 腰部 5–19 ｜ 尾部 1–4 ｜ 沉默 0
   * 综合得分 = 内容分（有发布账号占比）×40% + 留资分（店留资 / 最高店 ×100）×60%
   * 曝光/留资/成交完成度无目标值口径 → null（前端显示 —）
   */
  private async dealerLive(query: { brandId?: string; statMonth?: string }) {
    const brandId = query.brandId ? Number(query.brandId) : 7;
    const now = new Date();
    const bj = new Date(now.getTime() + 8 * 3600 * 1000);
    const month =
      query.statMonth ??
      `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}`;
    const start = new Date(`${month}-01T00:00:00.000+08:00`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);

    const months: string[] = [];
    for (let i = 0; i < 6; i++) {
      const d = new Date(start);
      d.setUTCMonth(d.getUTCMonth() - i);
      months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    }

    const accounts = await this.prisma.kosAccount.findMany({
      where: { brandId, status: 'enabled' },
      select: { id: true, nickname: true, storeName: true, regionName: true, areaName: true },
    });
    const grouped = await this.prisma.koxNote.groupBy({
      by: ['accountId'],
      where: { brandId, publishTime: { gte: start, lt: end } },
      _count: { _all: true },
      _sum: {
        exposure: true,
        views: true,
        likes: true,
        comments: true,
        collects: true,
        shares: true,
        pmInquiries: true,
        pmOpenings: true,
        pmLeads: true,
      },
    });
    const noteMap = new Map(grouped.map((g) => [g.accountId, g]));

    const dealers = new Map<
      string,
      {
        region: string | null; city: string | null; accounts: number; published: number;
        publishCnt: number; exposure: number; viewSum: number; interaction: number;
        inquiries: number; openings: number; leads: number;
      }
    >();
    for (const a of accounts) {
      const name = a.storeName || a.nickname;
      const d =
        dealers.get(name) ??
        {
          region: a.regionName, city: a.areaName, accounts: 0, published: 0,
          publishCnt: 0, exposure: 0, viewSum: 0, interaction: 0,
          inquiries: 0, openings: 0, leads: 0,
        };
      d.accounts += 1;
      const g = noteMap.get(a.id);
      if (g) {
        d.published += 1;
        d.publishCnt += g._count._all;
        d.exposure += g._sum.exposure ?? 0;
        d.viewSum += g._sum.views ?? 0;
        d.interaction += (g._sum.likes ?? 0) + (g._sum.comments ?? 0) + (g._sum.collects ?? 0) + (g._sum.shares ?? 0);
        d.inquiries += g._sum.pmInquiries ?? 0;
        d.openings += g._sum.pmOpenings ?? 0;
        d.leads += g._sum.pmLeads ?? 0;
      }
      dealers.set(name, d);
    }

    const maxLeads = Math.max(1, ...[...dealers.values()].map((d) => d.leads));
    const tierOf = (leads: number) => (leads >= 20 ? '头部' : leads >= 5 ? '腰部' : leads >= 1 ? '尾部' : '沉默');
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const rows = [...dealers.entries()]
      .map(([name, d]) => {
        const contentPct = d.accounts ? Math.round((d.published / d.accounts) * 1000) / 10 : 0;
        const leadsScore = (d.leads / maxLeads) * 100;
        const score = r1(contentPct * 0.4 + leadsScore * 0.6);
        return {
          dealer_name: name,
          region_name: d.region,
          city_name: d.city,
          tier: tierOf(d.leads),
          score,
          account_cnt: d.accounts,
          publish_cnt: d.publishCnt,
          content_pct: contentPct,
          exposure: d.exposure,
          exposure_pct: null,
          inquiries: d.inquiries,
          openings: d.openings,
          leads: d.leads,
          leads_pct: null,
          deals: null,
          deals_pct: null,
        };
      })
      .sort((a, b) => b.score - a.score);

    const tierCount: Record<string, number> = { 头部: 0, 腰部: 0, 尾部: 0, 沉默: 0 };
    for (const r of rows) tierCount[r.tier] += 1;
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
    const totalAccounts = sum((r) => r.account_cnt);
    const totalPublish = sum((r) => r.publish_cnt);
    const wavgContent = totalAccounts
      ? r1(sum((r) => r.content_pct * r.account_cnt) / totalAccounts)
      : 0;

    return {
      mode: 'live',
      stat_month: month,
      stat_months: months,
      tier_stat: tierCount,
      summary: {
        dealer_cnt: rows.length,
        account_cnt: totalAccounts,
        publish_cnt: totalPublish,
        content_pct: wavgContent,
        exposure: sum((r) => r.exposure),
        inquiries: sum((r) => r.inquiries),
        openings: sum((r) => r.openings),
        leads: sum((r) => r.leads),
        deals: 0,
        avg_exposure_per_note: totalPublish ? r1(sum((r) => r.exposure) / totalPublish) : 0,
        interaction_rate: 0,
      },
      list: rows.map((r, i) => ({ rank: i + 1, ...r })),
    };
  }

  /** 东风·区域投放：live=星火组织级真实派生（单行「全国」，大区拆分星火暂不支持）；缺省=旧系统导出快照 */
  async regionAdSnapshot(query: { brandId?: string; mode?: string; start?: string; end?: string }) {
    const brandId = Number(query.brandId ?? 7) || 7;
    if (query.mode === 'live') {
      const end = query.end
        ? new Date(`${query.end}T23:59:59.999+08:00`)
        : new Date();
      const start = query.start
        ? new Date(`${query.start}T00:00:00.000+08:00`)
        : new Date(end.getTime() - 29 * 86400000);
      const g = await this.prisma.koxCampaignDailyStat.aggregate({
        where: { brandId, statDate: { gte: start, lte: end } },
        _sum: { fee: true, messageConsult: true, msgChatUserCnt: true, msgLeadsNum: true },
      });
      const fee = Number(g._sum.fee ?? 0);
      const enter = g._sum.messageConsult ?? 0;
      const open = g._sum.msgChatUserCnt ?? 0;
      const leads = g._sum.msgLeadsNum ?? 0;
      const r2v = (v: number) => Math.round(v * 100) / 100;
      return {
        mode: 'live',
        ad_source: 'spark_campaign',
        metric_note: '合计=星火聚光投流组织级数据（T+1）；星火暂不支持按大区拆分投放，大区维度待开通后展示',
        list: [
          {
            region: '全国',
            fee,
            account_cnt: null,
            note_cnt: null,
            reply_rate: null,
            inquiries: enter,
            openings: open,
            leads,
            open_rate: enter ? r2v((open / enter) * 100) : null,
            open_lead_rate: enter ? r2v((leads / enter) * 100) : null,
            inquiry_cost: enter ? r2v(fee / enter) : null,
            open_cost: open ? r2v(fee / open) : null,
            lead_cost: leads ? r2v(fee / leads) : null,
          },
        ],
      };
    }
    const rows = await this.prisma.koxRegionAdSnapshot.findMany({
      where: { brandId },
      orderBy: { fee: 'desc' },
    });
    return {
      list: rows.map((r, i) => ({
        rank: i + 1,
        region: r.regionName,
        fee: Number(r.fee),
        account_cnt: r.accountCnt,
        note_cnt: r.noteCnt,
        reply_rate: r.replyRate != null ? Number(r.replyRate) : null,
        inquiries: r.inquiries,
        openings: r.openings,
        leads: r.leads,
        open_rate: r.openRate != null ? Number(r.openRate) : null,
        open_lead_rate: r.openLeadRate != null ? Number(r.openLeadRate) : null,
        inquiry_cost: r.inquiryCost != null ? Number(r.inquiryCost) : null,
        open_cost: r.openCost != null ? Number(r.openCost) : null,
        lead_cost: r.leadCost != null ? Number(r.leadCost) : null,
      })),
      metric_note: '数据源=旧系统导出快照（投放明细为账号维度 TOP20 汇总口径）',
    };
  }

  async importAccounts(rows: ImportAccountRow[], dryRun = false) {
    let added = 0;
    let updated = 0;
    let removed = 0;
    const errors: { row: number; msg: string }[] = [];
    const removedList: { authorId: string; nickname: string | null }[] = [];

    const clean = (v?: unknown) => {
      const s = (v ?? '').toString().trim();
      return s && s !== '无' ? s : null;
    };

    // 文件内 UID 去重：同一 UID 保留最后一行（最新信息为准）
    const byUid = new Map<string, { row: ImportAccountRow; rowNo: number }>();
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const authorId = (r.authorId ?? '').toString().trim();
      const rowNo = i + 2;
      if (!authorId) {
        errors.push({ row: rowNo, msg: '缺少账号UID' });
        continue;
      }
      byUid.set(authorId, { row: r, rowNo });
    }

    const classification: { authorId: string; action: 'create' | 'update' }[] = [];
    const brandIds = new Set<number>();

    for (const [authorId, { row: r, rowNo }] of byUid) {
      const type = (r.accountType ?? '').toString().trim().toUpperCase();
      if (type && !['KOS', 'KOB', 'KOC'].includes(type)) {
        errors.push({ row: rowNo, msg: `账号类型非法：${type}` });
        continue;
      }

      const area =
        [clean(r.region), clean(r.province), clean(r.city)]
          .filter(Boolean)
          .join('·') || null;
      const regionName = clean(r.regionName) ?? clean(r.region);
      const saleArea = clean(r.saleArea);
      const storeName = clean(r.storeName);
      const nickname = clean(r.nickname);
      const operatorName = clean(r.operatorName);
      const operatorMobile = clean(r.operatorMobile);
      const accountTag = clean(r.accountTag);
      const fansNum = Number(r.fans);

      const rowBrandId = Number(r.brandId);
      const hasBrand = Number.isInteger(rowBrandId) && rowBrandId > 0;
      if (hasBrand) brandIds.add(rowBrandId);

      // 底表同步语义：清单给了值的字段一律以清单为准覆盖；留空字段保留库内现值不清空
      const data: Record<string, unknown> = {};
      // 品牌归属随前端当前工作区走；重叠账号一并改判，否则导入后客户视图按品牌过滤仍不可见
      if (hasBrand) data.brandId = rowBrandId;
      if (type) data.accountType = type;
      if (regionName) data.regionName = regionName;
      if (saleArea) data.saleArea = saleArea;
      if (area) data.areaName = area;
      if (storeName) data.storeName = storeName;
      const authorUrl = clean(r.authorUrl);
      if (authorUrl) data.authorUrl = authorUrl;
      if (operatorName) data.operatorName = operatorName;
      if (operatorMobile) data.operatorMobile = operatorMobile;
      if (accountTag) data.accountTag = accountTag;
      if (Number.isFinite(fansNum) && fansNum >= 0) data.fans = Math.round(fansNum);

      const existing = await this.prisma.kosAccount.findUnique({
        where: { authorId },
      });
      if (existing) {
        if (nickname) data.nickname = nickname;
        // 曾被剔除/停用的账号重新出现在清单中 → 恢复生效
        if (existing.status !== 'enabled') data.status = 'enabled';
        classification.push({ authorId, action: 'update' });
        if (!dryRun) await this.prisma.kosAccount.update({ where: { authorId }, data });
        updated += 1;
      } else {
        // 新增：昵称 = Excel昵称 → 门店名 → UID
        data.nickname = nickname ?? storeName ?? authorId;
        data.accountType = type || 'KOS';
        data.platform = 'xhs';
        data.fans = data.fans ?? 0;
        classification.push({ authorId, action: 'create' });
        if (!dryRun) await this.prisma.kosAccount.create({ data: { authorId, ...data } as never });
        added += 1;
      }
    }

    // 底表同步语义：清单涉及的品牌内，enabled 且不在本清单中的账号 → 停用（剔除，可逆：
    // 重新出现在后续清单即恢复）。brandId 只取清单行携带值，绝不上溯其他品牌。
    if (brandIds.size) {
      const stale = await this.prisma.kosAccount.findMany({
        where: {
          brandId: { in: [...brandIds] },
          status: 'enabled',
          authorId: { notIn: [...byUid.keys()] },
        },
        select: { authorId: true, nickname: true },
      });
      if (!dryRun && stale.length) {
        await this.prisma.kosAccount.updateMany({
          where: { authorId: { in: stale.map((s) => s.authorId) } },
          data: { status: 'disabled' },
        });
      }
      removed = stale.length;
      removedList.push(...stale.map((s) => ({ authorId: s.authorId, nickname: s.nickname })));
    }

    return { total: rows.length, added, updated, removed, removedList, errors, classification };
  }

  /**
   * KOS 运营进度总览（特斯拉，按账号拆分）：专业号员工快照 × 账号归属
   * 内容完成度 = 周度篇数/3；进线完成度 = 周度进线/5；综合得分 = 内容40% + 留资60%
   */
  async proStaffProgress(query: {
    brandId?: string;
    start?: string;
    end?: string;
    tag?: string;
    regionName?: string;
    keyword?: string;
  }) {
    const end = query.end ? new Date(`${query.end}T23:59:59.999+08:00`) : new Date();
    const start = query.start
      ? new Date(`${query.start}T00:00:00.000+08:00`)
      : new Date(end.getTime() - 6 * 86400000);
    const brandId = query.brandId ? Number(query.brandId) : 6;
    const days = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / 86400000),
    );
    const weeklyNotesTarget = (3 * days) / 7;
    const weeklyEnterTarget = (5 * days) / 7;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const pct = (v: number, target: number) =>
      target > 0 ? Math.min(100, Math.round((v / target) * 100)) : 0;

    // 口径：整行内容指标 = 专业号员工矩阵窗口快照（发布/曝光/阅读/互动）；线索经营按归属账号三数
    // KoxNote 笔记口径弃用（星火 partner 通道停更，仅保留笔记级明细用途）
    // 账号基线=大区刷新对照表（192 户，与运营总览一致）
    // 账号标签支持多选：tag 传逗号分隔值（2026-10-28 客户要求；单值兼容旧调用）
    const tagFilter = (query.tag ?? '').split(',').map((t) => t.trim()).filter(Boolean);
    const accountWhere: Prisma.KosAccountWhereInput = {
      ...(brandId ? { brandId } : {}),
      ...(tagFilter.length ? { accountTag: { in: tagFilter } } : {}),
      ...(query.regionName ? { regionName: query.regionName } : {}),
      ...(query.keyword
        ? { nickname: { contains: query.keyword, mode: 'insensitive' } }
        : {}),
      status: 'enabled',
    };
    const accounts = await this.prisma.kosAccount.findMany({
      where: accountWhere,
      select: {
        id: true,
        authorId: true,
        nickname: true,
        avatar: true,
        storeName: true,
        regionName: true,
        accountTag: true,
      },
    });
    const nameToAcc = new Map(accounts.map((a) => [a.nickname, a]));

    interface ProAgg {
      item_cnt: number;
      exposure_sum: number;
      click_sum: number;
      interaction_sum: number;
      pm_inquiries: number;
      pm_openings: number;
      pm_leads: number;
      fee: number;
    }
    const blank = (): ProAgg => ({
      item_cnt: 0, exposure_sum: 0, click_sum: 0, interaction_sum: 0,
      pm_inquiries: 0, pm_openings: 0, pm_leads: 0, fee: 0,
    });
    const agg = new Map<number, ProAgg>();
    const bump = (accId: number, fn: (a: ProAgg) => void) => {
      let cur = agg.get(accId);
      if (!cur) { cur = blank(); agg.set(accId, cur); }
      fn(cur);
    };

    // 内容指标（客户指定 2026-10）：
    // 发布数 = 聚光「商业内容管理」逐笔记（A，notePublishTime∈窗口去重；归属=noteId→KoxNote.accountId 优先、
    //   authorName→基线昵称兜底，未匹配不入统计）
    // 曝光/阅读/互动 = 专业号「数据中心-员工数据」（E，dateType=4 逐日求和优先、三档快照回退）
    const contentNotes = await this.prisma.koxContentNoteDaily.findMany({
      where: { brandId: 6, day: { gte: start, lte: end } },
      select: {
        noteId: true, authorName: true, notePublishTime: true,
      },
    });
    const cNoteIds = [...new Set(contentNotes.map((c) => c.noteId))];
    const cNoteAcc = new Map<string, number | null>();
    for (let i = 0; i < cNoteIds.length; i += 500) {
      const chunk = cNoteIds.slice(i, i + 500);
      const metaRows = await this.prisma.koxNote.findMany({
        where: { brandId: 6, noteId: { in: chunk } },
        select: { noteId: true, accountId: true },
      });
      for (const m of metaRows) cNoteAcc.set(m.noteId, m.accountId);
    }
    const idToAccLocal = new Map(accounts.map((a) => [a.id, a]));
    const winStartDayP = dayKey08(start);
    const winEndDayP = dayKey08(end);
    const cAuthor = new Map<string, string | null>();
    const cPublished = new Set<string>();
    for (const c of contentNotes) {
      if (!cAuthor.has(c.noteId)) cAuthor.set(c.noteId, c.authorName);
      if (c.notePublishTime) {
        const pd = dayKey08(c.notePublishTime);
        if (pd >= winStartDayP && pd <= winEndDayP) cPublished.add(c.noteId);
      }
    }
    for (const noteId of cPublished) {
      const accId = cNoteAcc.get(noteId);
      const acc =
        (accId != null ? idToAccLocal.get(accId) : undefined) ??
        nameToAcc.get(cAuthor.get(noteId) ?? '');
      if (!acc) continue;
      bump(acc.id, (a) => {
        a.item_cnt += 1;
      });
    }
    // 曝光/阅读/互动：员工数据窗口（E）按账号聚合（userId↔authorId 精确匹配优先，昵称兜底）
    const authorToIdPro = new Map(
      accounts.filter((a) => a.authorId).map((a) => [a.authorId, a]),
    );
    const proMatrixP = await this.proMatrixSvc.proMatrix(brandId, start, end);
    if (proMatrixP) {
      for (const s of proMatrixP.rows) {
        const acc =
          (s.userId ? authorToIdPro.get(s.userId) : undefined) ??
          (s.nickName ? nameToAcc.get(s.nickName) : null);
        if (!acc) continue;
        bump(acc.id, (a) => {
          a.exposure_sum += s.socImpCnt;
          a.click_sum += s.socClickCnt;
          a.interaction_sum += s.socEnageCnt;
        });
      }
    }
    // 进线/开口/留资：专业号「客户管理（旧版）获客工具统计」按日×归属账号求和（G，与账号表现分析/区域数据同口径）
    const toolRowsP = await this.prisma.proClueToolStatDaily.findMany({
      where: { brandId, day: { gte: start, lte: end }, belongUserId: { not: '' } },
      select: {
        belongUserId: true, consultUserCnt: true, msgChatUserCnt: true, msgLeadsUserCnt: true,
        serviceCardLeadsUserCnt: true, qwAddLeadsUserCnt: true, bookCompLeadsUserCnt: true,
        landingPageLeadsUserCnt: true, wechatLeadsUserCnt: true, appCardLeadsUserCnt: true,
        otherLeadsUserCnt: true,
      },
    });
    const toolAggP = new Map<string, { enter: number; open: number; leads: number }>();
    for (const r of toolRowsP) {
      const cur = toolAggP.get(r.belongUserId) ?? { enter: 0, open: 0, leads: 0 };
      cur.enter += r.consultUserCnt;
      cur.open += r.msgChatUserCnt;
      cur.leads +=
        r.msgLeadsUserCnt + r.serviceCardLeadsUserCnt +
        r.bookCompLeadsUserCnt + r.wechatLeadsUserCnt;
      toolAggP.set(r.belongUserId, cur);
    }
    for (const [belong, v] of toolAggP) {
      const acc = authorToIdPro.get(belong);
      if (!acc) continue;
      bump(acc.id, (a) => {
        a.pm_inquiries = v.enter;
        a.pm_openings = v.open;
        a.pm_leads = v.leads;
      });
    }

    // 投流消耗（rtb_income）仍取乐允投放报表逐日（partner 通道口径）
    const campFeeRows = await this.prisma.koxCampaignDailyStat.findMany({
      where: {
        brandId,
        accountKind: 'kos_author',
        statDate: { gte: start, lte: end },
      },
      select: { brandUserName: true, fee: true },
    });
    for (const r of campFeeRows) {
      const acc = r.brandUserName ? nameToAcc.get(r.brandUserName) : null;
      if (!acc) continue;
      bump(acc.id, (a) => {
        a.fee = Math.round((a.fee + Number(r.fee)) * 100) / 100;
      });
    }

    let rows = accounts.map((a) => {
      const g = agg.get(a.id) ?? blank();
      const contentPct = pct(g.item_cnt, weeklyNotesTarget);
      const enterPct = pct(g.pm_inquiries, weeklyEnterTarget);
      const leadsPct = pct(g.pm_leads, weeklyEnterTarget);
      const tier = classifyTier(g.pm_leads, days);
      const ctr = g.exposure_sum ? r2((g.click_sum / g.exposure_sum) * 100) : 0;
      return {
        user_id: String(a.id),
        nickname: a.nickname,
        avatar: a.avatar,
        real_name: null,
        store_name: a.storeName ?? '未关联门店',
        region: a.regionName ?? '-',
        account_tag: a.accountTag ?? null,
        tier_key: tier.key,
        tier_label: tier.label,
        tier_color: tier.color,
        item_cnt: g.item_cnt,
        content_pct: contentPct,
        exposure_sum: g.exposure_sum,
        click_sum: g.click_sum,
        ctr,
        interaction_sum: g.interaction_sum,
        pm_leads: g.pm_leads,
        pm_inquiries: g.pm_inquiries,
        enter_pct: enterPct,
        pm_openings: g.pm_openings,
        leads_pct: leadsPct,
        rtb_income: g.fee,
        score: Math.round(contentPct * 0.4 + leadsPct * 0.6),
      };
    });

    // 排序（客户指定 2026-10）：默认留资数从多到少（同分按综合得分）
    rows.sort((a, b) => b.pm_leads - a.pm_leads || b.score - a.score || b.item_cnt - a.item_cnt);

    const tierStat = KOS_TIERS.map((t) => ({
      key: t.key,
      label: t.label,
      color: t.color,
      count: rows.filter((r) => r.tier_key === t.key).length,
    }));
    return {
      days,
      date_type: null,
      stat_date: null,
      caliber: 'juguang_content_publish+pro_staff_matrix+pro_clue_tool_stat',
      metric_note:
        '发布数=聚光「商业内容管理」按发布时间窗口去重（A）；曝光/阅读/互动=专业号「数据中心-员工数据」按窗口取数（E，逐日求和优先/三档快照回退）；进线/开口/留资=客户管理（旧版）获客工具统计按日×账号求和（G）；排序默认留资数从多到少',
      weekly_notes_target: weeklyNotesTarget,
      weekly_enter_target: weeklyEnterTarget,
      total: rows.length,
      rows,
      tier_stat: tierStat,
    };
  }
}

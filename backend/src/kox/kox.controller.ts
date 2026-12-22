import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ImportAccountRow, KoxService } from './kox.service';
import { AiPushService, PartnerPushCookieExpiredError } from './ai-push.service';
import { NoteAnalysisService } from './note-analysis.service';

@Controller()
@UseGuards(JwtAuthGuard)
export class KoxController {
  constructor(
    private koxService: KoxService,
    private aiPushService: AiPushService,
    private noteAnalysisService: NoteAnalysisService,
  ) {}

  @Get('kox/ai-push/overview')
  aiPushOverview(
    @Query()
    query: { brandId?: string; start?: string; end?: string; topic?: string },
  ) {
    const brandId = query.brandId ? Number(query.brandId) : 6;
    return this.aiPushService.overview(brandId, query.start, query.end, query.topic);
  }

  /** 单篇笔记四维拆解（标题/内容/文末引导/配图），结果落库缓存，refresh 强制重算 */
  @Post('kox/ai-push/analyze')
  analyzeNote(@Body() body: { brandId?: number; noteId?: string; refresh?: boolean }) {
    if (!body?.noteId) throw new BadRequestException('noteId 不能为空');
    const brandId = body.brandId ?? 6;
    return this.noteAnalysisService.analyzeNote(brandId, body.noteId, body.refresh === true);
  }

  /** 优质笔记共性拆解（优质 = 曝光+阅读+互动综合分 Top10），12h 缓存 */
  @Post('kox/ai-push/analyze-top')
  analyzeTop(@Body() body: { brandId?: number; start?: string; end?: string; topic?: string; refresh?: boolean }) {
    const brandId = body?.brandId ?? 6;
    return this.noteAnalysisService.analyzeTop(brandId, body?.start, body?.end, body?.topic, body?.refresh === true);
  }

  /** 按内容目标（种草/转化）的板块拆解：该目标全量笔记综合分 Top10 的共性公式，12h 缓存 */
  @Post('kox/ai-push/analyze-goal')
  analyzeGoal(@Body() body: { brandId?: number; goal?: string; refresh?: boolean }) {
    if (!body?.goal) throw new BadRequestException('goal 不能为空');
    const brandId = body.brandId ?? 6;
    return this.noteAnalysisService.analyzeGoal(brandId, body.goal, body.refresh === true);
  }

  /** AI 目标分类兜底：底表未命中的已发布笔记判种草/转化（批量回补用，limit 控单轮抓取量 1~80）。
   *  titleOnly=true 时只按标题分类不抓页面（XHS 限流期间的先手覆盖），拿不准的留空待正文精分 */
  @Post('kox/ai-push/classify-goals')
  classifyGoals(@Body() body: { brandId?: number; limit?: number; titleOnly?: boolean }) {
    const brandId = body?.brandId ?? 6;
    const limit = Math.min(80, Math.max(1, Number(body?.limit) || 25));
    return this.noteAnalysisService.classifyGoals(brandId, limit, body?.titleOnly === true);
  }

  @Post('kox/ai-push/sync')
  async aiPushSync(@Body() body: { brandId?: number }) {
    const brandId = body?.brandId ?? 6;
    try {
      return await this.aiPushService.sync(brandId);
    } catch (e) {
      // 拉取源登录态失效：API 内自动重登再重试一次（与 cron 包装脚本同款自愈，
      // 让页面「同步推送记录」按钮在失效窗口内也能一键恢复，而不是干报错）
      const msg = (e as Error).message;
      if (e instanceof PartnerPushCookieExpiredError || /未配置|登录态已失效/.test(msg)) {
        const healed = await this.aiPushService.reloginPushSource(brandId);
        if (healed) {
          try {
            return await this.aiPushService.sync(brandId);
          } catch (e2) {
            await this.aiPushService.recordSyncError(brandId, (e2 as Error).message);
            return { error: (e2 as Error).message };
          }
        }
      }
      await this.aiPushService.recordSyncError(brandId, msg);
      return { error: msg };
    }
  }

  @Get('kox/accounts')
  accounts(
    @Query()
    query: {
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
    },
  ) {
    return this.koxService.accounts(query);
  }

  @Post('kox/accounts')
  createAccount(@Body() dto: { nickname: string } & Record<string, unknown>) {
    return this.koxService.createAccount(dto as never);
  }

  @Post('kox/accounts/import')
  importAccounts(
    @Body() dto: { accounts: ImportAccountRow[]; dryRun?: boolean },
  ) {
    if (!Array.isArray(dto.accounts) || dto.accounts.length === 0) {
      throw new BadRequestException('accounts 不能为空');
    }
    return this.koxService.importAccounts(dto.accounts, dto.dryRun === true);
  }

  @Put('kox/accounts/:id')
  updateAccount(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: Record<string, unknown>,
  ) {
    return this.koxService.updateAccount(id, dto as never);
  }

  @Delete('kox/accounts/:id')
  deleteAccount(@Param('id', ParseIntPipe) id: number) {
    return this.koxService.deleteAccount(id);
  }

  @Get('kox/overview')
  overview(
    @Query()
    query: {
      start?: string;
      end?: string;
      platform?: string;
      brandId?: string;
      accountTag?: string;
      regionName?: string;
    },
  ) {
    return this.koxService.overview(query);
  }

  @Get('kox/mdd/overview')
  mddOverview(@Query() query: { start?: string; end?: string; accountTag?: string; caliber?: string }) {
    return this.koxService.mddOverview(query);
  }

  @Get('kox/mdd/note-compliance')
  mddNoteCompliance(@Query() query: { start?: string; end?: string; state?: string }) {
    return this.koxService.mddNoteCompliance(query);
  }

  @Get('kox/region-analysis')
  regionAnalysis(
    @Query()
    query: {
      brandId?: string;
      start?: string;
      end?: string;
      accountType?: string;
    },
  ) {
    return this.koxService.regionAnalysis(query);
  }

  @Get('kox/pro-staff-progress')
  proStaffProgress(
    @Query()
    query: {
      brandId?: string;
      start?: string;
      end?: string;
      tag?: string;
      regionName?: string;
      keyword?: string;
    },
  ) {
    return this.koxService.proStaffProgress(query);
  }

  @Get('kox/account-ranking')
  accountRanking(
    @Query()
    query: {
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
    },
  ) {
    return this.koxService.accountRanking(query);
  }

  @Get('kox/dealer-snapshot')
  dealerSnapshot(@Query() query: { brandId?: string; statMonth?: string; mode?: string }) {
    return this.koxService.dealerSnapshot(query);
  }

  @Get('kox/region-ad-snapshot')
  regionAdSnapshot(@Query() query: { brandId?: string; mode?: string; start?: string; end?: string }) {
    return this.koxService.regionAdSnapshot(query);
  }

  @Get('kox/ranking')
  ranking(
    @Query()
    query: {
      dimension?: string;
      start?: string;
      end?: string;
      accountType?: string;
      platform?: string;
      brandId?: string;
      metric?: string;
      page?: string;
      page_size?: string;
    },
  ) {
    return this.koxService.ranking(query);
  }

  @Get('kox/notes')
  async notes(
    @Query()
    query: {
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
    },
  ) {
    const res = await this.koxService.notes(query);
    // 「AI笔记」标记：noteId 命中 partner 素材推送已发布集合（brand6 AI 笔记分析）
    // 响应经全局序列化为 snake_case（note_id），读写两种键兼容
    const brandId = query.brandId ? Number(query.brandId) : undefined;
    if (brandId === 6 && Array.isArray((res as { list?: unknown[] }).list)) {
      const ids = await this.aiPushService.aiNoteIdSet(brandId);
      for (const n of (res as { list: Array<{ noteId?: string; note_id?: string }> }).list) {
        const noteId = n.noteId ?? n.note_id;
        (n as { is_ai_note?: boolean }).is_ai_note = !!noteId && ids.has(noteId);
      }
    }
    return res;
  }

  @Get('kox/notes/summary')
  notesSummary(
    @Query()
    query: {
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
    },
  ) {
    return this.koxService.notesSummary(query);
  }

  @Get('kox/notes/wordcloud')
  notesWordcloud(
    @Query()
    query: {
      brandId?: string;
      start?: string;
      end?: string;
      category?: string;
      modelTag?: string;
      keyword?: string;
      author?: string;
      source?: string;
    },
  ) {
    return this.koxService.notesWordcloud(query);
  }

  @Get('kox/tasks')
  tasks(@Query() query: { page?: string; page_size?: string; status?: string }) {
    return this.koxService.tasks(query);
  }

  @Post('kox/tasks')
  createTask(@Body() dto: Record<string, unknown>, @Req() req: Request) {
    const user = req.user as { id: number };
    return this.koxService.createTask(dto as never, user.id);
  }

  @Get('kox/tasks/:id')
  taskDetail(@Param('id', ParseIntPipe) id: number) {
    return this.koxService.taskDetail(id);
  }

  @Post('kox/tasks/:id/stop')
  stopTask(@Param('id', ParseIntPipe) id: number) {
    return this.koxService.stopTask(id);
  }

  @Get('kox/model-sales')
  modelSales(@Query() query: { month?: string }) {
    return this.koxService.modelSales(query);
  }
}

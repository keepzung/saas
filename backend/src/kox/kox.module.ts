import { Module } from '@nestjs/common';
import { BrandModule } from '../brand/brand.module';
import { ContentproModule } from '../contentpro/contentpro.module';
import { KoxController } from './kox.controller';
import { MddSalesController } from './mdd-sales.controller';
import { KoxService } from './kox.service';
import { KosTierService } from './kos-tier.service';
import { MddCategoryService } from './mdd-category.service';
import { ProMatrixService } from '../pro/pro-matrix.service';
import { AiPushService } from './ai-push.service';
import { NoteAnalysisService } from './note-analysis.service';

@Module({
  imports: [BrandModule, ContentproModule],
  controllers: [KoxController, MddSalesController],
  providers: [KoxService, KosTierService, MddCategoryService, ProMatrixService, AiPushService, NoteAnalysisService],
})
export class KoxModule {}

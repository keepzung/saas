-- AI 笔记分析：partner 素材推送拉取源配置 + 推送素材落库（特斯拉 brand6）
-- 手写迁移（本地 migrate dev 不可用，deploy.sh 姿势：先改 schema 再补本文件）

CREATE TABLE "PartnerPushConfig" (
    "id" SERIAL NOT NULL,
    "brandId" INTEGER NOT NULL DEFAULT 6,
    "cookie" TEXT NOT NULL DEFAULT '',
    "email" TEXT,
    "creatorName" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPushConfig_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PartnerPushConfig_brandId_key" ON "PartnerPushConfig"("brandId");

CREATE TABLE "PartnerPushNote" (
    "id" SERIAL NOT NULL,
    "brandId" INTEGER NOT NULL DEFAULT 6,
    "materialId" TEXT NOT NULL,
    "uploadBatchId" TEXT,
    "title" TEXT,
    "noteId" TEXT,
    "coverUrl" TEXT,
    "contentType" TEXT,
    "productionType" INTEGER,
    "pushStatus" INTEGER,
    "kosUserId" TEXT,
    "kosUserName" TEXT,
    "pushAccountId" TEXT,
    "pushAccountName" TEXT,
    "customerName" TEXT,
    "promotionIdentity" TEXT,
    "preReviewStatus" TEXT,
    "scheduledTime" TIMESTAMP(3),
    "publishTime" TIMESTAMP(3),
    "creatorName" TEXT,
    "lastOperatorName" TEXT,
    "lastOperateAt" TIMESTAMP(3),
    "rawJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPushNote_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PartnerPushNote_brandId_materialId_key" ON "PartnerPushNote"("brandId", "materialId");
CREATE INDEX "PartnerPushNote_brandId_noteId_idx" ON "PartnerPushNote"("brandId", "noteId");
CREATE INDEX "PartnerPushNote_brandId_kosUserId_idx" ON "PartnerPushNote"("brandId", "kosUserId");
CREATE INDEX "PartnerPushNote_brandId_pushStatus_idx" ON "PartnerPushNote"("brandId", "pushStatus");

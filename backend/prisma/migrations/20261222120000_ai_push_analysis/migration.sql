-- AI笔记分析结果缓存：单篇四维拆解 + 优质笔记共性拆解（额度敏感，结果落库重复点击不重算）
CREATE TABLE "PartnerPushAnalysis" (
    "id" SERIAL NOT NULL,
    "brandId" INTEGER NOT NULL DEFAULT 6,
    "cacheKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPushAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerPushAnalysis_cacheKey_key" ON "PartnerPushAnalysis"("cacheKey");

-- CreateIndex
CREATE INDEX "PartnerPushAnalysis_brandId_kind_idx" ON "PartnerPushAnalysis"("brandId", "kind");

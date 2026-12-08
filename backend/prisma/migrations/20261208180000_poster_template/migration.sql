-- 海报模板（管理员自定义：底图 + 图层 JSON；前台选模板填字，文字本地合成）
CREATE TABLE "PosterTemplate" (
    "id" SERIAL NOT NULL,
    "brandId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "backgroundUrl" TEXT,
    "bgColor" TEXT NOT NULL DEFAULT '#0f172a',
    "scenePrompt" TEXT,
    "allowAiBg" BOOLEAN NOT NULL DEFAULT false,
    "layers" JSONB NOT NULL,
    "previewUrl" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 99,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosterTemplate_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PosterTemplate_brandId_idx" ON "PosterTemplate"("brandId");

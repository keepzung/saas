-- AI笔记选题底表（《AI笔记选题类型》Excel 导入：标题→选题/人群映射）
CREATE TABLE "PartnerPushTopicRule" (
  "id" SERIAL PRIMARY KEY,
  "brandId" INTEGER NOT NULL DEFAULT 6,
  "title" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "audience" TEXT,
  "noteGoal" TEXT,
  "contentForm" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PartnerPushTopicRule_brandId_title_key" UNIQUE ("brandId", "title")
);

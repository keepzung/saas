-- AI 笔记分析：PartnerPushNote 加话题分类标签（底表导入的笔记→话题映射，筛选数据源）
ALTER TABLE "PartnerPushNote" ADD COLUMN "topicTags" TEXT[];
ALTER TABLE "PartnerPushNote" ALTER COLUMN "topicTags" SET DEFAULT '{}';
UPDATE "PartnerPushNote" SET "topicTags" = '{}' WHERE "topicTags" IS NULL;
ALTER TABLE "PartnerPushNote" ALTER COLUMN "topicTags" SET NOT NULL;

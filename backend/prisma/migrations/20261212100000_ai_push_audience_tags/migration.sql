-- AI笔记分析：目标人群标签（底表导入用，同步不触碰）
ALTER TABLE "PartnerPushNote" ADD COLUMN "audienceTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

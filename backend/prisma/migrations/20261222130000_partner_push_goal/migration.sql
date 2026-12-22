-- AI笔记分析：PartnerPushNote 加 goal 列（种草/转化，选题底表 noteGoal 按标题匹配写入）
ALTER TABLE "PartnerPushNote" ADD COLUMN "goal" TEXT;

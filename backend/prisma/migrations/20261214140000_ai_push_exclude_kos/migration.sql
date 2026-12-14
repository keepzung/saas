-- AI笔记分析排除账号名单（全国账户等，同步跳过+清理历史行）
ALTER TABLE "PartnerPushConfig" ADD COLUMN "excludeKosUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

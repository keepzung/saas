-- UID 核对：KOS 删帖后无重发替代的死链标注
ALTER TABLE "PartnerPushNote" ADD COLUMN "isDead" BOOLEAN NOT NULL DEFAULT false;

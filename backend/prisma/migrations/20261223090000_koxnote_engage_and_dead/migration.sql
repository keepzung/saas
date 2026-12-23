-- 2026-12-23 特斯拉笔记数据修复：
-- 1) 走查单日行补赞/评/藏/转分项（noteData 一直携带、此前漏存导致 KoxNote 分项冻结 12-03）
--    可空语义：NULL=该行由 stat-daily 子账户报表先写（无此口径），走查补空时填值
-- 2) KoxNote 删帖标记（walk 断流判定，热门内容/笔记排行页隐藏已删笔记）
ALTER TABLE "KoxContentNoteDaily" ADD COLUMN IF NOT EXISTS "likeNum" INTEGER;
ALTER TABLE "KoxContentNoteDaily" ADD COLUMN IF NOT EXISTS "cmtNum" INTEGER;
ALTER TABLE "KoxContentNoteDaily" ADD COLUMN IF NOT EXISTS "favNum" INTEGER;
ALTER TABLE "KoxContentNoteDaily" ADD COLUMN IF NOT EXISTS "shareNum" INTEGER;
ALTER TABLE "KoxNote" ADD COLUMN IF NOT EXISTS "isDead" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "KoxNote" ADD COLUMN IF NOT EXISTS "deadBy" TEXT;

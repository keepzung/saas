-- 创作策略「笔记选题」（策略规划表口径）：生成时以 #选题 话题标签自动追加到正文末尾
ALTER TABLE "WritingStrategy" ADD COLUMN "topic" TEXT;

ALTER TABLE "conversations" ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0;

WITH ranked AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "user_id" ORDER BY "updated_at" DESC, "id" DESC) - 1 AS position
  FROM "conversations"
  WHERE "archived_at" IS NULL
)
UPDATE "conversations" AS conversation
SET "sort_order" = ranked.position
FROM ranked
WHERE conversation."id" = ranked."id";

CREATE INDEX "conversations_user_id_archived_at_sort_order_idx"
ON "conversations"("user_id", "archived_at", "sort_order");

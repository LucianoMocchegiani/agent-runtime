CREATE TABLE "agent_usage_records" (
    "id" UUID NOT NULL,
    "turn_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "duration_ms" INTEGER NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "agent_usage_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_usage_records_user_id_turn_id_key" ON "agent_usage_records"("user_id", "turn_id");
CREATE INDEX "agent_usage_records_user_id_occurred_at_idx" ON "agent_usage_records"("user_id", "occurred_at");
CREATE INDEX "agent_usage_records_occurred_at_idx" ON "agent_usage_records"("occurred_at");

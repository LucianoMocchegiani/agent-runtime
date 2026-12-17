ALTER TABLE "agent_usage_records"
  DROP CONSTRAINT IF EXISTS "agent_usage_records_user_id_turn_id_key";
DROP INDEX IF EXISTS "agent_usage_records_user_id_turn_id_key";

ALTER TABLE "agent_usage_records"
  ADD COLUMN "request_id" UUID,
  ADD COLUMN "scope_id" TEXT,
  ADD COLUMN "period" TEXT,
  ADD COLUMN "period_start" TIMESTAMPTZ;
CREATE UNIQUE INDEX "agent_usage_records_request_id_key" ON "agent_usage_records"("request_id");
CREATE INDEX "agent_usage_records_scope_id_occurred_at_idx" ON "agent_usage_records"("scope_id", "occurred_at");
CREATE INDEX "agent_usage_records_scope_id_period_start_idx" ON "agent_usage_records"("scope_id", "period_start");

CREATE TABLE "ai_quota_buckets" (
  "scope_id" TEXT NOT NULL,
  "period_start" TIMESTAMPTZ NOT NULL,
  "period_end" TIMESTAMPTZ NOT NULL,
  "token_limit" BIGINT,
  "used_tokens" BIGINT NOT NULL DEFAULT 0,
  "reserved_tokens" BIGINT NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "ai_quota_buckets_pkey" PRIMARY KEY ("scope_id", "period_start")
);

CREATE TABLE "agent_usage_reservations" (
  "id" UUID NOT NULL,
  "scope_id" TEXT NOT NULL,
  "period_start" TIMESTAMPTZ NOT NULL,
  "reserved_tokens" BIGINT NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_usage_reservations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "agent_usage_reservations_scope_period_expiry_idx"
  ON "agent_usage_reservations"("scope_id", "period_start", "expires_at");

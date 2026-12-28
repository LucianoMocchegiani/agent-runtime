-- Tareas programadas por cron y registro de sus ejecuciones.
ALTER TABLE public.conversations
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'chat'
  CHECK ("kind" IN ('chat', 'scheduled_task'));

CREATE SCHEMA IF NOT EXISTS runtime;

CREATE TABLE runtime.scheduled_tasks (
  id uuid PRIMARY KEY,
  user_id text NOT NULL,
  name text NOT NULL,
  prompt text NOT NULL,
  cron_expression text NOT NULL,
  timezone text NOT NULL,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  profile_scope text NOT NULL,
  principal jsonb NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  concurrency_policy text NOT NULL DEFAULT 'forbid'
    CHECK (concurrency_policy IN ('allow', 'forbid', 'replace')),
  max_retries int NOT NULL DEFAULT 0 CHECK (max_retries BETWEEN 0 AND 5),
  run_timeout_sec int NOT NULL DEFAULT 300 CHECK (run_timeout_sec BETWEEN 5 AND 3600),
  misfire_policy text NOT NULL DEFAULT 'skip'
    CHECK (misfire_policy IN ('skip', 'catchup')),
  next_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX scheduled_tasks_due_idx
  ON runtime.scheduled_tasks (next_run_at)
  WHERE enabled;
CREATE INDEX scheduled_tasks_user_idx
  ON runtime.scheduled_tasks (user_id, created_at DESC);

CREATE TABLE runtime.task_runs (
  id uuid PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES runtime.scheduled_tasks(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  occurrence_key text NOT NULL,
  scheduled_for timestamptz NOT NULL,
  status text NOT NULL
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'skipped', 'dead', 'cancelled')),
  attempt int NOT NULL DEFAULT 1,
  claimed_by text,
  lease_until timestamptz,
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (task_id, occurrence_key),
  CHECK ((status = 'running') = (claimed_by IS NOT NULL AND lease_until IS NOT NULL))
);

CREATE INDEX task_runs_claim_idx
  ON runtime.task_runs (available_at, created_at)
  WHERE status = 'queued';
CREATE INDEX task_runs_expired_idx
  ON runtime.task_runs (lease_until)
  WHERE status = 'running';
CREATE INDEX task_runs_task_idx
  ON runtime.task_runs (task_id, created_at DESC);

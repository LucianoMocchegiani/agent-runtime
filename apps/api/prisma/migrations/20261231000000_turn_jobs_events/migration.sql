-- Log recuperable del turno en curso, compartido por el chat y las tareas programadas.
CREATE SCHEMA IF NOT EXISTS runtime;

CREATE TABLE runtime.turns (
  id uuid PRIMARY KEY,
  user_id text NOT NULL,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'interrupted')),
  cancel_requested boolean NOT NULL DEFAULT false,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz
);

-- Un solo turno activo por conversación: respaldo del lease del turno.
CREATE UNIQUE INDEX turns_active_conversation_idx
  ON runtime.turns (conversation_id)
  WHERE status = 'running';
CREATE INDEX turns_conversation_idx
  ON runtime.turns (conversation_id, created_at DESC);

CREATE TABLE runtime.turn_events (
  id bigserial PRIMARY KEY,
  turn_id uuid NOT NULL REFERENCES runtime.turns(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('chunk', 'terminal')),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX turn_events_turn_cursor_idx
  ON runtime.turn_events (turn_id, id);

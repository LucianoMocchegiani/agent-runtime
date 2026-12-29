-- Permite registrar avances en vivo del turno delegado (texto acumulado y herramienta en curso).
ALTER TABLE runtime.delegation_events
  DROP CONSTRAINT IF EXISTS delegation_events_event_type_check;
ALTER TABLE runtime.delegation_events
  ADD CONSTRAINT delegation_events_event_type_check
  CHECK (event_type IN ('queued', 'started', 'completed', 'failed', 'interrupted', 'progress'));

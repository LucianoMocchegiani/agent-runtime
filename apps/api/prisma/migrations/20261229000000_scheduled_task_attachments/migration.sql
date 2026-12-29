-- Adjuntos de la tarea programada: mismo formato que los archivos de un mensaje ({name, mediaType, dataUrl}).
ALTER TABLE runtime.scheduled_tasks
  ADD COLUMN attachments jsonb NOT NULL DEFAULT '[]'::jsonb;

import { useState } from 'react';
import Icon from '../../Icon.jsx';
import sharedStyles from '../../admin-memory.module.css';
import CronBuilder, { describeCron } from './CronBuilder.jsx';
import uiStyles from './ui.module.css';

const MAX_FILES = 5;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SUPPORTED_FILE_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
];

function fileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Archivo inválido'));
    reader.onerror = () => reject(reader.error ?? new Error('No se pudo leer el archivo'));
    reader.readAsDataURL(file);
  });
}

export default function TaskForm({ draft, setDraft, profiles, busy, submitLabel, onSubmit, onCancel }) {
  const [error, setError] = useState('');

  async function addFiles(event) {
    const selected = [...(event.target.files ?? [])];
    event.target.value = '';
    if (!selected.length) return;
    setError('');
    const accepted = selected.filter(file => {
      if (!SUPPORTED_FILE_TYPES.includes(file.type)) {
        setError('Formato no compatible. Adjuntá archivos XLSX, DOCX o PDF.');
        return false;
      }
      if (file.size > MAX_FILE_SIZE) {
        setError(`El archivo ${file.name || ''} supera el límite de 10 MB.`.trim());
        return false;
      }
      return true;
    });
    if (!accepted.length) return;
    const remaining = Math.max(0, MAX_FILES - draft.attachments.length);
    if (remaining === 0) {
      setError(`Podés adjuntar hasta ${MAX_FILES} archivos.`);
      return;
    }
    const loaded = await Promise.all(accepted.slice(0, remaining).map(async file => ({
      dataUrl: await fileAsDataUrl(file),
      mediaType: file.type,
      name: file.name || 'archivo',
    })));
    setDraft(current => ({ ...current, attachments: [...current.attachments, ...loaded] }));
  }

  function removeAttachment(index) {
    setDraft(current => ({ ...current, attachments: current.attachments.filter((_, i) => i !== index) }));
  }

  const canSubmit = draft.name.trim() && draft.prompt.trim() && draft.agentProfileId && draft.cronExpression.trim().split(/\s+/).length === 5;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      {error && <p className={uiStyles.formError}>{error}</p>}
      <label className={sharedStyles.field}>Nombre
        <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="Reporte de las 16" maxLength={120} />
      </label>
      <label className={sharedStyles.field}>Prompt
        <textarea rows={3} value={draft.prompt} onChange={e => setDraft({ ...draft, prompt: e.target.value })} placeholder="Revisá los pendientes y resumí lo importante." />
      </label>
      <div className={sharedStyles.field}>Horario
        <CronBuilder value={draft.cronExpression} onChange={cron => setDraft({ ...draft, cronExpression: cron })} />
      <p className={uiStyles.hint}>{describeCron(draft.cronExpression)}</p>
      </div>
      <label className={sharedStyles.field}>Zona horaria
        <input value={draft.timezone} onChange={e => setDraft({ ...draft, timezone: e.target.value })} placeholder="America/Argentina/Buenos_Aires" />
      </label>
      <label className={sharedStyles.field}>Archivos (opcional · XLSX, DOCX o PDF, hasta 5)
        <input type="file" multiple accept=".xlsx,.docx,.pdf" onChange={e => void addFiles(e)} />
      </label>
      {draft.attachments.length > 0 && (
        <ul className={uiStyles.attachmentList}>
          {draft.attachments.map((file, index) => (
            <li key={`${file.name}-${index}`}>
              {file.name}{' '}
              <button type="button" className={uiStyles.iconButton} onClick={() => removeAttachment(index)}><Icon name="close" /></button>
          </li>
        ))}
      </ul>
      )}
      <label className={sharedStyles.field}>Perfil
        <select value={draft.draft.agentProfileId ?? draft.agentProfileId} onChange={e => setDraft({ ...draft, agentProfileId: e.target.value })}>
          {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </select>
      </label>
      <div className={uiStyles.confirmActions}>
        <button type="button" className={uiStyles.secondaryButton} onClick={onCancel}>Cancelar</button>
        <button type="submit" className={uiStyles.primaryButton} disabled={busy || !canSubmit}>{submitLabel}</button>
      </div>
    </form>
  );
}

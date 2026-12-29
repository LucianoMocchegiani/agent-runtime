import { useCallback, useEffect, useState } from 'react';
import client from './client.js';
import Icon from './Icon.jsx';
import sharedStyles from './admin-memory.module.css';
import styles from './ScheduledTasks.module.css';

const emptyDraft = {
  name: '',
  prompt: '',
  attachments: [],
  cronExpression: '0 */4 * * 1-5',
  timezone: 'America/Argentina/Buenos_Aires',
  agentProfileId: '',
};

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

export default function ScheduledTasks({ onBack, onOpenConversation }) {
  const [tasks, setTasks] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [runsByTask, setRunsByTask] = useState({});
  const [draft, setDraft] = useState(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setTasks(await client.scheduledTasks.list());
      const list = await client.agentProfiles.list();
      setProfiles(list);
      setDraft(current => current.agentProfileId ? current : { ...current, agentProfileId: list[0]?.id ?? '' });
    } catch (err) {
      setError(err.message || 'No se pudieron cargar las tareas programadas.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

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

  async function create() {
    setBusy('create'); setError(''); setNotice('');
    try {
      const created = await client.scheduledTasks.create(draft);
      setNotice(`Tarea “${created.name}” creada.`);
      setDraft(current => ({ ...emptyDraft, agentProfileId: current.agentProfileId }));
      await refresh();
    } catch (err) {
      setError(err.message || 'No se pudo crear la tarea.');
    } finally { setBusy(''); }
  }

  async function toggle(task) {
    setBusy(task.id); setError(''); setNotice('');
    try {
      await client.scheduledTasks.patch(task.id, { enabled: !task.enabled });
      await refresh();
    } catch (err) {
      setError(err.message || 'No se pudo cambiar el estado de la tarea.');
    } finally { setBusy(''); }
  }

  async function remove(task) {
    setBusy(task.id); setError(''); setNotice('');
    try {
      await client.scheduledTasks.delete(task.id);
      setNotice(`Tarea “${task.name}” eliminada.`);
      await refresh();
    } catch (err) {
      setError(err.message || 'No se pudo eliminar la tarea.');
    } finally { setBusy(''); }
  }

  async function showRuns(task) {
    setBusy(`runs:${task.id}`); setError('');
    try {
      const runs = await client.scheduledTasks.runs(task.id);
      setRunsByTask(current => ({ ...current, [task.id]: runs }));
    } catch (err) {
      setError(err.message || 'No se pudieron cargar las ejecuciones.');
    } finally { setBusy(''); }
  }

  return (
    <main className={`${sharedStyles.page} ${styles.tasksPage}`}>
      <header className={`${sharedStyles.pageHeader} ${styles.tasksHeader}`}>
        <div>
          <p className={sharedStyles.pageEyebrow}>TAREAS PROGRAMADAS</p>
          <h1>Tareas programadas</h1>
          <p className={styles.intro}>Programá un prompt para que se ejecute en horarios definidos. El resultado queda en su propia conversación.</p>
        </div>
        <button type="button" className={sharedStyles.secondaryButton} onClick={onBack}>Volver al chat</button>
      </header>

      {error && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{error}</div>}
      {notice && <div className={`${sharedStyles.notice} ${styles.notice}`} role="status">{notice}</div>}

      <section className={`${sharedStyles.surface} ${styles.card}`}>
        <h2>Nueva tarea</h2>
        <label className={sharedStyles.field}>Nombre
          <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="Reporte de las 16" maxLength={120} />
        </label>
        <label className={sharedStyles.field}>Prompt
          <textarea rows={3} value={draft.prompt} onChange={e => setDraft({ ...draft, prompt: e.target.value })} placeholder="Revisá los pendientes y resumí lo importante." />
        </label>
        <label className={sharedStyles.field}>Expresión cron (5 campos)
          <input value={draft.cronExpression} onChange={e => setDraft({ ...draft, cronExpression: e.target.value })} placeholder="0 */4 * * 1-5" />
        </label>
        <label className={sharedStyles.field}>Zona horaria
          <input value={draft.timezone} onChange={e => setDraft({ ...draft, timezone: e.target.value })} placeholder="America/Argentina/Buenos_Aires" />
        </label>
        <label className={sharedStyles.field}>Archivos (opcional · XLSX, DOCX o PDF, hasta 5)
          <input type="file" multiple accept=".xlsx,.docx,.pdf" onChange={e => void addFiles(e)} />
        </label>
        {draft.attachments.length > 0 && (
          <ul className={styles.runs}>
            {draft.attachments.map((file, index) => (
              <li key={`${file.name}-${index}`}>
                {file.name}{' '}
                <button type="button" className={sharedStyles.secondaryButton} onClick={() => removeAttachment(index)}><Icon name="close" /></button>
              </li>
            ))}
          </ul>
        )}
        <label className={sharedStyles.field}>Perfil
          <select value={draft.agentProfileId} onChange={e => setDraft({ ...draft, agentProfileId: e.target.value })}>
            {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select>
        </label>
        <button type="button" className={sharedStyles.primaryButton} onClick={() => void create()} disabled={busy === 'create' || !draft.name.trim() || !draft.prompt.trim() || !draft.agentProfileId}>
          {busy === 'create' ? 'Creando…' : 'Crear tarea'}
        </button>
      </section>

      {loading ? <p className={styles.state} role="status">Cargando tareas…</p> : tasks.length === 0 ? (
        <p className={styles.state}>No hay tareas programadas.</p>
      ) : tasks.map(task => (
        <section className={`${sharedStyles.surface} ${styles.card}`} key={task.id} aria-busy={busy === task.id}>
          <div className={styles.taskHead}>
            <div>
              <h2>{task.name}</h2>
              <p className={styles.meta}>{task.cron_expression} · {task.timezone} · {task.enabled ? 'activa' : 'pausada'}</p>
              <p className={styles.meta}>Próxima: {task.next_run_at ? new Date(task.next_run_at).toLocaleString('es-AR') : '—'}</p>
              {task.last_run && (
                <p className={styles.meta}>Última: {task.last_run.status} ({new Date(task.last_run.scheduled_for).toLocaleString('es-AR')}){task.last_run.error_code ? ` · ${task.last_run.error_code}` : ''}</p>
              )}
            </div>
            <div className={styles.actions}>
              <button type="button" className={sharedStyles.secondaryButton} onClick={() => onOpenConversation(task.conversation_id)}>Abrir conversación</button>
              <button type="button" className={sharedStyles.secondaryButton} onClick={() => void toggle(task)} disabled={busy === task.id}>{task.enabled ? 'Pausar' : 'Activar'}</button>
              <button type="button" className={sharedStyles.secondaryButton} onClick={() => void showRuns(task)} disabled={busy === `runs:${task.id}`}>Ejecuciones</button>
              <button type="button" className={sharedStyles.secondaryButton} onClick={() => void remove(task)} disabled={busy === task.id}><Icon name="close" /></button>
            </div>
          </div>
          {runsByTask[task.id] && (
            <ul className={styles.runs}>
              {runsByTask[task.id].length === 0 && <li>Sin ejecuciones todavía.</li>}
              {runsByTask[task.id].map(run => (
                <li key={run.id}>{run.status} · {new Date(run.scheduledFor).toLocaleString('es-AR')}{run.errorCode ? ` · ${run.errorCode}` : ''}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </main>
  );
}

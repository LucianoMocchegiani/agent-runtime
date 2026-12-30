import { useCallback, useEffect, useState } from 'react';
import client from './client.js';
import Icon from './Icon.jsx';
import sharedStyles from './admin-memory.module.css';
import styles from './ScheduledTasks.module.css';
import Modal from './components/ui/Modal.jsx';
import ConfirmDialog from './components/ui/ConfirmDialog.jsx';
import Grid from './components/ui/Grid.jsx';
import TaskForm from './components/ui/TaskForm.jsx';
import { describeCron } from './components/ui/CronBuilder.jsx';

const emptyDraft = {
  name: '',
  prompt: '',
  attachments: [],
  cronExpression: '0 */4 * * 1-5',
  timezone: 'America/Argentina/Buenos_Aires',
  agentProfileId: '',
};

export default function ScheduledTasks({ onBack, onOpenConversation }) {
  const [tasks, setTasks] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [runsByTask, setRunsByTask] = useState({});
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [runsTask, setRunsTask] = useState(null);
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

  function startCreate() {
    setDraft(current => ({ ...emptyDraft, agentProfileId: current.agentProfileId }));
    setEditingId(null);
    setCreating(true);
  }

  function startEdit(task) {
    setDraft({
      name: task.name,
      prompt: task.prompt ?? '',
      attachments: [],
      cronExpression: task.cron_expression,
      timezone: task.timezone,
      agentProfileId: task.agent_profile_id ?? '',
    });
    setEditingId(task.id);
    setCreating(true);
  }

  function closeForm() { setCreating(false); setEditingId(null); }

  async function submitForm() {
    setBusy('form'); setError(''); setNotice('');
    try {
      const payload = { name: draft.name, prompt: draft.prompt, cronExpression: draft.cronExpression, timezone: draft.timezone, agentProfileId: draft.agentProfileId };
      if (editingId) {
        await client.scheduledTasks.patch(editingId, payload);
        setNotice(`Tarea “${draft.name}” actualizada.`);
      } else {
        await client.scheduledTasks.create(draft);
        setNotice(`Tarea “${draft.name}” creada.`);
      }
      closeForm();
      await refresh();
    } catch (err) {
      setError(err.message || 'No se pudo guardar la tarea.');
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

  async function confirmRemove() {
    const task = deleting;
    setBusy('delete'); setError(''); setNotice('');
    try {
      await client.scheduledTasks.delete(task.id);
      setNotice(`Tarea “${task.name}” eliminada.`);
      setDeleting(null);
      await refresh();
    } catch (err) {
      setError(err.message || 'No se pudo eliminar la tarea.');
    } finally { setBusy(''); }
  }

  async function openRuns(task) {
    setBusy(`runs:${task.id}`); setError('');
    try {
      const runs = await client.scheduledTasks.runs(task.id);
      setRunsByTask(current => ({ ...current, [task.id]: runs }));
      setRunsTask(task);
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
        <div className={styles.headerActions}>
          <button type="button" className={sharedStyles.primaryButton} onClick={startCreate}><Icon name="plus" /> Nueva tarea</button>
          <button type="button" className={sharedStyles.secondaryButton} onClick={onBack}>Volver al chat</button>
        </div>
      </header>

      {error && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{error}</div>}
      {notice && <div className={`${sharedStyles.notice} ${styles.notice}`} role="status">{notice}</div>}

      {loading ? <p className={styles.state} role="status">Cargando tareas…</p> : (
        <Grid
          items={tasks}
          emptyMessage="No hay tareas programadas."
          renderCard={(task) => (
            <section className={`${sharedStyles.surface} ${styles.card}`} key={task.id} aria-busy={busy === task.id}>
              <div className={styles.cardTop}>
                <h2>{task.name}</h2>
                <span className={`${styles.badge} ${task.enabled ? styles.badgeActive : styles.badgePaused}`}>
                  {task.enabled ? 'activa' : 'pausada'}
                </span>
              </div>
              <p className={styles.meta}>{describeCron(task.cron_expression)} · {task.timezone}</p>
              <p className={styles.meta}>Próxima: {task.next_run_at ? new Date(task.next_run_at).toLocaleString('es-AR') : '—'}</p>
              {task.last_run && (
                <p className={styles.meta}>Última: {task.last_run.status} ({new Date(task.last_run.scheduled_for).toLocaleString('es-AR')}){task.last_run.error_code ? ` · ${task.last_run.error_code}` : ''}</p>
              )}
              <div className={styles.actions}>
                <button type="button" className={sharedStyles.secondaryButton} onClick={() => onOpenConversation(task.conversation_id)}><Icon name="chat" /> Conversación</button>
                <button type="button" className={sharedStyles.secondaryButton} onClick={() => void openRuns(task)} disabled={busy === `runs:${task.id}`}><Icon name="task" /> Ejecuciones</button>
                <span className={styles.iconActions}>
                  <button type="button" className={styles.iconAction} aria-label={task.enabled ? 'Pausar' : 'Activar'} data-tip={task.enabled ? 'Pausar' : 'Activar'} onClick={() => void toggle(task)} disabled={busy === task.id}>
                    <Icon name={task.enabled ? 'pause' : 'play'} />
                  </button>
                  <button type="button" className={styles.iconAction} aria-label="Editar" data-tip="Editar" onClick={() => startEdit(task)} disabled={busy === task.id}>
                    <Icon name="edit" />
                  </button>
                  <button type="button" className={`${styles.iconAction} ${styles.iconActionDanger}`} aria-label="Eliminar" data-tip="Eliminar" onClick={() => setDeleting(task)} disabled={busy === task.id}>
                    <Icon name="trash" />
                  </button>
                </span>
              </div>
            </section>
          )}
        />
      )}

      {creating && (
        <Modal title={editingId ? 'Editar tarea' : 'Nueva tarea'} onClose={closeForm}>
          <TaskForm
            draft={draft}
            setDraft={setDraft}
            profiles={profiles}
            busy={busy === 'form'}
            submitLabel={editingId ? 'Guardar cambios' : 'Crear tarea'}
            onSubmit={() => void submitForm()}
            onCancel={closeForm}
          />
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title="Eliminar tarea"
          message={`¿Eliminar la tarea “${deleting.name}”? Esta acción también elimina su conversación y no se puede deshacer.`}
          confirmLabel="Eliminar"
          danger
          busy={busy === 'delete'}
          onConfirm={() => void confirmRemove()}
          onCancel={() => setDeleting(null)}
        />
      )}

      {runsTask && (
        <Modal title={`Ejecuciones · ${runsTask.name}`} onClose={() => setRunsTask(null)}>
          {(runsByTask[runsTask.id] ?? []).length === 0 ? (
            <p className={styles.meta}>Sin ejecuciones todavía.</p>
          ) : (
            <ul className={styles.runsList}>
              {runsByTask[runsTask.id].map(run => (
                <li key={run.id}>
                  <span className={`${styles.badge} ${run.status === 'succeeded' ? styles.badgeActive : run.status === 'failed' ? styles.badgePaused : ''}`}>{run.status}</span>
                  {' '}{new Date(run.scheduledFor).toLocaleString('es-AR')}{run.errorCode ? ` · ${run.errorCode}` : ''}
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </main>
  );
}

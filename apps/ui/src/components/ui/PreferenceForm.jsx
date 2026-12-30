import { useRef } from 'react';

import sharedStyles from '../../admin-memory.module.css';

import styles from './form.module.css';

export default function PreferenceForm({ draft, setDraft, busy, editing, onSubmit, onCancel }) {
  const preferenceRef = useRef(null);

  function handleSubmit(event) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <form onSubmit={handleSubmit}>
      <label className={sharedStyles.field}>
        Preferencia
        <textarea
          ref={preferenceRef}
          required
          minLength={1}
          maxLength={4000}
          value={draft.preference}
          onChange={event => setDraft(current => ({ ...current, preference: event.target.value }))}
          placeholder="Por ejemplo: Prefiero respuestas breves y con ejemplos."
        />
      </label>
      <label className={sharedStyles.field}>
        Cuándo se aplica
        <textarea
          required
          minLength={1}
          maxLength={2000}
          value={draft.activationCondition}
          onChange={event => setDraft(current => ({ ...current, activationCondition: event.target.value }))}
          placeholder="Por ejemplo: Al explicar temas técnicos."
        />
      </label>
      <label className={sharedStyles.field}>
        Categoría <span className={styles.optional}>(opcional)</span>
        <input
          maxLength={120}
          value={draft.category}
          onChange={event => setDraft(current => ({ ...current, category: event.target.value }))}
          placeholder="Estilo, trabajo, accesibilidad…"
        />
      </label>
      <div className={styles.formActions}>
        <button type="button" className={sharedStyles.secondaryButton} onClick={onCancel} disabled={busy}>Cancelar</button>
        <button
          type="submit"
          className={sharedStyles.primaryButton}
          disabled={busy || !draft.preference.trim() || !draft.activationCondition.trim()}
        >
          {busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Guardar preferencia'}
        </button>
      </div>
    </form>
  );
}

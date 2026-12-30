import { useCallback, useState } from 'react';

import client from './client.js';

import useCursorPagination from './useCursorPagination.js';

import sharedStyles from './admin-memory.module.css';

import styles from './MemoryManager.module.css';

import Modal from './components/ui/Modal.jsx';

import ConfirmDialog from './components/ui/ConfirmDialog.jsx';

import Grid from './components/ui/Grid.jsx';

import PreferenceForm from './components/ui/PreferenceForm.jsx';

import { useToast } from './components/ui/ToastProvider.jsx';

const emptyDraft = { preference: '', activationCondition: '', category: '' };

export default function MemoryManager({ onBack }) {
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const toast = useToast();

  const fetchPreferences = useCallback(({ limit, cursor }) => client.preferences.listPage({
    limit,
    ...(cursor ? { cursor } : {}),
  }), []);

  const {
    items,
    setItems,
    loadState,
    loadError,
    hasMore,
    loadingMore,
    loadMoreError,
    loadMore,
    rootRef: memoryPageRef,
    sentinelRef: paginationSentinelRef,
  } = useCursorPagination({
    fetchPage: fetchPreferences,
    resetKey: reloadKey,
    loadErrorMessage: 'No se pudieron cargar las preferencias.',
    loadMoreErrorMessage: 'No se pudieron cargar más preferencias.',
    rootMargin: '160px',
  });

  function openCreate() {
    setDraft(emptyDraft);
    setEditingId(null);
    setFormOpen(true);
  }

  function openEdit(item) {
    setDraft({
      preference: item.preference,
      activationCondition: item.activationCondition,
      category: item.category ?? '',
    });
    setEditingId(item.id);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
  }

  async function handleSubmit(event) {
    if (event) event.preventDefault();
    setBusy(true);
    const originalId = editingId;
    try {
      const saved = await client.preferences.save({
        preference: draft.preference.trim(),
        activationCondition: draft.activationCondition.trim(),
        category: draft.category.trim() || null,
      });
      let originalDeleted = false;
      if (originalId) {
        try {
          await client.preferences.delete(originalId);
          originalDeleted = true;
        } catch (deleteFailure) {
          setError(deleteFailure.message || 'No se pudo borrar la versión anterior.');
        }
      }
      setItems(current => [saved, ...current.filter(item => item.id !== saved.id && !(originalDeleted && item.id === originalId))]);
      closeForm();
      if (originalId && !originalDeleted) toast.error('La nueva versión se guardó, pero no se pudo borrar la anterior. Ambas quedaron en la lista; podés borrar la anterior desde ahí.');
      else if (originalId) toast.success('Preferencia actualizada.');
      else toast.success('Preferencia guardada.');
    } catch (saveFailure) {
      toast.error(saveFailure.message || 'No se pudo guardar la preferencia.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    const item = deleting;
    setBusy(true);
    try {
      await client.preferences.delete(item.id);
      setItems(current => current.filter(preference => preference.id !== item.id));
      toast.success('Preferencia borrada. Las conversaciones y los resúmenes no se modificaron.');
    } catch (deleteFailure) {
      toast.error(deleteFailure.message || 'No se pudo borrar la preferencia.');
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  }

  return (
    <main className={`${sharedStyles.page} ${styles.memoryPage}`} ref={memoryPageRef}>
      <header className={`${sharedStyles.pageHeader} ${styles.memoryHeader}`}>
        <div>
          <p className={sharedStyles.pageEyebrow}>MEMORIA</p>
          <h1>Preferencias guardadas</h1>
          <p className={styles.intro}>Revisá qué preferencias persistentes usa el agente, cuándo se aplican y borrá las que ya no correspondan.</p>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={sharedStyles.primaryButton} onClick={openCreate}>+ Nueva preferencia</button>
          <button type="button" className={sharedStyles.secondaryButton} onClick={onBack}>Volver al chat</button>
        </div>
      </header>

      <section className={`${sharedStyles.surface} ${styles.explainer}`} aria-label="Qué datos persisten">
        <h2>Qué se guarda</h2>
        <ul>
          <li>Las preferencias de esta pantalla se guardan para tu identidad de sesión o cuenta y pueden recuperarse para orientar respuestas cuando se cumple la condición indicada.</li>
          <li>Las conversaciones, sus mensajes y los resúmenes también persisten, pero se administran por separado. Borrar una preferencia no borra esos datos.</li>
        </ul>
      </section>

      {loadState === 'loading' && <p className={styles.state} role="status">Cargando preferencias…</p>}

      {loadState === 'error' && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{loadError}<button type="button" className={sharedStyles.secondaryButton} onClick={() => setReloadKey(key => key + 1)}>Reintentar</button></div>}

      {loadState === 'ready' && (
        <Grid
          items={items}
          emptyMessage="Todavía no hay preferencias guardadas."
          renderCard={(item) => (
            <section className={`${sharedStyles.surface} ${styles.card}`} key={item.id}>
              <div className={styles.cardTop}>
                <h2>{item.preference}</h2>
                {item.category && <span className={styles.category}>{item.category}</span>}
              </div>
              <p className={styles.meta}><strong>Se aplica cuando:</strong> {item.activationCondition}</p>
              <div className={styles.cardActions}>
                <button type="button" className={sharedStyles.secondaryButton} onClick={() => openEdit(item)} disabled={busy}>Editar</button>
                <button type="button" className={styles.deleteButton} onClick={() => setDeleting(item)} disabled={busy}>Borrar</button>
              </div>
            </section>
          )}
        />
      )}

      {loadState === 'ready' && items.length > 0 && <div ref={paginationSentinelRef} className={styles.paginationSentinel} aria-hidden="true" />}

      {loadingMore && <p className={styles.state} role="status">Cargando más preferencias…</p>}

      {loadMoreError && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{loadMoreError}<button type="button" className={sharedStyles.secondaryButton} onClick={() => void loadMore()}>Reintentar</button></div>}

      {formOpen && (
        <Modal title={editingId ? 'Editar preferencia' : 'Nueva preferencia'} onClose={closeForm}>
          <PreferenceForm
            draft={draft}
            setDraft={setDraft}
            busy={busy}
            editing={Boolean(editingId)}
            onSubmit={() => void handleSubmit()}
            onCancel={closeForm}
          />
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title="Borrar preferencia"
          message={`¿Borrar “${deleting.preference}”? Las conversaciones y los resúmenes no se modifican.`}
          confirmLabel="Borrar"
          danger
          busy={busy}
          onConfirm={() => void confirmRemove()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </main>
  );
}

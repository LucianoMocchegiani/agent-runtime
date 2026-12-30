import { useCallback, useState } from 'react';
import client from './client.js';
import useCursorPagination from './useCursorPagination.js';
import sharedStyles from './admin-memory.module.css';
import styles from './ImageLibrary.module.css';
import EmptyState from './components/ui/EmptyState.jsx';

function fileExtension(mediaType) {
  if (mediaType === 'application/pdf') return 'pdf';
  if (mediaType.includes('spreadsheetml')) return 'xlsx';
  if (mediaType.includes('wordprocessingml')) return 'docx';
  return 'archivo';
}

export default function FileLibrary({ onBack, onOpenConversation, onUseFile }) {
  const [reloadKey, setReloadKey] = useState(0);
  const fetchFiles = useCallback(({ limit, cursor }) => client.files.listPage({
    limit,
    ...(cursor ? { cursor } : {}),
  }), []);
  const {
    items, loadState, loadError, loadingMore, loadMoreError, loadMore,
    rootRef: pageRef, sentinelRef,
  } = useCursorPagination({
    fetchPage: fetchFiles,
    resetKey: reloadKey,
    loadErrorMessage: 'No se pudieron cargar los archivos.',
    loadMoreErrorMessage: 'No se pudieron cargar más archivos.',
    rootMargin: '160px',
  });

  return (
    <main className={`${sharedStyles.page} ${styles.imagePage}`} ref={pageRef}>
      <header className={`${sharedStyles.pageHeader} ${styles.imageHeader}`}>
        <div>
          <p className={sharedStyles.pageEyebrow}>ARCHIVOS</p>
          <h1>Archivos generados</h1>
          <p className={styles.intro}>Todos los archivos que el agente generó en tus conversaciones.</p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={sharedStyles.secondaryButton} onClick={() => setReloadKey(key => key + 1)} disabled={loadState === 'loading'}>Actualizar</button>
          <button type="button" className={sharedStyles.secondaryButton} onClick={onBack}>Volver al chat</button>
        </div>
      </header>

      {loadState === 'loading' && <p className={styles.state} role="status">Cargando archivos…</p>}
      {loadState === 'error' && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{loadError}<button type="button" className={sharedStyles.secondaryButton} onClick={() => setReloadKey(key => key + 1)}>Reintentar</button></div>}
      {loadState === 'ready' && items.length === 0 && (
        <EmptyState
          title="Todavía no hay archivos generados"
          hint="Los archivos que el agente cree en tus conversaciones van a aparecer acá."
        />
      )}

      {loadState === 'ready' && items.length > 0 && (
        <ul className={styles.grid}>
          {items.map(item => (
            <li key={item.id} className={styles.cell}>
              <p className={styles.caption}><strong>{item.filename}</strong></p>
              <p className={styles.caption}>{fileExtension(item.mediaType)}</p>
              <div className={styles.cellActions}>
                <a className={styles.link} href={item.dataUrl} download={item.filename}>Descargar</a>
                {onUseFile && (
                  <button type="button" className={styles.link} onClick={() => onUseFile(item.dataUrl, item.filename, item.mediaType)}>Usar como contexto</button>
                )}
                {onOpenConversation && (
                  <button type="button" className={styles.link} onClick={() => onOpenConversation(item.conversationId)}>Abrir conversación</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {loadState === 'ready' && items.length > 0 && <div ref={sentinelRef} className={styles.sentinel} aria-hidden="true" />}
      {loadingMore && <p className={styles.state} role="status">Cargando más archivos…</p>}
      {loadMoreError && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{loadMoreError}<button type="button" className={sharedStyles.secondaryButton} onClick={() => void loadMore()}>Reintentar</button></div>}
    </main>
  );
}

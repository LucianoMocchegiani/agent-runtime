import { useCallback, useState } from 'react';
import client from './client.js';
import useCursorPagination from './useCursorPagination.js';
import sharedStyles from './admin-memory.module.css';
import styles from './ImageLibrary.module.css';
import { imageFileName } from './ToolMessages.jsx';
import EmptyState from './components/ui/EmptyState.jsx';

export default function ImageLibrary({ onBack, onOpenConversation, onUseImage }) {
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState(null);
  const fetchImages = useCallback(({ limit, cursor }) => client.images.listPage({
    limit,
    ...(cursor ? { cursor } : {}),
  }), []);
  const {
    items, loadState, loadError, loadingMore, loadMoreError, loadMore,
    rootRef: pageRef, sentinelRef,
  } = useCursorPagination({
    fetchPage: fetchImages,
    resetKey: reloadKey,
    loadErrorMessage: 'No se pudieron cargar las imágenes.',
    loadMoreErrorMessage: 'No se pudieron cargar más imágenes.',
    rootMargin: '160px',
  });

  return (
    <main className={`${sharedStyles.page} ${styles.imagePage}`} ref={pageRef}>
      <header className={`${sharedStyles.pageHeader} ${styles.imageHeader}`}>
        <div>
          <p className={sharedStyles.pageEyebrow}>IMÁGENES</p>
          <h1>Imágenes generadas</h1>
          <p className={styles.intro}>Todas las imágenes que el agente generó en tus conversaciones.</p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={sharedStyles.secondaryButton} onClick={() => setReloadKey(key => key + 1)} disabled={loadState === 'loading'}>Actualizar</button>
          <button type="button" className={sharedStyles.secondaryButton} onClick={onBack}>Volver al chat</button>
        </div>
      </header>

      {loadState === 'loading' && <p className={styles.state} role="status">Cargando imágenes…</p>}
      {loadState === 'error' && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{loadError}<button type="button" className={sharedStyles.secondaryButton} onClick={() => setReloadKey(key => key + 1)}>Reintentar</button></div>}
      {loadState === 'ready' && items.length === 0 && (
        <EmptyState
          title="Todavía no hay imágenes generadas"
          hint="Pedile al agente que genere una imagen y va a aparecer acá."
        />
      )}

      {loadState === 'ready' && items.length > 0 && (
        <ul className={styles.grid}>
          {items.map(item => (
            <li key={item.id} className={styles.cell}>
              <button type="button" className={styles.thumb} onClick={() => setOpen(item)} aria-label={item.prompt || 'Imagen generada'}>
                <img src={item.dataUrl} alt={item.prompt || 'Imagen generada'} loading="lazy" />
              </button>
              <p className={styles.caption}>{item.prompt || 'Sin prompt'}</p>
              <div className={styles.cellActions}>
                <a className={styles.link} href={item.dataUrl} download={imageFileName(item.dataUrl, 0)}>Descargar</a>
                {onUseImage && (
                  <button type="button" className={styles.link} onClick={() => onUseImage(item.dataUrl, imageFileName(item.dataUrl, 0))}>Usar como contexto</button>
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
      {loadingMore && <p className={styles.state} role="status">Cargando más imágenes…</p>}
      {loadMoreError && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{loadMoreError}<button type="button" className={sharedStyles.secondaryButton} onClick={() => void loadMore()}>Reintentar</button></div>}

      {open && (
        <div className={styles.overlay} role="dialog" aria-modal="true" aria-label={open.prompt || 'Imagen generada'} onClick={() => setOpen(null)}>
          <img className={styles.full} src={open.dataUrl} alt={open.prompt || 'Imagen generada'} onClick={event => event.stopPropagation()} />
        </div>
      )}
    </main>
  );
}

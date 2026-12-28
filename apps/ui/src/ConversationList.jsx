import { useCallback, useState } from 'react';
import client from './client.js';
import Icon from './Icon.jsx';
import useCursorPagination from './useCursorPagination.js';
import styles from './ConversationList.module.css';

const activityLabels = {
  thinking: 'Pensando',
  responding: 'Respondiendo',
  tool: 'Usando herramienta',
};
const delegationLabels = {
  queued: 'Conversación delegada',
  running: 'Conversación delegada',
};

export default function ConversationList({ isSidebarOpen = false, hasActiveChat = false, activeId, activityByConversation = {}, delegationByConversation = {}, onSelect, onArchive, onOpenAdmin, onOpenMemory, onOpenIdentity, onOpenMcpConnections, onOpenImages, onOpenFiles, onOpenTasks, refreshKey }) {
  const [showArchived, setShowArchived] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [reordering, setReordering] = useState(false);
  const [draggedId, setDraggedId] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const fetchConversations = useCallback(({ limit, cursor }) => client.conversations.listPage({
    archived: showArchived,
    limit,
    ...(cursor ? { cursor } : {}),
  }), [showArchived]);
  const {
    items: convs,
    setItems: setConvs,
    loadState,
    loadError,
    hasMore,
    loadingMore,
    loadMoreError,
    loadMore,
    rootRef: listRef,
    sentinelRef,
  } = useCursorPagination({
    fetchPage: fetchConversations,
    resetKey: `${showArchived}`,
    refreshToken: `${refreshKey}:${reloadKey}`,
    loadErrorMessage: 'No se pudieron cargar las conversaciones.',
    loadMoreErrorMessage: 'No se pudieron cargar más conversaciones.',
    rootMargin: '120px',
  });

  function retryLoad() {
    setReloadKey(key => key + 1);
  }

  async function handleReorder(id, targetId, position) {
    if (reordering || id === targetId) return;
    setActionError('');
    setActionNotice('');
    setReordering(true);
    try {
      await client.conversations.reorder(id, targetId, position);
      setActionNotice('Orden de conversaciones guardado.');
      setReloadKey(key => key + 1);
    } catch (error) {
      setActionError(error.message || 'No se pudo cambiar el orden.');
    } finally {
      setDraggedId(null);
      setReordering(false);
    }
  }

  function moveConversation(index, direction) {
    const target = convs[index + direction];
    if (!target) return;
    void handleReorder(convs[index].id, target.id, direction < 0 ? 'before' : 'after');
  }

  async function handleNew() {
    setActionError('');
    setActionNotice('');
    setBusyId('new');
    try {
      const conv = await client.conversations.create();
      setReloadKey(key => key + 1);
      onSelect(conv.id);
    } catch (error) {
      setActionError(error.message || 'No se pudo crear la conversación.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleArchive(id) {
    setActionError('');
    setActionNotice('');
    setBusyId(id);
    try {
      await client.conversations.archive(id);
      setConvs(current => current.filter(conversation => conversation.id !== id));
      onArchive?.(id);
      setReloadKey(key => key + 1);
    } catch (error) {
      setActionError(error.message || 'No se pudo archivar la conversación.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestore(id) {
    setActionError('');
    setActionNotice('');
    setBusyId(id);
    try {
      await client.conversations.patch(id, { archived: false });
      setConvs(current => current.filter(conversation => conversation.id !== id));
      setActionNotice('Conversación restaurada. Ya está disponible en Activas.');
    } catch (error) {
      setActionError(error.message || 'No se pudo restaurar la conversación.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={`${styles.sidebar} ${isSidebarOpen ? styles.sidebarOpen : ''} ${!hasActiveChat ? styles.sidebarNoChat : ''}`}>
      <div className={styles.sidebarBrand}><Icon name="spark" /><span>agent-runtime</span></div>
      <div className={styles.sidebarToolbar}>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={onOpenIdentity} aria-label="Identidad de acceso" title="Configurar Bearer de acceso"><Icon name="key" /><span>Acceso</span></button>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={onOpenMemory} aria-label="Preferencias" title="Ver y administrar preferencias guardadas"><Icon name="memory" /><span>Preferencias</span></button>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={onOpenMcpConnections} aria-label="Conexiones MCP" title="Conectar servidores MCP con OAuth"><Icon name="link" /><span>MCP</span></button>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={onOpenImages} aria-label="Imágenes generadas" title="Ver las imágenes que generó el agente"><Icon name="image" /><span>Imágenes</span></button>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={onOpenFiles} aria-label="Archivos generados" title="Ver los archivos que generó el agente"><Icon name="attach" /><span>Archivos</span></button>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={onOpenTasks} aria-label="Tareas programadas" title="Programar tareas por horario"><Icon name="task" /><span>Tareas</span></button>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={onOpenAdmin} aria-label="Configuración" title="Configuración del runtime"><Icon name="settings" /><span>Configuración</span></button>
      </div>
      <div className={styles.conversationHeadingRow}>
        <h2 className={styles.conversationHeading}>Conversaciones</h2>
        <button className={`${styles.sidebarAction} ${styles.sidebarToolbarAction}`} onClick={handleNew} disabled={busyId === 'new'} aria-label="Nueva conversación" title="Crear una nueva conversación"><Icon name="compose" /></button>
      </div>
      <div className={styles.conversationListTabs} role="tablist" aria-label="Conversaciones">
        <button type="button" role="tab" aria-selected={!showArchived} className={!showArchived ? styles.active : ''} onClick={() => { setShowArchived(false); setActionError(''); setActionNotice(''); }}>Activas</button>
        <button type="button" role="tab" aria-selected={showArchived} className={showArchived ? styles.active : ''} onClick={() => { setShowArchived(true); setActionError(''); setActionNotice(''); }}>Archivadas</button>
      </div>
      {actionError && (
        <div className={[styles.conversationListMessage, styles.conversationListError].join(' ')} role="alert">
          <span>{actionError}</span>
          <button type="button" className={styles.dismissMessage} onClick={() => setActionError('')} aria-label="Cerrar mensaje de error" title="Cerrar mensaje de error">
            <Icon name="close" />
          </button>
        </div>
      )}
      {actionNotice && <div className={[styles.conversationListMessage, styles.conversationListNotice].join(' ')} role="status">{actionNotice}</div>}
      <div className={styles.convList} ref={listRef} aria-busy={loadState === 'loading' || loadingMore}>
        {loadState === 'loading' && <div className={styles.conversationListState} role="status">Cargando conversaciones…</div>}
        {loadState === 'error' && (
          <div className={[styles.conversationListState, styles.conversationListError].join(' ')} role="alert">
            <span>No se pudo cargar la lista: {loadError}</span>
            <button type="button" className={styles.conversationListRetry} onClick={retryLoad}>Reintentar</button>
          </div>
        )}
        {loadState === 'ready' && convs.length === 0 && (
          <div className={styles.conversationListState}>{showArchived ? 'No hay conversaciones archivadas' : 'Sin conversaciones'}</div>
        )}
        {loadState === 'ready' && convs.map((c, index) => {
          const title = c.title || 'Sin título';
          const activity = activityByConversation[c.id];
          const delegation = delegationByConversation[c.id];
          const delegationLabel = delegationLabels[delegation?.status];
          return (
            <div
              key={c.id}
              className={`${styles.convItem} ${c.id === activeId ? styles.active : ''} ${draggedId === c.id ? styles.convDragging : ''}`}
              draggable={!showArchived && !reordering}
              onDragStart={event => {
                setDraggedId(c.id);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', c.id);
              }}
              onDragEnd={() => setDraggedId(null)}
              onDragOver={event => { if (!showArchived && draggedId && draggedId !== c.id) event.preventDefault(); }}
              onDrop={event => {
                event.preventDefault();
                const sourceId = event.dataTransfer.getData('text/plain') || draggedId;
                const sourceIndex = convs.findIndex(conversation => conversation.id === sourceId);
                if (sourceIndex >= 0 && sourceIndex !== index) {
                  void handleReorder(sourceId, c.id, sourceIndex < index ? 'after' : 'before');
                }
              }}
            >
              <button type="button" className={styles.convSelect} onClick={() => !showArchived && onSelect(c.id)} disabled={showArchived} title={showArchived ? `${title} · Restaurá para abrirla` : title} aria-current={c.id === activeId ? 'page' : undefined}>
                <span className={styles.convIcon} aria-hidden="true"><Icon name={c.kind === 'scheduled_task' ? 'task' : 'chat'} /></span>
                <span className={styles.convText}>
                  <span className={styles.convTitle}>{title}</span>
                  <span className={styles.convDate}>{fmtDate(c.updatedAt)}</span>
                </span>
                {delegationLabel
                  ? <span className={styles.convActivity} role="status" aria-label={delegationLabel} title={delegationLabel}><span className={styles.convActivityDot} aria-hidden="true" />{delegationLabel}</span>
                  : activity && <span className={styles.convActivity} role="status" aria-label={`Agente ${activityLabels[activity] ?? 'en ejecución'}`} title={`Agente ${activityLabels[activity] ?? 'en ejecución'}`}><span className={styles.convActivityDot} aria-hidden="true" />{activityLabels[activity] ?? 'En curso'}</span>}
              </button>
              {!showArchived && <div className={styles.reorderButtons} aria-label="Cambiar posición">
                <button type="button" onClick={() => moveConversation(index, -1)} disabled={reordering || index === 0} aria-label={`Mover ${title} hacia arriba`} title="Mover arriba">↑</button>
                <button type="button" onClick={() => moveConversation(index, 1)} disabled={reordering || index === convs.length - 1} aria-label={`Mover ${title} hacia abajo`} title="Mover abajo">↓</button>
              </div>}
              {showArchived ? (
                <button type="button" className={styles.archiveButton} onClick={() => handleRestore(c.id)} disabled={busyId === c.id} aria-label={busyId === c.id ? `Restaurando ${title}` : `Restaurar ${title}`} title={busyId === c.id ? `Restaurando ${title}` : `Restaurar ${title}`}><Icon name="restore" /></button>
              ) : (
                <button type="button" className={styles.archiveButton} onClick={() => handleArchive(c.id)} disabled={busyId === c.id} aria-label={`Archivar ${title}`} title={`Archivar ${title}`}><Icon name="archive" /></button>
              )}
            </div>
          );
        })}
        {loadState === 'ready' && <div ref={sentinelRef} className={styles.paginationSentinel} aria-hidden="true" />}
        {loadingMore && <div className={styles.conversationListState} role="status">Cargando más conversaciones…</div>}
        {loadMoreError && <div className={[styles.conversationListState, styles.conversationListError].join(' ')} role="alert">
          <span>{loadMoreError}</span>
          <button type="button" className={styles.conversationListRetry} onClick={() => void loadMore()}>Reintentar</button>
        </div>}
      </div>
    </div>
  );
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const minutes = Math.round((Date.now() - d.getTime()) / 60000);
  const relative = new Intl.RelativeTimeFormat('es-AR', { numeric: 'auto' });
  if (minutes < 1) return 'recién';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 1440) return relative.format(-Math.round(minutes / 60), 'hour');
  return relative.format(-Math.round(minutes / 1440), 'day');
}

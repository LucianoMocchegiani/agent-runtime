import { useCallback, useState } from 'react';
import ConversationList from './ConversationList.jsx';
import ChatStyles from './App.module.css';
import Chat from './Chat.jsx';
import client from './client.js';
import Icon from './Icon.jsx';
import AdminConfig from './AdminConfig.jsx';
import MemoryManager from './MemoryManager.jsx';
import IdentitySettings from './IdentitySettings.jsx';
import McpConnections from './McpConnections.jsx';
import ImageLibrary from './ImageLibrary.jsx';
import FileLibrary from './FileLibrary.jsx';
import useDelegationTracking from './useDelegationTracking.js';
import ScheduledTasks from './ScheduledTasks.jsx';

export default function App() {
  const [activeConv, setActiveConv] = useState(null);
  const [mountedConversations, setMountedConversations] = useState([]);
  const [conversationActivity, setConversationActivity] = useState({});
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [panel, setPanel] = useState(() => (new URLSearchParams(window.location.search).get('mcp-oauth') ? 'mcp' : null));
  const [identityRevision, setIdentityRevision] = useState(0);
  const [pendingImage, setPendingImage] = useState(null);
  const [pendingFile, setPendingFile] = useState(null);
  const [conversationRefreshKey, setConversationRefreshKey] = useState(0);
  const refreshConversations = useCallback(() => setConversationRefreshKey(key => key + 1), []);
  const { delegationByConversation, refreshDelegations } = useDelegationTracking();

  const handleConversationUpdated = useCallback(() => {
    refreshConversations();
    void refreshDelegations();
  }, [refreshConversations, refreshDelegations]);

  const handleIdentityChanged = useCallback(() => {
    setIdentityRevision(revision => revision + 1);
    refreshConversations();
  }, [refreshConversations]);

  function selectConversation(id) {
    setActiveConv(id);
    if (id) {
      setMountedConversations(current => current.includes(id) ? current : [...current, id]);
    }
    setPanel(null);
    setIsSidebarOpen(false);
  }

  async function useImageFromLibrary(dataUrl, name) {
    setPendingImage({ dataUrl, name });
    if (activeConv) {
      setPanel(null);
      return;
    }
    const conv = await client.conversations.create();
    selectConversation(conv.id);
  }

  async function useFileFromLibrary(dataUrl, name, mediaType) {
    setPendingFile({ dataUrl, name, mediaType });
    if (activeConv) {
      setPanel(null);
      return;
    }
    const conv = await client.conversations.create();
    selectConversation(conv.id);
  }

  function openPanel(name) {
    setPanel(name);
    setIsSidebarOpen(false);
  }

  const updateConversationActivity = useCallback((id, activity) => {
    setConversationActivity(current => {
      if ((current[id] ?? null) === activity) return current;
      const next = { ...current };
      if (activity) next[id] = activity;
      else delete next[id];
      return next;
    });
  }, []);

  const handleArchive = useCallback((id) => {
    setMountedConversations(current => current.filter(conversationId => conversationId !== id));
    setConversationActivity(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    if (activeConv === id) setActiveConv(null);
  }, [activeConv]);

  return (
    <div className={ChatStyles.appShell}>
      <ConversationList
        isSidebarOpen={isSidebarOpen}
        hasActiveChat={Boolean(activeConv || panel)}
        activeId={activeConv}
        activityByConversation={conversationActivity}
        delegationByConversation={delegationByConversation}
        onSelect={selectConversation}
        onArchive={handleArchive}
        onOpenAdmin={() => openPanel('admin')}
        onOpenMemory={() => openPanel('memory')}
        onOpenIdentity={() => openPanel('identity')}
        onOpenMcpConnections={() => openPanel('mcp')}
        onOpenImages={() => openPanel('images')}
        onOpenFiles={() => openPanel('files')}
        onOpenTasks={() => openPanel('tasks')}
        refreshKey={conversationRefreshKey}
      />
      {isSidebarOpen && (
        <button
          type="button"
          className={ChatStyles.sidebarBackdrop}
          aria-label="Cerrar conversaciones"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}
      <div className={ChatStyles.chatInstances} hidden={Boolean(panel) || !activeConv}>
        {mountedConversations.map(id => (
          <div key={`${id}:${identityRevision}`} className={ChatStyles.chatInstance} hidden={Boolean(panel) || id !== activeConv}>
            <Chat
              conversationId={id}
              isVisible={!panel && id === activeConv}
              delegationStatus={delegationByConversation[id]?.status}
              delegationId={delegationByConversation[id]?.id}
              onOpenSidebar={() => setIsSidebarOpen(true)}
              onConversationUpdated={handleConversationUpdated}
              onActivityChange={updateConversationActivity}
              onOpenConversation={selectConversation}
              pendingImage={id === activeConv ? pendingImage : null}
              onPendingImageConsumed={() => setPendingImage(null)}
              pendingFile={id === activeConv ? pendingFile : null}
              onPendingFileConsumed={() => setPendingFile(null)}
            />
          </div>
        ))}
      </div>
      {panel === 'admin' ? (
        <AdminConfig onBack={() => setPanel(null)} />
      ) : panel === 'memory' ? (
        <MemoryManager onBack={() => setPanel(null)} />
      ) : panel === 'identity' ? (
        <IdentitySettings onBack={() => setPanel(null)} onBearerChange={handleIdentityChanged} />
      ) : panel === 'mcp' ? (
        <McpConnections onBack={() => setPanel(null)} />
      ) : panel === 'images' ? (
        <ImageLibrary onBack={() => setPanel(null)} onOpenConversation={selectConversation} onUseImage={useImageFromLibrary} />
      ) : panel === 'files' ? (
        <FileLibrary onBack={() => setPanel(null)} onOpenConversation={selectConversation} onUseFile={useFileFromLibrary} />
      ) : panel === 'tasks' ? (
        <ScheduledTasks onBack={() => setPanel(null)} onOpenConversation={selectConversation} />
      ) : !activeConv ? (
        <div className={ChatStyles.emptyState}>
          <div>Seleccioná un chat o creá uno nuevo</div>
          <button onClick={async () => {
            const conv = await client.conversations.create();
            selectConversation(conv.id);
          }} title="Crear una conversación nueva"><Icon name="compose" /><span>Nuevo chat</span></button>
        </div>
      ) : null}
    </div>
  );
}

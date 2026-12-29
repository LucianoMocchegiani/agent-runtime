import ChatStyles from './Chat.module.css';
import { useState, useEffect } from 'react';
import { MessageList, ThinkingIndicator } from './ChatMessages.jsx';
import ChatHeader from './ChatHeader.jsx';
import useConversationSettings from './useConversationSettings.js';
import useChatAttachments from './useChatAttachments.js';
import useChatVoice from './useChatVoice.js';
import useChatHistory from './useChatHistory.js';
import useChatTurn, { DELEGATION_ACTIVE_STATUSES } from './useChatTurn.js';
import useDelegationLive from './useDelegationLive.js';
import useChatComposer from './useChatComposer.js';
import ChatComposer from './ChatComposer.jsx';
import ToolApprovalPanel from './ToolApprovalPanel.jsx';
import Icon from './Icon.jsx';
export default function Chat({ conversationId, isVisible, delegationStatus, delegationId, onOpenSidebar, onConversationUpdated, onActivityChange, onOpenConversation, pendingImage, onPendingImageConsumed, pendingFile, onPendingFileConsumed }) {
  const [error, setError] = useState(null);
  const {
    conversationTitle,
    agentProfileId,
    agentProfiles,
    isChangingProfile,
    titleDraft,
    setTitleDraft,
    isEditingTitle,
    isSavingTitle,
    refreshConversation,
    changeAgentProfile,
    saveConversationTitle,
    startEditingTitle,
    cancelEditingTitle,
  } = useConversationSettings({ conversationId, onConversationUpdated, onError: setError });
  const {
    images,
    files,
    pendingImageReads,
    isAttachMenuOpen,
    setIsAttachMenuOpen,
    clearImages,
    clearFiles,
    addImageDataUrl,
    addFileDataUrl,
    removeImage,
    removeFile,
    handlePaste,
    handleFileSelection,
    handleFilePickerSelection,
    addLocalImagePreviews,
    rememberLocalImagePreview,
    imageFileInputRef,
    fileFileInputRef,
    attachmentMenuRef,
  } = useChatAttachments({ setError });
  const {
    messages,
    setMessages,
    loadMessages,
    isLoadingOlder,
    isHistoryStale,
    setIsHistoryStale,
    scrollContainerRef,
    handleMessagesScroll,
    retryHistoryLoad,
  } = useChatHistory({ conversationId, isVisible, delegationStatus, addLocalImagePreviews, setError });
  const { voiceAvailable, handsFreeMode, handsFreeStatus, toggleHandsFree } = useChatVoice({
    conversationId,
    agentProfileId,
    isVisible,
    onError: setError,
  });
  const {
    input,
    setInput,
    editingMessage,
    setEditingMessage,
    inputBeforeEditRef,
    messageInputRef,
    handleInputChange,
    handleInputKeyDown,
    startEditingMessage,
    cancelEditingMessage,
  } = useChatComposer({
    conversationId,
    canStartEditingMessage,
    onClearError: () => setError(null),
  });
  const {
    isLoading,
    activity,
    handleSubmit,
    handleAbort,
  } = useChatTurn({
    conversationId,
    delegationStatus,
    messages,
    setMessages,
    loadMessages,
    setIsHistoryStale,
    refreshConversation,
    setError,
    input,
    setInput,
    editingMessage,
    setEditingMessage,
    inputBeforeEditRef,
    images,
    files,
    clearImages,
    clearFiles,
    pendingImageReads,
    rememberLocalImagePreview,
  });

  useEffect(() => {
    if (!pendingImage) return;
    addImageDataUrl(pendingImage.dataUrl, pendingImage.name);
    onPendingImageConsumed?.();
  }, [pendingImage, addImageDataUrl, onPendingImageConsumed]);

  useEffect(() => {
    if (!pendingFile) return;
    addFileDataUrl(pendingFile.dataUrl, pendingFile.name, pendingFile.mediaType);
    onPendingFileConsumed?.();
  }, [pendingFile, addFileDataUrl, onPendingFileConsumed]);

  function canStartEditingMessage(message) {
    return !isLoading && !handsFreeMode && pendingImageReads === 0
      && images.length === 0 && files.length === 0 && !message.pending && message.role === 'user';
  }

  useEffect(() => {
    onActivityChange?.(conversationId, isLoading ? activity : null);
  }, [activity, conversationId, isLoading, onActivityChange]);

  const isDelegatedActive = DELEGATION_ACTIVE_STATUSES.has(delegationStatus);
  const delegationLive = useDelegationLive(delegationId, isDelegatedActive);

  return (
    <main className={ChatStyles.chatArea}>
      <ChatHeader
        onOpenSidebar={onOpenSidebar}
        isEditingTitle={isEditingTitle}
        titleDraft={titleDraft}
        setTitleDraft={setTitleDraft}
        cancelEditingTitle={cancelEditingTitle}
        isSavingTitle={isSavingTitle}
        saveConversationTitle={saveConversationTitle}
        conversationTitle={conversationTitle}
        startEditingTitle={startEditingTitle}
        conversationId={conversationId}
        agentProfiles={agentProfiles}
        agentProfileId={agentProfileId}
        changeAgentProfile={changeAgentProfile}
        isChangingProfile={isChangingProfile}
        isLoading={isLoading}
      />
      <div
        ref={scrollContainerRef}
        className={ChatStyles.messages}
        onScroll={handleMessagesScroll}
      >
        {isLoadingOlder && <div className={ChatStyles.historyLoading} role="status">Cargando mensajes anteriores…</div>}
        <ToolApprovalPanel
          conversationId={conversationId}
          messages={messages}
          onResolved={() => loadMessages({ preserveHistory: true })}
        />
        <MessageList messages={messages} onOpenConversation={onOpenConversation} onUseImage={addImageDataUrl} onUseFile={addFileDataUrl} onEditMessage={!isLoading && !isDelegatedActive && !handsFreeMode && images.length === 0 ? startEditingMessage : null} />
        {isLoading && (
          <div className={ChatStyles.thinkingSlot}>
            {activity === 'thinking' && <ThinkingIndicator />}
          </div>
        )}
        {!isLoading && delegationLive && (
          <div className={ChatStyles.thinkingSlot}>
            <div className={ChatStyles.delegationLive}>
              <span className={ChatStyles.delegationLiveLabel}>
                Trabajo delegado en curso{delegationLive.tool ? ` · ${delegationLive.tool}` : ''}
              </span>
              {delegationLive.text && <div className={ChatStyles.delegationLiveText}>{delegationLive.text.slice(-2000)}</div>}
            </div>
          </div>
        )}
      </div>
      {error && (
        <div className={ChatStyles.errorBar} role="alert">
          <span>{error}</span>
          {isHistoryStale && <button type="button" className={ChatStyles.errorRetryButton} onClick={retryHistoryLoad}>Actualizar historial</button>}
          <button type="button" className={ChatStyles.dismissErrorButton} onClick={() => setError(null)} aria-label="Cerrar mensaje de error" title="Cerrar mensaje de error">
            <Icon name="close" />
          </button>
        </div>
      )}
      <ChatComposer
        onSubmit={handleSubmit}
        editingMessage={editingMessage}
        cancelEditingMessage={cancelEditingMessage}
        isLoading={isLoading}
        images={images}
        files={files}
        removeImage={removeImage}
        removeFile={removeFile}
        imageFileInputRef={imageFileInputRef}
        fileFileInputRef={fileFileInputRef}
        handleFileSelection={handleFileSelection}
        handleFilePickerSelection={handleFilePickerSelection}
        voiceAvailable={voiceAvailable}
        handsFreeMode={handsFreeMode}
        toggleHandsFree={toggleHandsFree}
        isDelegatedActive={isDelegatedActive}
        handsFreeStatus={handsFreeStatus}
        setIsAttachMenuOpen={setIsAttachMenuOpen}
        isAttachMenuOpen={isAttachMenuOpen}
        attachmentMenuRef={attachmentMenuRef}
        messageInputRef={messageInputRef}
        input={input}
        handleInputChange={handleInputChange}
        handlePaste={handlePaste}
        handleInputKeyDown={handleInputKeyDown}
        handleAbort={handleAbort}
      />
    </main>
  );
}

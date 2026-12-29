import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const appSource = await readFile(new URL('./App.jsx', import.meta.url), 'utf8');
const delegationTrackingSource = await readFile(new URL('./useDelegationTracking.js', import.meta.url), 'utf8');
const chatSource = await readFile(new URL('./Chat.jsx', import.meta.url), 'utf8');
const chatMessagesSource = await readFile(new URL('./ChatMessages.jsx', import.meta.url), 'utf8');
const toolMessagesSource = await readFile(new URL('./ToolMessages.jsx', import.meta.url), 'utf8');
const markdownContentSource = await readFile(new URL('./MarkdownContent.jsx', import.meta.url), 'utf8');
const conversationListSource = await readFile(new URL('./ConversationList.jsx', import.meta.url), 'utf8');
const chatAttachmentsSource = await readFile(new URL('./useChatAttachments.js', import.meta.url), 'utf8');
const chatVoiceSource = await readFile(new URL('./useChatVoice.js', import.meta.url), 'utf8');
const chatHistorySource = await readFile(new URL('./useChatHistory.js', import.meta.url), 'utf8');
const chatTurnSource = await readFile(new URL('./useChatTurn.js', import.meta.url), 'utf8');
const chatComposerSource = await readFile(new URL('./useChatComposer.js', import.meta.url), 'utf8');
const chatComposerViewSource = await readFile(new URL('./ChatComposer.jsx', import.meta.url), 'utf8');
const chatHeaderSource = await readFile(new URL('./ChatHeader.jsx', import.meta.url), 'utf8');
const imageLibrarySource = await readFile(new URL('./ImageLibrary.jsx', import.meta.url), 'utf8');
const fileLibrarySource = await readFile(new URL('./FileLibrary.jsx', import.meta.url), 'utf8');
const paginationSource = await readFile(new URL('./useCursorPagination.js', import.meta.url), 'utf8');

test('el chat no muestra un aviso redundante por el estado persistente de delegación', () => {
  assert.doesNotMatch(chatSource, /visibleDelegationStatus|delegation-chat-status|DELEGATION_LABELS/);
});

test('la carga y el seguimiento SSE de delegaciones quedan en su hook', () => {
  assert.match(appSource, /import useDelegationTracking from '\.\/useDelegationTracking\.js'/);
  assert.match(appSource, /useDelegationTracking\(\)/);
  assert.doesNotMatch(appSource, /client\.delegations\.(list|get|events)|new AbortController\(|activeDelegationIds/);
  assert.match(delegationTrackingSource, /client\.delegations\.list\(\)/);
  assert.match(delegationTrackingSource, /client\.delegations\.events/);
  assert.match(delegationTrackingSource, /AbortController/);
  assert.match(delegationTrackingSource, /refreshDelegations/);
});

test('la selección, lectura y retención de adjuntos de imagen quedan en su hook', () => {
  assert.match(chatSource, /import useChatAttachments from '\.\/useChatAttachments\.js'/);
  assert.match(chatSource, /useChatAttachments\(\{ setError \}\)/);
  assert.match(chatComposerViewSource, /import \{ MAX_IMAGES \} from '\.\/useChatAttachments\.js'/);
  assert.doesNotMatch(chatSource, /FileReader|imageReadQueueRef|imagePreviewsRef|SUPPORTED_IMAGE_TYPES/);
  assert.match(chatAttachmentsSource, /function fileAsDataUrl/);
  assert.match(chatAttachmentsSource, /handlePaste/);
  assert.match(chatAttachmentsSource, /addLocalImagePreviews/);
  assert.match(chatAttachmentsSource, /rememberLocalImagePreview/);
});

test('la conversación de voz Realtime usa WebRTC y las tools pasan por Runtime', () => {
  assert.match(chatSource, /import useChatVoice from '\.\/useChatVoice\.js'/);
  assert.match(chatSource, /useChatVoice\(\{[\s\S]*onError: setError/);
  assert.doesNotMatch(chatSource, /RTCPeerConnection|createRealtimeToken/);
  assert.match(chatVoiceSource, /navigator\.mediaDevices\?\.getUserMedia/);
  assert.match(chatVoiceSource, /client\.voice\.createRealtimeSession/);
  assert.match(chatVoiceSource, /client\.voice\.executeTool/);
  assert.match(chatVoiceSource, /RTCPeerConnection/);
  assert.doesNotMatch(chatVoiceSource, /transcri|MediaRecorder|onRecognizedSpeech|response\.output_audio_transcript/);
  assert.doesNotMatch(chatSource, /voiceState|handleVoiceButton|handleCancelVoice/);
});

test('la carga, paginación y scroll del historial quedan en su hook', () => {
  assert.match(chatSource, /import useChatHistory from '\.\/useChatHistory\.js'/);
  assert.match(chatSource, /useChatHistory\(\{ conversationId, isVisible, delegationStatus, addLocalImagePreviews, setError \}\)/);
  assert.doesNotMatch(chatSource, /messageLoadRequestRef|loadOlderMessages|scrollRestoreRef|MESSAGE_PAGE_SIZE/);
  assert.match(chatHistorySource, /client\.messages\.list\(conversationId, \{ limit: MESSAGE_PAGE_SIZE, before \}\)/);
  assert.match(chatHistorySource, /container\.scrollTop = top \+ \(container\.scrollHeight - height\)/);
  assert.match(chatHistorySource, /retryHistoryLoad/);
});

test('recargar el historial no remonta las burbujas ni pierde el scroll del final', () => {
  assert.match(chatHistorySource, /id: pending\[index\]\.id/);
  assert.match(chatHistorySource, /container\.scrollHeight < previousHeight && shouldStickToBottomRef\.current/);
});

test('refrescar la lista de conversaciones no la vacía', () => {
  assert.match(conversationListSource, /resetKey: `\$\{showArchived\}`/);
  assert.match(conversationListSource, /refreshToken: `\$\{refreshKey\}:\$\{reloadKey\}`/);
  assert.match(paginationSource, /current\.filter\(item => !pageIds\.has\(item\.id\)\)/);
});

test('el envío, el streaming y la cancelación del turno quedan en su hook', () => {
  assert.match(chatSource, /import useChatTurn, \{ DELEGATION_ACTIVE_STATUSES \} from '\.\/useChatTurn\.js'/);
  assert.match(chatSource, /useChatTurn\(\{[\s\S]*rememberLocalImagePreview,/);
  assert.doesNotMatch(chatSource, /client\.messages\.(send|edit)|new AbortController\(|onTextDelta:/);
  assert.match(chatTurnSource, /client\.messages\.send/);
  assert.match(chatTurnSource, /client\.messages\.edit/);
  assert.match(chatTurnSource, /onToolStart/);
  assert.match(chatTurnSource, /function handleAbort/);
  assert.doesNotMatch(chatTurnSource, /fromVoice|enqueueVoiceSpeech|finishVoiceReply|restartHandsFreeCapture/);
});

test('el borrador, la edición y la interacción del textarea quedan en su hook', () => {
  assert.match(chatSource, /import useChatComposer from '\.\/useChatComposer\.js'/);
  assert.match(chatSource, /useChatComposer\(\{[\s\S]*canStartEditingMessage,[\s\S]*onClearError:/);
  assert.doesNotMatch(chatSource, /const \[input, setInput\]|function handleInputKeyDown|inputBeforeEditRef = useRef|textarea\.style\.height/);
  assert.match(chatComposerSource, /function startEditingMessage/);
  assert.match(chatComposerSource, /function cancelEditingMessage/);
  assert.match(chatComposerSource, /function handleInputKeyDown/);
  assert.match(chatComposerSource, /textarea\.style\.height = 'auto'/);
  assert.match(chatComposerSource, /MAX_MESSAGE_CHARS = 100_000/);
  assert.match(chatSource, /import ChatComposer from '\.\/ChatComposer\.jsx'/);
  assert.match(chatSource, /<ChatComposer[\s\S]*handleAbort=\{handleAbort\}/);
  assert.doesNotMatch(chatSource, /<form onSubmit=\{handleSubmit\} className="composer"/);
  assert.match(chatComposerViewSource, /<form onSubmit=\{onSubmit\} className=\{ChatStyles\.composer\}/);
  assert.match(chatComposerViewSource, /className=\{ChatStyles\.messageInput\}/);
  assert.match(chatComposerViewSource, /className=\{ChatStyles\.attachButton\}/);
});

test('la cabecera conserva sus controles sin síntesis de audio adicional', () => {
  assert.match(chatSource, /import ChatHeader from '\.\/ChatHeader\.jsx'/);
  assert.match(chatSource, /<ChatHeader[\s\S]*isLoading=\{isLoading\}/);
  assert.doesNotMatch(chatSource, /isPreparingVoice|audioToast|handleReplayVoice|stopVoicePlayback/);
  assert.doesNotMatch(chatSource, /loadMessages=\{loadMessages\}/);
  assert.doesNotMatch(chatSource, /<header className="chat-header">|className="conversation-title-form"|className="chat-profile-picker"/);
  assert.match(chatHeaderSource, /className=\{ChatStyles\.chatHeader\}/);
  assert.match(chatHeaderSource, /ChatStyles\.conversationTitleForm/);
  assert.match(chatHeaderSource, /ChatStyles\.chatProfilePicker/);
  assert.doesNotMatch(chatHeaderSource, /Recargar|loadMessages|Reproducir voz/);
});

test('la lista de mensajes y la presentación de herramientas quedan separadas', () => {
  assert.match(chatSource, /import \{ MessageList, ThinkingIndicator \} from '\.\/ChatMessages\.jsx'/);
  assert.match(chatSource, /<MessageList messages=\{messages\}/);
  assert.doesNotMatch(chatSource, /formatToolOutput/);
  assert.match(chatTurnSource, /status: 'done', toolName: name, toolResult: output/);
  assert.match(chatMessagesSource, /export function MessageList/);
  assert.match(chatMessagesSource, /import \{ collectToolMessages, ToolImage, ToolMessage, ToolStack \} from '\.\/ToolMessages\.jsx'/);
  assert.doesNotMatch(chatMessagesSource, /function DelegationCard|function formatToolOutput/);
  assert.match(toolMessagesSource, /function DelegationCard/);
  assert.match(toolMessagesSource, /function formatToolOutput/);

  assert.match(toolMessagesSource, /function collectToolImages/);

  assert.match(toolMessagesSource, /ChatStyles\.toolImage/);
  assert.match(toolMessagesSource, /function ToolStack/);
  assert.match(toolMessagesSource, /function collectToolMessages/);
  assert.match(toolMessagesSource, /ChatStyles\.delegationEvents/);
  assert.match(toolMessagesSource, /El resultado quedó guardado en la conversación de destino/);
  assert.match(conversationListSource, /delegationLabels\[delegation\?\.status\]/);
});

test('el composer conserva conversación hablada y no expone dictado manual', () => {
  assert.match(chatComposerViewSource, /🎙 Conversación hablada/);
  assert.doesNotMatch(chatComposerViewSource, /Dictar o transcribir|Enviar voz|handleVoiceButton|handleCancelVoice|voiceState/);
  assert.match(chatComposerViewSource, /handsFreeMode/);
});

test('la respuesta parcial interrumpida se conserva y se identifica en el historial', () => {
  assert.match(chatTurnSource, /streamedText \+= delta/);
  assert.match(chatTurnSource, /status: 'interrupted'/);
  assert.match(chatHistorySource, /item\.status === 'interrupted' && item\.content === message\.content/);
  assert.match(chatMessagesSource, /Respuesta interrumpida; contenido parcial/);
});

test('las imágenes de herramientas se pueden reusar como contexto', () => {
  assert.match(chatSource, /onUseImage=\{addImageDataUrl\}/);
  assert.match(chatMessagesSource, /onUseImage=\{onUseImage\}/);
  assert.match(toolMessagesSource, /Usar como contexto/);
  assert.match(chatAttachmentsSource, /addImageDataUrl/);
  assert.match(chatMessagesSource, /<ToolImage src=\{imageDataUrl\}/);
});

test('la biblioteca permite descargar y reusar una imagen como contexto', () => {
  assert.match(imageLibrarySource, /download=\{imageFileName\(item\.dataUrl, 0\)\}/);
  assert.match(imageLibrarySource, /onUseImage\(item\.dataUrl, imageFileName\(item\.dataUrl, 0\)\)/);
  assert.match(appSource, /onUseImage=\{useImageFromLibrary\}/);
  assert.match(appSource, /pendingImage=\{id === activeConv \? pendingImage : null\}/);
  assert.match(chatSource, /addImageDataUrl\(pendingImage\.dataUrl, pendingImage\.name\)/);
});

test('el composer adjunta archivos y muestra los generados para descargar', () => {
  assert.match(toolMessagesSource, /function collectToolFiles/);
  assert.match(toolMessagesSource, /export function ToolFile/);
  assert.match(toolMessagesSource, /collectToolFiles\(message\.toolResult\)/);
  assert.match(chatComposerViewSource, /accept="\.xlsx,\.docx,\.pdf"/);
  assert.match(chatAttachmentsSource, /MAX_FILES = 5/);
  assert.match(chatTurnSource, /\[Archivo adjunto; no almacenado\]/);
  assert.match(chatTurnSource, /const selectedFiles = editTarget \? \[\] : files;/);
  assert.match(chatTurnSource, /files: selectedFiles\.map/);
  assert.match(chatMessagesSource, /includes\('\[Archivo adjunto; no almacenado\]'\)/);
});

test('los archivos generados se muestran con mediaType y se pueden descargar y reusar', () => {
  // file_create persiste mediaType (bloque file del SDK), no mimeType.
  assert.match(toolMessagesSource, /block\.mimeType \?\? block\.mediaType/);
  assert.match(toolMessagesSource, /onUseFile\(file\.dataUrl, file\.name, file\.mediaType\)/);
  assert.match(fileLibrarySource, /client\.files\.listPage/);
  assert.match(fileLibrarySource, /onUseFile\(item\.dataUrl, item\.filename, item\.mediaType\)/);
  assert.match(appSource, /onUseFile=\{useFileFromLibrary\}/);
  assert.match(appSource, /pendingFile=\{id === activeConv \? pendingFile : null\}/);
  assert.match(chatSource, /addFileDataUrl\(pendingFile\.dataUrl, pendingFile\.name, pendingFile\.mediaType\)/);
  assert.match(conversationListSource, /onOpenFiles/);
});

test('la delegación muestra su avance en vivo por SSE sin recargar', () => {
  assert.match(chatSource, /import useDelegationLive from '\.\/useDelegationLive\.js'/);
  assert.match(chatSource, /useDelegationLive\(delegationId, isDelegatedActive\)/);
  assert.match(chatSource, /delegationLive\.text/);
  assert.match(appSource, /delegationId=\{delegationByConversation\[id\]\?\.id\}/);
  assert.match(toolMessagesSource, /readDelegationProgress/);
  assert.match(toolMessagesSource, /delegationLiveText/);
});

test('el renderizado de Markdown queda separado de las burbujas y la lista de mensajes', () => {
  assert.match(chatMessagesSource, /import MarkdownContent from '\.\/MarkdownContent\.jsx'/);
  assert.doesNotMatch(chatMessagesSource, /function renderMarkdownBlocks|function MarkdownInline|function MermaidDiagram/);
  assert.match(markdownContentSource, /export default function MarkdownContent/);
  assert.match(markdownContentSource, /function renderMarkdownBlocks/);
  assert.match(markdownContentSource, /function MermaidDiagram/);
  assert.match(markdownContentSource, /function MarkdownInline/);
  assert.match(markdownContentSource, /isMarkdownTableSeparator/);
});

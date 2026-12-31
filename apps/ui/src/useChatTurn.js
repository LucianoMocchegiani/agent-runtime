import { useEffect, useRef, useState } from 'react';
import client, { consumeUiMessageStream } from './client.js';

export const DELEGATION_ACTIVE_STATUSES = new Set(['queued', 'running']);

// Cada cuánto se pregunta si apareció un turno en curso (tarea programada o
// delegación que arrancó mientras el hilo está abierto).
const RESUME_POLL_MS = 10000;

function compareMessageOrder(a, b) {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function isMessageAfter(message, target) {
  return compareMessageOrder(message, target) > 0;
}

function isMessageBefore(message, target) {
  return compareMessageOrder(message, target) < 0;
}

export default function useChatTurn({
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
}) {
  const [isLoading, setIsLoading] = useState(false);
  const [activity, setActivity] = useState('idle');
  const abortRef = useRef(null);
  const turnIdRef = useRef(null);
  const conversationIdRef = useRef(conversationId);
  const delegationStatusRef = useRef(delegationStatus);
  const attachedRef = useRef(false);
  conversationIdRef.current = conversationId;
  delegationStatusRef.current = delegationStatus;

  /** Handlers del stream, compartidos entre el envío y el reenganche a un turno en curso. */
  function buildHandlers(assistantKey) {
    const state = { streamedText: '', failure: '', toolStarts: 0 };
    const handlers = {
      onTextDelta: (delta) => {
        state.streamedText += delta;
        setActivity('responding');
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last?.id === assistantKey) {
            return [...prev.slice(0, -1), { ...last, content: last.content + delta }];
          }
          return [...prev, {
            id: assistantKey, conversationId, role: 'assistant', pending: true,
            content: delta, toolName: null, toolArgs: null, toolResult: null,
            createdAt: new Date().toISOString(),
          }];
        });
      },
      onToolStart: (id, name) => {
        state.toolStarts += 1;
        setActivity('tool');
        setMessages(prev => [...prev, {
          id, conversationId, role: 'tool', status: 'running', pending: true,
          content: '', toolName: name, toolArgs: null, toolResult: null,
          createdAt: new Date().toISOString(),
        }]);
      },
      onToolDone: (id, name, output) => {
        setActivity('thinking');
        setMessages(prev => prev.map(m =>
          m.id === id ? { ...m, status: 'done', toolName: name, toolResult: output } : m
        ));
      },
      onError: (msg) => {
        state.failure = msg;
        setError(msg);
        setMessages(prev => prev.map(message =>
          message.role === 'tool' && message.status === 'running'
            ? { ...message, status: 'error' }
            : message
        ));
      },
    };
    return { handlers, state };
  }

  useEffect(() => () => abortRef.current?.abort(), []);

  /** Reenganche idempotente al log de un turno en curso de esta conversación. */
  function attachActiveTurn() {
    // Si ya hay un turno siendo streameado (el propio), no reengancharse: crearía
    // un segundo consumidor del mismo stream y pisaría el AbortController del envío.
    if (attachedRef.current || turnIdRef.current || !conversationIdRef.current) return;
    if (DELEGATION_ACTIVE_STATUSES.has(delegationStatusRef.current)) return;
    attachedRef.current = true;
    const forConversation = conversationIdRef.current;
    const stillCurrent = () => conversationIdRef.current === forConversation;
    const controller = new AbortController();
    abortRef.current = controller;
    (async () => {
      try {
        const turnId = await client.turns.active(forConversation);
        if (!turnId || !stillCurrent()) return;
        setIsLoading(true);
        setActivity('thinking');
        const assistantKey = `assistant-resume-${Date.now()}`;
        turnIdRef.current = turnId;
        const { handlers } = buildHandlers(assistantKey);
        const body = await client.turns.stream(turnId, controller.signal);
        await consumeUiMessageStream(body, handlers);
        if (stillCurrent()) void loadMessages({ preserveHistory: true });
      } catch (error) {
        if (error.name !== 'AbortError' && stillCurrent()) {
          void loadMessages({ preserveHistory: true });
        }
      } finally {
        turnIdRef.current = null;
        if (stillCurrent()) { setIsLoading(false); setActivity('idle'); }
        attachedRef.current = false;
      }
    })();
  }

  const attachRef = useRef(() => {});
  attachRef.current = attachActiveTurn;

  // Al abrir el hilo se reengancha a un turno en curso (pestaña cerrada a mitad)
  // y, mientras esté abierto, se polea por turnos que arrancan fuera de la vista
  // (tareas programadas): sin esto hay que recargar con F5 para verlos.
  useEffect(() => {
    attachRef.current();
    const interval = setInterval(() => attachRef.current(), RESUME_POLL_MS);
    return () => clearInterval(interval);
  }, [conversationId]);

  async function handleSubmit(e, submittedText) {
    e?.preventDefault();
    const text = typeof submittedText === 'string' ? submittedText.trim() : input.trim();
    const editTarget = editingMessage;
    const selectedImages = editTarget ? [] : images;
    const selectedFiles = editTarget ? [] : files;
    if ((!text && selectedImages.length === 0 && selectedFiles.length === 0) || isLoading || pendingImageReads > 0 || DELEGATION_ACTIVE_STATUSES.has(delegationStatus)) return;
    if (editTarget) {
      const laterCount = messages.filter(message => !message.pending && isMessageAfter(message, editTarget)).length;
      const warning = `Al editar este mensaje se eliminarán ${laterCount} mensaje${laterCount === 1 ? '' : 's'} posterior${laterCount === 1 ? '' : 'es'} y se generará una respuesta nueva. No se puede deshacer. Los efectos externos de herramientas (por ejemplo, cambios en otros sistemas) no se revierten. ¿Querés continuar?`;
      if (!window.confirm(warning)) return;
    }

    const turnId = crypto.randomUUID();
    turnIdRef.current = turnId;
    const startedAt = Date.now();
    let failureLogged = false;
    const logFailure = (reason, error) => {
      if (failureLogged) return;
      failureLogged = true;
      const cause = error?.cause;
      console.warn('[chat-turn-failure]', JSON.stringify({
        turnId,
        conversationId,
        reason,
        durationMs: Date.now() - startedAt,
        receivedTextChars: state.streamedText.length,
        toolStarts: state.toolStarts,
        errorName: typeof error?.name === 'string' ? error.name : undefined,
        errorCode: typeof error?.code === 'string' || typeof error?.code === 'number' ? error.code : undefined,
        causeName: typeof cause?.name === 'string' ? cause.name : undefined,
        causeCode: typeof cause?.code === 'string' ? cause.code : undefined,
        rootCauseCode: typeof cause?.cause?.code === 'string' ? cause.cause.code : undefined,
        httpStatus: typeof error?.status === 'number' ? error.status : undefined,
      }));
    };
    const notes = [];
    if (selectedImages.length === 1) notes.push('[Imagen adjunta; no almacenada]');
    else if (selectedImages.length > 1) notes.push(`[${selectedImages.length} imágenes adjuntas; no almacenadas]`);
    if (selectedFiles.length) notes.push('[Archivo adjunto; no almacenado]');
    const persistedContent = notes.length
      ? `${text}${text ? '\n\n' : ''}${notes.join('\n')}`
      : text;
    setInput('');
    if (editTarget) {
      setEditingMessage(null);
      inputBeforeEditRef.current = '';
    }
    clearImages();
    clearFiles?.();
    setIsLoading(true);
    setActivity('thinking');
    setError(null);

    const userKey = `user-${Date.now()}`;
    const assistantKey = `assistant-${Date.now()}`;
    if (selectedImages.length) {
      rememberLocalImagePreview(persistedContent, selectedImages);
    }
    setMessages(prev => {
      const retained = editTarget
        ? prev.filter(message => !message.pending && isMessageBefore(message, editTarget))
        : prev;
      return [...retained, {
        id: userKey, conversationId, role: 'user', pending: true,
        content: persistedContent, imageDataUrls: selectedImages.map(image => image.dataUrl),
        toolName: null, toolArgs: null, toolResult: null,
        createdAt: new Date().toISOString(),
      }];
    });

    const { handlers, state } = buildHandlers(assistantKey);
    const preserveInterruptedText = () => {
      const content = state.streamedText.trim();
      setMessages(prev => {
        const retained = prev.filter(message => message.id !== assistantKey);
        const lastUserIndex = retained.map(message => message.role).lastIndexOf('user');
        const currentTurn = retained.slice(lastUserIndex + 1);
        if (!content || currentTurn.some(message => message.role === 'assistant' && message.content.trim() === content)) return retained;
        return [...retained, {
          id: assistantKey, conversationId, role: 'assistant', pending: false, status: 'interrupted',
          content, toolName: null, toolArgs: null, toolResult: null,
          createdAt: new Date().toISOString(),
        }];
      });
    };

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = editTarget
        ? await client.messages.edit(
          conversationId,
          editTarget.id,
          text,
          messages.filter(message => !message.pending && isMessageAfter(message, editTarget)).length,
          handlers,
          controller.signal,
          turnId,
        )
        : await client.messages.send(conversationId, text, handlers, controller.signal, {
          turnId,
          images: selectedImages.map(image => image.dataUrl),
          ...(selectedFiles.length ? { files: selectedFiles.map(file => ({ dataUrl: file.dataUrl, mediaType: file.mediaType, name: file.name })) } : {}),
        });
      if (result === 'ok' && !state.failure) {
        void loadMessages({ preserveHistory: true });
        void refreshConversation().catch(error => setError(error.message));
      } else {
        logFailure(state.failure ? 'server-stream-error' : result === 'aborted' ? 'aborted' : 'stream-incomplete');
        const reconciled = await loadMessages({ preserveHistory: true });
        if (!reconciled) setMessages(prev => prev.filter(message => !message.pending));
        preserveInterruptedText();
        setIsHistoryStale(!reconciled);
        setError(`${state.failure ? `El asistente informó un error: ${state.failure}.` : 'El turno se interrumpió.'} ${reconciled ? 'Se actualizó el historial; revisá si quedó una respuesta antes de volver a enviarlo.' : 'No se pudo actualizar el historial; usá «Actualizar historial» antes de volver a enviarlo.'} Las herramientas pueden haber aplicado efectos externos aunque no haya llegado una respuesta.`);
      }
    } catch (error) {
      const wasAborted = error.name === 'AbortError';
      logFailure(wasAborted ? 'aborted' : 'request-or-stream-error', error);
      if (editTarget) {
        setInput(text);
        setEditingMessage(null);
      }
      const reconciled = await loadMessages({ preserveHistory: true });
      if (!reconciled) setMessages(prev => prev.filter(message => !message.pending));
      preserveInterruptedText();
      setIsHistoryStale(!reconciled);
      setMessages(prev => prev.map(message =>
        message.role === 'tool' && message.status === 'running'
          ? { ...message, status: wasAborted ? 'cancelled' : 'error' }
          : message
      ));
      setError(`${wasAborted ? 'El turno se interrumpió.' : (state.failure || error.message || 'Falló el envío del mensaje.')} ${reconciled ? 'Se actualizó el historial; revisá si quedó una respuesta antes de volver a enviarlo.' : 'No se pudo actualizar el historial; usá «Actualizar historial» antes de volver a enviarlo.'} Las herramientas pueden haber aplicado efectos externos aunque no haya llegado una respuesta.`);
    } finally {
      abortRef.current = null;
      turnIdRef.current = null;
      setIsLoading(false);
      setActivity('idle');
    }
  }

  function handleAbort() {
    setMessages(prev => prev.map(message =>
      message.role === 'tool' && message.status === 'running'
        ? { ...message, status: 'cancelled' }
        : message
    ));
    // El turno ya no muere con el request: hay que pedirle al server que lo cancele.
    const turnId = turnIdRef.current;
    if (turnId) void client.turns.cancel(turnId).catch(() => undefined);
    abortRef.current?.abort();
  }

  return { isLoading, activity, handleSubmit, handleAbort };
}

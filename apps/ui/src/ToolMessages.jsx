import ChatStyles from './ToolMessages.module.css';

import { useState, useEffect } from 'react';

import ActivityDots from './ActivityDots.jsx';

import Icon from './Icon.jsx';

import client from './client.js';



export function collectToolMessages(messages, startIndex) {

  const stack = [messages[startIndex]];

  let nextIndex = startIndex + 1;

  while (nextIndex < messages.length && messages[nextIndex]?.role === 'tool') {

    stack.push(messages[nextIndex]);

    nextIndex++;

  }

  return { messages: stack, nextIndex };

}



export function ToolStack({ messages, onOpenConversation, onUseImage, onUseFile }) {

  const names = [...new Set(messages.map(message => message.toolName || 'Herramienta'))];

  const nameSummary = names.slice(0, 3).join(', ');

  const remainingNames = names.length - 3;

  const runningCount = messages.filter(message => message.status === 'running').length;

  const errorCount = messages.filter(message => message.status === 'error').length;



  return (

    <details className={ChatStyles.toolStack}>

      <summary className={ChatStyles.toolStackSummary}>

        <span className={ChatStyles.toolStackCount}>{messages.length} llamadas</span>

        <span className={ChatStyles.toolStackNames}>{nameSummary}{remainingNames > 0 ? ` y ${remainingNames} más` : ''}</span>

        {runningCount > 0 && <span className={ChatStyles.toolStackStatus}><span className={ChatStyles.toolSpinner} />{runningCount} ejecutando</span>}

        {errorCount > 0 && <span className={[ChatStyles.toolStackStatus, ChatStyles.toolStatusError].join(' ')}>{errorCount} con error</span>}

      </summary>

      <div className={ChatStyles.toolStackItems}>

        {messages.map(message => <ToolMessage key={message.id} message={message} onOpenConversation={onOpenConversation} onUseImage={onUseImage} onUseFile={onUseFile} />)}

      </div>

    </details>

  );

}



export function ToolMessage({ message, onOpenConversation, onUseImage, onUseFile }) {

  const delegation = message.toolName === 'delegate_to_conversation' ? parseDelegation(message.toolResult) : null;

  if (delegation) return <DelegationCard delegation={delegation} onOpenConversation={onOpenConversation} />;

  const output = formatToolOutput(message.toolResult ?? message.content, message.toolName);

  const images = collectToolImages(message.toolResult);

  const files = collectToolFiles(message.toolResult);

  const outputLines = output ? output.split('\n').length : 0;

  return (

    <div className={`${ChatStyles.toolBubble} ${message.status === 'running' ? ChatStyles.toolRunning : ''}`}>

      <div className={ChatStyles.toolHeading}>

        <span className={ChatStyles.toolName}>{message.toolName || 'Herramienta'}</span>

        {message.status === 'running' && <span className={ChatStyles.toolStatus}><span className={ChatStyles.toolSpinner} />Ejecutando <ActivityDots /></span>}

        {message.status === 'done' && <span className={[ChatStyles.toolStatus, ChatStyles.toolStatusDone].join(' ')}><Icon name="check" />Completado</span>}

        {message.status === 'cancelled' && <span className={ChatStyles.toolStatus}>Cancelada</span>}

        {message.status === 'error' && <span className={[ChatStyles.toolStatus, ChatStyles.toolStatusError].join(' ')}>Error</span>}

      </div>

      {message.status === 'running'

        ? <div className={[ChatStyles.toolResult, ChatStyles.toolPending].join(' ')}>Esperando respuesta…</div>

        : (output || images.length || files.length) && (

          <details className={ChatStyles.toolOutputDetails}>

            <summary>Resultado · {images.length ? `${images.length} ${images.length === 1 ? 'imagen' : 'imágenes'}` : files.length ? `${files.length} ${files.length === 1 ? 'archivo' : 'archivos'}` : `${outputLines} ${outputLines === 1 ? 'línea' : 'líneas'}`}</summary>

            {images.map((image, index) => <ToolImage src={image} alt={`Imagen ${index + 1} del resultado`} index={index} onUseImage={onUseImage} key={`${message.id}-image-${index}`} />)}

            {files.map((file, index) => <ToolFile file={file} key={`${message.id}-file-${index}`} />)}

            {output && <pre className={ChatStyles.toolResult}>{truncate(output, 12000)}</pre>}

          </details>

        )}

    </div>

  );

}



function parseDelegation(value, depth = 0) {

  if (depth > 4 || value == null) return null;

  let record = value;

  if (typeof record === 'string') {

    try { record = JSON.parse(record); } catch { return null; }

  }

  if (!record || typeof record !== 'object') return null;

  if (Array.isArray(record)) {

    for (const item of record) {

      const found = parseDelegation(item, depth + 1);

      if (found) return found;

    }

    return null;

  }

  if (typeof record.delegationId === 'string' && typeof record.targetConversationId === 'string') {

    return { id: record.delegationId, targetConversationId: record.targetConversationId };

  }

  if (typeof record.text === 'string') return parseDelegation(record.text, depth + 1);

  if (typeof record.content === 'string' || Array.isArray(record.content)) return parseDelegation(record.content, depth + 1);

  return null;

}



const TERMINAL_DELEGATION_STATUSES = new Set(['completed', 'failed', 'interrupted']);

const DELEGATION_STATUS_LABELS = {

  queued: 'En cola', running: 'En curso', completed: 'Completada', failed: 'Fallida', interrupted: 'Interrumpida',

};

const DELEGATION_EVENT_LABELS = {

  queued: 'Trabajo agregado a la cola', started: 'El agente destinatario empezó a trabajar',

  completed: 'El trabajo terminó correctamente', failed: 'El trabajo terminó con error',

  interrupted: 'El worker se interrumpió; el trabajo no se reintentará',

};

function readDelegationProgress(event) {
  if (event.type !== 'progress') return null;
  const data = event.data;
  if (!data || typeof data !== 'object') return null;
  return { text: typeof data.text === 'string' ? data.text : '', tool: typeof data.tool === 'string' ? data.tool : null };
}



function DelegationCard({ delegation, onOpenConversation }) {

  const [status, setStatus] = useState('queued');

  const [events, setEvents] = useState([]);

  const [progress, setProgress] = useState(null);

  const [error, setError] = useState(null);



  useEffect(() => {

    const controller = new AbortController();

    let active = true;

    let cursor = '0';

    const pause = () => new Promise(resolve => setTimeout(resolve, 1500));

    const updateStatus = async () => {

      const current = await client.delegations.get(delegation.id);

      if (active) {

        setStatus(current.status);

        setError(null);

      }

      return current.status;

    };



    async function follow() {

      while (active) {

        try {

          await updateStatus();

          await client.delegations.events(delegation.id, {

            after: cursor,

            signal: controller.signal,

            onEvent: event => {

              if (!active) return;

              if (event.id) cursor = event.id;

              const nextProgress = readDelegationProgress(event);

              if (nextProgress) {

                setProgress(nextProgress);

                return;

              }

              setEvents(current => [...current, event].slice(-8));

              if (TERMINAL_DELEGATION_STATUSES.has(event.type)) setStatus(event.type);

            },

          });

          if (active && TERMINAL_DELEGATION_STATUSES.has(await updateStatus())) return;

        } catch (e) {

          if (!active || e.name === 'AbortError') return;

          setError(e.message || 'No se pudieron actualizar los eventos.');

        }

        if (active) await pause();

      }

    }



    void follow();

    return () => { active = false; controller.abort(); };

  }, [delegation.id]);



  const targetId = delegation.targetConversationId;

  return (

    <section className={ChatStyles.delegationCard} aria-label="Seguimiento de delegación">

      <div className={ChatStyles.delegationHeading}>

        <strong>Delegación al otro hilo</strong>

        <span className={`${ChatStyles.delegationStatus} ${ChatStyles[`delegationStatus${status[0].toUpperCase()}${status.slice(1)}`]}`} role="status">

          {status === 'running' && <span className={ChatStyles.toolSpinner} />}

          {DELEGATION_STATUS_LABELS[status] ?? status}

        </span>

      </div>

      <div className={ChatStyles.delegationMeta}>ID: <code>{delegation.id}</code></div>

      {events.length > 0 && (

        <ol className={ChatStyles.delegationEvents} aria-label="Eventos de la delegación">

          {events.map((event, index) => (

            <li key={event.id || `${event.type}-${index}`}>

              <span className={ChatStyles.delegationEventDot} />

              <span>{DELEGATION_EVENT_LABELS[event.type] ?? `Evento: ${event.type}`}</span>

            </li>

          ))}

        </ol>

      )}

      {status === 'running' && progress && (progress.text || progress.tool) && (
        <div className={ChatStyles.delegationLive} aria-live="polite">
          {progress.tool && <span className={ChatStyles.delegationTool}><span className={ChatStyles.toolSpinner} />{progress.tool}</span>}
          {progress.text && <div className={ChatStyles.delegationLiveText}>{progress.text.slice(-2000)}</div>}
        </div>
      )}

      {status === 'completed' && <p className={ChatStyles.delegationNote}>El resultado quedó guardado en la conversación de destino.</p>}

      {status === 'interrupted' && <p className={ChatStyles.delegationNote}>El trabajo se detuvo por una interrupción y no se volverá a ejecutar automáticamente.</p>}

      {status === 'failed' && <p className={ChatStyles.delegationNote}>El trabajo no pudo completarse.</p>}

      {error && <p className={ChatStyles.delegationError}>{error} Se volverá a intentar la conexión.</p>}

      <button type="button" className={ChatStyles.delegationOpenButton} onClick={() => onOpenConversation?.(targetId)}>

        Abrir conversación de destino

      </button>

    </section>

  );

}



export function imageFileName(src, index) {
  const match = /^data:image\/([a-z0-9+.-]+);/i.exec(src);
  return `imagen-${index + 1}.${match ? match[1].replace(/^jpeg$/, 'jpg') : 'png'}`;
}

export function ToolImage({ src, alt, index, onUseImage }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const download = (
    <a className={ChatStyles.toolImageDownload} href={src} download={imageFileName(src, index)}>
      Descargar
    </a>
  );
  const useAction = onUseImage && (
    <button type="button" className={ChatStyles.toolImageDownload} onClick={() => onUseImage(src, imageFileName(src, index))}>
      Usar como contexto
    </button>
  );
  const actions = (
    <div className={ChatStyles.toolImageActions}>
      {download}
      {useAction}
    </div>
  );

  return (
    <>
      <div className={ChatStyles.toolImageWrap}>
        <img className={ChatStyles.toolImage} src={src} alt={alt} onClick={() => setOpen(true)} />
        {actions}
      </div>
      {open && (
        <div className={ChatStyles.toolImageOverlay} role="dialog" aria-modal="true" aria-label={alt} onClick={() => setOpen(false)}>
          <img className={ChatStyles.toolImageFull} src={src} alt={alt} onClick={(event) => event.stopPropagation()} />
          {actions}
        </div>
      )}
    </>
  );
}

function collectToolImages(value) {

  if (!value || typeof value !== 'object') return [];

  const blocks = Array.isArray(value.content) ? value.content : Array.isArray(value.value) ? value.value : [];

  return blocks

    .filter(block => block?.type === 'image' && typeof block.data === 'string' && block.mimeType)

    .map(block => `data:${block.mimeType};base64,${block.data}`);

}

export function collectToolFiles(value) {

  if (!value || typeof value !== 'object') return [];

  const blocks = Array.isArray(value.content) ? value.content : Array.isArray(value.value) ? value.value : [];

  return blocks

    .filter(block => block?.type === 'file' && typeof block.data === 'string' && (block.mimeType ?? block.mediaType))

    .map(block => ({
      name: typeof block.filename === 'string' && block.filename ? block.filename : 'archivo',
      dataUrl: `data:${block.mimeType ?? block.mediaType};base64,${block.data}`,
    }));

}

export function ToolFile({ file, onUseFile }) {

  return (

    <div className={ChatStyles.toolImageActions}>

      <a className={ChatStyles.toolImageDownload} href={file.dataUrl} download={file.name}>Descargar {file.name}</a>

      {onUseFile && (
        <button type="button" className={ChatStyles.toolImageDownload} onClick={() => onUseFile(file.dataUrl, file.name, file.mediaType)}>
          Usar como contexto
        </button>
      )}

    </div>

  );

}



function formatToolOutput(value, toolName, depth = 0) {

  if (value == null) return '';

  if (depth > 5) return String(value);



  if (typeof value === 'string') {

    let text = value.trim();

    // Los mensajes antiguos guardan `nombre → JSON` en content en lugar del resultado puro.

    if (toolName && text.startsWith(`${toolName} →`)) {

      text = text.slice(toolName.length + 2).trim();

    }

    if (text.startsWith('{') || text.startsWith('[')) {

      try {

        return formatToolOutput(JSON.parse(text), toolName, depth + 1);

      } catch {

        // No era JSON: conservamos el texto legible tal cual.

      }

    }

    return text;

  }

  if (typeof value !== 'object') return String(value);



  // Las respuestas MCP envuelven la salida en bloques content[]. Desanidamos también

  // texto que haya sido serializado como JSON para evitar mostrar `\\n` literalmente.

  if (Array.isArray(value.content)) {

    const texts = value.content

      .filter(block => block && typeof block.text === 'string')

      .map(block => formatToolOutput(block.text, toolName, depth + 1));

    if (texts.length) return texts.join('\n');

    if (collectToolImages(value).length) return '';

    if (collectToolFiles(value).length) return '';

  }

  if (typeof value.content === 'string' && Object.keys(value).every(key => ['content', 'isError'].includes(key))) {

    return formatToolOutput(value.content, toolName, depth + 1);

  }

  if (typeof value.text === 'string' && Object.keys(value).every(key => ['type', 'text'].includes(key))) {

    return formatToolOutput(value.text, toolName, depth + 1);

  }



  try {

    return JSON.stringify(value, null, 2);

  } catch {

    return '[Resultado no disponible]';

  }

}



function truncate(s, n) { return s.length > n ? s.slice(0, n) + '\u2026' : s; }

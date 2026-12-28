import ChatStyles from './ChatMessages.module.css';
import ActivityDots from './ActivityDots.jsx';
import Icon from './Icon.jsx';
import MarkdownContent from './MarkdownContent.jsx';
import { collectToolMessages, ToolImage, ToolMessage, ToolStack } from './ToolMessages.jsx';

function hasUnstoredImage(message) {
  return message.content.includes('[Imagen adjunta; no almacenada]')
    || message.content.includes('imágenes adjuntas; no almacenadas]')
    || message.content.includes('[Archivo adjunto; no almacenado]');
}

export function ThinkingIndicator() {
  return (
    <div className={[ChatStyles.bubble, ChatStyles.assistant, ChatStyles.thinkingIndicator].join(' ')} role="status" aria-label="El asistente está pensando">
      <span>Pensando</span> <ActivityDots />
    </div>
  );
}

export function MessageList({ messages, onOpenConversation, onUseImage, onUseFile, onEditMessage }) {
  return renderMessageList(messages, onOpenConversation, onUseImage, onUseFile, onEditMessage);
}

function renderMessageList(messages, onOpenConversation, onUseImage, onUseFile, onEditMessage) {
  const rendered = [];
  let index = 0;

  while (index < messages.length) {
    const message = messages[index];
    if (!isStackableTool(message)) {
      rendered.push(<MessageBubble key={message.id} message={message} onOpenConversation={onOpenConversation} onUseImage={onUseImage} onUseFile={onUseFile} onEditMessage={onEditMessage} />);
      index++;
      continue;
    }

    const stack = collectToolMessages(messages, index);
    index = stack.nextIndex;

    rendered.push(stack.messages.length > 1
      ? <ToolStack key={`tool-stack-${message.id}`} messages={stack.messages} onOpenConversation={onOpenConversation} onUseImage={onUseImage} onUseFile={onUseFile} />
      : <MessageBubble key={message.id} message={message} onOpenConversation={onOpenConversation} onUseImage={onUseImage} onUseFile={onUseFile} onEditMessage={onEditMessage} />);
  }

  return rendered;
}

function isStackableTool(message) {
  return message?.role === 'tool';
}

function formatTime(createdAt) {
  if (!createdAt) return '';
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function MessageBubble({ message, onOpenConversation, onUseImage, onUseFile, onEditMessage }) {
  if (message.role === 'tool') {
    return <ToolMessage message={message} onOpenConversation={onOpenConversation} onUseImage={onUseImage} onUseFile={onUseFile} />;
  }

  const time = formatTime(message.createdAt);
  return (
    <div className={`${ChatStyles.messageRow} ${ChatStyles[message.role]}`}>
      {message.role === 'assistant' && <span className={ChatStyles.avatar} aria-hidden="true"><Icon name="spark" /></span>}
      <div className={`${ChatStyles.bubble} ${ChatStyles[message.role]}`}>
        {message.status === 'interrupted' && <small className={ChatStyles.interrupted} role="status">Respuesta interrumpida; contenido parcial</small>}
        <MarkdownContent content={message.content} preserveWhitespace={message.role === 'user'} />
        {(message.imageDataUrls ?? (message.imageDataUrl ? [message.imageDataUrl] : [])).map((imageDataUrl, index) => (
          <ToolImage src={imageDataUrl} alt={`Imagen adjunta ${index + 1}`} index={index} onUseImage={onUseImage} key={`${message.id}-image-${index}`} />
        ))}
        {message.role === 'user' && !message.pending && onEditMessage && !hasUnstoredImage(message) && (
          <div className={ChatStyles.messageActions}>
            <button type="button" className={ChatStyles.messageEditButton} onClick={() => onEditMessage(message)} title="Editar y regenerar desde este mensaje" aria-label="Editar mensaje">
              <Icon name="edit" />
              <span>Editar</span>
            </button>
          </div>
        )}
        {time && <span className={ChatStyles.time}>{time}</span>}
      </div>
      {message.role === 'user' && <span className={ChatStyles.avatar} aria-hidden="true"><Icon name="user" /></span>}
    </div>
  );
}

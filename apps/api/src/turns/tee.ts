/** Consumidor del stream UI Message del modelo: recibe cada bloque ya parseado. */
export type UiTap = { part: (part: unknown) => void; end: () => void };

/**
 * Espeja el stream UI Message del modelo hacia el log del turno.
 *
 * El bombeo es independiente del cliente: si la pestaña se cierra y el cliente
 * cancela su lectura, el turno sigue ejecutándose y el log se completa igual.
 */
export function teeUiStream(
  body: ReadableStream<Uint8Array>,
  onPart: (part: unknown) => void,
  onEnd: () => void = () => undefined,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const state: { client: ReadableStreamDefaultController<Uint8Array> | null } = { client: null };

  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          if (buffer.trim()) inspect(buffer, onPart);
          onEnd();
          try { state.client?.close(); } catch { /* cliente cerrado */ }
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? '';
        for (const block of blocks) inspect(block, onPart);
        try { state.client?.enqueue(value); } catch { /* cliente cerrado */ }
      }
    } catch (error) {
      onEnd();
      try { state.client?.error(error); } catch { /* cliente cerrado */ }
    }
  })();

  return new ReadableStream<Uint8Array>({
    start(controller) { state.client = controller; },
    // Sólo se corta la entrega al cliente; el bombeo y el turno continúan.
    cancel() { state.client = null; },
  });
}

/**
 * Drena el stream UI Message hasta el final, bloque a bloque.
 * Lo usan los workers que no necesitan reenviar el stream a nadie.
 * @throws si la respuesta no es 2xx o el stream trae una parte de error.
 */
export async function consumeUiStream(response: Response, onPart: (part: unknown) => void): Promise<void> {
  if (!response.ok) throw new Error(`turn_http_${response.status}`);
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamError = false;
  const tap = (part: unknown) => {
    if (typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'error') streamError = true;
    onPart(part);
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) inspect(block, tap);
      if (done) {
        if (buffer) inspect(buffer, tap);
        break;
      }
    }
    if (streamError) throw new Error('turn_stream_error');
  } finally {
    reader.releaseLock();
  }
}

function inspect(block: string, onPart: (part: unknown) => void): void {
  const payload = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .join('\n');
  if (!payload || payload === '[DONE]') return;
  try {
    onPart(JSON.parse(payload));
  } catch {
    // Bloques no JSON (por ejemplo comentarios keep-alive): se ignoran.
  }
}

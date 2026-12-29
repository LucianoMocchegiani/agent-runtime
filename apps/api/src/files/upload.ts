import { HTTPException } from 'hono/http-exception';
import type { IncomingFile } from '../agent/turn/context.js';
import { MESSAGE_FILE_MAX_BYTES, MESSAGE_MAX_FILES } from '../messages/constants.js';
import { SUPPORTED_FILE_TYPES } from './office.js';

/** Valida un archivo {dataUrl, mediaType, name} y devuelve sus bytes. */
export function parseFile(raw: unknown): IncomingFile {
  if (typeof raw !== 'object' || raw === null) {
    throw new HTTPException(400, { message: 'Cada archivo debe ser un objeto con dataUrl, mediaType y name.' });
  }
  const { dataUrl, mediaType, name } = raw as { dataUrl?: unknown; mediaType?: unknown; name?: unknown };
  if (typeof dataUrl !== 'string' || typeof mediaType !== 'string' || typeof name !== 'string') {
    throw new HTTPException(400, { message: 'Cada archivo debe incluir dataUrl, mediaType y name.' });
  }
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(dataUrl);
  if (!match) {
    throw new HTTPException(400, { message: 'Formato de archivo inválido.' });
  }
  const mime = match[1].toLowerCase();
  const encoded = match[2];
  if (!SUPPORTED_FILE_TYPES.has(mime) || mime !== mediaType.toLowerCase() || !encoded || encoded.length % 4 !== 0) {
    throw new HTTPException(400, { message: 'Archivo inválido o vacío. Usá XLSX, DOCX o PDF.' });
  }
  const buffer = Buffer.from(encoded, 'base64');
  if (buffer.toString('base64') !== encoded || buffer.byteLength > MESSAGE_FILE_MAX_BYTES) {
    throw new HTTPException(413, { message: 'El archivo supera el límite de 10 MB o no es válido.' });
  }
  return { data: new Uint8Array(buffer), mediaType: mime, name: name.slice(0, 200) };
}

/** Lee la lista de archivos de un body; vacía si el campo no está. */
export function readFiles(body: unknown, field: 'files' | 'attachments' = 'files'): IncomingFile[] {
  const record = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  if (record[field] === undefined) return [];
  if (!Array.isArray(record[field])) {
    throw new HTTPException(400, { message: `${field} must be an array` });
  }
  if ((record[field] as unknown[]).length > MESSAGE_MAX_FILES) {
    throw new HTTPException(400, { message: `Podés adjuntar hasta ${MESSAGE_MAX_FILES} archivos por mensaje.` });
  }
  return (record[field] as unknown[]).map(parseFile);
}

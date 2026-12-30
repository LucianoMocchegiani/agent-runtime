import { jsonSchema, tool, type Tool } from 'ai';
import { extractFileText, extractDocxStyle, extractDocxStyleList, formatDocxStyleList, FILE_MEDIA_TYPES } from '../../files/office.js';
import type { AgentToolContext } from './context.js';

/** Construye la herramienta que lee on demand el texto de un adjunto del turno actual. */
export function buildAttachmentReadTools(context: AgentToolContext): Record<string, Tool> {
  const files = context.files ?? [];
  if (files.length === 0) return {};
  return {
    attachment_read: tool({
      description:
        'Lee el contenido (texto) de un archivo adjunto del mensaje actual del usuario. Los bytes y la extracción a texto no entran al contexto: llamá a esta tool con el nombre exacto del adjunto cuando necesites su contenido para responder o usarlo en otra tool (p. ej. reenviarlo como adjunto con gmail). Devuelve el texto extraído; para pasar el archivo binario a otra tool usá @file:<nombre> en su campo content.',
      inputSchema: jsonSchema<{ name: string }>({
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Nombre exacto del adjunto, p. ej. "CV.docx".' },
        },
        required: ['name'],
        additionalProperties: false,
      }),
      execute: async ({ name }) => {
        const file = files.find((candidate) => candidate.name === name);
        if (!file) {
          const available = files.map((candidate) => candidate.name).join(', ');
          return { error: `Adjunto no encontrado. Disponibles: ${available}.` };
        }
        const text = await extractFileText(file.data, file.mediaType);
        const style = file.mediaType === FILE_MEDIA_TYPES.docx ? extractDocxStyle(file.data) : null;
        const styleList = file.mediaType === FILE_MEDIA_TYPES.docx ? extractDocxStyleList(file.data) : null;
        return {
          name: file.name,
          mediaType: file.mediaType,
          text,
          ...(style ? { style } : {}),
          ...(styleList?.length ? { styleList } : {}),
          hint: file.mediaType === FILE_MEDIA_TYPES.docx
            ? 'Para copiar o editar el docx usá docx_copy (copia exacta, mismo formato). Si el texto traer __negrita__, # , -  o \\* , son marcas del extractor: en file_create la negrita va como run bold: true. Para adjuntar el binario a otra tool usá @file:nombre en su campo content.'
            : file.mediaType === FILE_MEDIA_TYPES.xlsx
              ? 'Para copiar o editar el xlsx usá xlsx_copy (copia exacta). Para adjuntar el binario a otra tool usá @file:nombre en su campo content.'
              : 'Para adjuntar el binario a otra tool usá @file:nombre en su campo content.',
        };
      },
    }),
  };
}

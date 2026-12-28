import { jsonSchema, tool, type Tool } from 'ai';
import { FILE_FORMATS, renderFile, type FileFormat } from '../../files/office.js';

/**
 * Construye las herramientas de archivos del agente. No requieren configuración:
 * escriben y devuelven el archivo como bloque `file`, que la UI descarga.
 */
export function buildFileTools(): Record<string, Tool> {
  return {
    file_create: tool({
      description:
        'Genera un archivo XLSX, DOCX o PDF con el contenido indicado y lo devuelve para descargar. Usala cuando el usuario pida crear o exportar una planilla, un documento o un PDF. Cada elemento de `lines` es una fila (en XLSX las celdas se separan con tabulaciones o comas). En DOCX podés dar formato: `# `, `## `, `### ` para títulos, `- ` para viñetas y `**texto**` para negrita.',
      inputSchema: jsonSchema<{ format: FileFormat; filename: string; title?: string; lines: string[] }>({
        type: 'object',
        properties: {
          format: { type: 'string', enum: [...FILE_FORMATS], description: 'Formato del archivo a generar.' },
          filename: { type: 'string', description: 'Nombre del archivo, sin la extensión.' },
          title: { type: 'string', description: 'Título opcional del documento.' },
          lines: { type: 'array', items: { type: 'string' }, description: 'Líneas o filas del contenido.' },
        },
        required: ['format', 'filename', 'lines'],
        additionalProperties: false,
      }),
      execute: async ({ format, filename, title, lines }) => {
        const rendered = await renderFile({ format, filename, title, lines });
        return {
          content: [{
            type: 'file' as const,
            data: rendered.data.toString('base64'),
            mediaType: rendered.mediaType,
            filename: rendered.filename,
          }],
        };
      },
      // Los proveedores de chat no aceptan archivos en un tool-result: la UI lo descarga.
      toModelOutput: ({ output }) => {
        const file = (output as { content?: Array<{ filename?: string; mediaType?: string }> }).content?.[0];
        return {
          type: 'text' as const,
          value: `Archivo generado y disponible para descargar: ${file?.filename ?? 'archivo'} (${file?.mediaType ?? 'application/octet-stream'}). Vos no podés leerlo; si el usuario quisiera leerlo, pedile que lo adjunte.`,
        };
      },
    }),
  };
}

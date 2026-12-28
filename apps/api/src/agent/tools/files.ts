import { jsonSchema, tool, type Tool } from 'ai';
import {
  FILE_FORMATS,
  FILE_MEDIA_TYPES,
  copyDocx,
  copyXlsx,
  type DocxInsert,
  type DocxReplace,
  extractDocxStyleList,
  formatDocxStyleList,
  normalizeFilename,
  renderFile,
  type DocxParagraph,
  type DocxStyleDef,
  type FileStyle,
  type FileFormat,
} from '../../files/office.js';
import type { AgentToolContext } from './context.js';

const STYLE_PROPS = {
  font: { type: 'string', description: 'Fuente del texto (p. ej. "Arial").' },
  fontSizePt: { type: 'number', description: 'Tamaño del texto en puntos.' },
  color: { type: 'string', description: 'Color del texto, hex sin # (p. ej. "333333").' },
  alignment: { type: 'string', enum: ['left', 'right', 'center', 'both', 'start', 'end'] },
};

const RUN_FORMAT_SCHEMA = {
  type: 'object' as const,
  description: 'Formato del texto nuevo (opcional): negrita, itálica, color y/o tamaño.',
  properties: {
    bold: { type: 'boolean' as const },
    italic: { type: 'boolean' as const },
    color: { type: 'string' as const, description: 'Hex sin # (p. ej. "C00000").' },
    fontSizePt: { type: 'number' as const, description: 'Tamaño en puntos.' },
  },
  additionalProperties: false,
};

const SPACING_PROPS = {
  spacingBeforePt: { type: 'number', description: 'Espacio antes del párrafo, en puntos.' },
  spacingAfterPt: { type: 'number', description: 'Espacio después del párrafo, en puntos.' },
};

/**
 * Construye las herramientas de archivos del agente. No requieren configuración:
 * escriben y devuelven el archivo como bloque `file`, que la UI descarga.
 */
export function buildFileTools({ files = [] }: AgentToolContext = {} as AgentToolContext): Record<string, Tool> {
  const docxFiles = files.filter(file => file.mediaType === FILE_MEDIA_TYPES.docx);
  const docxNames = docxFiles.map(file => file.name);
  const xlsxFiles = files.filter(file => file.mediaType === FILE_MEDIA_TYPES.xlsx);
  const xlsxNames = xlsxFiles.map(file => file.name);

  return {
    docx_copy: tool({
      description:
        'Copia un DOCX adjunto TAL CUAL (mismo texto, estilos, negritas, viñetas, tabs, tamaños y márgenes) y le aplica los cambios pedidos: `replace` (reemplazar texto, incluso cruzando párrafos), `insert` (párrafos nuevos en el medio, después de un texto) y `append` (párrafos al final). Usala cuando el usuario pida "hacé una copia de este documento", editarlo o "adaptá este CV a otro perfil": el formato del original se conserva. Si hay más de un DOCX adjunto, pasá `file`. No rearmes el documento con file_create.',
      inputSchema: jsonSchema<{ file?: string; filename?: string; append?: string[]; replace?: DocxReplace[]; insert?: DocxInsert[] }>({
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Nombre del DOCX adjunto a copiar. Obligatorio si hay más de uno.' },
          filename: { type: 'string', description: 'Nombre del archivo resultante, sin extensión.' },
          append: {
            type: 'array',
            items: { type: 'string' },
            description: 'Párrafos de texto plano a agregar AL FINAL del documento (p. ej. "Texto que veo en tu adjunto"). Se insertan tal cual, sin formato.',
          },
          replace: {
            type: 'array',
            description: 'Reemplazos de texto. `from` es el texto tal cual aparece en el documento: puede estar dentro de un párrafo o cruzar varios (unilos con \\n en el mismo orden). `to` vacío ("") borra el texto; si con eso el párrafo queda vacío, se borra el párrafo. Conserva la negrita/tamaño del texto reemplazado; `format` lo cambia (negrita, itálica, color, tamaño) — ej. {bold:true}.',
            items: {
              type: 'object',
              properties: {
                from: { type: 'string', description: 'Texto a buscar, tal cual figura en el documento.' },
                to: { type: 'string', description: 'Texto que lo reemplaza ("" para borrarlo).' },
                format: RUN_FORMAT_SCHEMA,
              },
              required: ['from', 'to'],
              additionalProperties: false,
            },
          },
          insert: {
            type: 'array',
            description: 'Párrafos nuevos insertados en el medio del documento: cada uno va justo DESPUÉS del párrafo que contiene el texto `after`.',
            items: {
              type: 'object',
              properties: {
                after: { type: 'string', description: 'Texto (o parte) del párrafo después del cual se inserta.' },
                text: { type: 'string', description: 'Texto del párrafo nuevo.' },
                format: RUN_FORMAT_SCHEMA,
              },
              required: ['after', 'text'],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      }),
      execute: async ({ file, filename, append, replace, insert }) => {
        const target = file ? docxFiles.find(f => f.name === file) : docxFiles[0];
        if (!target) {
          const names = docxNames.join(', ') || '(ninguno)';
          return { content: [{ type: 'text' as const, text: `No hay un DOCX adjunto con ese nombre. Disponibles: ${names}.` }] };
        }
        const { data, replaced, inserted } = copyDocx(target.data, append ?? [], replace ?? [], insert ?? []);
        const name = normalizeFilename(filename || `${target.name.replace(/\.docx$/i, '')}_copia`, 'docx');
        const asked = (replace ?? []).filter(r => r.from).map(r => r.from);
        const askedInsert = (insert ?? []).filter(i => i.text).length;
        const warnings = [
          ...(replace?.length && replaced === 0
            ? [`Atención: ningún reemplazo encontró su texto (${asked.join(' | ')}). Copiá el \`from\` tal cual figura en el documento.`]
            : []),
          ...(askedInsert && inserted < askedInsert
            ? [`Atención: se insertaron ${inserted} de ${askedInsert} párrafos: no encontré el texto \`after\` de alguno.`]
            : []),
        ];
        return {
          content: [
            { type: 'file' as const, data: data.toString('base64'), mediaType: FILE_MEDIA_TYPES.docx, filename: name },
            ...warnings.map(text => ({ type: 'text' as const, text })),
          ],
        };
      },
      toModelOutput: ({ output }) => {
        const block = (output as { content?: Array<{ type?: string; filename?: string; text?: string }> })?.content ?? [];
        const file = block.find(b => b.type === 'file');
        const warn = block.find(b => b.type === 'text')?.text;
        return {
          type: 'text' as const,
          value: `Copia generada y disponible para descargar: ${file?.filename ?? 'archivo'} (el original quedó intacto). Ya está listo: no vuelvas a llamar docx_copy ni file_create para el mismo archivo.${warn ? ` ${warn}` : ''}`,
        };
      },
    }),

    xlsx_copy: tool({
      description:
        'Copia un XLSX adjunto TAL CUAL (mismas hojas, estilos, anchos, fórmulas y formato), reemplaza texto en las celdas con `replace` y le agrega filas al final de la primera hoja con `append`. Usala cuando el usuario pida "hacé una copia de esta planilla", cambiarla o "una copia con filas al final": es exacta. Si hay más de un XLSX adjunto, pasá `file`. No rearmes la planilla con file_create.',
      inputSchema: jsonSchema<{ file?: string; filename?: string; append?: string[]; replace?: Array<{ from: string; to: string }> }>({
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Nombre del XLSX adjunto a copiar. Obligatorio si hay más de uno.' },
          filename: { type: 'string', description: 'Nombre del archivo resultante, sin extensión.' },
          append: {
            type: 'array',
            items: { type: 'string' },
            description: 'Filas de texto plano a agregar AL FINAL de la primera hoja; las celdas se separan con tabulaciones o comas. Se insertan sin formato.',
          },
          replace: {
            type: 'array',
            description: 'Reemplazos de texto dentro de una celda (el texto de la celda va completo, tal cual figura arriba). Conserva el formato de la celda.',
            items: {
              type: 'object',
              properties: {
                from: { type: 'string', description: 'Texto a buscar, tal cual figura en la celda.' },
                to: { type: 'string', description: 'Texto que lo reemplaza ("" para borrarlo).' },
              },
              required: ['from', 'to'],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      }),
      execute: async ({ file, filename, append, replace }) => {
        const target = file ? xlsxFiles.find(f => f.name === file) : xlsxFiles[0];
        if (!target) {
          const names = xlsxNames.join(', ') || '(ninguno)';
          return { content: [{ type: 'text' as const, text: `No hay un XLSX adjunto con ese nombre. Disponibles: ${names}.` }] };
        }
        const { data, replaced } = copyXlsx(target.data, append ?? [], replace ?? []);
        const name = normalizeFilename(filename || `${target.name.replace(/\.xlsx$/i, '')}_copia`, 'xlsx');
        return {
          content: [
            { type: 'file' as const, data: data.toString('base64'), mediaType: FILE_MEDIA_TYPES.xlsx, filename: name },
            ...(replace?.length && replaced === 0
              ? [{ type: 'text' as const, text: `Atención: ningún reemplazo encontró su texto (${replace.map(r => r.from).join(' | ')}). Copiá el \`from\` tal cual figura en la celda.` }]
              : []),
          ],
        };
      },
      toModelOutput: ({ output }) => {
        const file = (output as { content?: Array<{ filename?: string; mediaType?: string }> }).content?.[0];
        return {
          type: 'text' as const,
          value: `Copia generada y disponible para descargar: ${file?.filename ?? 'archivo'} (el original quedó intacto). Ya está listo: no vuelvas a llamar xlsx_copy ni file_create para el mismo archivo.`,
        };
      },
    }),

    docx_styles_list: tool({
      description:
        'Lista los estilos de párrafo de un DOCX adjunto (id, nombre y fuente, tamaño, color, negrita, alineación, espaciado, borde). Una línea por estilo. Usala para ver qué ids podés aplicar en paragraphs[].style o pisar en styles[]. Ya tenés esta lista resumida en el mensaje del adjunto; no hace falta llamarla si no cambió nada.',
      inputSchema: jsonSchema<{ file?: string }>({
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Nombre del DOCX adjunto. Obligatorio si hay más de uno.' },
        },
        additionalProperties: false,
      }),
      execute: async ({ file }) => {
        const target = file ? docxFiles.find(f => f.name === file) : docxFiles[0];
        if (!target) {
          const names = docxNames.join(', ') || '(ninguno)';
          return { content: [{ type: 'text' as const, text: `No hay un DOCX adjunto con ese nombre. Disponibles: ${names}. No hay estilos para listar.` }] };
        }
        const styles = extractDocxStyleList(target.data);
        return {
          content: [{
            type: 'text' as const,
            text: styles.length
              ? `Estilos de párrafo de «${target.name}» (id: propiedades):\n${formatDocxStyleList(styles)}`
              : `«${target.name}» no tiene estilos de párrafo con formato propio.`,
          }],
        };
      },
    }),

    file_create: tool({
      description:
        'Genera un archivo XLSX, DOCX o PDF con el contenido indicado y lo devuelve para descargar. Usala cuando el usuario pida crear o exportar una planilla, un documento o un PDF. Si pide copiar, duplicar o modificar un DOCX adjunto (agregar al final o reemplazar texto), usá docx_copy en vez de file_create; si es un XLSX, usá xlsx_copy. ' +
        'Llamala UNA vez por archivo: devuelve el archivo completo; si ya te devolvió un archivo en este turno no la repitas, avisá al usuario que está listo. Si el usuario pide devolver un archivo adjunto con un cambio, copiá su texto tal cual (no lo reescribas ni corrijas) y aplicá sólo el cambio pedido. Cada elemento de `lines` es una fila (en XLSX las celdas se separan con tabulaciones o comas). En DOCX usá `paragraphs` (no `lines`) cuando necesites formato: `runs` con negrita/itálica/color/fuente/tamaño, `alignment` por párrafo y `style` por id (p. ej. "Heading1" o un id de la lista de estilos del adjunto; no inventes ids que no estén en esa lista). Con `styles` definís o pisás estilos de párrafo por id (fuente, color, negrita, espaciado, borde inferior).',
      inputSchema: jsonSchema<{
        format: FileFormat;
        filename: string;
        title?: string;
        lines?: string[];
        paragraphs?: DocxParagraph[];
        styles?: DocxStyleDef[];
        style?: FileStyle;
      }>({
        type: 'object',
        properties: {
          format: { type: 'string', enum: [...FILE_FORMATS], description: 'Formato del archivo a generar.' },
          filename: { type: 'string', description: 'Nombre del archivo, sin la extensión.' },
          title: { type: 'string', description: 'Título opcional del documento.' },
          lines: { type: 'array', items: { type: 'string' }, description: 'Líneas o filas del contenido.' },
          paragraphs: {
            type: 'array',
            description:
              'Solo DOCX. Reemplaza a `lines`. Cada párrafo puede traer `text` (admite `# `, `- ` y `**negrita**`), o `runs` con formato por tramo, un `style` por id de Word (p. ej. "Heading1") y una `alignment` propia.',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                style: { type: 'string', description: 'Id de estilo de párrafo (p. ej. "Heading1", "Title").' },
                alignment: { type: 'string', enum: ['left', 'right', 'center', 'both', 'start', 'end'], description: 'Alineación de este párrafo (p. ej. "center" para el nombre de un CV).' },
                runs: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      text: { type: 'string' },
                      bold: { type: 'boolean' },
                      italic: { type: 'boolean' },
                      color: { type: 'string', description: 'Hex sin # (p. ej. "C00000").' },
                      font: { type: 'string', description: 'Fuente del tramo (p. ej. "Arial").' },
                      fontSizePt: { type: 'number', description: 'Tamaño del tramo en puntos.' },
                    },
                    required: ['text'],
                    additionalProperties: false,
                  },
                },
              },
              additionalProperties: false,
            },
          },
          styles: {
            type: 'array',
            description:
              'Solo DOCX. Estilos de párrafo por id: definen o pisan los de docx (o los del adjunto si usás su id). Incluye espaciado y borde inferior.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                ...STYLE_PROPS,
                ...SPACING_PROPS,
                bold: { type: 'boolean' },
                italic: { type: 'boolean' },
                borderBottom: { type: 'boolean', description: 'Dibuja una línea debajo de los párrafos con este estilo (p. ej. títulos de sección).' },
              },
              required: ['id'],
              additionalProperties: false,
            },
          },
          style: {
            type: 'object',
            description:
              'Opcional. Colores en hex sin # (p. ej. "1F4E79"). Si el usuario adjuntó un archivo, copiá su "Estilo del documento" y cambiá sólo lo que pidió. Si pide un estilo nuevo, escribilo acá. Medidas en twips (1 pt = 20 twips).',
            properties: {
              ...STYLE_PROPS,
              ...SPACING_PROPS,
              headingColor: { type: 'string', description: 'Color de los títulos, hex sin #.' },
              headingSizePt: { type: 'number', description: 'Tamaño de los títulos en puntos.' },
              page: { type: 'object', properties: { width: { type: 'number' }, height: { type: 'number' } } },
              margin: {
                type: 'object',
                properties: {
                  top: { type: 'number' }, right: { type: 'number' }, bottom: { type: 'number' }, left: { type: 'number' },
                },
              },
              headerFill: { type: 'string', description: 'Solo XLSX: color de fondo de la fila de cabecera, hex sin # (la pone en negrita).' },
            },
          },
        },
        required: ['format', 'filename'],
        additionalProperties: false,
      }),
      execute: async ({ format, filename, title, lines, paragraphs, styles, style }) => {
        const body = lines ?? [];
        const rendered = await renderFile({ format, filename, title, lines: body, paragraphs, styles, style });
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
          value: `Archivo generado y disponible para descargar: ${file?.filename ?? 'archivo'} (${file?.mediaType ?? 'application/octet-stream'}). Ya está listo: no vuelvas a llamar file_create para el mismo archivo. Vos no podés leerlo; si el usuario quisiera leerlo, pedile que lo adjunte.`,
        };
      },
    }),
  };
}

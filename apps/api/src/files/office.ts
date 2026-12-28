import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import PDFDocument from 'pdfkit';
import { unzipSync, zipSync } from 'fflate';
import { AlignmentType, BorderStyle, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

/** Formatos de archivo que el agente puede generar y el usuario adjuntar. */
export const FILE_FORMATS = ['xlsx', 'docx', 'pdf'] as const;
export type FileFormat = (typeof FILE_FORMATS)[number];

export const FILE_MEDIA_TYPES: Record<FileFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
};

/** Tipos MIME aceptados como archivos adjuntos. */
export const SUPPORTED_FILE_TYPES = new Set(Object.values(FILE_MEDIA_TYPES));

/** Límite de bytes por archivo generado. */
export const GENERATED_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** Tamaño máximo de texto extraído de un archivo adjunto. */
export const EXTRACTED_FILE_TEXT_MAX_CHARS = 60_000;

type Alignment = (typeof AlignmentType)[keyof typeof AlignmentType];

/** Estilo de un archivo: lo que el modelo puede leer del adjunto y escribir de cero. */
export type FileStyle = {
  font?: string;
  fontSizePt?: number;
  /** Color hex del texto (sin #). */
  color?: string;
  /** Color hex de los títulos (`#`, `##`, `###` y `title`). */
  headingColor?: string;
  headingSizePt?: number;
  alignment?: Alignment;
  page?: { width?: number; height?: number };
  margin?: { top?: number; right?: number; bottom?: number; left?: number };
  /** Espaciado antes/después de los párrafos, en puntos (default del documento). */
  spacingBeforePt?: number;
  spacingAfterPt?: number;
  /** Solo lectura: tamaño del run más grande del documento (p. ej. el nombre en un CV). */
  maxFontSizePt?: number;
  /** Solo XLSX: color hex de fondo de la primera fila (cabecera, en negrita). */
  headerFill?: string;
};

/** Un tramo de texto con formato propio dentro de un párrafo DOCX. */
export type DocxRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  font?: string;
  fontSizePt?: number;
};

/** Un párrafo DOCX: texto plano (con el markup de `lines`) o runs con formato, y opcionalmente un estilo. */
export type DocxParagraph = { text?: string; style?: string; alignment?: Alignment; runs?: DocxRun[] };

/** Definición (o redefinición) de un estilo de párrafo DOCX, por su id de Word. */
export type DocxStyleDef = {
  id: string;
  name?: string;
  font?: string;
  fontSizePt?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  alignment?: Alignment;
  spacingBeforePt?: number;
  spacingAfterPt?: number;
  borderBottom?: boolean;
};

/** Estilo de párrafo leído de un DOCX, con sus propiedades resueltas. */
export type DocxStyleInfo = DocxStyleDef;

type FileContent = {
  format: FileFormat;
  filename: string;
  title?: string;
  lines: string[];
  /** Si viene, reemplaza a `lines` en DOCX. */
  paragraphs?: DocxParagraph[];
  /** Estilos de párrafo por id (p. ej. `Heading1`); pisan los que trae docx. */
  styles?: DocxStyleDef[];
  style?: FileStyle;
};

const positive = (value: unknown, max = 50_000): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max ? value : undefined;

const ALIGNMENTS = new Set<string>(Object.values(AlignmentType));
const HEX_COLOR = /^[0-9a-fA-F]{6}$/;

/** Descarta valores fuera de rango que pueda mandar el modelo. */
export function sanitizeFileStyle(style?: FileStyle): FileStyle | undefined {
  if (!style) return undefined;
  const margin = style.margin;
  return {
    font: typeof style.font === 'string' ? style.font.slice(0, 64) : undefined,
    fontSizePt: positive(style.fontSizePt, 400),
    color: typeof style.color === 'string' && HEX_COLOR.test(style.color) ? style.color : undefined,
    headingColor: typeof style.headingColor === 'string' && HEX_COLOR.test(style.headingColor) ? style.headingColor : undefined,
    headingSizePt: positive(style.headingSizePt, 400),
    alignment: style.alignment && ALIGNMENTS.has(style.alignment) ? style.alignment : undefined,
    page: style.page ? { width: positive(style.page.width), height: positive(style.page.height) } : undefined,
    margin: margin
      ? { top: positive(margin.top), right: positive(margin.right), bottom: positive(margin.bottom), left: positive(margin.left) }
      : undefined,
    spacingBeforePt: positive(style.spacingBeforePt, 400),
    spacingAfterPt: positive(style.spacingAfterPt, 400),
    headerFill: typeof style.headerFill === 'string' && HEX_COLOR.test(style.headerFill) ? style.headerFill : undefined,
  };
}

/** Acota los runs que manda el modelo: texto siempre, formato sólo si es válido. */
export function sanitizeDocxRuns(runs?: DocxRun[]): DocxRun[] | undefined {
  if (!Array.isArray(runs) || runs.length === 0) return undefined;
  const out: DocxRun[] = [];
  for (const run of runs) {
    if (typeof run?.text !== 'string' || run.text === '') continue;
    out.push({
      text: run.text,
      ...(run.bold === true ? { bold: true } : {}),
      ...(run.italic === true ? { italic: true } : {}),
      ...(typeof run.color === 'string' && HEX_COLOR.test(run.color) ? { color: run.color } : {}),
      ...(typeof run.font === 'string' ? { font: run.font.slice(0, 64) } : {}),
      ...(positive(run.fontSizePt, 400) ? { fontSizePt: positive(run.fontSizePt, 400) } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Acota las definiciones de estilo que manda el modelo (id obligatorio y no vacío). */
export function sanitizeDocxStyles(styles?: DocxStyleDef[]): DocxStyleDef[] | undefined {
  if (!Array.isArray(styles)) return undefined;
  const out: DocxStyleDef[] = [];
  for (const style of styles) {
    const id = typeof style?.id === 'string' ? style.id.trim() : '';
    if (!id) continue;
    out.push({
      id: id.slice(0, 64),
      ...(typeof style.name === 'string' ? { name: style.name.slice(0, 64) } : {}),
      ...(typeof style.font === 'string' ? { font: style.font.slice(0, 64) } : {}),
      ...(positive(style.fontSizePt, 400) ? { fontSizePt: positive(style.fontSizePt, 400) } : {}),
      ...(typeof style.color === 'string' && HEX_COLOR.test(style.color) ? { color: style.color } : {}),
      ...(style.bold === true ? { bold: true } : {}),
      ...(style.italic === true ? { italic: true } : {}),
      ...(style.alignment && ALIGNMENTS.has(style.alignment) ? { alignment: style.alignment } : {}),
      ...(positive(style.spacingBeforePt, 400) ? { spacingBeforePt: positive(style.spacingBeforePt, 400) } : {}),
      ...(positive(style.spacingAfterPt, 400) ? { spacingAfterPt: positive(style.spacingAfterPt, 400) } : {}),
      ...(style.borderBottom === true ? { borderBottom: true } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function normalizeFilename(filename: string, format: FileFormat): string {
  const base = (filename || '').replace(/[\u0000-\u001f\\/:*?"<>|]+/g, '_').trim() || 'archivo';
  return base.toLowerCase().endsWith(`.${format}`) ? base : `${base}.${format}`;
}

/**
 * Serializa contenido de texto plano a xlsx/docx/pdf.
 * shortcut: xlsx escribe una hoja con una fila por línea; agregar celdas tipadas si hace falta.
 */
export async function renderFile(content: FileContent): Promise<{ data: Buffer; mediaType: string; filename: string }> {
  const filename = normalizeFilename(content.filename, content.format);
  const style = sanitizeFileStyle(content.style);
  let data: Buffer;
  if (content.format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(content.title?.slice(0, 31) || 'Hoja1');
    for (const line of content.lines) {
      // Comillas: sin escapes, "a,b" se partiría; aceptable para tablas simples.
      sheet.addRow(line.split(/\t|,/).map(cell => cell.trim()));
    }
    if (style?.headerFill && sheet.rowCount > 0) {
      sheet.getRow(1).eachCell(cell => {
        cell.font = { ...cell.font, bold: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${style.headerFill}` } };
      });
    }
    data = Buffer.from(await workbook.xlsx.writeBuffer() as ArrayBuffer);
  } else if (content.format === 'docx') {
    const children = [];
    if (content.title) {
      children.push(new Paragraph({ text: content.title, heading: HeadingLevel.HEADING_1 }));
    }
    // Un `paragraphs: []` no es contenido: si viene vacío se usa `lines`.
    const paragraphs = Array.isArray(content.paragraphs) && content.paragraphs.length > 0 ? content.paragraphs : undefined;
    if (paragraphs) {
      for (const paragraph of paragraphs) children.push(docxRichParagraph(paragraph, style));
    } else {
      for (const line of content.lines) children.push(docxParagraph(line, style));
    }
    if (children.length === 0) {
      throw new Error('No hay contenido para el documento: pasá `lines` o `paragraphs`.');
    }
    const styleDefs = sanitizeDocxStyles(content.styles)?.map((def) => ({
      id: def.id,
      ...(def.name ? { name: def.name } : {}),
      ...(def.alignment || def.spacingBeforePt || def.spacingAfterPt || def.borderBottom
        ? {
          paragraph: {
            ...(def.alignment ? { alignment: def.alignment } : {}),
            ...(def.spacingBeforePt || def.spacingAfterPt
              ? {
                spacing: {
                  ...(def.spacingBeforePt ? { before: Math.round(def.spacingBeforePt * 20) } : {}),
                  ...(def.spacingAfterPt ? { after: Math.round(def.spacingAfterPt * 20) } : {}),
                },
              }
              : {}),
            ...(def.borderBottom
              ? { border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'auto', space: 1 } } }
              : {}),
          },
        }
        : {}),
      ...(def.font || def.fontSizePt || def.color || def.bold || def.italic
        ? {
          run: {
            ...(def.font ? { font: def.font } : {}),
            ...(def.fontSizePt ? { size: Math.round(def.fontSizePt * 2) } : {}),
            ...(def.color ? { color: def.color } : {}),
            ...(def.bold ? { bold: true } : {}),
            ...(def.italic ? { italics: true } : {}),
          },
        }
        : {}),
    })) ?? [];
    const headingRun = {
      ...(style?.headingColor ? { color: style.headingColor } : {}),
      ...(style?.headingSizePt ? { size: Math.round(style.headingSizePt * 2) } : {}),
    };
    const defaultRun = {
      ...(style?.font ? { font: style.font } : {}),
      ...(style?.fontSizePt ? { size: Math.round(style.fontSizePt * 2) } : {}),
      ...(style?.color ? { color: style.color } : {}),
    };
    const defaultSpacing = style?.spacingBeforePt || style?.spacingAfterPt
      ? {
        ...(style.spacingBeforePt ? { before: Math.round(style.spacingBeforePt * 20) } : {}),
        ...(style.spacingAfterPt ? { after: Math.round(style.spacingAfterPt * 20) } : {}),
      }
      : undefined;
    const hasHeadingStyle = Object.keys(headingRun).length > 0;
    data = await Packer.toBuffer(new Document({
      styles: {
        default: {
          ...(Object.keys(defaultRun).length > 0 || defaultSpacing
            ? {
              document: {
                ...(Object.keys(defaultRun).length > 0 ? { run: defaultRun } : {}),
                ...(defaultSpacing ? { paragraph: { spacing: defaultSpacing } } : {}),
              },
            }
            : {}),
          ...(hasHeadingStyle ? { heading1: { run: headingRun }, heading2: { run: headingRun }, heading3: { run: headingRun } } : {}),
        },
        ...(styleDefs.length > 0 ? { paragraphStyles: styleDefs } : {}),
      },
      sections: [{
        properties: style?.page || style?.margin
          ? { page: { ...(style.page ? { size: style.page } : {}), ...(style.margin ? { margin: style.margin } : {}) } }
          : undefined,
        children,
      }],
    }));
  } else {
    data = await renderPdf(content);
  }
  if (data.byteLength > GENERATED_FILE_MAX_BYTES) {
    throw new Error(`El archivo supera el límite de ${GENERATED_FILE_MAX_BYTES / (1024 * 1024)} MB.`);
  }
  return { data, mediaType: FILE_MEDIA_TYPES[content.format], filename };
}

/**
 * Markup mínimo en `lines` para DOCX: `# `/`## `/`### ` = títulos, `- ` = viñeta,
 * `**texto**` = negrita. Sin markup, la línea sale como párrafo plano.
 */
function docxParagraph(line: string, style?: FileStyle, styleId?: string, paragraphAlignment?: Alignment): Paragraph {
  const alignment = paragraphAlignment ?? style?.alignment;
  const heading = /^(#{1,3})\s+(.*)$/.exec(line);
  if (heading) {
    const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
    return new Paragraph({
      text: heading[2],
      ...(styleId ? { style: styleId } : { heading: levels[heading[1].length - 1] }),
      ...(alignment ? { alignment } : {}),
    });
  }
  const bullet = /^[-*]\s+(.*)$/.exec(line);
  const body = bullet ? bullet[1] : line;
  const runs: TextRun[] = [];
  // Split por **negrita**: los tramos impares quedan en negrita. mammoth lee la negrita como __.
  body.replace(/__(.+?)__/g, '**$1**').split(/\*\*(.+?)\*\*/).forEach((part, i) => {
    if (part) runs.push(new TextRun({ text: part, bold: i % 2 === 1, ...(style?.color ? { color: style.color } : {}) }));
  });
  return new Paragraph({
    children: runs,
    ...(bullet ? { bullet: { level: 0 } } : {}),
    ...(styleId ? { style: styleId } : {}),
    ...(alignment && !bullet ? { alignment } : {}),
  });
}

/**
 * Párrafo DOCX con runs con formato y/o un estilo por id de Word (p. ej. `Heading1`).
 * Si trae `runs` se usan; si no, `text` pasa por el markup de `docxParagraph`.
 */
function docxRichParagraph(paragraph: DocxParagraph, style?: FileStyle): Paragraph {
  const styleId = typeof paragraph.style === 'string' && paragraph.style.trim() ? paragraph.style.trim() : undefined;
  const alignment = (paragraph.alignment && ALIGNMENTS.has(paragraph.alignment) ? paragraph.alignment : undefined) ?? style?.alignment;
  const runs = sanitizeDocxRuns(paragraph.runs);
  if (!runs) return docxParagraph(paragraph.text ?? '', style, styleId, alignment);
  return new Paragraph({
    children: runs.map(run => new TextRun({
      text: run.text,
      ...(run.bold ? { bold: true } : {}),
      ...(run.italic ? { italics: true } : {}),
      ...(run.color ? { color: run.color } : style?.color ? { color: style.color } : {}),
      ...(run.font ? { font: run.font } : {}),
      ...(run.fontSizePt ? { size: Math.round(run.fontSizePt * 2) } : {}),
    })),
    ...(styleId ? { style: styleId } : {}),
    ...(alignment ? { alignment } : {}),
  });
}

function renderPdf(content: FileContent): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    if (content.title) doc.fontSize(18).text(content.title).moveDown();
    doc.fontSize(11);
    for (const line of content.lines) doc.text(line);
    doc.end();
  });
}

/** Formato de un tramo de texto DOCX. */
export type DocxRunFormat = { bold?: boolean; italic?: boolean; color?: string; fontSizePt?: number };

/**
 * Reemplazo de texto: `from` puede cruzar párrafos (unidos con \n) y `format` le cambia
 * el formato (negrita, tamaño, color) al run donde cae `to`.
 */
export type DocxReplace = { from: string; to: string; format?: DocxRunFormat };

/** Párrafo nuevo que se inserta después del párrafo que contiene `after`. */
export type DocxInsert = { after: string; text: string; format?: DocxRunFormat };

const xmlDecode = (text: string) => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/**
 * El modelo lee el adjunto como markdown (mammoth): `__negrita__`, `# `, `- `, `\*`. Si copia
 * el texto tal cual, esos marcadores no están en el documento y el match falla: acá se sacan.
 * shortcut: un `*`/`_` literal del documento también se pierde al buscar; normalizar por posición si hace falta.
 */
const plainFrom = (text: string) => text
  .replace(/^\s*(?:#+\s+|[-*]\s+)/gm, '')
  .replace(/__|\*\*|\*|\\/g, '')
  .replace(/\n{2,}/g, '\n');
const xmlEncode = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Propiedades de run (`<w:rPr>`) que corresponden a `f`. */
const runProps = (f?: DocxRunFormat): string => [
  ...(f?.bold === true ? ['<w:b/>'] : f?.bold === false ? ['<w:b w:val="0"/>'] : []),
  ...(f?.italic === true ? ['<w:i/>'] : f?.italic === false ? ['<w:i w:val="0"/>'] : []),
  ...(f?.color && HEX_COLOR.test(f.color) ? [`<w:color w:val="${f.color}"/>`] : []),
  ...(f?.fontSizePt && positive(f.fontSizePt, 400) ? [`<w:sz w:val="${Math.round(f.fontSizePt * 2)}"/>`] : []),
].join('');

/** Un párrafo DOCX nuevo (un solo run, con el formato pedido). */
const paragraphXml = (text: string, f?: DocxRunFormat): string => {
  const props = runProps(f);
  return `<w:p><w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEncode(text)}</w:t></w:r></w:p>`;
};

/** Aplica `f` al run: pisa/agrega esas propiedades en su `<w:rPr>` y conserva el resto. */
function formatRun(run: string, f: DocxRunFormat): string {
  const props = runProps(f);
  if (!props) return run;
  const open = /^<w:r(?:\s[^>]*)?>/.exec(run)?.[0] ?? '<w:r>';
  const rest = run.slice(open.length);
  const rPr = /^<w:rPr(?:\s[^>]*)?>[\s\S]*?<\/w:rPr>/.exec(rest)?.[0] ?? '';
  const inner = rPr.replace(/^<w:rPr[^>]*>/, '').replace(/<\/w:rPr>$/, '')
    .replace(/<w:(?:b|bCs|i|iCs|color|sz|szCs)\b[^>]*\/>/g, '');
  // w:rFonts va primero en el schema: se conserva antes de las propiedades nuevas.
  const fonts = /^<w:rFonts\b[^>]*\/>/.exec(inner)?.[0] ?? '';
  return open + `<w:rPr>${fonts}${props}${inner.slice(fonts.length)}</w:rPr>` + rest.slice(rPr.length);
}

/** Texto plano de un párrafo DOCX (sus `<w:t>` concatenados). */
const blockText = (block: string): string =>
  [...block.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(m => xmlDecode(m[1])).join('');

/** Reescribe el texto de un párrafo en un solo run, conservando el `pPr` y el `rPr` del primero. */
function setBlockText(block: string, text: string, format?: DocxRunFormat): string {
  const open = /^<w:p[^>]*>/.exec(block)?.[0] ?? '<w:p>';
  const rest = block.slice(open.length);
  const pPr = /^<w:pPr[\s\S]*?<\/w:pPr>/.exec(rest)?.[0] ?? '';
  const firstRun = /<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/.exec(block)?.[0] ?? '';
  const runOpen = /^<w:r(?:\s[^>]*)?>/.exec(firstRun)?.[0] ?? '<w:r>';
  const rPr = /^<w:rPr[\s\S]*?<\/w:rPr>/.exec(firstRun.slice(runOpen.length))?.[0] ?? '';
  let run = `${runOpen}${rPr}<w:t xml:space="preserve">${xmlEncode(text)}</w:t></w:r>`;
  if (format) run = formatRun(run, format);
  return `${open}${pPr}${run}</w:p>`;
}

/** Aplica `format` a los runs que contienen los `<w:t>` indicados. */
function formatParts(xml: string, targets: Array<{ part: number; format: DocxRunFormat }>): string {
  const byPart = new Map<number, DocxRunFormat>();
  for (const { part, format } of targets) byPart.set(part, format);
  let index = 0;
  return xml.replace(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g, (run) => {
    const count = [...run.matchAll(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/g)].length;
    let formatted = run;
    for (let k = 0; k < count; k++, index++) {
      const format = byPart.get(index);
      if (format) formatted = formatRun(formatted, format);
    }
    return formatted;
  });
}

/**
 * Reemplaza texto dentro de un párrafo aunque Word lo haya partido en varios runs
 * (Word corta en cada corrección). Mantiene el formato del run donde empieza el match.
 */
function replaceInRuns(paragraphXml: string, pairs: DocxReplace[]): { xml: string; count: number } {
  const re = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g;
  const parts: string[] = [];
  for (const match of paragraphXml.matchAll(re)) parts.push(xmlDecode(match[2]));
  if (parts.length === 0) return { xml: paragraphXml, count: 0 };
  let count = 0;
  const targets: Array<{ part: number; format: DocxRunFormat }> = [];
  for (const { from, to, format } of pairs) {
    if (!from) continue;
    let searchFrom = 0;
    for (;;) {
      const joined = parts.join('');
      const at = joined.indexOf(from, searchFrom);
      if (at === -1) break;
      const end = at + from.length;
      let pos = 0;
      let placed = false;
      let placedPart = 0;
      for (let i = 0; i < parts.length; i++) {
        const start = pos;
        const stop = pos + parts[i].length;
        pos = stop;
        if (stop <= at || start >= end) continue;
        const a = Math.max(at, start) - start;
        const b = Math.min(end, stop) - start;
        parts[i] = parts[i].slice(0, a) + (placed ? '' : to) + parts[i].slice(b);
        if (!placed) placedPart = i;
        placed = true;
      }
      if (format) targets.push({ part: placedPart, format });
      count++;
      searchFrom = at + to.length;
    }
  }
  if (count === 0) return { xml: paragraphXml, count: 0 };
  let i = 0;
  let out = paragraphXml.replace(re, (_full, head: string, _inner: string, tail: string) =>
    `${head}${xmlEncode(parts[i++] ?? '')}${tail}`);
  if (targets.length > 0) out = formatParts(out, targets);
  return { xml: out, count };
}

/** Reemplaza en los `<t>` de un XML de XLSX (texto de celdas y sharedStrings). */
function replaceInTextNodes(xml: string, pairs: DocxReplace[]): { xml: string; count: number } {
  let count = 0;
  const out = xml.replace(/(<t(?:\s[^>]*)?>)([\s\S]*?)(<\/t>)/g, (full, head: string, inner: string, tail: string) => {
    const original = xmlDecode(inner);
    let text = original;
    for (const { from, to } of pairs) {
      if (!from) continue;
      let index = 0;
      for (;;) {
        const at = text.indexOf(from, index);
        if (at === -1) break;
        text = text.slice(0, at) + to + text.slice(at + from.length);
        index = at + to.length;
        count++;
      }
    }
    return text === original ? full : `${head}${xmlEncode(text)}${tail}`;
  });
  return { xml: out, count };
}

/**
 * Copia un DOCX tal cual (mismo document.xml, mismas tablas, estilos y runs), aplica `replace`
 * (texto que puede cruzar párrafos; `to` vacío borra el párrafo), inserta párrafos con `insert`
 * y agrega párrafos al final con `append`. Reemplaza regenerar el documento a mano.
 */
export function copyDocx(
  data: Uint8Array,
  append: string[] = [],
  replace: DocxReplace[] = [],
  insert: DocxInsert[] = [],
): { data: Buffer; replaced: number; inserted: number } {
  const zip = unzipSync(data);
  const docXml = zip['word/document.xml'];
  if (!docXml) throw new Error('El archivo adjunto no es un DOCX válido: falta word/document.xml.');
  const xml = Buffer.from(docXml).toString('utf8');
  const lines = append.filter(line => line !== '');
  const extra = lines.map(text => paragraphXml(text)).join('');
  if (!extra && replace.length === 0 && insert.length === 0) return { data: Buffer.from(data), replaced: 0, inserted: 0 };
  const paraRe = /<w:p[\s>][\s\S]*?<\/w:p>/g;
  const blocks = [...xml.matchAll(paraRe)].map(match => match[0]);
  const pairs = replace.map(p => ({ ...p, from: plainFrom(p.from) }));
  let replaced = 0;
  let inserted = 0;
  for (const pair of pairs) {
    if (!pair.from) continue;
    let searchFrom = 0;
    for (;;) {
      const texts = blocks.map(blockText);
      const joined = texts.join('\n');
      const at = joined.indexOf(pair.from, searchFrom);
      if (at === -1) break;
      const end = at + pair.from.length;
      const starts: number[] = [];
      let pos = 0;
      for (const text of texts) {
        starts.push(pos);
        pos += text.length + 1;
      }
      let from = 0;
      while (from + 1 < texts.length && starts[from + 1] <= at) from++;
      let to = from;
      while (to + 1 < texts.length && starts[to + 1] < end) to++;
      if (from === to) {
        const result = replaceInRuns(blocks[from], [pair]);
        blocks[from] = result.xml;
        replaced += result.count;
        // Dejar el párrafo vacío es borrarlo.
        if (result.count > 0 && blockText(blocks[from]) === '') blocks[from] = '';
      } else {
        const a = at - starts[from];
        const b = end - starts[to];
        blocks[from] = setBlockText(blocks[from], texts[from].slice(0, a) + pair.to + texts[to].slice(b), pair.format);
        for (let k = from + 1; k <= to; k++) blocks[k] = '';
        replaced++;
      }
      searchFrom = at + pair.to.length;
    }
  }
  const extras = new Map<number, string>();
  for (const item of insert) {
    if (!item.text) continue;
    const index = blocks.findIndex(block => block !== '' && blockText(block).includes(plainFrom(item.after)));
    if (index === -1) continue;
    extras.set(index, `${extras.get(index) ?? ''}${paragraphXml(item.text, item.format)}`);
    inserted++;
  }
  let index = 0;
  let updated = xml.replace(paraRe, () => `${blocks[index]}${extras.get(index++) ?? ''}`);
  // Los párrafos de `append` van antes de sectPr, que cierra el body.
  if (extra) {
    const body = /(<w:sectPr[\s\S]*?<\/w:sectPr>)?<\/w:body>/.exec(updated);
    if (!body) throw new Error('El DOCX no tiene w:body: no se puede agregar contenido.');
    updated = updated.replace(body[0], `${extra}${body[0]}`);
  }
  if (updated === xml) return { data: Buffer.from(data), replaced, inserted };
  const out = { ...zip, 'word/document.xml': new TextEncoder().encode(updated) };
  return { data: Buffer.from(zipSync(out)), replaced, inserted };
}

/**
 * Copia un XLSX tal cual (mismo zip, mismos estilos y fórmulas), reemplaza texto en las
 * celdas y agrega filas al final de la primera hoja.
 */
export function copyXlsx(data: Uint8Array, append: string[] = [], replace: DocxReplace[] = []): { data: Buffer; replaced: number } {
  const rows = append.filter(line => line !== '');
  if (rows.length === 0 && replace.length === 0) return { data: Buffer.from(data), replaced: 0 };
  const zip = unzipSync(data);
  const read = (path: string) => (zip[path] ? Buffer.from(zip[path]).toString('utf8') : '');
  const id = /<sheet [^>]*r:id="([^"]+)"/.exec(read('xl/workbook.xml'))?.[1];
  const rels = read('xl/_rels/workbook.xml.rels');
  const target = id
    ? new RegExp(`Id="${id}"[^>]*Target="([^"]+)"`).exec(rels)?.[1]
      ?? new RegExp(`Target="([^"]+)"[^>]*Id="${id}"`).exec(rels)?.[1]
    : undefined;
  const sheetPath = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml';
  const sheet = read(sheetPath);
  if (!sheet) throw new Error('El archivo adjunto no es un XLSX válido: no se encontró la primera hoja.');
  const col = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + Math.floor(i / 26) - 1)}${String.fromCharCode(65 + (i % 26))}`);
  const lastRow = Number([...sheet.matchAll(/<row r="(\d+)"/g)].pop()?.[1] ?? 0);
  const added = rows.map((line, i) => {
    const r = lastRow + 1 + i;
    const cells = line.split(/\t|,/).map(cell => cell.trim())
      .map((text, c) => `<c r="${col(c)}${r}" t="inlineStr"><is><t xml:space="preserve">${xmlEncode(text)}</t></is></c>`)
      .join('');
    return `<row r="${r}">${cells}</row>`;
  }).join('');
  // El rango <dimension> queda desactualizado: se lo quita y Excel lo recalcula al abrir.
  let withExtra = sheet;
  let replaced = 0;
  if (replace.length > 0) {
    const fromSheet = replaceInTextNodes(withExtra, replace);
    withExtra = fromSheet.xml;
    replaced += fromSheet.count;
    const shared = replaceInTextNodes(read('xl/sharedStrings.xml'), replace);
    replaced += shared.count;
    if (shared.count > 0) zip['xl/sharedStrings.xml'] = new TextEncoder().encode(shared.xml);
  }
  if (added) withExtra = withExtra.replace(/<dimension[^>]*\/>/, '').replace('</sheetData>', `${added}</sheetData>`);
  if (withExtra === sheet && replaced === 0) return { data: Buffer.from(data), replaced: 0 };
  const out = { ...zip, [sheetPath]: new TextEncoder().encode(withExtra) };
  return { data: Buffer.from(zipSync(out)), replaced };
}

/** Lee el estilo de un DOCX para poder reconstruirlo con el mismo aspecto. */
export function extractDocxStyle(data: Uint8Array): FileStyle {
  const zip = unzipSync(data, { filter: (file) => file.name === 'word/document.xml' || file.name === 'word/styles.xml' });
  const doc = zip['word/document.xml'] ? Buffer.from(zip['word/document.xml']).toString('utf8') : '';
  const styles = zip['word/styles.xml'] ? Buffer.from(zip['word/styles.xml']).toString('utf8') : '';
  const fromStyles = /<w:docDefaults>[\s\S]*?<\/w:docDefaults>/.exec(styles)?.[0] ?? '';
  const attr = (xml: string, tag: string, name: string): string | undefined =>
    new RegExp(`<${tag}[^>]*\\s${name}="([^"]*)"`).exec(xml)?.[1];
  const twips = (value: string | undefined): number | undefined => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const sz = Number(attr(fromStyles, 'w:sz', 'w:val'));
  const color = attr(fromStyles, 'w:color', 'w:val');
  // Color y tamaño del estilo de título que el documento realmente usa (en Word en español es Ttulo1, no Heading1).
  const usedStyleIds = [...new Set([...doc.matchAll(/<w:pStyle w:val="([^"]*)"/g)].map(match => match[1]))];
  const styleBlock = (id: string) =>
    new RegExp(`<w:style[^>]*w:styleId="${id}"[^>]*>[\\s\\S]*?<\\/w:style>`).exec(styles)?.[0] ?? '';
  const heading1 = usedStyleIds.map(styleBlock).find(block => /<w:color\b/.test(block))
    ?? styleBlock('Heading1');
  const headingColor = attr(heading1, 'w:color', 'w:val');
  const headingSz = Number(attr(heading1, 'w:sz', 'w:val'));
  // Espaciado por defecto de los párrafos: vive en w:pPrDefault del styles.xml.
  const fromDefaultPPr = /<w:pPrDefault>[\s\S]*?<\/w:pPrDefault>/.exec(styles)?.[0] ?? '';
  const defaultSpacing = /<w:spacing[^>]*\/>/.exec(fromDefaultPPr)?.[0] ?? '';
  const beforeTw = twips(attr(defaultSpacing, 'w:spacing', 'w:before'));
  const afterTw = twips(attr(defaultSpacing, 'w:spacing', 'w:after'));
  // El run más grande del documento (el nombre, en un CV).
  const runSizes = [...doc.matchAll(/<w:sz w:val="(\d+)"/g)]
    .map(match => Number(match[1]) / 2)
    .filter(n => Number.isFinite(n) && n > 0);
  const pgSz = /<w:pgSz[^>]*\/>/.exec(doc)?.[0] ?? '';
  const pgMar = /<w:pgMar[^>]*\/>/.exec(doc)?.[0] ?? '';
  const jcCounts = new Map<string, number>();
  for (const match of doc.matchAll(/<w:jc w:val="([^"]*)"/g)) {
    jcCounts.set(match[1], (jcCounts.get(match[1]) ?? 0) + 1);
  }
  const totalJc = [...jcCounts.values()].reduce((a, b) => a + b, 0);
  const [topJc, topCount] = [...jcCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  // Solo si domina el documento: en un CV con cabecera centrada y cuerpo a la izquierda, aplicarlo a todo lo deforma.
  const alignment = topJc && topCount >= totalJc * 0.66 ? (topJc as Alignment) : undefined;
  return {
    font: attr(fromStyles, 'w:rFonts', 'w:ascii'),
    fontSizePt: Number.isFinite(sz) && sz > 0 ? sz / 2 : undefined,
    color: color && HEX_COLOR.test(color) ? color : undefined,
    headingColor: headingColor && HEX_COLOR.test(headingColor) ? headingColor : undefined,
    headingSizePt: Number.isFinite(headingSz) && headingSz > 0 ? headingSz / 2 : undefined,
    alignment: alignment && ALIGNMENTS.has(alignment) ? alignment : undefined,
    page: pgSz ? { width: twips(attr(pgSz, 'w:pgSz', 'w:w')), height: twips(attr(pgSz, 'w:pgSz', 'w:h')) } : undefined,
    margin: pgMar
      ? {
        top: twips(attr(pgMar, 'w:pgMar', 'w:top')),
        right: twips(attr(pgMar, 'w:pgMar', 'w:right')),
        bottom: twips(attr(pgMar, 'w:pgMar', 'w:bottom')),
        left: twips(attr(pgMar, 'w:pgMar', 'w:left')),
      }
      : undefined,
    spacingBeforePt: beforeTw ? beforeTw / 20 : undefined,
    spacingAfterPt: afterTw ? afterTw / 20 : undefined,
    maxFontSizePt: runSizes.length > 0 ? Math.max(...runSizes) : undefined,
  };
}

/**
 * Lista los estilos de párrafo de un DOCX con sus propiedades, siguiendo `basedOn`
 * para que cada uno salga con los valores efectivos. Sin `name` propio se usa el id.
 */
export function extractDocxStyleList(data: Uint8Array): DocxStyleInfo[] {
  const zip = unzipSync(data, { filter: (file) => file.name === 'word/styles.xml' || file.name === 'word/document.xml' });
  const styles = zip['word/styles.xml'] ? Buffer.from(zip['word/styles.xml']).toString('utf8') : '';
  const doc = zip['word/document.xml'] ? Buffer.from(zip['word/document.xml']).toString('utf8') : '';
  // Sólo los estilos que el documento usa (pStyle): el resto es el catálogo de fábrica y confunde al modelo.
  const used = new Set([...doc.matchAll(/<w:pStyle w:val="([^"]*)"/g)].map(match => match[1]));
  const attr = (xml: string, tag: string, name: string): string | undefined =>
    new RegExp(`<${tag}[^>]*\\s${name}="([^"]*)"`).exec(xml)?.[1];
  const raw: Array<DocxStyleInfo & { basedOn?: string }> = [];
  for (const match of styles.matchAll(/<w:style [^>]*w:type="paragraph"[^>]*>[\s\S]*?<\/w:style>/g)) {
    const block = match[0];
    const id = attr(block, 'w:style', 'w:styleId');
    if (!id) continue;
    const rPr = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(block)?.[0] ?? '';
    const pPr = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(block)?.[0] ?? '';
    const sz = Number(attr(rPr, 'w:sz', 'w:val'));
    const color = attr(rPr, 'w:color', 'w:val');
    const spacing = /<w:spacing[^>]*\/>/.exec(pPr)?.[0] ?? '';
    const before = Number(attr(spacing, 'w:spacing', 'w:before'));
    const after = Number(attr(spacing, 'w:spacing', 'w:after'));
    raw.push({
      id,
      name: attr(block, 'w:name', 'w:val'),
      basedOn: attr(block, 'w:basedOn', 'w:val'),
      font: attr(rPr, 'w:rFonts', 'w:ascii'),
      fontSizePt: Number.isFinite(sz) && sz > 0 ? sz / 2 : undefined,
      color: color && HEX_COLOR.test(color) ? color : undefined,
      bold: /<w:b\s*\/>|<w:b [^>]*w:val="(?:1|true)"/.test(rPr) ? true : undefined,
      italic: /<w:i\s*\/>|<w:i [^>]*w:val="(?:1|true)"/.test(rPr) ? true : undefined,
      alignment: attr(pPr, 'w:jc', 'w:val') as Alignment | undefined,
      spacingBeforePt: Number.isFinite(before) && before > 0 ? before / 20 : undefined,
      spacingAfterPt: Number.isFinite(after) && after > 0 ? after / 20 : undefined,
      borderBottom: /<w:pBdr[\s\S]*?<w:bottom\b/.test(pPr) ? true : undefined,
    });
  }
  const byId = new Map(raw.map(style => [style.id, style]));
  const resolved = raw.map((style) => {
    const out: DocxStyleInfo & { basedOn?: string } = { ...style };
    const seen = new Set<string>([style.id]);
    let parentId = style.basedOn;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) break;
      out.font ??= parent.font;
      out.fontSizePt ??= parent.fontSizePt;
      out.color ??= parent.color;
      out.bold ??= parent.bold;
      out.italic ??= parent.italic;
      out.alignment ??= parent.alignment;
      out.spacingBeforePt ??= parent.spacingBeforePt;
      out.spacingAfterPt ??= parent.spacingAfterPt;
      out.borderBottom ??= parent.borderBottom;
      out.name ??= parent.name;
      parentId = parent.basedOn;
    }
    delete out.basedOn;
    return out;
  });
  const base = resolved.filter(style =>
    // Deja fuera los estilos de fábrica que ningún archivo real usa (índices, notas).
    !/^(?:TOC\d+|FootnoteText|EndnoteText|Strong)$/.test(style.id)
    && (style.font || style.fontSizePt || style.color || style.bold || style.italic || style.alignment
    || style.spacingBeforePt || style.spacingAfterPt || style.borderBottom));
  // Si el documento declara pStyle, sólo esos estilos importan: listar el catálogo entero de Word confunde al modelo.
  // Un docx de Word suele usar sólo `Normal` (sin propiedades propias): ahí el filtro daría lista vacía, así que se cae a `base`.
  const onlyUsed = base.filter(style => used.has(style.id));
  return onlyUsed.length > 0 ? onlyUsed : base;
}

/**
 * Listado legible de estilos para el modelo: una línea por estilo, sólo con
 * propiedades útiles. Evita volcar el JSON completo (decenas de estilos de fábrica).
 */
export function formatDocxStyleList(styles: DocxStyleInfo[]): string {
  return styles.map((style) => {
    const props = [
      style.font,
      style.fontSizePt ? `${style.fontSizePt}pt` : '',
      style.color ? `#${style.color}` : '',
      style.bold ? 'bold' : '',
      style.italic ? 'italic' : '',
      style.alignment ?? '',
      style.spacingBeforePt ? `before ${style.spacingBeforePt}pt` : '',
      style.spacingAfterPt ? `after ${style.spacingAfterPt}pt` : '',
      style.borderBottom ? 'border-bottom' : '',
    ].filter(Boolean).join(', ');
    const name = style.name && style.name !== style.id ? ` (${style.name})` : '';
    return `- ${style.id}${name}: ${props || '(sin propiedades)'}`;
  }).join('\n');
}

/** Extrae texto plano de un xlsx, docx o pdf; devuelve '' si el formato no se reconoce. */
export async function extractFileText(data: Uint8Array, mediaType: string): Promise<string> {
  const buffer = Buffer.from(data);
  let text = '';
  if (mediaType === FILE_MEDIA_TYPES.xlsx) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const rows: string[] = [];
    workbook.eachSheet((sheet) => {
      sheet.eachRow((row) => {
        const cells = (row.values as unknown[]).slice(1).map(value => (value ?? '').toString());
        rows.push(cells.join('\t'));
      });
    });
    text = rows.join('\n');
  } else if (mediaType === FILE_MEDIA_TYPES.docx) {
    // Markdown (no extractRawText): conserva títulos, negritas y viñetas.
    // El .d.ts de mammoth 1.13 no declara convertToMarkdown; existe en runtime.
    const md = mammoth as unknown as { convertToMarkdown: (input: { buffer: Buffer }) => Promise<{ value: string }> };
    text = (await md.convertToMarkdown({ buffer })).value ?? '';
  } else if (mediaType === FILE_MEDIA_TYPES.pdf) {
    const parser = new PDFParse({ data: buffer });
    try {
      text = (await parser.getText()).text ?? '';
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }
  return text.length > EXTRACTED_FILE_TEXT_MAX_CHARS
    ? `${text.slice(0, EXTRACTED_FILE_TEXT_MAX_CHARS)}…`
    : text;
}

import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import PDFDocument from 'pdfkit';
import { unzipSync } from 'fflate';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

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
  /** Solo XLSX: color hex de fondo de la primera fila (cabecera, en negrita). */
  headerFill?: string;
};

type FileContent = { format: FileFormat; filename: string; title?: string; lines: string[]; style?: FileStyle };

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
    headerFill: typeof style.headerFill === 'string' && HEX_COLOR.test(style.headerFill) ? style.headerFill : undefined,
  };
}

function normalizeFilename(filename: string, format: FileFormat): string {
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
    for (const line of content.lines) children.push(docxParagraph(line, style));
    const headingRun = {
      ...(style?.headingColor ? { color: style.headingColor } : {}),
      ...(style?.headingSizePt ? { size: Math.round(style.headingSizePt * 2) } : {}),
    };
    const defaultRun = {
      ...(style?.font ? { font: style.font } : {}),
      ...(style?.fontSizePt ? { size: Math.round(style.fontSizePt * 2) } : {}),
      ...(style?.color ? { color: style.color } : {}),
    };
    const hasHeadingStyle = Object.keys(headingRun).length > 0;
    data = await Packer.toBuffer(new Document({
      styles: {
        default: {
          ...(Object.keys(defaultRun).length > 0 ? { document: { run: defaultRun } } : {}),
          ...(hasHeadingStyle ? { heading1: { run: headingRun }, heading2: { run: headingRun }, heading3: { run: headingRun } } : {}),
        },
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
function docxParagraph(line: string, style?: FileStyle): Paragraph {
  const alignment = style?.alignment;
  const heading = /^(#{1,3})\s+(.*)$/.exec(line);
  if (heading) {
    const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
    return new Paragraph({ text: heading[2], heading: levels[heading[1].length - 1], ...(alignment ? { alignment } : {}) });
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
    ...(alignment && !bullet ? { alignment } : {}),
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
  // El Heading 1 del styles.xml: color y tamaño propios del documento.
  const heading1 = /<w:style[^>]*w:styleId="Heading1"[^>]*>[\s\S]*?<\/w:style>/.exec(styles)?.[0] ?? '';
  const headingColor = attr(heading1, 'w:color', 'w:val');
  const headingSz = Number(attr(heading1, 'w:sz', 'w:val'));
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
  };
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

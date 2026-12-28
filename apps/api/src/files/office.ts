import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import PDFDocument from 'pdfkit';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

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

type FileContent = { format: FileFormat; filename: string; title?: string; lines: string[] };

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
  let data: Buffer;
  if (content.format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(content.title?.slice(0, 31) || 'Hoja1');
    for (const line of content.lines) {
      // Comillas: sin escapes, "a,b" se partiría; aceptable para tablas simples.
      sheet.addRow(line.split(/\t|,/).map(cell => cell.trim()));
    }
    data = Buffer.from(await workbook.xlsx.writeBuffer() as ArrayBuffer);
  } else if (content.format === 'docx') {
    const children = [];
    if (content.title) {
      children.push(new Paragraph({ text: content.title, heading: HeadingLevel.HEADING_1 }));
    }
    for (const line of content.lines) children.push(docxParagraph(line));
    data = await Packer.toBuffer(new Document({ sections: [{ children }] }));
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
function docxParagraph(line: string): Paragraph {
  const heading = /^(#{1,3})\s+(.*)$/.exec(line);
  if (heading) {
    const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
    return new Paragraph({ text: heading[2], heading: levels[heading[1].length - 1] });
  }
  const bullet = /^[-*]\s+(.*)$/.exec(line);
  const body = bullet ? bullet[1] : line;
  const runs: TextRun[] = [];
  // Split por **negrita**: los tramos impares quedan en negrita. mammoth lee la negrita como __.
  body.replace(/__(.+?)__/g, '**$1**').split(/\*\*(.+?)\*\*/).forEach((part, i) => {
    if (part) runs.push(new TextRun({ text: part, bold: i % 2 === 1 }));
  });
  return new Paragraph({ children: runs, ...(bullet ? { bullet: { level: 0 } } : {}) });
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

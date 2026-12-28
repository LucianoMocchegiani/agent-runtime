import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import { copyDocx, copyXlsx, extractDocxStyle, extractDocxStyleList, extractFileText, formatDocxStyleList, renderFile, sanitizeFileStyle, FILE_MEDIA_TYPES } from './office.js';

test('renderFile genera xlsx y extractFileText recupera el texto', async () => {
  const { data, mediaType, filename } = await renderFile({
    format: 'xlsx',
    filename: 'presupuesto',
    lines: ['Concepto,Importe', 'Alquiler,100000'],
  });
  assert.equal(filename, 'presupuesto.xlsx');
  assert.equal(mediaType, FILE_MEDIA_TYPES.xlsx);
  assert.ok(data.byteLength > 0);
  const text = await extractFileText(new Uint8Array(data), mediaType);
  assert.match(text, /Concepto/);
  assert.match(text, /Alquiler\t100000/);
});

test('renderFile genera docx y extractFileText recupera el texto', async () => {
  const { data, mediaType, filename } = await renderFile({
    format: 'docx',
    filename: 'acta.docx',
    title: 'Acta',
    lines: ['Primera línea', 'Segunda línea'],
  });
  assert.equal(filename, 'acta.docx');
  assert.equal(mediaType, FILE_MEDIA_TYPES.docx);
  const text = await extractFileText(new Uint8Array(data), mediaType);
  assert.match(text, /Acta/);
  assert.match(text, /Segunda línea/);
});

test('docx conserva el formato de ida y vuelta (títulos, negritas, viñetas)', async () => {
  const { data, mediaType } = await renderFile({
    format: 'docx',
    filename: 'cv',
    lines: ['# Experiencia', '**Luciano** Mocchegiani', '- Inglés avanzado'],
  });
  const text = await extractFileText(new Uint8Array(data), mediaType);
  assert.match(text, /^# Experiencia/m);
  assert.match(text, /__Luciano__ Mocchegiani/);
  assert.match(text, /^- Inglés avanzado/m);
});

test('docx conserva fuente, tamaño, alineación y página de ida y vuelta', async () => {
  const style = {
    font: 'Garamond',
    fontSizePt: 13,
    alignment: 'center' as const,
    page: { width: 11906, height: 16838 },
    margin: { top: 1133, right: 1133, bottom: 1133, left: 1133 },
  };
  const { data, mediaType } = await renderFile({ format: 'docx', filename: 'cv', lines: ['Hola'], style });
  const back = extractDocxStyle(new Uint8Array(data));
  assert.equal(back.font, 'Garamond');
  assert.equal(back.fontSizePt, 13);
  assert.equal(back.alignment, 'center');
  assert.deepEqual(back.page, style.page);
  assert.deepEqual(back.margin, style.margin);
  // el texto sigue saliendo bien al regenerar con el estilo
  assert.match(await extractFileText(new Uint8Array(data), mediaType), /Hola/);
});

test('docx aplica y lee color de texto y de título (modelo puede cambiar uno solo)', async () => {
  const { data } = await renderFile({
    format: 'docx', filename: 'cv',
    lines: ['# Experiencia', 'Texto normal'],
    style: { color: '333333', headingColor: '1F4E79', headingSizePt: 16 },
  });
  const back = extractDocxStyle(new Uint8Array(data));
  assert.equal(back.color, '333333');
  assert.equal(back.headingColor, '1F4E79');
  assert.equal(back.headingSizePt, 16);
  // el XML del docx lleva el color del run y el del estilo Heading1
  const zip = unzipSync(new Uint8Array(data), { filter: f => f.name === 'word/document.xml' || f.name === 'word/styles.xml' });
  assert.ok(Buffer.from(zip['word/document.xml']).toString('utf8').includes('333333'));
  assert.ok(Buffer.from(zip['word/styles.xml']).toString('utf8').includes('1F4E79'));
});

test('xlsx pinta la cabecera y un color inválido se descarta', async () => {
  const { data } = await renderFile({
    format: 'xlsx', filename: 'caja',
    lines: ['Concepto,Importe', 'Alquiler,100000'],
    style: { headerFill: 'D9E1F2', color: 'nope' },
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as unknown as ArrayBuffer);
  const cell = wb.getWorksheet('Hoja1')!.getCell('A1');
  assert.equal(cell.fill && (cell.fill as { fgColor?: { argb?: string } }).fgColor?.argb, 'FFD9E1F2');
  assert.ok((cell.font as { bold?: boolean }).bold);
  assert.equal(sanitizeFileStyle({ color: 'nope' })?.color, undefined);
});

test('extractDocxStyle ignora valores fuera de rango y un docx sin estilo no rompe', async () => {
  const plain = await renderFile({ format: 'docx', filename: 'x', lines: ['a'] });
  const style = extractDocxStyle(new Uint8Array(plain.data));
  assert.equal(style.font, undefined);
  assert.ok(style.page?.width && style.page.width > 0);
  const cleaned = await renderFile({ format: 'docx', filename: 'y', lines: ['a'], style: { fontSizePt: -5, margin: { top: 1e9 } } });
  assert.ok((await extractFileText(new Uint8Array(cleaned.data), FILE_MEDIA_TYPES.docx)).includes('a'));
});

test('docx con paragraphs+runs: color por tramo y estilo por id', async () => {
  const { data, mediaType } = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    styles: [{ id: 'MiTitulo', name: 'Mi Título', font: 'Georgia', fontSizePt: 18, color: 'AA0000', bold: true }],
    paragraphs: [
      { text: 'Experiencia', style: 'MiTitulo' },
      { runs: [{ text: 'Normal ' }, { text: 'rojo', color: 'FF0000' }, { text: ' y ', italic: true }] },
    ],
  });
  const text = await extractFileText(new Uint8Array(data), mediaType);
  assert.match(text, /Experiencia/);
  assert.match(text, /Normal rojo\*? y/);
  const zip = unzipSync(new Uint8Array(data), { filter: f => f.name === 'word/document.xml' || f.name === 'word/styles.xml' });
  const document = Buffer.from(zip['word/document.xml']).toString('utf8');
  const styles = Buffer.from(zip['word/styles.xml']).toString('utf8');
  assert.ok(document.includes('FF0000'), 'color del run');
  assert.ok(document.includes('MiTitulo'), 'style por id en el párrafo');
  assert.ok(styles.includes('Georgia') && styles.includes('AA0000'), 'estilo definido por el modelo');
  const list = extractDocxStyleList(new Uint8Array(data));
  const mine = list.find(style => style.id === 'MiTitulo');
  assert.ok(mine, 'docx_styles_list ve el estilo nuevo');
  assert.equal(mine?.font, 'Georgia');
  assert.equal(mine?.fontSizePt, 18);
  assert.equal(mine?.color, 'AA0000');
  assert.equal(mine?.bold, true);
});

test('docx conserva espaciado y borde inferior de los estilos, y alineación por párrafo', async () => {
  const { data, mediaType } = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    style: { spacingAfterPt: 6, alignment: 'left' },
    styles: [{ id: 'Ttulo1', name: 'Título 1', bold: true, spacingBeforePt: 12, spacingAfterPt: 4, borderBottom: true }],
    paragraphs: [
      { text: 'PERFIL PROFESIONAL', style: 'Ttulo1' },
      { text: 'Luciano Mocchegiani', alignment: 'center' },
    ],
  });
  const back = extractDocxStyle(new Uint8Array(data));
  assert.equal(back.spacingAfterPt, 6);
  const list = extractDocxStyleList(new Uint8Array(data));
  const estilo = list.find(s => s.id === 'Ttulo1');
  assert.ok(estilo, 'estilo con espaciado y borde');
  assert.equal(estilo?.spacingBeforePt, 12);
  assert.equal(estilo?.spacingAfterPt, 4);
  assert.equal(estilo?.borderBottom, true);
  const zip = unzipSync(new Uint8Array(data), { filter: f => f.name === 'word/styles.xml' || f.name === 'word/document.xml' });
  const stylesXml = Buffer.from(zip['word/styles.xml']).toString('utf8');
  const documentXml = Buffer.from(zip['word/document.xml']).toString('utf8');
  assert.ok(stylesXml.includes('w:pBdr'), 'borde inferior en el estilo');
  assert.ok(stylesXml.includes('w:spacing'), 'espaciado en el estilo');
  assert.ok(documentXml.includes('w:jc w:val="center"'), 'párrafo centrado');
  assert.match(await extractFileText(new Uint8Array(data), mediaType), /Luciano Mocchegiani/);
});

test('docx con paragraphs vacío usa lines y sin contenido tira error', async () => {
  const { data, mediaType } = await renderFile({
    format: 'docx', filename: 'cv', lines: ['Hola'], paragraphs: [],
  });
  assert.match(await extractFileText(new Uint8Array(data), mediaType), /Hola/);
  await assert.rejects(
    () => renderFile({ format: 'docx', filename: 'cv', lines: [], paragraphs: [] }),
    /No hay contenido/,
  );
});

test('formatDocxStyleList devuelve una línea por estilo legible para el modelo', async () => {
  const { data } = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    styles: [{ id: 'Seccion', name: 'Sección', bold: true, borderBottom: true, spacingBeforePt: 14 }],
    paragraphs: [{ text: 'PERFIL PROFESIONAL', style: 'Seccion' }],
  });
  const list = extractDocxStyleList(new Uint8Array(data));
  const text = formatDocxStyleList(list);
  assert.match(text, /^- Seccion \(Sección\): bold, before 14pt, border-bottom$/m);
  assert.ok(text.split('\n').length === list.length, 'una línea por estilo');
});

test('docx_styles_list sólo lista los estilos que el documento usa', async () => {
  const { data } = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    styles: [{ id: 'Seccion', name: 'Sección', bold: true, borderBottom: true }],
    paragraphs: [{ text: 'PERFIL PROFESIONAL', style: 'Seccion' }, { text: 'Texto normal' }],
  });
  const ids = extractDocxStyleList(new Uint8Array(data)).map(style => style.id);
  assert.deepEqual(ids, ['Seccion'], 'no lista Heading1..6 ni Title de fábrica');
});

test('docx que sólo usa Normal cae a la lista base y no queda vacío', async () => {
  const { data } = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    paragraphs: [{ text: 'Texto sin style' }],
  });
  const ids = extractDocxStyleList(new Uint8Array(data)).map(style => style.id);
  assert.ok(ids.length > 0, 'lista no vacía para un docx sin pStyle');
  assert.ok(ids.includes('Normal') || ids.includes('Heading1'), 'lista estilos base');
});

test('pdf se genera y extractFileText recupera el texto', async () => {
  const { data, mediaType, filename } = await renderFile({
    format: 'pdf',
    filename: 'informe',
    title: 'Informe',
    lines: ['Resumen de caja'],
  });
  assert.equal(filename, 'informe.pdf');
  assert.equal(mediaType, FILE_MEDIA_TYPES.pdf);
  const text = await extractFileText(new Uint8Array(data), mediaType);
  assert.match(text, /Resumen de caja/);
});

test('copyDocx conserva el documento original y agrega párrafos al final', async () => {
  const original = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    styles: [{ id: 'Seccion', bold: true, borderBottom: true }],
    paragraphs: [{ text: 'PERFIL PROFESIONAL', style: 'Seccion' }, { text: 'Texto del CV' }],
  });
  const copy = copyDocx(new Uint8Array(original.data), ['Línea agregada al final']);
  const text = await extractFileText(new Uint8Array(copy.data), FILE_MEDIA_TYPES.docx);
  // el contenido original queda intacto y el agregado va al final
  assert.match(text, /PERFIL PROFESIONAL/);
  assert.match(text, /Texto del CV/);
  assert.ok(text.lastIndexOf('Línea agregada al final') > text.lastIndexOf('Texto del CV'));
  // sin agregado la copia es el mismo archivo
  assert.deepEqual(copyDocx(new Uint8Array(original.data)).data, Buffer.from(original.data));
  // los párrafos nuevos van antes de sectPr, no lo pisan
  const zip = unzipSync(new Uint8Array(copy.data), { filter: f => f.name === 'word/document.xml' || f.name === 'word/styles.xml' });
  const docXml = Buffer.from(zip['word/document.xml']).toString('utf8');
  assert.match(docXml, /Línea agregada al final<\/w:t><\/w:r><\/w:p><w:sectPr/);
  assert.ok(Buffer.from(zip['word/styles.xml']).toString('utf8').includes('Seccion'), 'el estilo del original sigue');
  // los < > & se escapan en el XML y mammoth los devuelve escapados en el markdown
  const withSymbols = copyDocx(new Uint8Array(original.data), ['a < b & c']);
  assert.match(await extractFileText(new Uint8Array(withSymbols.data), FILE_MEDIA_TYPES.docx), /a \\< b \\& c/);
  assert.throws(() => copyDocx(Buffer.from('no es un docx')));
});

test('copyDocx replace cambia el texto aunque Word lo haya partido en varios runs y conserva la negrita', async () => {
  const original = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    paragraphs: [{
      runs: [
        { text: 'Lider', bold: true }, { text: ' ' }, { text: 'Tecnico' }, { text: ', desarrollo full stack' },
      ],
    }],
  });
  const { data, replaced } = copyDocx(new Uint8Array(original.data), [], [{ from: 'Lider Tecnico', to: 'Tech Lead' }]);
  const text = await extractFileText(new Uint8Array(data), FILE_MEDIA_TYPES.docx);
  assert.equal(replaced, 1);
  assert.match(text, /__Tech Lead__/);
  assert.doesNotMatch(text, /Tecnico/);
  // sin match no toca el archivo y avisa con replaced = 0
  const miss = copyDocx(new Uint8Array(original.data), [], [{ from: 'No existe', to: 'x' }]);
  assert.equal(miss.replaced, 0);
  assert.deepEqual(miss.data, Buffer.from(original.data));
  // un `to` que contiene el `from` no queda en loop
  const loop = copyDocx(new Uint8Array(original.data), [], [{ from: 'Tecnico', to: 'Tecnico Senior' }]);
  assert.equal(loop.replaced, 1);
});

test('copyDocx matchea el `from` copiado del markdown que ve el modelo (__negrita__, # título, - viñeta, \\*)', async () => {
  const original = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    paragraphs: [
      { text: 'PERFIL PROFESIONAL', style: 'Heading1' },
      { runs: [{ text: 'Lider Tecnico', bold: true }, { text: ' — BAX' }] },
      { runs: [{ text: 'Texto con ' }, { text: 'itálica', italic: true }, { text: ' y ' }, { text: 'negrita', bold: true }] },
    ],
  });
  // lo que realmente lee el modelo
  const seen = await extractFileText(new Uint8Array(original.data), FILE_MEDIA_TYPES.docx);
  assert.match(seen, /__Lider Tecnico__/);
  const { data, replaced } = copyDocx(new Uint8Array(original.data), [], [
    { from: '__Lider Tecnico__ — BAX', to: 'Backend Dev' },
    { from: '# PERFIL PROFESIONAL', to: 'SOBRE MÍ' },
    { from: 'Texto con *itálica* y __negrita__', to: 'Texto nuevo' },
  ]);
  assert.equal(replaced, 3);
  const text = await extractFileText(new Uint8Array(data), FILE_MEDIA_TYPES.docx);
  assert.match(text, /Backend Dev/);
  assert.match(text, /SOBRE MÍ/);
  assert.match(text, /Texto nuevo/);
  assert.doesNotMatch(text, /Tecnico|PERFIL|itálica/);
  // el `__` que trae el markdown no se confunde con un pedido sin marcadores
  assert.equal(copyDocx(new Uint8Array(original.data), [], [{ from: 'Lider Tecnico', to: 'x' }]).replaced, 1);
});

test('extractDocxStyle toma color y tamaño del estilo de título que el documento usa, no del Heading1 de fábrica', async () => {
  const { data } = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    styles: [{ id: 'Ttulo1', name: 'heading 1', color: '365F91', fontSizePt: 14, bold: true }],
    paragraphs: [{ text: 'PERFIL PROFESIONAL', style: 'Ttulo1' }],
  });
  const style = extractDocxStyle(new Uint8Array(data));
  assert.equal(style.headingColor, '365F91', 'no el azul 2E74B5 de Heading1');
  assert.equal(style.headingSizePt, 14, 'no el 16pt de Heading1');
  // sin estilos usados con color, cae al Heading1 de docx
  const plain = await renderFile({ format: 'docx', filename: 'x', lines: ['a'] });
  assert.equal(extractDocxStyle(new Uint8Array(plain.data)).headingColor, '2E74B5');
});

test('copyXlsx conserva hojas, formato y agrega filas al final de la primera', async () => {
  const original = await renderFile({
    format: 'xlsx', filename: 'caja', title: 'Enero', lines: ['Producto\tPrecio', 'Cafe\t1000'],
    style: { headerFill: 'FF0000' },
  });
  const copy = copyXlsx(new Uint8Array(original.data), ['Té\t2000']).data;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(copy as unknown as ArrayBuffer);
  const sheet = wb.getWorksheet('Enero')!;
  assert.equal(sheet.getRow(1).getCell(1).value, 'Producto');
  assert.equal(sheet.rowCount, 3, 'las 2 originales + la agregada');
  assert.equal(sheet.getRow(3).getCell(1).value, 'Té');
  assert.equal(sheet.getRow(3).getCell(2).value, '2000');
  const header = sheet.getRow(1).getCell(1).fill as { fgColor?: { argb?: string } } | undefined;
  assert.equal(header?.fgColor?.argb, 'FFFF0000', 'el fondo de la cabecera sigue');
  // sin agregado la copia es el mismo archivo
  assert.deepEqual(copyXlsx(new Uint8Array(original.data)).data, Buffer.from(original.data));
  // replace cambia el texto de la celda y conserva el resto
  const replaced = copyXlsx(new Uint8Array(original.data), [], [{ from: 'Cafe', to: 'Té' }]);
  assert.equal(replaced.replaced, 1);
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(replaced.data as unknown as ArrayBuffer);
  const sheet2 = wb2.getWorksheet('Enero')!;
  assert.equal(sheet2.getRow(2).getCell(1).value, 'Té');
  assert.equal(sheet2.rowCount, 2);
});

test('copyDocx replace cruza párrafos, borra y aplica formato; insert agrega en el medio', async () => {
  const original = await renderFile({
    format: 'docx', filename: 'cv', lines: [],
    paragraphs: [
      { text: 'PERFIL' },
      { text: 'Primera línea del perfil' },
      { text: 'Segunda línea del perfil' },
      { text: 'EXPERIENCIA' },
    ],
  });
  const { data, replaced, inserted } = copyDocx(
    new Uint8Array(original.data),
    ['Agregado al final'],
    [
      { from: 'Primera línea del perfil\nSegunda línea del perfil', to: 'Perfil reescrito', format: { bold: true, fontSizePt: 14, color: 'C00000' } },
      { from: 'EXPERIENCIA', to: '' },
    ],
    [{ after: 'PERFIL', text: 'Sub', format: { italic: true } }],
  );
  const text = await extractFileText(new Uint8Array(data), FILE_MEDIA_TYPES.docx);
  assert.equal(replaced, 2);
  assert.equal(inserted, 1);
  assert.match(text, /Perfil reescrito/);
  assert.doesNotMatch(text, /Segunda línea del perfil/);
  assert.doesNotMatch(text, /EXPERIENCIA/);
  assert.ok(text.indexOf('Sub') > text.indexOf('PERFIL') && text.indexOf('Sub') < text.indexOf('Perfil reescrito'));
  assert.ok(text.lastIndexOf('Agregado al final') > text.indexOf('Perfil reescrito'));
  const zip = unzipSync(new Uint8Array(data), { filter: f => f.name === 'word/document.xml' });
  const docXml = Buffer.from(zip['word/document.xml']).toString('utf8');
  assert.match(docXml, /<w:b\/><w:color w:val="C00000"\/><w:sz w:val="28"\/>/, 'el formato del reemplazo queda en el run');
  assert.match(docXml, /<w:i\/>/, 'la itálica del insert');
  // format dentro del mismo párrafo: queda en el rPr del run que tenía el texto
  const sameBlock = copyDocx(new Uint8Array(original.data), [], [{ from: 'EXPERIENCIA', to: 'EXPERIENCIA', format: { italic: true } }]);
  const sameXml = Buffer.from(unzipSync(new Uint8Array(sameBlock.data), { filter: f => f.name === 'word/document.xml' })['word/document.xml']).toString('utf8');
  assert.match(sameXml, /<w:rPr><w:i\/><\/w:rPr>/);
});

test('normaliza el nombre y agrega la extensión si falta', async () => {
  assert.equal((await renderFile({ format: 'pdf', filename: 'informe.pdf', lines: ['x'] })).filename, 'informe.pdf');
  assert.equal((await renderFile({ format: 'xlsx', filename: 'caja/2026:mal', lines: ['x'] })).filename, 'caja_2026_mal.xlsx');
});

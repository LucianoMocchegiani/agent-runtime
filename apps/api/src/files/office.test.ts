import assert from 'node:assert/strict';
import test from 'node:test';
import { extractDocxStyle, extractFileText, renderFile, FILE_MEDIA_TYPES } from './office.js';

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

test('extractDocxStyle ignora valores fuera de rango y un docx sin estilo no rompe', async () => {
  const plain = await renderFile({ format: 'docx', filename: 'x', lines: ['a'] });
  const style = extractDocxStyle(new Uint8Array(plain.data));
  assert.equal(style.font, undefined);
  assert.ok(style.page?.width && style.page.width > 0);
  const cleaned = await renderFile({ format: 'docx', filename: 'y', lines: ['a'], style: { fontSizePt: -5, margin: { top: 1e9 } } });
  assert.ok((await extractFileText(new Uint8Array(cleaned.data), FILE_MEDIA_TYPES.docx)).includes('a'));
});

test('renderFile genera pdf y extractFileText recupera el texto', async () => {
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

test('normaliza el nombre y agrega la extensión si falta', async () => {
  assert.equal((await renderFile({ format: 'pdf', filename: 'informe.pdf', lines: ['x'] })).filename, 'informe.pdf');
  assert.equal((await renderFile({ format: 'xlsx', filename: 'caja/2026:mal', lines: ['x'] })).filename, 'caja_2026_mal.xlsx');
});

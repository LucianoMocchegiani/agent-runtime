import assert from 'node:assert/strict';
import test from 'node:test';
import { extractFileText, renderFile, FILE_MEDIA_TYPES } from './office.js';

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

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRachaAtrasados } = require('../lib/rachaAtrasados');

function tmpPath() {
  return path.join(os.tmpdir(), `racha-atrasados-${Date.now()}-${Math.random()}.json`);
}

test('leer() sin archivo devuelve ultimoDiaConAtrasados null', () => {
  const racha = createRachaAtrasados({ filePath: tmpPath() });
  assert.deepEqual(racha.leer(), { ultimoDiaConAtrasados: null });
});

test('leer() con archivo corrupto devuelve ultimoDiaConAtrasados null', () => {
  const filePath = tmpPath();
  fs.writeFileSync(filePath, '{ esto no es json');
  const racha = createRachaAtrasados({ filePath });
  assert.deepEqual(racha.leer(), { ultimoDiaConAtrasados: null });
  fs.unlinkSync(filePath);
});

test('registrar no toca el archivo si no hubo atrasados', () => {
  const filePath = tmpPath();
  const racha = createRachaAtrasados({ filePath });
  racha.registrar(new Date('2026-11-07T18:00:00Z'), false);
  assert.equal(fs.existsSync(filePath), false);
});

test('registrar guarda el día local (Monterrey) cuando sí hubo atrasados', () => {
  const filePath = tmpPath();
  const racha = createRachaAtrasados({ filePath });
  racha.registrar(new Date('2026-11-07T18:00:00Z'), true); // 18:00 UTC = 12:00 en Monterrey, mismo día
  assert.deepEqual(racha.leer(), { ultimoDiaConAtrasados: '2026-11-07' });
  fs.unlinkSync(filePath);
});

test('registrar usa la zona horaria correcta cerca de medianoche UTC', () => {
  const filePath = tmpPath();
  const racha = createRachaAtrasados({ filePath });
  racha.registrar(new Date('2026-11-08T02:00:00Z'), true); // 02:00 UTC = 20:00 del 7 en Monterrey (UTC-6)
  assert.deepEqual(racha.leer(), { ultimoDiaConAtrasados: '2026-11-07' });
  fs.unlinkSync(filePath);
});

test('registrar sobrescribe el registro anterior con la fecha más nueva', () => {
  const filePath = tmpPath();
  const racha = createRachaAtrasados({ filePath });
  racha.registrar(new Date('2026-11-01T18:00:00Z'), true);
  racha.registrar(new Date('2026-11-07T18:00:00Z'), true);
  assert.deepEqual(racha.leer(), { ultimoDiaConAtrasados: '2026-11-07' });
  fs.unlinkSync(filePath);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServidorEstadoStore } = require('../lib/servidorEstado');

function tmpFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'servidor-estado-')), 'servidor-estado.json');
}

test('get devuelve null si no existe la clave; listar tolera archivo corrupto', () => {
  const filePath = tmpFile();
  const store = createServidorEstadoStore({ filePath });
  assert.equal(store.get('vps'), null);
  assert.deepEqual(store.listar(), {});
  fs.writeFileSync(filePath, '{roto');
  assert.deepEqual(store.listar(), {});
});

test('registrar: primer chequeo es nuevo_ok o nuevo_problema, con avisado en false', () => {
  const filePath = tmpFile();
  const store = createServidorEstadoStore({ filePath, now: () => new Date('2026-11-19T10:00:00.000Z') });
  const r1 = store.registrar('vps', { ok: true, detalle: 'En línea' });
  assert.equal(r1.transicion, 'nuevo_ok');
  assert.equal(r1.anterior, null);
  assert.deepEqual(r1.actual, { ok: true, detalle: 'En línea', desde: '2026-11-19T10:00:00.000Z', avisado: false, actualizadoEn: '2026-11-19T10:00:00.000Z' });

  const r2 = store.registrar('http:https://x.com', { ok: false, detalle: 'Responde 500' });
  assert.equal(r2.transicion, 'nuevo_problema');
});

test('registrar: detecta ok_a_problema y problema_a_ok; sin_cambio no mueve "desde"', () => {
  const horas = ['2026-11-19T10:00:00.000Z', '2026-11-19T10:30:00.000Z', '2026-11-19T11:00:00.000Z', '2026-11-19T11:30:00.000Z'];
  let i = 0;
  const filePath = tmpFile();
  const store = createServidorEstadoStore({ filePath, now: () => new Date(horas[i++]) });

  store.registrar('vps', { ok: true, detalle: 'En línea' });
  const cae = store.registrar('vps', { ok: false, detalle: 'Caído' });
  assert.equal(cae.transicion, 'ok_a_problema');
  assert.equal(cae.actual.desde, horas[1]);
  assert.equal(cae.actual.avisado, false);

  const sigueMal = store.registrar('vps', { ok: false, detalle: 'Caído' });
  assert.equal(sigueMal.transicion, 'sin_cambio');
  assert.equal(sigueMal.actual.desde, horas[1], 'no se mueve "desde" mientras sigue igual');

  const vuelve = store.registrar('vps', { ok: true, detalle: 'En línea' });
  assert.equal(vuelve.transicion, 'problema_a_ok');
  assert.equal(vuelve.actual.desde, horas[3]);
});

test('marcarAvisado pone avisado en true; registrar lo reinicia solo al cambiar de estado', () => {
  const filePath = tmpFile();
  const store = createServidorEstadoStore({ filePath });
  store.registrar('vps', { ok: false, detalle: 'Caído' });
  store.marcarAvisado('vps');
  assert.equal(store.get('vps').avisado, true);

  store.registrar('vps', { ok: false, detalle: 'Caído (sigue)' }); // sin cambio de ok: sigue avisado
  assert.equal(store.get('vps').avisado, true);

  store.registrar('vps', { ok: true, detalle: 'En línea' }); // cambia de estado: se reinicia
  assert.equal(store.get('vps').avisado, false);
});

test('marcarAvisado sobre una clave que no existe no truena', () => {
  const store = createServidorEstadoStore({ filePath: tmpFile() });
  assert.doesNotThrow(() => store.marcarAvisado('no-existe'));
});

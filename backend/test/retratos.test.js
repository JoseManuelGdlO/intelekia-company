const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { aparienciaAleatoria, generarYGuardarRetrato, generarFaltantes, GENEROS, CABELLOS, ROSTROS, ROPAS } = require('../lib/retratos');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retratos-'));
}

function fakeProfiles(retratosIniciales = {}) {
  const retratos = { ...retratosIniciales };
  const aparienciaGuardada = {};
  return {
    retratoOf: (id) => retratos[id] || null,
    setRetrato: (id, r) => {
      retratos[id] = r;
    },
    updateProfile: (id, { apariencia }) => {
      aparienciaGuardada[id] = apariencia;
    },
    _retratos: retratos,
    _apariencia: aparienciaGuardada,
  };
}

test('aparienciaAleatoria siempre elige de las listas fijas', () => {
  const a = aparienciaAleatoria(() => 0);
  assert.equal(a.genero, GENEROS[0]);
  assert.equal(a.cabello, CABELLOS[0]);
  assert.equal(a.rostro, ROSTROS[0]);
  assert.equal(a.ropa, ROPAS[0]);
  const b = aparienciaAleatoria(() => 0.999);
  assert.equal(b.genero, GENEROS[GENEROS.length - 1]);
});

test('generarYGuardarRetrato descarga la imagen, la guarda y actualiza el perfil', async () => {
  const dir = tmpDir();
  const profiles = fakeProfiles();
  const higgsfield = { generarRetrato: async () => ({ url: 'https://cdn.example.com/foto.png' }) };
  const fetchImpl = async (url) => {
    assert.equal(url, 'https://cdn.example.com/foto.png');
    return { ok: true, arrayBuffer: async () => Buffer.from('contenido-falso') };
  };
  const retrato = await generarYGuardarRetrato({ agentId: 'pm', apariencia: { genero: 'mujer' }, higgsfield, profiles, assetsDir: dir, fetchImpl });
  assert.equal(retrato.ruta, '/assets/retratos/pm.png');
  assert.ok(retrato.actualizadoEn);
  assert.equal(fs.readFileSync(path.join(dir, 'pm.png'), 'utf-8'), 'contenido-falso');
  assert.deepEqual(profiles._retratos.pm, retrato);
});

test('generarYGuardarRetrato lanza un error claro si la descarga falla', async () => {
  const dir = tmpDir();
  const profiles = fakeProfiles();
  const higgsfield = { generarRetrato: async () => ({ url: 'https://cdn.example.com/foto.png' }) };
  const fetchImpl = async () => ({ ok: false, status: 404 });
  await assert.rejects(
    generarYGuardarRetrato({ agentId: 'pm', apariencia: {}, higgsfield, profiles, assetsDir: dir, fetchImpl }),
    /no se pudo descargar.*404/
  );
});

test('generarFaltantes genera uno por uno, solo para los que no tienen retrato, nunca en paralelo', async () => {
  const dir = tmpDir();
  const profiles = fakeProfiles({ 'ya-tiene': { ruta: '/assets/retratos/ya-tiene.png', actualizadoEn: 'x' } });
  const enVuelo = [];
  let maxConcurrentes = 0;
  const higgsfield = {
    estado: async () => ({ ok: true }),
    generarRetrato: async () => {
      enVuelo.push(1);
      maxConcurrentes = Math.max(maxConcurrentes, enVuelo.length);
      await new Promise((r) => setTimeout(r, 5));
      enVuelo.pop();
      return { url: 'https://cdn.example.com/x.png' };
    },
  };
  const fetchImpl = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('img') });
  const logs = [];
  await generarFaltantes({
    agentIds: ['ya-tiene', 'agente-a', 'agente-b'],
    profiles,
    higgsfield,
    assetsDir: dir,
    fetchImpl,
    rng: () => 0,
    log: (m) => logs.push(m),
  });
  assert.equal(maxConcurrentes, 1);
  assert.ok(profiles._retratos['agente-a']);
  assert.ok(profiles._retratos['agente-b']);
  assert.equal(profiles._apariencia['ya-tiene'], undefined); // no se tocó, ya tenía retrato
  assert.deepEqual(profiles._apariencia['agente-a'], { genero: GENEROS[0], cabello: CABELLOS[0], rostro: ROSTROS[0], ropa: ROPAS[0] });
});

test('generarFaltantes no hace nada si Higgsfield no está configurado', async () => {
  const profiles = fakeProfiles();
  const higgsfield = { estado: async () => ({ ok: false, motivo: 'CLI no encontrada' }), generarRetrato: async () => { throw new Error('no debería llamarse'); } };
  const logs = [];
  await generarFaltantes({ agentIds: ['pm'], profiles, higgsfield, assetsDir: tmpDir(), log: (m) => logs.push(m) });
  assert.equal(profiles._retratos.pm, undefined);
  assert.match(logs[0], /no está configurado/);
});

test('generarFaltantes sigue con el siguiente agente si uno falla', async () => {
  const dir = tmpDir();
  const profiles = fakeProfiles();
  let llamadas = 0;
  const higgsfield = {
    estado: async () => ({ ok: true }),
    generarRetrato: async () => {
      llamadas += 1;
      if (llamadas === 1) throw new Error('falló el primero');
      return { url: 'https://cdn.example.com/x.png' };
    },
  };
  const fetchImpl = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('img') });
  const logs = [];
  await generarFaltantes({ agentIds: ['a', 'b'], profiles, higgsfield, assetsDir: dir, fetchImpl, log: (m) => logs.push(m) });
  assert.equal(profiles._retratos.a, undefined);
  assert.ok(profiles._retratos.b);
  assert.match(logs.join('\n'), /falló el primero/);
});

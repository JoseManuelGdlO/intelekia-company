const test = require('node:test');
const assert = require('node:assert/strict');
const { chequearUrl, chequearUrls } = require('../lib/chequeoHttp');

test('chequearUrl: ok true cuando responde 2xx', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200 });
  assert.deepEqual(await chequearUrl('https://x.com', { fetchImpl }), { ok: true, detalle: 'Responde 200' });
});

test('chequearUrl: ok false cuando responde con error HTTP', async () => {
  const fetchImpl = async () => ({ ok: false, status: 500 });
  assert.deepEqual(await chequearUrl('https://x.com', { fetchImpl }), { ok: false, detalle: 'Responde 500' });
});

test('chequearUrl: ok false cuando no conecta (red o timeout)', async () => {
  const fetchImpl = async () => { throw new Error('timeout'); };
  assert.deepEqual(await chequearUrl('https://x.com', { fetchImpl }), { ok: false, detalle: 'No responde: timeout' });
});

test('chequearUrl: pasa la URL y un AbortSignal con el timeout dado', async () => {
  let recibido;
  const fetchImpl = async (url, opts) => { recibido = { url, signal: opts.signal }; return { ok: true, status: 200 }; };
  await chequearUrl('https://x.com', { fetchImpl, timeoutMs: 5000 });
  assert.equal(recibido.url, 'https://x.com');
  assert.ok(recibido.signal instanceof AbortSignal);
});

test('chequearUrls revisa varias URLs y devuelve un resultado por cada una', async () => {
  const fetchImpl = async (url) => (url === 'https://bien.com' ? { ok: true, status: 200 } : { ok: false, status: 503 });
  const resultados = await chequearUrls(['https://bien.com', 'https://mal.com'], { fetchImpl });
  assert.deepEqual(resultados, {
    'https://bien.com': { ok: true, detalle: 'Responde 200' },
    'https://mal.com': { ok: false, detalle: 'Responde 503' },
  });
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHostingerClient } = require('../lib/hostingerClient');

test('estado explica qué falta', () => {
  assert.deepEqual(createHostingerClient({ apiToken: 't', vpsId: 'v' }).estado(), { ok: true });
  assert.match(createHostingerClient({ apiToken: '', vpsId: '' }).estado().motivo, /HOSTINGER_API_TOKEN.*HOSTINGER_VPS_ID/);
  assert.match(createHostingerClient({ apiToken: '', vpsId: 'v' }).estado().motivo, /HOSTINGER_API_TOKEN/);
});

test('getVm llama al endpoint correcto con el token y mapea el estado "running"', async () => {
  const llamadas = [];
  const fetchImpl = async (url, opts) => {
    llamadas.push({ url, auth: opts.headers.Authorization });
    return { ok: true, status: 200, json: async () => ({ state: 'running', hostname: 'srv1' }) };
  };
  const client = createHostingerClient({ apiToken: 'tok', vpsId: '123', fetchImpl });
  assert.deepEqual(await client.getVm(), { estado: 'running', corriendo: true, hostname: 'srv1' });
  assert.equal(llamadas[0].url, 'https://developers.hostinger.com/api/vps/v1/virtual-machines/123');
  assert.equal(llamadas[0].auth, 'Bearer tok');
});

test('getVm marca corriendo false cuando el estado no es "running"', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ state: 'stopped' }) });
  const client = createHostingerClient({ apiToken: 't', vpsId: '1', fetchImpl });
  assert.deepEqual(await client.getVm(), { estado: 'stopped', corriendo: false, hostname: null });
});

test('getMetrics mapea cpu/ram/disco de una respuesta plana', async () => {
  const fetchImpl = async (url) => {
    assert.equal(url, 'https://developers.hostinger.com/api/vps/v1/virtual-machines/1/metrics');
    return { ok: true, status: 200, json: async () => ({ cpu_usage: 12, memory_usage: 55, disk_usage: 80 }) };
  };
  const client = createHostingerClient({ apiToken: 't', vpsId: '1', fetchImpl });
  assert.deepEqual(await client.getMetrics(), { cpuPorcentaje: 12, ramPorcentaje: 55, discoPorcentaje: 80 });
});

test('getMetrics toma el último punto cuando la respuesta es una serie de tiempo (campo "data")', async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: [{ cpu_usage: 1, memory_usage: 1, disk_usage: 1 }, { cpu_usage: 90, memory_usage: 95, disk_usage: 60 }] }),
  });
  const client = createHostingerClient({ apiToken: 't', vpsId: '1', fetchImpl });
  assert.deepEqual(await client.getMetrics(), { cpuPorcentaje: 90, ramPorcentaje: 95, discoPorcentaje: 60 });
});

test('getVm lanza si falta configuración, sin llamar a fetch', async () => {
  let llamado = false;
  const fetchImpl = async () => { llamado = true; return { ok: true, status: 200, json: async () => ({}) }; };
  await assert.rejects(createHostingerClient({ apiToken: '', vpsId: '', fetchImpl }).getVm(), /HOSTINGER_API_TOKEN/);
  assert.equal(llamado, false);
});

test('getVm lanza con prefijo Hostinger si la API responde error', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({ message: 'Unauthorized' }) });
  await assert.rejects(createHostingerClient({ apiToken: 't', vpsId: '1', fetchImpl }).getVm(), /Hostinger: respondió 401 \(Unauthorized\)/);
});

test('getVm lanza con prefijo Hostinger si no hay conexión', async () => {
  const fetchImpl = async () => { throw new Error('ECONNRESET'); };
  await assert.rejects(createHostingerClient({ apiToken: 't', vpsId: '1', fetchImpl }).getVm(), /Hostinger: no se pudo conectar \(ECONNRESET\)/);
});

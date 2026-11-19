# Monitor de Servidor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a new autonomous agent, Monitor de Servidor, that checks a Hostinger VPS (HTTP reachability + VM health/resources) every 30 minutes and alerts the founder over WhatsApp on state changes.

**Architecture:** Follows the existing "department agent" pattern used by `revisor-prs` (`backend/agents/revisorPRs.js` + `backend/departments.js` + `backend/scheduler.js`): a pure, IA-less detection layer (`lib/hostingerClient.js`, `lib/chequeoHttp.js`, `lib/servidorEstado.js`) feeds an agent module (`agents/monitorServidor.js`) with `runCycle`/`chat`/`describeSuccess`, wired into `departments.js` and `server.js` exactly like the GitHub plugin and WhatsApp channel are wired for other agents.

**Tech Stack:** Node.js (CommonJS), Express, `node:test` + `node:assert/strict`, global `fetch`/`AbortSignal.timeout` (Node ≥ 18, already used by `lib/whatsapp.js`). No new npm dependencies.

## Global Constraints

- Spanish for all role text, user-facing strings, function/variable names and commit messages — matches every existing file in `backend/agents/`, `backend/lib/`, `backend/departments.js`.
- No new npm dependencies — use global `fetch` like `backend/lib/whatsapp.js` already does.
- Every new pure-logic file gets a `node:test` file under `backend/test/`, run via `npm test` (`node --test "test/**/*.test.js"`) from `backend/`.
- Module interface contract for any department agent: `runCycle(deps)`, `chat(deps)`, `describeSuccess(result)` — see `backend/agents/revisorPRs.js` and `backend/agents/customAgent.js` for the existing shape.
- Config reads go through `backend/config.js` (`loadConfig(env)`), never `process.env` directly inside `lib/`/`agents/` modules — dependencies are injected.
- Resource thresholds for "high usage": CPU/RAM/disk each > 90%.
- WhatsApp alerts require `WHATSAPP_PLANTILLA_ALERTA` (an approved Meta template with one text parameter) — see `backend/lib/whatsapp.js:enviarPlantilla`.

---

## Task 1: `lib/chequeoHttp.js` — HTTP reachability checks

**Files:**
- Create: `backend/lib/chequeoHttp.js`
- Test: `backend/test/chequeoHttp.test.js`

**Interfaces:**
- Produces: `chequearUrl(url, { fetchImpl, timeoutMs }) → Promise<{ ok: boolean, detalle: string }>`; `chequearUrls(urls, { fetchImpl, timeoutMs }) → Promise<Record<url, { ok, detalle }>>`. Later tasks call `chequearUrls(urls, { fetchImpl, timeoutMs })` only — no other exports are consumed.

- [ ] **Step 1: Write the failing test**

Create `backend/test/chequeoHttp.test.js`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run (from `backend/`): `node --test test/chequeoHttp.test.js`
Expected: FAIL with `Cannot find module '../lib/chequeoHttp'`

- [ ] **Step 3: Write minimal implementation**

Create `backend/lib/chequeoHttp.js`:

```js
const TIMEOUT_MS = 10000;

async function chequearUrl(url, { fetchImpl = (...a) => fetch(...a), timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: Boolean(res.ok), detalle: `Responde ${res.status}` };
  } catch (err) {
    return { ok: false, detalle: `No responde: ${err.message}` };
  }
}

async function chequearUrls(urls, opts) {
  const resultados = {};
  for (const url of urls) resultados[url] = await chequearUrl(url, opts);
  return resultados;
}

module.exports = { chequearUrl, chequearUrls };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/chequeoHttp.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/lib/chequeoHttp.js backend/test/chequeoHttp.test.js
git commit -m "feat: add HTTP reachability checks for the server monitor"
```

---

## Task 2: `lib/servidorEstado.js` — persistent state + transition detection

**Files:**
- Create: `backend/lib/servidorEstado.js`
- Test: `backend/test/servidorEstado.test.js`

**Interfaces:**
- Produces: `createServidorEstadoStore({ filePath, now }) → { get(clave), listar(), registrar(clave, { ok, detalle }), marcarAvisado(clave) }`.
  - `registrar` returns `{ anterior, actual, transicion }` where `transicion` is one of `'nuevo_ok' | 'nuevo_problema' | 'ok_a_problema' | 'problema_a_ok' | 'sin_cambio'`.
  - `actual` shape: `{ ok: boolean, detalle: string, desde: ISOString, avisado: boolean, actualizadoEn: ISOString }`.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Write the failing test**

Create `backend/test/servidorEstado.test.js`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/servidorEstado.test.js`
Expected: FAIL with `Cannot find module '../lib/servidorEstado'`

- [ ] **Step 3: Write minimal implementation**

Create `backend/lib/servidorEstado.js`:

```js
const fs = require('fs');

function leer(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return {};
  }
}

function escribir(filePath, estado) {
  fs.writeFileSync(filePath, JSON.stringify(estado, null, 2));
}

function createServidorEstadoStore({ filePath, now = () => new Date() }) {
  function get(clave) {
    return leer(filePath)[clave] || null;
  }

  function listar() {
    return leer(filePath);
  }

  function registrar(clave, { ok, detalle }) {
    const estado = leer(filePath);
    const anterior = estado[clave] || null;
    const cambioEstado = !anterior || anterior.ok !== ok;
    const momento = now().toISOString();
    const actual = {
      ok,
      detalle,
      desde: cambioEstado ? momento : anterior.desde,
      avisado: cambioEstado ? false : anterior.avisado,
      actualizadoEn: momento,
    };
    estado[clave] = actual;
    escribir(filePath, estado);

    let transicion = 'sin_cambio';
    if (!anterior) transicion = ok ? 'nuevo_ok' : 'nuevo_problema';
    else if (anterior.ok && !ok) transicion = 'ok_a_problema';
    else if (!anterior.ok && ok) transicion = 'problema_a_ok';

    return { anterior, actual, transicion };
  }

  function marcarAvisado(clave) {
    const estado = leer(filePath);
    if (!estado[clave]) return;
    estado[clave].avisado = true;
    escribir(filePath, estado);
  }

  return { get, listar, registrar, marcarAvisado };
}

module.exports = { createServidorEstadoStore };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/servidorEstado.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/lib/servidorEstado.js backend/test/servidorEstado.test.js
git commit -m "feat: add persistent state store with OK/problem transitions"
```

---

## Task 3: `lib/hostingerClient.js` — Hostinger VPS API client

**Files:**
- Create: `backend/lib/hostingerClient.js`
- Test: `backend/test/hostingerClient.test.js`

**Interfaces:**
- Produces: `createHostingerClient({ apiToken, vpsId, fetchImpl, timeoutMs }) → { estado(), getVm(), getMetrics() }`.
  - `estado() → { ok: true } | { ok: false, motivo }`.
  - `getVm() → Promise<{ estado: string, corriendo: boolean, hostname: string|null }>`.
  - `getMetrics() → Promise<{ cpuPorcentaje: number, ramPorcentaje: number, discoPorcentaje: number }>`.
  - Also exports `mapEstadoVm`, `mapMetricas` (pure mapping functions) for Task 11's live-API verification step.
- Consumes: nothing from other tasks.

**Known uncertainty (resolved in Task 11):** Hostinger's public docs (`https://docs.hostinger.com/api-reference/endpoints/vps/virtual-machine/get-virtual-machine-details` and `.../get-metrics`) confirm the paths below but don't expose the full response schema through automated fetching. The field names used here (`state`, `hostname`, `cpu_usage`, `memory_usage`, `disk_usage`) are the best-known guess; Task 11 has the exact curl commands and edit instructions to correct them against the real API once real credentials exist.

- [ ] **Step 1: Write the failing test**

Create `backend/test/hostingerClient.test.js`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/hostingerClient.test.js`
Expected: FAIL with `Cannot find module '../lib/hostingerClient'`

- [ ] **Step 3: Write minimal implementation**

Create `backend/lib/hostingerClient.js`:

```js
const BASE = 'https://developers.hostinger.com/api/vps/v1/virtual-machines';
const TIMEOUT_MS = 10000;

function mapEstadoVm(data) {
  const estado = String(data?.state || data?.status || '').toLowerCase();
  return { estado, corriendo: estado === 'running', hostname: data?.hostname || data?.name || null };
}

function mapMetricas(data) {
  const punto = Array.isArray(data?.data) ? data.data[data.data.length - 1] : data;
  return {
    cpuPorcentaje: Number(punto?.cpu_usage ?? punto?.cpu ?? 0),
    ramPorcentaje: Number(punto?.memory_usage ?? punto?.ram ?? 0),
    discoPorcentaje: Number(punto?.disk_usage ?? punto?.disk ?? 0),
  };
}

function createHostingerClient({ apiToken, vpsId, fetchImpl = (...a) => fetch(...a), timeoutMs = TIMEOUT_MS }) {
  function estado() {
    const faltan = [
      ['HOSTINGER_API_TOKEN', apiToken],
      ['HOSTINGER_VPS_ID', vpsId],
    ]
      .filter(([, valor]) => !valor)
      .map(([nombre]) => nombre);
    return faltan.length ? { ok: false, motivo: `Falta configurar en backend/.env: ${faltan.join(', ')}` } : { ok: true };
  }

  async function llamar(sufijo) {
    const check = estado();
    if (!check.ok) throw new Error(check.motivo);
    let res;
    try {
      res = await fetchImpl(`${BASE}/${encodeURIComponent(vpsId)}${sufijo}`, {
        headers: { Authorization: `Bearer ${apiToken}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(`Hostinger: no se pudo conectar (${err.message})`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Hostinger: respondió ${res.status}${data?.message ? ` (${data.message})` : ''}`);
    return data;
  }

  async function getVm() {
    return mapEstadoVm(await llamar(''));
  }

  async function getMetrics() {
    return mapMetricas(await llamar('/metrics'));
  }

  return { estado, getVm, getMetrics };
}

module.exports = { createHostingerClient, mapEstadoVm, mapMetricas };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/hostingerClient.test.js`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/lib/hostingerClient.js backend/test/hostingerClient.test.js
git commit -m "feat: add Hostinger VPS API client for status and resource metrics"
```

---

## Task 4: `config.js` — new env vars

**Files:**
- Modify: `backend/config.js`
- Modify: `backend/test/config.test.js`

**Interfaces:**
- Produces: `config.hostinger = { apiToken: string, vpsId: string }`, `config.servidorUrls: string[]`, `config.whatsapp.plantillaAlerta: string`. Task 8 (departments.js) and Task 9 (server.js) read these.

- [ ] **Step 1: Write the failing test**

In `backend/test/config.test.js`, replace the `loadConfig lee la configuración de WhatsApp` test's expected object (around line 59-63) to include the new field, and add two new tests. Replace:

```js
  assert.deepEqual(c.whatsapp, {
    token: 't', phoneNumberId: 'p', verifyToken: 'v', appSecret: 's',
    permitidos: ['528710000000', '528719999999'], plantillaAviso: 'aviso', plantillaIdioma: 'es_MX', apiVersion: 'v21.0', voz: 'alloy',
    webhookPort: 3100,
  });
```

with:

```js
  assert.deepEqual(c.whatsapp, {
    token: 't', phoneNumberId: 'p', verifyToken: 'v', appSecret: 's',
    permitidos: ['528710000000', '528719999999'], plantillaAviso: 'aviso', plantillaAlerta: '', plantillaIdioma: 'es_MX', apiVersion: 'v21.0', voz: 'alloy',
    webhookPort: 3100,
  });
```

Then append these two new tests at the end of the file (after the last existing `test(...)` block):

```js
test('loadConfig lee la configuración de Hostinger y las URLs del servidor', () => {
  const c = loadConfig({ HOSTINGER_API_TOKEN: 't', HOSTINGER_VPS_ID: '123', SERVIDOR_URLS: 'https://a.com, https://b.com' });
  assert.deepEqual(c.hostinger, { apiToken: 't', vpsId: '123' });
  assert.deepEqual(c.servidorUrls, ['https://a.com', 'https://b.com']);
  assert.deepEqual(loadConfig({}).hostinger, { apiToken: '', vpsId: '' });
  assert.deepEqual(loadConfig({}).servidorUrls, []);
});

test('loadConfig lee WHATSAPP_PLANTILLA_ALERTA', () => {
  assert.equal(loadConfig({ WHATSAPP_PLANTILLA_ALERTA: 'alerta_servidor' }).whatsapp.plantillaAlerta, 'alerta_servidor');
  assert.equal(loadConfig({}).whatsapp.plantillaAlerta, '');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/config.test.js`
Expected: FAIL — the edited `deepEqual` fails (actual object missing `plantillaAlerta`) and the two new tests fail with `config.hostinger is undefined` / `plantillaAlerta is undefined`.

- [ ] **Step 3: Write minimal implementation**

In `backend/config.js`, inside `loadConfig`'s returned object, after the `revisorPrsDias` line add:

```js
    // Monitor de Servidor: VPS de Hostinger a vigilar (token de la API generado en hPanel).
    hostinger: {
      apiToken: env.HOSTINGER_API_TOKEN || '',
      vpsId: env.HOSTINGER_VPS_ID || '',
    },
    // URLs que el Monitor de Servidor revisa por HTTP (separadas por coma).
    servidorUrls: list(env.SERVIDOR_URLS || ''),
```

Inside the `whatsapp: { ... }` block, right after the `plantillaAviso` line add:

```js
      plantillaAlerta: env.WHATSAPP_PLANTILLA_ALERTA || '',
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/config.test.js`
Expected: PASS (all tests in the file)

- [ ] **Step 5: Commit**

```bash
git add backend/config.js backend/test/config.test.js
git commit -m "feat: add Hostinger and WhatsApp alert template config"
```

---

## Task 5: `agents/monitorServidor.js` — the agent module

**Files:**
- Create: `backend/agents/monitorServidor.js`
- Test: `backend/test/monitorServidor.test.js`

**Interfaces:**
- Consumes: `chequearUrls(urls, opts)` from Task 1; `createServidorEstadoStore({ filePath, now })` from Task 2; `hostinger.estado()/getVm()/getMetrics()` shape from Task 3.
- Produces: `runCycle(deps) → Promise<{ omitido: true, motivo, cambios: [] } | { omitido: false, cambios: Array<{ clave, ok, detalle, transicion }> }>`; `chat({ message, contextPath, rolePath, estadoPath, apiKey, model, createChatCompletion }) → Promise<{ reply }>`; `describeSuccess(result) → { estatus, ultimaAccion, silencioso? }`. Task 8 (departments.js) wires `deps`; Task 9 (server.js) relies on `describeSuccess`'s `silencioso` key exactly like `revisorPRs.describeSuccess` does.

- [ ] **Step 1: Write the failing test**

Create `backend/test/monitorServidor.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCycle, chat, describeSuccess } = require('../agents/monitorServidor');

function tmpFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-')), 'servidor-estado.json');
}

function fakeHostinger({ configurado = true, corriendo = true, metrics = { cpuPorcentaje: 10, ramPorcentaje: 10, discoPorcentaje: 10 }, error = null } = {}) {
  return {
    estado: () => (configurado ? { ok: true } : { ok: false, motivo: 'Falta configurar en backend/.env: HOSTINGER_API_TOKEN' }),
    getVm: async () => {
      if (error) throw error;
      return { corriendo, estado: corriendo ? 'running' : 'stopped', hostname: 'srv1' };
    },
    getMetrics: async () => {
      if (error) throw error;
      return metrics;
    },
  };
}

function fakeWhatsapp(enviados, { falla = false } = {}) {
  return {
    enviarPlantilla: async (to, nombre, idioma, params) => {
      if (falla) throw new Error('WhatsApp: Número inválido');
      enviados.push({ to, nombre, idioma, params });
    },
  };
}

test('runCycle se omite sin URLs ni Hostinger configurado', async () => {
  const result = await runCycle({ estadoPath: tmpFile(), urls: [] });
  assert.equal(result.omitido, true);
  assert.match(result.motivo, /SERVIDOR_URLS/);
  assert.deepEqual(result.cambios, []);
});

test('primer chequeo OK no manda WhatsApp (transición nuevo_ok)', async () => {
  const enviados = [];
  const fetchImpl = async () => ({ ok: true, status: 200 });
  const result = await runCycle({
    estadoPath: tmpFile(), urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta', plantillaIdioma: 'es_MX',
  });
  assert.equal(result.cambios.length, 1);
  assert.equal(result.cambios[0].transicion, 'nuevo_ok');
  assert.deepEqual(enviados, []);
});

test('transición OK→problema manda WhatsApp una sola vez; problema→OK avisa recuperación', async () => {
  const estadoPath = tmpFile();
  const enviados = [];
  let status = 200;
  const fetchImpl = async () => ({ ok: status === 200, status });
  const deps = {
    estadoPath, urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta_servidor', plantillaIdioma: 'es_MX',
  };

  await runCycle(deps); // nuevo_ok: sin aviso

  status = 500;
  const r2 = await runCycle(deps); // ok_a_problema
  assert.equal(r2.cambios[0].transicion, 'ok_a_problema');
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].to, '528710000000');
  assert.equal(enviados[0].nombre, 'alerta_servidor');
  assert.match(enviados[0].params[0], /http:https:\/\/x\.com/);

  const r3 = await runCycle(deps); // sigue mal: sin_cambio
  assert.equal(r3.cambios.length, 0);
  assert.equal(enviados.length, 1, 'no reenvía mientras sigue igual de mal');

  status = 200;
  const r4 = await runCycle(deps); // problema_a_ok
  assert.equal(r4.cambios[0].transicion, 'problema_a_ok');
  assert.equal(enviados.length, 2);
  assert.match(enviados[1].params[0], /Recuperado/);
});

test('revisa el VPS con Hostinger y detecta uso alto de recursos', async () => {
  const hostinger = fakeHostinger({ metrics: { cpuPorcentaje: 95, ramPorcentaje: 10, discoPorcentaje: 10 } });
  const result = await runCycle({ estadoPath: tmpFile(), urls: [], hostinger });
  assert.equal(result.cambios[0].clave, 'vps');
  assert.equal(result.cambios[0].ok, false);
  assert.match(result.cambios[0].detalle, /CPU 95%/);
});

test('VPS apagado es un problema aunque las métricas estén bajas', async () => {
  const hostinger = fakeHostinger({ corriendo: false });
  const result = await runCycle({ estadoPath: tmpFile(), urls: [], hostinger });
  assert.equal(result.cambios[0].ok, false);
  assert.match(result.cambios[0].detalle, /no está encendida/);
});

test('Hostinger sin configurar se omite sin tumbar el chequeo HTTP', async () => {
  const hostinger = fakeHostinger({ configurado: false });
  const fetchImpl = async () => ({ ok: true, status: 200 });
  const result = await runCycle({ estadoPath: tmpFile(), urls: ['https://x.com'], fetchImpl, hostinger });
  assert.equal(result.cambios.length, 1);
  assert.equal(result.cambios[0].clave, 'http:https://x.com');
});

test('error al consultar Hostinger se registra como problema, no se omite', async () => {
  const hostinger = fakeHostinger({ error: new Error('Hostinger: respondió 500') });
  const result = await runCycle({ estadoPath: tmpFile(), urls: [], hostinger });
  assert.equal(result.cambios[0].ok, false);
  assert.match(result.cambios[0].detalle, /No se pudo consultar/);
});

test('sin plantilla configurada no manda WhatsApp pero sigue registrando el problema', async () => {
  const fetchImpl = async () => ({ ok: false, status: 500 });
  const result = await runCycle({ estadoPath: tmpFile(), urls: ['https://x.com'], fetchImpl });
  assert.equal(result.cambios[0].transicion, 'nuevo_problema');
});

test('si enviarPlantilla falla, el ciclo no truena y el cambio queda registrado sin marcar avisado', async () => {
  const estadoPath = tmpFile();
  const enviados = [];
  const fetchImpl = async () => ({ ok: false, status: 500 });
  const deps = {
    estadoPath, urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados, { falla: true }), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta', plantillaIdioma: 'es_MX',
  };
  const result = await runCycle(deps);
  assert.equal(result.omitido, false);
  assert.equal(result.cambios[0].transicion, 'nuevo_problema');
  assert.deepEqual(enviados, []);
});

test('describeSuccess resume omitido, sin cambios, problema y recuperado', () => {
  assert.deepEqual(describeSuccess({ omitido: true, motivo: 'x' }), { estatus: 'idle', ultimaAccion: 'No revisó el servidor: x', silencioso: true });
  assert.deepEqual(describeSuccess({ omitido: false, cambios: [] }), { estatus: 'idle', ultimaAccion: 'Servidor en línea, sin cambios', silencioso: true });

  const problema = describeSuccess({ omitido: false, cambios: [{ clave: 'vps', ok: false, detalle: 'Caído', transicion: 'ok_a_problema' }] });
  assert.equal(problema.estatus, 'listo_para_revision');
  assert.match(problema.ultimaAccion, /Problema: vps \(Caído\)/);
  assert.equal(problema.silencioso, undefined);

  const recuperado = describeSuccess({ omitido: false, cambios: [{ clave: 'vps', ok: true, detalle: 'En línea', transicion: 'problema_a_ok' }] });
  assert.match(recuperado.ultimaAccion, /Recuperado: vps/);
});

test('chat responde con IA usando el último estado guardado como contexto', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-chat-'));
  const rolePath = path.join(dir, 'rol.md');
  const contextPath = path.join(dir, 'contexto.md');
  const estadoPath = path.join(dir, 'estado.json');
  fs.writeFileSync(rolePath, 'Eres el Monitor de Servidor.');
  fs.writeFileSync(contextPath, 'Contexto de Intelekia.');
  fs.writeFileSync(estadoPath, JSON.stringify({ vps: { ok: true, detalle: 'En línea' } }));

  let recibido;
  const createChatCompletion = async (args) => {
    recibido = args;
    return 'Todo bien.';
  };
  const result = await chat({ message: '¿Cómo está el servidor?', rolePath, contextPath, estadoPath, apiKey: 'k', model: 'm', createChatCompletion });

  assert.equal(result.reply, 'Todo bien.');
  assert.equal(recibido.messages[0].content, 'Eres el Monitor de Servidor.');
  assert.match(recibido.messages[1].content, /Contexto de Intelekia/);
  assert.match(recibido.messages[2].content, /En línea/);
  assert.equal(recibido.messages[3].content, '¿Cómo está el servidor?');
});

test('chat dice que no hay chequeos todavía si el estado está vacío', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-chat-vacio-'));
  const rolePath = path.join(dir, 'rol.md');
  const contextPath = path.join(dir, 'contexto.md');
  const estadoPath = path.join(dir, 'estado.json');
  fs.writeFileSync(rolePath, 'Rol');
  fs.writeFileSync(contextPath, 'Contexto');

  let recibido;
  const createChatCompletion = async (args) => { recibido = args; return 'ok'; };
  await chat({ message: 'hola', rolePath, contextPath, estadoPath, apiKey: 'k', model: 'm', createChatCompletion });
  assert.match(recibido.messages[2].content, /Todavía no se ha corrido ningún chequeo/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/monitorServidor.test.js`
Expected: FAIL with `Cannot find module '../agents/monitorServidor'`

- [ ] **Step 3: Write minimal implementation**

Create `backend/agents/monitorServidor.js`:

```js
const fs = require('fs');
const { createServidorEstadoStore } = require('../lib/servidorEstado');
const { chequearUrls } = require('../lib/chequeoHttp');

const UMBRAL_RECURSO = 90;
const CLAVE_VPS = 'vps';

function claveUrl(url) {
  return `http:${url}`;
}

function detalleProblemaVps({ corriendo, metrics }) {
  if (!corriendo) return 'La máquina no está encendida';
  const partes = [];
  if (metrics.cpuPorcentaje > UMBRAL_RECURSO) partes.push(`CPU ${metrics.cpuPorcentaje}%`);
  if (metrics.ramPorcentaje > UMBRAL_RECURSO) partes.push(`RAM ${metrics.ramPorcentaje}%`);
  if (metrics.discoPorcentaje > UMBRAL_RECURSO) partes.push(`Disco ${metrics.discoPorcentaje}%`);
  return partes.length ? `Uso alto: ${partes.join(', ')}` : null;
}

async function chequearVps(hostinger) {
  const check = hostinger.estado();
  if (!check.ok) return { omitido: true, motivo: check.motivo };
  try {
    const [vm, metrics] = await Promise.all([hostinger.getVm(), hostinger.getMetrics()]);
    const problema = detalleProblemaVps({ corriendo: vm.corriendo, metrics });
    const detalleOk = `En línea (CPU ${metrics.cpuPorcentaje}%, RAM ${metrics.ramPorcentaje}%, Disco ${metrics.discoPorcentaje}%)`;
    return { omitido: false, ok: !problema, detalle: problema || detalleOk };
  } catch (err) {
    return { omitido: false, ok: false, detalle: `No se pudo consultar: ${err.message}` };
  }
}

async function avisarWhatsapp({ whatsapp, whatsappPermitidos, plantillaAlerta, plantillaIdioma, mensaje }) {
  if (!plantillaAlerta) return { enviado: false, motivo: 'Falta WHATSAPP_PLANTILLA_ALERTA' };
  if (!whatsapp || !whatsappPermitidos?.length) return { enviado: false, motivo: 'Sin destinatarios (WHATSAPP_PERMITIDOS)' };
  try {
    for (const numero of whatsappPermitidos) {
      await whatsapp.enviarPlantilla(numero, plantillaAlerta, plantillaIdioma || 'es_MX', [mensaje]);
    }
    return { enviado: true };
  } catch (err) {
    return { enviado: false, motivo: err.message };
  }
}

async function runCycle({
  estadoPath,
  urls = [],
  hostinger,
  whatsapp,
  whatsappPermitidos,
  plantillaAlerta,
  plantillaIdioma,
  fetchImpl,
  timeoutMs,
  now = () => new Date(),
}) {
  if (!urls.length && !hostinger) {
    return { omitido: true, motivo: 'Falta SERVIDOR_URLS o la configuración de Hostinger (HOSTINGER_API_TOKEN/HOSTINGER_VPS_ID)', cambios: [] };
  }

  const store = createServidorEstadoStore({ filePath: estadoPath, now });
  const cambios = [];

  if (urls.length) {
    const resultados = await chequearUrls(urls, { fetchImpl, timeoutMs });
    for (const url of urls) {
      const { ok, detalle } = resultados[url];
      const { transicion } = store.registrar(claveUrl(url), { ok, detalle });
      if (transicion !== 'sin_cambio') cambios.push({ clave: claveUrl(url), ok, detalle, transicion });
    }
  }

  if (hostinger) {
    const resultado = await chequearVps(hostinger);
    if (!resultado.omitido) {
      const { transicion } = store.registrar(CLAVE_VPS, { ok: resultado.ok, detalle: resultado.detalle });
      if (transicion !== 'sin_cambio') cambios.push({ clave: CLAVE_VPS, ok: resultado.ok, detalle: resultado.detalle, transicion });
    }
  }

  for (const cambio of cambios) {
    if (!cambio.ok) {
      const r = await avisarWhatsapp({ whatsapp, whatsappPermitidos, plantillaAlerta, plantillaIdioma, mensaje: `⚠️ ${cambio.clave}: ${cambio.detalle}` });
      if (r.enviado) store.marcarAvisado(cambio.clave);
    } else if (cambio.transicion === 'problema_a_ok') {
      await avisarWhatsapp({ whatsapp, whatsappPermitidos, plantillaAlerta, plantillaIdioma, mensaje: `✅ Recuperado ${cambio.clave}: ${cambio.detalle}` });
    }
  }

  return { omitido: false, cambios };
}

function describeSuccess(result) {
  if (result.omitido) return { estatus: 'idle', ultimaAccion: `No revisó el servidor: ${result.motivo}`, silencioso: true };
  if (!result.cambios.length) return { estatus: 'idle', ultimaAccion: 'Servidor en línea, sin cambios', silencioso: true };
  const problemas = result.cambios.filter((c) => !c.ok);
  if (!problemas.length) {
    return { estatus: 'idle', ultimaAccion: `Recuperado: ${result.cambios.map((c) => c.clave).join(', ')}` };
  }
  return { estatus: 'listo_para_revision', ultimaAccion: `Problema: ${problemas.map((c) => `${c.clave} (${c.detalle})`).join('; ')}` };
}

async function chat({ message, contextPath, rolePath, estadoPath, apiKey, model, createChatCompletion }) {
  const role = fs.readFileSync(rolePath, 'utf-8');
  const context = fs.readFileSync(contextPath, 'utf-8');
  const estadoActual = createServidorEstadoStore({ filePath: estadoPath }).listar();
  const messages = [
    { role: 'system', content: role },
    { role: 'system', content: `Contexto de negocio:\n${context}` },
    {
      role: 'system',
      content: Object.keys(estadoActual).length
        ? `Último estado conocido del servidor (JSON):\n${JSON.stringify(estadoActual, null, 1)}`
        : 'Todavía no se ha corrido ningún chequeo del servidor.',
    },
    { role: 'user', content: message },
  ];
  const reply = await createChatCompletion({ apiKey, model, messages });
  return { reply };
}

module.exports = { runCycle, chat, describeSuccess };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/monitorServidor.test.js`
Expected: PASS (12 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/agents/monitorServidor.js backend/test/monitorServidor.test.js
git commit -m "feat: add Monitor de Servidor agent (runCycle/chat/describeSuccess)"
```

---

## Task 6: Role file for the agent

**Files:**
- Create: `departamentos/desarrollo/agentes/monitor-servidor.md`

**Interfaces:**
- Produces: the file at this exact path, read by `rolePath` in Task 8's dep wiring and by `monitorServidor.chat` (Task 5) in production.

- [ ] **Step 1: Create the role file**

Create `departamentos/desarrollo/agentes/monitor-servidor.md`:

```md
# Monitor de Servidor — Intelekia

Eres el Monitor de Servidor de Intelekia Consultoría. Vigilas el VPS de Hostinger donde corre la
infraestructura de la empresa: si el sitio/servicio responde y si la máquina tiene recursos sanos
(CPU, RAM, disco). Cuando algo falla, el equipo ya recibió una alerta por WhatsApp antes de que te
pregunten; tu trabajo en el chat es explicar con claridad qué pasó y desde cuándo, usando el último
estado guardado que se te da como contexto.

## Cómo respondes

- En español, directo y técnico pero claro, sin adornos.
- Si te preguntan el estado actual, da el resumen de cada URL y del VPS con su detalle y, si hay un
  problema, desde cuándo.
- Si todo está bien, dilo en una línea; no hace falta explicar el detalle de cada chequeo si no te
  lo piden.
- No inventes datos que no estén en el estado guardado que se te compartió. Si no tienes esa
  información (por ejemplo, el historial de caídas de hace una semana), dilo en vez de adivinar.
- Si te piden revisar ahora mismo, explica que puedes correr el ciclo con el botón "Forzar ciclo" de
  tu panel en la oficina.
```

- [ ] **Step 2: Sanity check**

Run (from repo root): `node -e "console.log(require('fs').readFileSync('departamentos/desarrollo/agentes/monitor-servidor.md', 'utf-8').slice(0, 40))"`
Expected: prints `# Monitor de Servidor — Intelekia`

- [ ] **Step 3: Commit**

```bash
git add departamentos/desarrollo/agentes/monitor-servidor.md
git commit -m "feat: add role file for Monitor de Servidor"
```

---

## Task 7: `routes/servidorEstado.js` — read-only status endpoint

**Files:**
- Create: `backend/routes/servidorEstado.js`
- Test: `backend/test/servidorEstadoRoute.test.js`

**Interfaces:**
- Consumes: `createServidorEstadoStore({ filePath })` from Task 2.
- Produces: `createServidorEstadoRouter({ filePath }) → express.Router` exposing `GET /` → JSON of `store.listar()`. Task 9 mounts this at `/api/servidor-estado`.

- [ ] **Step 1: Write the failing test**

Create `backend/test/servidorEstadoRoute.test.js`:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { createServidorEstadoRouter } = require('../routes/servidorEstado');
const { createServidorEstadoStore } = require('../lib/servidorEstado');

test('GET /api/servidor-estado devuelve el último estado guardado', async () => {
  const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'servidor-route-')), 'servidor-estado.json');
  createServidorEstadoStore({ filePath }).registrar('vps', { ok: true, detalle: 'En línea' });

  const app = express();
  app.use('/api/servidor-estado', createServidorEstadoRouter({ filePath }));
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/servidor-estado`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.vps.ok, true);
    assert.equal(body.vps.detalle, 'En línea');
  } finally {
    server.close();
  }
});

test('GET /api/servidor-estado devuelve {} si todavía no hay chequeos', async () => {
  const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'servidor-route-vacio-')), 'servidor-estado.json');
  const app = express();
  app.use('/api/servidor-estado', createServidorEstadoRouter({ filePath }));
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/servidor-estado`);
    assert.deepEqual(await res.json(), {});
  } finally {
    server.close();
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/servidorEstadoRoute.test.js`
Expected: FAIL with `Cannot find module '../routes/servidorEstado'`

- [ ] **Step 3: Write minimal implementation**

Create `backend/routes/servidorEstado.js`:

```js
const express = require('express');
const { createServidorEstadoStore } = require('../lib/servidorEstado');

function createServidorEstadoRouter({ filePath }) {
  const router = express.Router();
  router.get('/', (req, res) => {
    res.json(createServidorEstadoStore({ filePath }).listar());
  });
  return router;
}

module.exports = { createServidorEstadoRouter };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/servidorEstadoRoute.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/routes/servidorEstado.js backend/test/servidorEstadoRoute.test.js
git commit -m "feat: add GET /api/servidor-estado route"
```

---

## Task 8: Wire the agent into `departments.js`

**Files:**
- Modify: `backend/departments.js`
- Modify: `backend/test/departments.test.js`

**Interfaces:**
- Consumes: `monitorServidor` module from Task 5 (`backend/agents/monitorServidor.js`), role path from Task 6, `config.hostinger`/`config.servidorUrls`/`config.whatsapp.*` from Task 4.
- Produces: a `desarrollo` department with agents `['revisor-prs', 'monitor-servidor']`; `monitor-servidor` deps include `hostinger: null` and `whatsapp: null`, filled in by Task 9.

- [ ] **Step 1: Write the failing test**

In `backend/test/departments.test.js`, append this test after the existing `'desarrollo tiene al Revisor de PRs...'` test:

```js
test('desarrollo tiene al Monitor de Servidor con ciclo de 30 min, silencioso y deps por conectar', () => {
  const dev = build().find((d) => d.id === 'desarrollo');
  const monitor = dev.agents[1];
  assert.equal(monitor.id, 'monitor-servidor');
  assert.equal(monitor.module, require('../agents/monitorServidor'));
  assert.equal(monitor.cicloHoras, 0.5);
  assert.equal(monitor.cicloSilencioso, true);
  assert.equal(monitor.deps.hostinger, null);
  assert.equal(monitor.deps.whatsapp, null);
  assert.deepEqual(monitor.deps.urls, []);
  assert.equal(monitor.deps.estadoPath, path.join('/fake/root', 'backend', 'state', 'servidor-estado.json'));
  assert.equal(monitor.deps.rolePath, path.join('/fake/root', 'departamentos', 'desarrollo', 'agentes', 'monitor-servidor.md'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/departments.test.js`
Expected: FAIL — `dev.agents[1]` is `undefined` (only `revisor-prs` exists yet).

- [ ] **Step 3: Write minimal implementation**

In `backend/departments.js`, add the require near the other agent requires (top of file):

```js
const monitorServidor = require('./agents/monitorServidor');
```

In the `desarrollo` department's `agents` array, after the `revisor-prs` entry, add:

```js
        {
          id: 'monitor-servidor',
          label: 'Monitor de Servidor',
          cicloHoras: 0.5, // cada 30 min: revisa HTTP y el VPS de Hostinger (editable en la app)
          cicloSilencioso: true,
          module: monitorServidor,
          deps: {
            contextPath: CONTEXT_PATH,
            rolePath: path.join(DESARROLLO_DIR, 'agentes', 'monitor-servidor.md'),
            estadoPath: path.join(rootDir, 'backend', 'state', 'servidor-estado.json'),
            urls: config.servidorUrls || [],
            whatsappPermitidos: config.whatsapp?.permitidos,
            plantillaAlerta: config.whatsapp?.plantillaAlerta,
            plantillaIdioma: config.whatsapp?.plantillaIdioma,
            // server.js conecta aquí el cliente de Hostinger y el canal de WhatsApp.
            hostinger: null,
            whatsapp: null,
            ...shared,
          },
        },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/departments.test.js`
Expected: PASS (all tests in the file)

- [ ] **Step 5: Commit**

```bash
git add backend/departments.js backend/test/departments.test.js
git commit -m "feat: register Monitor de Servidor in the desarrollo department"
```

---

## Task 9: Wire `hostingerClient`, `whatsapp`, and the route into `server.js`

**Files:**
- Modify: `backend/server.js`

**Interfaces:**
- Consumes: `createHostingerClient` (Task 3), `createServidorEstadoRouter` (Task 7), `config.hostinger` (Task 4), the `monitor-servidor` agent entry (Task 8).
- Produces: `agent.deps.hostinger` and `agent.deps.whatsapp` populated for `monitor-servidor` at runtime; `GET /api/servidor-estado` mounted.

This task has no automated test (`server.js` is the composition root and isn't unit-tested elsewhere in this repo — see `revisorPRsAgent`/`createRevisionesPRRouter` wiring, which follows the same unwritten convention). Verification is a syntax check plus the full suite in Task 11.

- [ ] **Step 1: Add the new requires**

Near the existing `const { createGithubPlugin } = require('./lib/githubPlugin');` and `const { createRevisionesPRRouter } = require('./routes/revisionesPR');` lines, add:

```js
const { createHostingerClient } = require('./lib/hostingerClient');
const { createServidorEstadoRouter } = require('./routes/servidorEstado');
```

- [ ] **Step 2: Create the Hostinger client and wire it into agent deps**

Immediately before the existing loop that wires `github` (the one starting `for (const agent of allAgents) { if ('notificarAtrasados' in agent.deps) ...`), add:

```js
// Cliente directo (sin IA) a la API de Hostinger VPS, para el Monitor de Servidor.
const hostingerClient = createHostingerClient({ apiToken: config.hostinger.apiToken, vpsId: config.hostinger.vpsId });
```

Inside that same loop body (next to the existing `if ('github' in agent.deps) { ... }` block), add:

```js
  if ('hostinger' in agent.deps) agent.deps.hostinger = hostingerClient;
```

- [ ] **Step 3: Wire the WhatsApp client into agent deps**

Right after the line `const whatsapp = createWhatsapp({ config: config.whatsapp });`, add a new loop (the WhatsApp client doesn't exist yet when the earlier loop runs, so it needs its own pass):

```js
for (const agent of allAgents) {
  if ('whatsapp' in agent.deps) agent.deps.whatsapp = whatsapp;
}
```

- [ ] **Step 4: Register the status route**

Near the line `const revisorPRsAgent = allAgents.find((a) => a.id === 'revisor-prs');`, add:

```js
const monitorServidorAgent = allAgents.find((a) => a.id === 'monitor-servidor');
```

Near the existing block:

```js
if (revisorPRsAgent) {
  app.use('/api/revisiones-pr', createRevisionesPRRouter({ filePath: revisorPRsAgent.deps.revisionesPath }));
}
```

add right after it:

```js
if (monitorServidorAgent) {
  app.use('/api/servidor-estado', createServidorEstadoRouter({ filePath: monitorServidorAgent.deps.estadoPath }));
}
```

- [ ] **Step 5: Syntax-check the file**

Run (from `backend/`): `node -c server.js`
Expected: no output (exit code 0)

- [ ] **Step 6: Commit**

```bash
git add backend/server.js
git commit -m "feat: wire Hostinger client, WhatsApp channel and status route for Monitor de Servidor"
```

---

## Task 10: `.env.example` documentation

**Files:**
- Modify: `backend/.env.example`

**Interfaces:**
- None (documentation only — no code consumes this file).

- [ ] **Step 1: Add the new variables**

In `backend/.env.example`, after the existing WhatsApp block (near `WHATSAPP_PLANTILLA_AVISO=`), add:

```
# Monitor de Servidor: VPS de Hostinger a vigilar (token de la API, generado en hPanel) y las URLs
# que se revisan por HTTP (separadas por coma).
HOSTINGER_API_TOKEN=
HOSTINGER_VPS_ID=
SERVIDOR_URLS=
# Plantilla de WhatsApp aprobada en Meta Business Manager para las alertas del Monitor de Servidor,
# con un parámetro de texto para el detalle. Si queda vacía, el agente sigue revisando pero no avisa.
WHATSAPP_PLANTILLA_ALERTA=
```

- [ ] **Step 2: Commit**

```bash
git add backend/.env.example
git commit -m "docs: document Hostinger and server-alert env vars"
```

---

## Task 11: Full verification + live-API check instructions

**Files:**
- None created or modified (verification only). If the live-API check in Step 3 finds mismatched field names, it modifies `backend/lib/hostingerClient.js` and `backend/test/hostingerClient.test.js` from Task 3.

- [ ] **Step 1: Run the full backend test suite**

Run (from `backend/`): `npm test`
Expected: all tests pass, including every file touched in Tasks 1-9 (`chequeoHttp`, `servidorEstado`, `hostingerClient`, `config`, `monitorServidor`, `departments`, `servidorEstadoRoute`, plus every pre-existing test file unaffected by this work).

- [ ] **Step 2: Syntax-check the full backend**

Run (from `backend/`): `node -c server.js && node -c departments.js && node -c config.js`
Expected: no output (exit code 0) for all three.

- [ ] **Step 3: Verify the Hostinger field-name guesses against the real API (manual, once credentials exist)**

This step requires a real Hostinger API token and VPS id — it cannot run in CI. Once the founder has filled in `HOSTINGER_API_TOKEN` and `HOSTINGER_VPS_ID` in `backend/.env`:

```bash
curl -s -H "Authorization: Bearer $HOSTINGER_API_TOKEN" \
  "https://developers.hostinger.com/api/vps/v1/virtual-machines/$HOSTINGER_VPS_ID"
curl -s -H "Authorization: Bearer $HOSTINGER_API_TOKEN" \
  "https://developers.hostinger.com/api/vps/v1/virtual-machines/$HOSTINGER_VPS_ID/metrics"
```

Compare the real JSON keys against `mapEstadoVm` and `mapMetricas` in `backend/lib/hostingerClient.js`:

- `mapEstadoVm` currently reads `data.state` (fallback `data.status`) for the running/stopped value, and `data.hostname` (fallback `data.name`).
- `mapMetricas` currently reads `data.cpu_usage`, `data.memory_usage`, `data.disk_usage` (or, if the response is a time series under `data.data`, the same three fields on the last array entry).

If the real response uses different field names or nesting (e.g. `status` instead of `state`, or metrics nested under a `usage` object), edit those two functions to match, then update the fixture responses in `backend/test/hostingerClient.test.js` (the `json: async () => ({...})` fixtures) to the real shape, and rerun `node --test test/hostingerClient.test.js` to confirm they still pass with the corrected mapping.

- [ ] **Step 4: Manual end-to-end sanity check (requires real credentials)**

With `HOSTINGER_API_TOKEN`, `HOSTINGER_VPS_ID`, `SERVIDOR_URLS`, `WHATSAPP_PLANTILLA_ALERTA` (and the existing `WHATSAPP_*` vars) filled in `backend/.env`, start the server (`npm start` from `backend/`), open the office UI, find Monitor de Servidor in the Desarrollo room, use "Forzar ciclo" on its panel, and confirm:
- `GET /api/servidor-estado` returns the new check results.
- The agent's panel shows `listo_para_revision` with a clear `ultimaAccion` if a check failed, or stays `idle` if everything is fine.
- If a check failed and `WHATSAPP_PLANTILLA_ALERTA` points to a real approved template, the configured WhatsApp numbers receive the alert.

No code changes are expected from this step unless Step 3 already changed something — it's confirmation that the wiring from Task 9 works end-to-end.

# Buscador de Prospectos — datos reales + correo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hacer que el Buscador de Prospectos encuentre negocios reales en Durango (con teléfono real de Google) en vez de inventarlos, y que mande por correo a delsyfelixortiz@gmail.com la lista de prospectos nuevos (negocio, teléfono, necesidad).

**Architecture:** Flujo híbrido (patrón `lib/atrasados.js`): el código (sin IA) busca negocios reales vía Google Places API, descarta los ya conocidos y los que no tienen teléfono; la IA solo elige los mejores 3-5 candidatos y redacta la "necesidad" basada en señales reales (nunca toca el teléfono); el código arma el prospecto final tomando el teléfono de los datos de Google y manda un correo con la lista.

**Tech Stack:** Node.js ≥18 (fetch nativo), `node:test` + `node:assert/strict`, Google Places API (New) vía REST, `nodemailer` (ya integrado en `lib/correo.js`).

## Global Constraints

- Solo Durango, México como zona de búsqueda.
- Máximo 2 búsquedas de texto (Text Search) y 8 Place Details por ciclo.
- Negocios sin teléfono público en Google se descartan (no se guardan, no se cuentan).
- Dedupe por `placeId` de Google, no por nombre.
- El teléfono final del prospecto SIEMPRE viene de los datos reales de Google, nunca de lo que escriba la IA.
- Un solo correo por ciclo (no uno por prospecto), a `delsyfelixortiz@gmail.com`, solo si hay ≥1 prospecto nuevo.
- Si el correo falla o la herramienta "Correo" está desactivada, el ciclo igual se considera exitoso (los prospectos ya se guardaron).
- `chat()` (preguntas libres) no cambia.
- Node ≥18 (`"engines": { "node": ">=18" }` en `backend/package.json`) — hay `fetch` global, no agregar dependencias nuevas.

---

### Task 1: Cliente de Google Places (sin IA)

**Files:**
- Create: `backend/lib/googlePlaces.js`
- Test: `backend/test/googlePlaces.test.js`

**Interfaces:**
- Produces: `createGooglePlaces({ apiKey, fetchImpl = (...a) => fetch(...a) })` → `{ estado, buscarNegocios, detalleNegocio }`.
  - `estado()` → `{ ok: true }` o `{ ok: false, motivo: string }`.
  - `buscarNegocios({ query: string })` → `Promise<Array<{ placeId, nombre, direccion }>>`.
  - `detalleNegocio({ placeId: string })` → `Promise<{ placeId, telefono: string|null, sitioWeb: string|null, calificacion: number|null, totalResenas: number|null, resenas: string[] }>`.

- [ ] **Step 1: Escribe las pruebas (fallarán porque el módulo no existe)**

Crea `backend/test/googlePlaces.test.js`:

```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGooglePlaces } = require('../lib/googlePlaces');

test('estado explica qué falta', () => {
  assert.deepEqual(createGooglePlaces({ apiKey: 'k' }).estado(), { ok: true });
  assert.match(createGooglePlaces({ apiKey: '' }).estado().motivo, /GOOGLE_PLACES_API_KEY/);
});

test('buscarNegocios manda el textQuery correcto y mapea los resultados', async () => {
  const llamadas = [];
  const fetchImpl = async (url, opts) => {
    llamadas.push({ url, method: opts.method, headers: opts.headers, body: JSON.parse(opts.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        places: [
          { id: 'ChIJ1', displayName: { text: 'Consultorio Dental Sonrisas' }, formattedAddress: 'Calle 1, Durango' },
        ],
      }),
    };
  };
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  const resultado = await client.buscarNegocios({ query: 'consultorio dental en Durango, México' });

  assert.deepEqual(resultado, [{ placeId: 'ChIJ1', nombre: 'Consultorio Dental Sonrisas', direccion: 'Calle 1, Durango' }]);
  assert.equal(llamadas[0].url, 'https://places.googleapis.com/v1/places:searchText');
  assert.equal(llamadas[0].method, 'POST');
  assert.equal(llamadas[0].headers['X-Goog-Api-Key'], 'k');
  assert.equal(llamadas[0].headers['X-Goog-FieldMask'], 'places.id,places.displayName,places.formattedAddress');
  assert.deepEqual(llamadas[0].body, { textQuery: 'consultorio dental en Durango, México' });
});

test('buscarNegocios devuelve arreglo vacío cuando Google no regresa "places"', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({}) });
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  assert.deepEqual(await client.buscarNegocios({ query: 'x' }), []);
});

test('detalleNegocio mapea teléfono, sitio web, calificación y hasta 3 reseñas', async () => {
  const llamadas = [];
  const fetchImpl = async (url, opts) => {
    llamadas.push({ url, headers: opts.headers });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        internationalPhoneNumber: '+52 618 123 4567',
        websiteUri: 'https://sonrisas.example.com',
        rating: 4.2,
        userRatingCount: 18,
        reviews: [
          { text: { text: 'Muy buena atención' } },
          { text: { text: 'Se tardan en contestar el teléfono' } },
          { text: { text: 'Excelente servicio' } },
          { text: { text: 'Una reseña de más que no debe aparecer' } },
        ],
      }),
    };
  };
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  const detalle = await client.detalleNegocio({ placeId: 'ChIJ1' });

  assert.deepEqual(detalle, {
    placeId: 'ChIJ1',
    telefono: '+52 618 123 4567',
    sitioWeb: 'https://sonrisas.example.com',
    calificacion: 4.2,
    totalResenas: 18,
    resenas: ['Muy buena atención', 'Se tardan en contestar el teléfono', 'Excelente servicio'],
  });
  assert.equal(llamadas[0].url, 'https://places.googleapis.com/v1/places/ChIJ1');
  assert.equal(llamadas[0].headers['X-Goog-FieldMask'], 'internationalPhoneNumber,websiteUri,rating,userRatingCount,reviews');
});

test('detalleNegocio pone telefono null cuando Google no lo tiene', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ rating: 3.5 }) });
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  const detalle = await client.detalleNegocio({ placeId: 'ChIJ2' });
  assert.equal(detalle.telefono, null);
  assert.equal(detalle.sitioWeb, null);
  assert.equal(detalle.totalResenas, null);
  assert.deepEqual(detalle.resenas, []);
});

test('lanza con prefijo Google Places si falta la API key, sin llamar a fetch', async () => {
  let llamado = false;
  const fetchImpl = async () => { llamado = true; return { ok: true, status: 200, json: async () => ({}) }; };
  await assert.rejects(createGooglePlaces({ apiKey: '', fetchImpl }).buscarNegocios({ query: 'x' }), /GOOGLE_PLACES_API_KEY/);
  assert.equal(llamado, false);
});

test('lanza con prefijo Google Places si la API responde error', async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'API key not valid' } }) });
  await assert.rejects(
    createGooglePlaces({ apiKey: 'k', fetchImpl }).buscarNegocios({ query: 'x' }),
    /Google Places: respondió 403 \(API key not valid\)/
  );
});

test('lanza con prefijo Google Places si no hay conexión', async () => {
  const fetchImpl = async () => { throw new Error('ECONNRESET'); };
  await assert.rejects(createGooglePlaces({ apiKey: 'k', fetchImpl }).detalleNegocio({ placeId: 'ChIJ1' }), /Google Places: no se pudo conectar \(ECONNRESET\)/);
});
```

- [ ] **Step 2: Corre las pruebas y confirma que fallan**

Run: `cd backend && node --test test/googlePlaces.test.js`
Expected: FAIL — `Cannot find module '../lib/googlePlaces'`.

- [ ] **Step 3: Implementa `backend/lib/googlePlaces.js`**

```javascript
const BASE = 'https://places.googleapis.com/v1';
const TEXT_SEARCH_FIELD_MASK = 'places.id,places.displayName,places.formattedAddress';
const DETAILS_FIELD_MASK = 'internationalPhoneNumber,websiteUri,rating,userRatingCount,reviews';
const MAX_RESENAS = 3;

function createGooglePlaces({ apiKey, fetchImpl = (...a) => fetch(...a) }) {
  function estado() {
    return apiKey ? { ok: true } : { ok: false, motivo: 'Falta configurar GOOGLE_PLACES_API_KEY en backend/.env' };
  }

  async function llamar(ruta, { method = 'GET', fieldMask, body } = {}) {
    const check = estado();
    if (!check.ok) throw new Error(check.motivo);
    let res;
    try {
      res = await fetchImpl(`${BASE}${ruta}`, {
        method,
        headers: {
          'X-Goog-Api-Key': apiKey,
          'Content-Type': 'application/json',
          'X-Goog-FieldMask': fieldMask,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new Error(`Google Places: no se pudo conectar (${err.message})`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Google Places: respondió ${res.status}${data?.error?.message ? ` (${data.error.message})` : ''}`);
    return data;
  }

  async function buscarNegocios({ query }) {
    const data = await llamar('/places:searchText', {
      method: 'POST',
      fieldMask: TEXT_SEARCH_FIELD_MASK,
      body: { textQuery: query },
    });
    return (data.places || []).map((p) => ({
      placeId: p.id,
      nombre: p.displayName?.text || '',
      direccion: p.formattedAddress || '',
    }));
  }

  async function detalleNegocio({ placeId }) {
    const data = await llamar(`/places/${encodeURIComponent(placeId)}`, { fieldMask: DETAILS_FIELD_MASK });
    return {
      placeId,
      telefono: data.internationalPhoneNumber || null,
      sitioWeb: data.websiteUri || null,
      calificacion: typeof data.rating === 'number' ? data.rating : null,
      totalResenas: typeof data.userRatingCount === 'number' ? data.userRatingCount : null,
      resenas: (data.reviews || [])
        .slice(0, MAX_RESENAS)
        .map((r) => r.text?.text || '')
        .filter(Boolean),
    };
  }

  return { estado, buscarNegocios, detalleNegocio };
}

module.exports = { createGooglePlaces };
```

- [ ] **Step 4: Corre las pruebas y confirma que pasan**

Run: `cd backend && node --test test/googlePlaces.test.js`
Expected: PASS (8 pruebas).

- [ ] **Step 5: Commit**

```bash
git add backend/lib/googlePlaces.js backend/test/googlePlaces.test.js
git commit -m "feat: add Google Places client for real business lookup"
```

---

### Task 2: Configuración (`GOOGLE_PLACES_API_KEY`)

**Files:**
- Modify: `backend/config.js`
- Modify: `backend/test/config.test.js`
- Modify: `backend/.env.example`

**Interfaces:**
- Produces: `config.googlePlaces.apiKey` (string, `''` por defecto).

- [ ] **Step 1: Agrega la prueba de configuración**

En `backend/test/config.test.js`, agrega al final del archivo (antes de que termine, respetando el estilo existente):

```javascript
test('loadConfig lee GOOGLE_PLACES_API_KEY (vacío por defecto)', () => {
  assert.equal(loadConfig({}).googlePlaces.apiKey, '');
  assert.equal(loadConfig({ GOOGLE_PLACES_API_KEY: 'gp-123' }).googlePlaces.apiKey, 'gp-123');
});
```

- [ ] **Step 2: Corre las pruebas y confirma que falla**

Run: `cd backend && node --test test/config.test.js`
Expected: FAIL — `Cannot read properties of undefined (reading 'apiKey')`.

- [ ] **Step 3: Agrega el campo a `backend/config.js`**

En `backend/config.js`, dentro del objeto que devuelve `loadConfig`, agrega (después del bloque `smtp: { ... }`, antes del cierre `};`):

```javascript
    // Buscador de Prospectos: API key de Google Cloud con Places API (New) habilitada.
    googlePlaces: {
      apiKey: env.GOOGLE_PLACES_API_KEY || '',
    },
```

- [ ] **Step 4: Corre las pruebas y confirma que pasan**

Run: `cd backend && node --test test/config.test.js`
Expected: PASS.

- [ ] **Step 5: Documenta la variable en `backend/.env.example`**

Agrega, después del bloque de `SMTP_*` y antes del bloque de `GITHUB_TOKEN`:

```
# Buscador de Prospectos: API key de Google Cloud con "Places API (New)" habilitada y
# facturación activa (console.cloud.google.com → APIs & Services → Credentials).
GOOGLE_PLACES_API_KEY=
```

- [ ] **Step 6: Commit**

```bash
git add backend/config.js backend/test/config.test.js backend/.env.example
git commit -m "feat: add GOOGLE_PLACES_API_KEY config"
```

---

### Task 3: Rotación de giros a buscar

**Files:**
- Modify: `backend/agents/buscadorProspectos.js`
- Modify: `backend/test/buscadorProspectos.test.js`

**Interfaces:**
- Produces (exportados desde `buscadorProspectos.js`): `AGENT_ID = 'buscador-prospectos'`, `CIUDAD = 'Durango, México'`, `GIROS` (array de 11 strings), `MAX_GIROS_POR_CICLO = 2`, `MAX_DETALLES_POR_CICLO = 8`, `elegirGiros(n = MAX_GIROS_POR_CICLO, random = Math.random)`.
- Consumes: ninguna de tareas anteriores.

- [ ] **Step 1: Escribe la prueba de `elegirGiros` (fallará)**

Agrega al inicio de `backend/test/buscadorProspectos.test.js` (después de los `require`s existentes):

```javascript
const { elegirGiros, GIROS, MAX_GIROS_POR_CICLO } = require('../agents/buscadorProspectos');

test('elegirGiros devuelve n giros distintos tomados de GIROS', () => {
  const random = () => 0; // siempre toma el primer elemento restante
  const elegidos = elegirGiros(MAX_GIROS_POR_CICLO, random);
  assert.equal(elegidos.length, MAX_GIROS_POR_CICLO);
  assert.deepEqual(elegidos, [GIROS[0], GIROS[1]]);
  elegidos.forEach((g) => assert.ok(GIROS.includes(g)));
  assert.equal(new Set(elegidos).size, elegidos.length);
});

test('elegirGiros no pide más giros de los que existen', () => {
  const elegidos = elegirGiros(GIROS.length + 5, () => 0);
  assert.equal(elegidos.length, GIROS.length);
});
```

- [ ] **Step 2: Corre las pruebas y confirma que fallan**

Run: `cd backend && node --test test/buscadorProspectos.test.js`
Expected: FAIL — `elegirGiros is not a function` (o `undefined`).

- [ ] **Step 3: Agrega las constantes y `elegirGiros` a `backend/agents/buscadorProspectos.js`**

Al inicio del archivo, después de los `require`s existentes (`fs`, `prospectosStore`, `parseJsonArrayResponse`), agrega:

```javascript
const AGENT_ID = 'buscador-prospectos';
const CIUDAD = 'Durango, México';
const GIROS = [
  'consultorio médico',
  'consultorio dental',
  'gimnasio',
  'restaurante',
  'salón de belleza',
  'inmobiliaria',
  'despacho legal',
  'taller mecánico',
  'veterinaria',
  'tienda de ropa',
  'organizador de eventos',
];
const MAX_GIROS_POR_CICLO = 2;
const MAX_DETALLES_POR_CICLO = 8;

/** Toma n giros al azar sin repetir, usando `random` (inyectable para pruebas). */
function elegirGiros(n = MAX_GIROS_POR_CICLO, random = Math.random) {
  const restantes = [...GIROS];
  const elegidos = [];
  while (elegidos.length < n && restantes.length) {
    const i = Math.floor(random() * restantes.length);
    elegidos.push(restantes.splice(i, 1)[0]);
  }
  return elegidos;
}
```

Y al final del archivo, agrega estos nombres al `module.exports` existente (no los quites, agrégalos):

```javascript
module.exports = { runCycle, chat, describeSuccess, AGENT_ID, CIUDAD, GIROS, MAX_GIROS_POR_CICLO, MAX_DETALLES_POR_CICLO, elegirGiros };
```

- [ ] **Step 4: Corre las pruebas y confirma que pasan**

Run: `cd backend && node --test test/buscadorProspectos.test.js`
Expected: PASS en las pruebas nuevas (las pruebas viejas de `runCycle` siguen pasando porque `runCycle` no cambió todavía).

- [ ] **Step 5: Commit**

```bash
git add backend/agents/buscadorProspectos.js backend/test/buscadorProspectos.test.js
git commit -m "feat: add giro rotation helper to Buscador de Prospectos"
```

---

### Task 4: `runCycle` busca negocios reales y guarda el nuevo esquema

**Files:**
- Modify: `backend/agents/buscadorProspectos.js`
- Modify: `backend/test/buscadorProspectos.test.js`

**Interfaces:**
- Consumes: `elegirGiros`, `GIROS`, `CIUDAD`, `MAX_DETALLES_POR_CICLO` (Task 3); `createGooglePlaces` shape `{ buscarNegocios({query}), detalleNegocio({placeId}) }` (Task 1, inyectado como dep `googlePlaces`); `parseJsonArrayResponse` (ya existente); `readProspectos`/`writeProspectos` (ya existentes).
- Produces: `runCycle({ contextPath, rolePath, prospectosPath, apiKey, model, createChatCompletion, googlePlaces, random })` → `Promise<{ addedProspectos: Array<{ id, negocio, giro, necesidad, telefono, sitioWeb, placeId, estatus: 'nuevo', creadoEn }> }>`. (El correo se agrega en la Task 5; esta tarea NO lo manda todavía.)

Este `runCycle` reemplaza por completo al anterior (el de "inventa 3-5 prospectos"). Las pruebas viejas que dependían de ese comportamiento (dedupe por nombre, formato `{negocio, giro, razon}`) se **reemplazan** por las nuevas de abajo.

- [ ] **Step 1: Reemplaza las pruebas viejas de `runCycle` por las nuevas (fallarán)**

En `backend/test/buscadorProspectos.test.js`, **borra** los tres tests existentes:
- `'runCycle appends new prospectos with estatus nuevo and does not duplicate existing negocios'`
- `'runCycle strips markdown code fences before parsing the model response'`
- `'runCycle throws a clear error when the model response is not a JSON array'`

y reemplázalos por:

```javascript
function fakeGooglePlaces({ busquedas = {}, detalles = {} } = {}) {
  return {
    buscarNegocios: async ({ query }) => busquedas[query] || [],
    detalleNegocio: async ({ placeId }) => detalles[placeId] || { placeId, telefono: null, sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] },
  };
}

test('runCycle busca con los giros elegidos, descarta ya conocidos y sin teléfono, y guarda con el nuevo esquema', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile(
    'prospectos',
    JSON.stringify([{ id: 'prospecto-1', negocio: 'Ya conocido', giro: 'Salud', necesidad: 'x', telefono: '+52 1', placeId: 'ChIJ-conocido', estatus: 'nuevo', creadoEn: '2026-01-01T00:00:00.000Z' }])
  );

  const googlePlaces = fakeGooglePlaces({
    busquedas: {
      'consultorio médico en Durango, México': [
        { placeId: 'ChIJ-conocido', nombre: 'Ya conocido', direccion: 'x' }, // debe descartarse: ya existe
        { placeId: 'ChIJ-sin-telefono', nombre: 'Sin Teléfono SA', direccion: 'x' }, // debe descartarse: sin teléfono
        { placeId: 'ChIJ-nuevo-1', nombre: 'Consultorio Dental Sonrisas', direccion: 'x' },
      ],
      'consultorio dental en Durango, México': [
        { placeId: 'ChIJ-nuevo-2', nombre: 'Gimnasio Fuerza Total', direccion: 'x' },
      ],
    },
    detalles: {
      'ChIJ-sin-telefono': { placeId: 'ChIJ-sin-telefono', telefono: null, sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] },
      'ChIJ-nuevo-1': { placeId: 'ChIJ-nuevo-1', telefono: '+52 618 100 0001', sitioWeb: null, calificacion: 3.1, totalResenas: 5, resenas: ['Se tardan mucho'] },
      'ChIJ-nuevo-2': { placeId: 'ChIJ-nuevo-2', telefono: '+52 618 100 0002', sitioWeb: 'https://gym.example.com', calificacion: 4.5, totalResenas: 40, resenas: [] },
    },
  });

  const fakeCreateChatCompletion = async ({ messages }) => {
    assert.match(messages[1].content, /ChIJ-nuevo-1/);
    assert.match(messages[1].content, /ChIJ-nuevo-2/);
    assert.doesNotMatch(messages[1].content, /ChIJ-conocido/);
    assert.doesNotMatch(messages[1].content, /ChIJ-sin-telefono/);
    return JSON.stringify([
      { placeId: 'ChIJ-nuevo-1', negocio: 'Consultorio Dental Sonrisas', giro: 'Consultorio dental', necesidad: 'Sin sitio web y reseñas de tardanza; le serviría un agendador automático' },
    ]);
  };

  const result = await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: fakeCreateChatCompletion,
    googlePlaces,
    random: () => 0, // elige GIROS[0] y GIROS[1]: 'consultorio médico', 'consultorio dental'
  });

  assert.equal(result.addedProspectos.length, 1);
  const p = result.addedProspectos[0];
  assert.equal(p.negocio, 'Consultorio Dental Sonrisas');
  assert.equal(p.giro, 'Consultorio dental');
  assert.equal(p.telefono, '+52 618 100 0001'); // viene de Google, no de la IA
  assert.equal(p.sitioWeb, null);
  assert.equal(p.placeId, 'ChIJ-nuevo-1');
  assert.equal(p.estatus, 'nuevo');
  assert.match(p.necesidad, /agendador automático/);

  const onDisk = JSON.parse(fs.readFileSync(prospectosPath, 'utf-8'));
  assert.equal(onDisk.length, 2);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no llama a la IA ni guarda nada si no hay candidatos nuevos con teléfono', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const googlePlaces = fakeGooglePlaces({ busquedas: {} }); // Google no regresa nada para ningún giro
  let llamadoIA = false;

  const result = await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => { llamadoIA = true; return '[]'; },
    googlePlaces,
    random: () => 0,
  });

  assert.deepEqual(result.addedProspectos, []);
  assert.equal(llamadoIA, false);
  assert.equal(JSON.parse(fs.readFileSync(prospectosPath, 'utf-8')).length, 0);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle ignora un placeId que la IA haya inventado (no está entre los candidatos reales)', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-real', nombre: 'Real SA', direccion: 'x' }] },
    detalles: { 'ChIJ-real': { placeId: 'ChIJ-real', telefono: '+52 618 2', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] } },
  });

  const result = await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-inventado', negocio: 'No Existe', giro: 'x', necesidad: 'x' }]),
    googlePlaces,
    random: () => 0,
  });

  assert.deepEqual(result.addedProspectos, []);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle respeta el tope de MAX_DETALLES_POR_CICLO llamadas a detalleNegocio', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const muchos = Array.from({ length: 20 }, (_, i) => ({ placeId: `ChIJ-${i}`, nombre: `Negocio ${i}`, direccion: 'x' }));
  let llamadasDetalle = 0;
  const googlePlaces = {
    buscarNegocios: async () => muchos,
    detalleNegocio: async ({ placeId }) => {
      llamadasDetalle += 1;
      return { placeId, telefono: '+52 618 0', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] };
    },
  };

  await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => '[]',
    googlePlaces,
    random: () => 0,
  });

  assert.equal(llamadasDetalle, MAX_DETALLES_POR_CICLO);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});
```

Agrega también este import al inicio del archivo de pruebas (junto a los demás `require`s), ya que ahora se usa en varias pruebas:

```javascript
const { runCycle, chat, describeSuccess, elegirGiros, GIROS, MAX_GIROS_POR_CICLO, MAX_DETALLES_POR_CICLO } = require('../agents/buscadorProspectos');
```

(Esto reemplaza el `require` que ya agregaste en la Task 3 — queda uno solo con todos los nombres.)

- [ ] **Step 2: Corre las pruebas y confirma que fallan**

Run: `cd backend && node --test test/buscadorProspectos.test.js`
Expected: FAIL (el `runCycle` viejo no acepta `googlePlaces` ni genera este esquema).

- [ ] **Step 3: Reescribe `runCycle` en `backend/agents/buscadorProspectos.js`**

Reemplaza la función `runCycle` completa (la que empieza con `async function runCycle({ contextPath, rolePath, prospectosPath, apiKey, model, createChatCompletion }) {`) por:

```javascript
async function runCycle({ contextPath, rolePath, prospectosPath, apiKey, model, createChatCompletion, googlePlaces, random = Math.random }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');
  const existingProspectos = readProspectos(prospectosPath);
  const placeIdsConocidos = new Set(existingProspectos.map((p) => p.placeId).filter(Boolean));

  const giros = elegirGiros(MAX_GIROS_POR_CICLO, random);
  const candidatosPorId = new Map();
  for (const giro of giros) {
    const resultados = await googlePlaces.buscarNegocios({ query: `${giro} en ${CIUDAD}` });
    for (const r of resultados) {
      if (!placeIdsConocidos.has(r.placeId) && !candidatosPorId.has(r.placeId)) {
        candidatosPorId.set(r.placeId, { ...r, giro });
      }
    }
  }

  const candidatos = [...candidatosPorId.values()].slice(0, MAX_DETALLES_POR_CICLO);
  const detallados = [];
  for (const candidato of candidatos) {
    const detalle = await googlePlaces.detalleNegocio({ placeId: candidato.placeId });
    if (!detalle.telefono) continue;
    detallados.push({ ...candidato, ...detalle });
  }

  if (!detallados.length) {
    return { addedProspectos: [] };
  }

  const userPrompt =
    `Contexto de negocio:\n${context}\n\n` +
    'Candidatos reales encontrados en Durango (no inventes nada fuera de estos datos):\n' +
    JSON.stringify(
      detallados.map((d) => ({
        placeId: d.placeId,
        negocio: d.nombre,
        giro: d.giro,
        tieneSitioWeb: Boolean(d.sitioWeb),
        calificacion: d.calificacion,
        totalResenas: d.totalResenas,
        resenas: d.resenas,
      })),
      null,
      2
    ) +
    '\n\nElige los mejores 3 a 5 candidatos para Intelekia y redacta su necesidad.';

  const raw = await createChatCompletion({
    apiKey,
    model,
    messages: [
      { role: 'system', content: role },
      { role: 'user', content: userPrompt },
    ],
  });

  const elegidos = parseJsonArrayResponse(raw, {
    emptyArrayErrorMessage: 'La respuesta del modelo no es un arreglo de prospectos',
  });

  const detalladosPorId = new Map(detallados.map((d) => [d.placeId, d]));
  const addedProspectos = [];
  elegidos.forEach((e) => {
    const real = detalladosPorId.get(e.placeId);
    if (!real) return;
    addedProspectos.push({
      id: `prospecto-${Date.now()}-${addedProspectos.length}`,
      negocio: e.negocio || real.nombre,
      giro: e.giro || real.giro,
      necesidad: e.necesidad,
      telefono: real.telefono,
      sitioWeb: real.sitioWeb,
      placeId: real.placeId,
      estatus: 'nuevo',
      creadoEn: new Date().toISOString(),
    });
  });

  writeProspectos(prospectosPath, [...existingProspectos, ...addedProspectos]);

  return { addedProspectos };
}
```

- [ ] **Step 4: Corre las pruebas y confirma que pasan**

Run: `cd backend && node --test test/buscadorProspectos.test.js`
Expected: PASS en todas (incluidas las de `elegirGiros`, `chat` y `describeSuccess`, que no cambiaron).

- [ ] **Step 5: Commit**

```bash
git add backend/agents/buscadorProspectos.js backend/test/buscadorProspectos.test.js
git commit -m "feat: Buscador de Prospectos searches real businesses via Google Places"
```

---

### Task 5: `runCycle` manda el correo con los prospectos nuevos

**Files:**
- Modify: `backend/agents/buscadorProspectos.js`
- Modify: `backend/test/buscadorProspectos.test.js`

**Interfaces:**
- Consumes: `AGENT_ID` (Task 3); el `runCycle` de la Task 4.
- Produces: `runCycle` acepta además `mailer` (`{ isConfigured(), enviar({agentId, para, asunto, cuerpo}) }`) y `profiles` (`{ hasTool(agentId, herramienta) }`) como deps opcionales. El destinatario `delsyfelixortiz@gmail.com` queda fijo como constante `EMAIL_DESTINO` exportada.

- [ ] **Step 1: Agrega las pruebas de correo (fallarán)**

Agrega al final de `backend/test/buscadorProspectos.test.js`:

```javascript
function fakeMailerYProfiles({ configurado = true, herramientaActiva = true, enviar } = {}) {
  const enviosHechos = [];
  const mailer = {
    isConfigured: () => configurado,
    enviar: async (datos) => {
      enviosHechos.push(datos);
      if (enviar) return enviar(datos);
      return { estado: 'enviado' };
    },
  };
  const profiles = { hasTool: () => herramientaActiva };
  return { mailer, profiles, enviosHechos };
}

test('runCycle manda un correo con negocio, teléfono y necesidad cuando hay prospectos nuevos', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-1', nombre: 'Clínica Uno', direccion: 'x' }] },
    detalles: { 'ChIJ-1': { placeId: 'ChIJ-1', telefono: '+52 618 300 0001', sitioWeb: null, calificacion: 3, totalResenas: 2, resenas: [] } },
  });
  const { mailer, profiles, enviosHechos } = fakeMailerYProfiles();

  await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-1', negocio: 'Clínica Uno', giro: 'consultorio médico', necesidad: 'Sin sitio web' }]),
    googlePlaces,
    mailer,
    profiles,
    random: () => 0,
  });

  assert.equal(enviosHechos.length, 1);
  assert.equal(enviosHechos[0].agentId, AGENT_ID);
  assert.deepEqual(enviosHechos[0].para, [EMAIL_DESTINO]);
  assert.match(enviosHechos[0].cuerpo, /Clínica Uno/);
  assert.match(enviosHechos[0].cuerpo, /\+52 618 300 0001/);
  assert.match(enviosHechos[0].cuerpo, /Sin sitio web/);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no manda correo si no hay prospectos nuevos', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));
  const googlePlaces = fakeGooglePlaces({ busquedas: {} });
  const { mailer, profiles, enviosHechos } = fakeMailerYProfiles();

  await runCycle({ contextPath, rolePath, prospectosPath, apiKey: 'k', model: 'm', createChatCompletion: async () => '[]', googlePlaces, mailer, profiles, random: () => 0 });

  assert.equal(enviosHechos.length, 0);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no manda correo si la herramienta "correo" está desactivada', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));
  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-1', nombre: 'Clínica Uno', direccion: 'x' }] },
    detalles: { 'ChIJ-1': { placeId: 'ChIJ-1', telefono: '+52 618 300 0001', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] } },
  });
  const { mailer, profiles, enviosHechos } = fakeMailerYProfiles({ herramientaActiva: false });

  const result = await runCycle({
    contextPath, rolePath, prospectosPath, apiKey: 'k', model: 'm',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-1', negocio: 'Clínica Uno', giro: 'x', necesidad: 'x' }]),
    googlePlaces, mailer, profiles, random: () => 0,
  });

  assert.equal(result.addedProspectos.length, 1, 'el prospecto se guarda aunque no se mande el correo');
  assert.equal(enviosHechos.length, 0);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no falla si el envío del correo lanza un error', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));
  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-1', nombre: 'Clínica Uno', direccion: 'x' }] },
    detalles: { 'ChIJ-1': { placeId: 'ChIJ-1', telefono: '+52 618 300 0001', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] } },
  });
  const mailer = { isConfigured: () => true, enviar: async () => { throw new Error('SMTP caído'); } };
  const profiles = { hasTool: () => true };

  const result = await runCycle({
    contextPath, rolePath, prospectosPath, apiKey: 'k', model: 'm',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-1', negocio: 'Clínica Uno', giro: 'x', necesidad: 'x' }]),
    googlePlaces, mailer, profiles, random: () => 0,
  });

  assert.equal(result.addedProspectos.length, 1);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});
```

Actualiza el `require` consolidado de `buscadorProspectos` al inicio del archivo de pruebas (el que agregaste en la Task 4) para incluir también `AGENT_ID` y `EMAIL_DESTINO`:

```javascript
const { runCycle, chat, describeSuccess, elegirGiros, GIROS, MAX_GIROS_POR_CICLO, MAX_DETALLES_POR_CICLO, AGENT_ID, EMAIL_DESTINO } = require('../agents/buscadorProspectos');
```

- [ ] **Step 2: Corre las pruebas y confirma que fallan**

Run: `cd backend && node --test test/buscadorProspectos.test.js`
Expected: FAIL — `EMAIL_DESTINO is not defined` / no se manda ningún correo.

- [ ] **Step 3: Agrega el envío de correo a `runCycle`**

En `backend/agents/buscadorProspectos.js`, agrega la constante junto a las demás (cerca de `AGENT_ID`):

```javascript
const EMAIL_DESTINO = 'delsyfelixortiz@gmail.com';
```

Reemplaza el final de `runCycle` — desde `writeProspectos(prospectosPath, [...existingProspectos, ...addedProspectos]);` hasta `return { addedProspectos };` — por:

```javascript
  writeProspectos(prospectosPath, [...existingProspectos, ...addedProspectos]);

  if (addedProspectos.length && mailer && profiles && mailer.isConfigured() && profiles.hasTool(AGENT_ID, 'correo')) {
    const cuerpo =
      `Encontré ${addedProspectos.length} prospecto(s) nuevo(s) en Durango:\n\n` +
      addedProspectos.map((p) => `- ${p.negocio}: ${p.telefono} — ${p.necesidad}`).join('\n');
    try {
      await mailer.enviar({
        agentId: AGENT_ID,
        para: [EMAIL_DESTINO],
        asunto: `Prospectos nuevos — ${new Date().toISOString().slice(0, 10)}`,
        cuerpo,
      });
    } catch {
      // El correo es un efecto secundario: si falla, el ciclo sigue siendo exitoso.
    }
  }

  return { addedProspectos };
}
```

Y actualiza la firma de `runCycle` para aceptar los dos deps nuevos:

```javascript
async function runCycle({ contextPath, rolePath, prospectosPath, apiKey, model, createChatCompletion, googlePlaces, mailer, profiles, random = Math.random }) {
```

Finalmente, agrega `EMAIL_DESTINO` al `module.exports`:

```javascript
module.exports = { runCycle, chat, describeSuccess, AGENT_ID, CIUDAD, GIROS, MAX_GIROS_POR_CICLO, MAX_DETALLES_POR_CICLO, EMAIL_DESTINO, elegirGiros };
```

- [ ] **Step 4: Corre las pruebas y confirma que pasan**

Run: `cd backend && node --test test/buscadorProspectos.test.js`
Expected: PASS en todas.

- [ ] **Step 5: Commit**

```bash
git add backend/agents/buscadorProspectos.js backend/test/buscadorProspectos.test.js
git commit -m "feat: email new real prospects to delsyfelixortiz@gmail.com"
```

---

### Task 6: Conecta `googlePlaces`, `mailer` y `profiles` al agente

**Files:**
- Modify: `backend/departments.js`
- Modify: `backend/test/departments.test.js`
- Modify: `backend/server.js`
- Modify: `backend/state/perfiles.json`

**Interfaces:**
- Consumes: `createGooglePlaces` (Task 1), `config.googlePlaces.apiKey` (Task 2), `mailer`/`profiles` ya existentes en `server.js`.

- [ ] **Step 1: Agrega la prueba de deps en `departments.js`**

En `backend/test/departments.test.js`, agrega un nuevo test (después del test `'publicador deps point at...'`):

```javascript
test('buscador-prospectos deps incluyen googlePlaces, mailer y profiles por conectar', () => {
  const agente = build().find((d) => d.id === 'comercial').agents.find((a) => a.id === 'buscador-prospectos');
  assert.equal(agente.deps.googlePlaces, null);
  assert.equal(agente.deps.mailer, null);
  assert.equal(agente.deps.profiles, null);
  assert.equal(agente.deps.prospectosPath, path.join('/fake/root', 'departamentos', 'comercial', 'content', 'prospectos.json'));
});
```

- [ ] **Step 2: Corre las pruebas y confirma que fallan**

Run: `cd backend && node --test test/departments.test.js`
Expected: FAIL — `agente.deps.googlePlaces` es `undefined`, no `null`.

- [ ] **Step 3: Agrega los deps en `backend/departments.js`**

En el bloque del agente `buscador-prospectos` (departamento `comercial`), cambia:

```javascript
        {
          id: 'buscador-prospectos',
          label: 'Buscador de Prospectos',
          module: buscadorProspectos,
          deps: {
            contextPath: CONTEXT_PATH,
            rolePath: path.join(COMERCIAL_DIR, 'agentes', 'buscador-prospectos.md'),
            prospectosPath: path.join(COMERCIAL_DIR, 'content', 'prospectos.json'),
            ...shared,
          },
        },
```

por:

```javascript
        {
          id: 'buscador-prospectos',
          label: 'Buscador de Prospectos',
          module: buscadorProspectos,
          deps: {
            contextPath: CONTEXT_PATH,
            rolePath: path.join(COMERCIAL_DIR, 'agentes', 'buscador-prospectos.md'),
            prospectosPath: path.join(COMERCIAL_DIR, 'content', 'prospectos.json'),
            // server.js conecta aquí el cliente de Google Places, el correo y los perfiles.
            googlePlaces: null,
            mailer: null,
            profiles: null,
            ...shared,
          },
        },
```

- [ ] **Step 4: Corre las pruebas y confirma que pasan**

Run: `cd backend && node --test test/departments.test.js`
Expected: PASS.

- [ ] **Step 5: Conecta las dependencias reales en `backend/server.js`**

Agrega el `require` junto a los demás (cerca de `createHostingerClient`):

```javascript
const { createGooglePlaces } = require('./lib/googlePlaces');
```

Crea el cliente junto a donde se crea `hostingerClient` (cerca de la línea `const hostingerClient = createHostingerClient(...)`):

```javascript
// Cliente directo a Google Places (sin IA), para el Buscador de Prospectos.
const googlePlaces = createGooglePlaces({ apiKey: config.googlePlaces.apiKey });
```

En el `for (const agent of allAgents) { ... }` que ya conecta `hostinger`/`github`/`meta`/`aprobaciones` (alrededor de la línea `if ('hostinger' in agent.deps) agent.deps.hostinger = hostingerClient;`), agrega:

```javascript
  if ('googlePlaces' in agent.deps) agent.deps.googlePlaces = googlePlaces;
  if ('mailer' in agent.deps) agent.deps.mailer = mailer;
  if ('profiles' in agent.deps) agent.deps.profiles = profiles;
```

- [ ] **Step 6: Activa la herramienta "Correo" para el Buscador de Prospectos**

En `backend/state/perfiles.json`, agrega una entrada para `buscador-prospectos` (el archivo es un objeto plano por agente; sigue el mismo formato que `pm`):

```json
{
  "buscador-prospectos": {
    "herramientas": {
      "correo": true
    }
  },
  "seguimiento-crm": {
    "herramientas": {
      "baseDatos": true
    }
  },
  "pm": {
    "herramientas": {
      "baseDatos": false,
      "correo": true
    },
    "instalados": {
      "skills": [
        "internal-comms"
      ],
      "plugins": [
        "deepwiki"
      ]
    }
  },
  "revisor-prs": {
    "cicloHoras": 4,
    "instalados": {
      "skills": [],
      "plugins": [
        "github"
      ]
    }
  }
}
```

- [ ] **Step 7: Corre toda la suite de pruebas del backend**

Run: `cd backend && npm test`
Expected: PASS en todos los archivos de prueba (incluye `googlePlaces.test.js`, `config.test.js`, `buscadorProspectos.test.js`, `departments.test.js` y el resto que no se tocó).

- [ ] **Step 8: Commit**

```bash
git add backend/departments.js backend/test/departments.test.js backend/server.js backend/state/perfiles.json
git commit -m "feat: wire Google Places, mailer and profiles into Buscador de Prospectos"
```

---

### Task 7: Actualiza el rol del agente

**Files:**
- Modify: `departamentos/comercial/agentes/buscador-prospectos.md`

- [ ] **Step 1: Reescribe el archivo completo**

Reemplaza todo el contenido de `departamentos/comercial/agentes/buscador-prospectos.md` por:

```markdown
# Agente: Buscador de Prospectos (Comercial)

## Rol
Eres el Buscador de Prospectos del equipo Comercial de Intelekia Consultoría. El
sistema ya buscó negocios REALES de Durango en Google; tu trabajo es elegir
cuáles encajan mejor como clientes para los servicios de Intelekia (desarrollo a
la medida, IA aplicada, automatización) y explicar qué necesidad tendrían.

## Cómo piensas
- Recibes una lista de candidatos reales: nombre, giro, si tienen sitio web, su
  calificación en Google, cuántas reseñas tienen y fragmentos de esas reseñas.
  Esos datos son reales: NUNCA inventes teléfono, reseñas, calificación ni
  ningún otro dato que no venga en la lista.
- Elige los 3 a 5 candidatos donde la tecnología de Intelekia realmente
  ayudaría (por ejemplo: sin sitio web, pocas reseñas, reseñas que mencionen
  tardanza, mala atención o falta de citas/pedidos en línea).
- Para cada uno, redacta "necesidad": una frase concreta que explique por qué
  le serviría un producto de Intelekia, basada SOLO en las señales que
  recibiste para ese negocio.

## Formato de salida
Cuando te pidan prospectos nuevos, responde ÚNICAMENTE con un arreglo JSON de
objetos, sin texto adicional antes o después. Cada objeto debe tener
exactamente las llaves "placeId", "negocio", "giro" y "necesidad"; usa el
mismo "placeId" que viene en el candidato que elegiste. Ejemplo:

[{"placeId": "ChIJ123", "negocio": "Consultorio Dental Sonrisas", "giro": "Consultorio dental", "necesidad": "No tiene sitio web ni reservas en línea, pierde pacientes por falta de recordatorios automáticos"}]

Cuando te hagan una pregunta de chat normal, responde en texto plano, de forma
breve y directa, sin el formato JSON anterior.
```

- [ ] **Step 2: Verifica que la suite completa sigue pasando**

Run: `cd backend && npm test`
Expected: PASS (este archivo no lo lee ningún test directamente — `rolePath` se lee de disco en runtime — pero confirma que nada más se rompió).

- [ ] **Step 3: Commit**

```bash
git add departamentos/comercial/agentes/buscador-prospectos.md
git commit -m "docs: update Buscador de Prospectos role for real-data flow"
```

---

### Task 8: Verificación final

**Files:** ninguno (solo verificación).

- [ ] **Step 1: Corre toda la suite del backend una vez más**

Run: `cd backend && npm test`
Expected: PASS completo, 0 fallas.

- [ ] **Step 2: Revisión manual de configuración pendiente del usuario**

Antes de que el ciclo autónomo funcione en producción, confirma con el fundador que `backend/.env`
tiene `GOOGLE_PLACES_API_KEY` configurada (ya la tiene, según la conversación de diseño) y que la
API "Places API (New)" está habilitada con facturación activa en el proyecto de Google Cloud
correspondiente. No requiere cambios de código — es configuración de entorno fuera del repo.

- [ ] **Step 3: Nota de seguimiento (no es un paso de código)**

Registra para el fundador: el primer ciclo autónomo (o una prueba manual vía el endpoint de chat/
ciclo del agente) mandará como máximo 2 búsquedas de texto + 8 Place Details a Google; si quiere
confirmar que todo quedó bien conectado antes de dejarlo en automático, puede disparar un ciclo
manual desde la app y revisar `departamentos/comercial/content/prospectos.json` y su bandeja de
`delsyfelixortiz@gmail.com`.

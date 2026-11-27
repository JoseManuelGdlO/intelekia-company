# TV: Rachas y Próximos Ciclos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a 4th rotating panel to the office TV screen showing a live countdown to each agent's next automatic cycle, plus three streaks (days without overdue tickets, days without any error, consecutive successful cycles per agent) that don't reset to zero at midnight like today's "today" counters do.

**Architecture:** The countdown reuses `backend/scheduler.js`'s existing `proximos()` (no changes needed there). The two bitácora-derived streaks (days without error, cycles-in-a-row per agent) are computed as pure functions inside `backend/lib/tvEstado.js` from data it already reads. The "days without overdue tickets" streak needs one new tiny persisted store (`backend/lib/rachaAtrasados.js`) written once a day from the existing `backend/lib/atrasados.js` flow. The frontend adds one new panel to the existing rotation in `frontend/tv.js`/`frontend/tv.html`, reusing existing CSS classes (`tv-card`, `tv-actividad`) where possible.

**Tech Stack:** Node.js ≥18, `node:test` + `node:assert/strict` (backend only — this project has no frontend test suite; frontend changes are verified manually).

## Global Constraints

- Countdown shown for ALL agents with an automatic cycle (`cadaHoras` not null), including fast ones (Revisor de PRs, Respuestas en Redes) — not just the slow ones.
- "Consecutive successful cycles" streak includes silent agents too (Revisor de PRs, Respuestas en Redes), even though their bitácora rarely logs `fin` when idle — that's a known, accepted limitation, not a bug to work around.
- No new privacy/sanitization concerns: everything added is agent labels + numbers + ISO timestamps, the same sensitivity level as what `/api/tv/estado` already exposes.
- The new panel goes into the EXISTING rotation (4th entry in `VISTAS`), not a separate always-visible area. Rotation speed (25 s) does not change.
- `backend/lib/reportes.js`, `backend/lib/correo.js`, and anything related to the Buscador de Prospectos / Radar Tecnológico / Buscador de Tendencias work from prior sessions must NOT be touched by this plan.

---

### Task 1: `lib/rachaAtrasados.js` — tiny persisted streak store

**Files:**
- Create: `backend/lib/rachaAtrasados.js`
- Test: `backend/test/rachaAtrasados.test.js`

**Interfaces:**
- Produces: `createRachaAtrasados({ filePath, timeZone = 'America/Monterrey' })` → `{ leer, registrar, diaLocal }`.
  - `leer()` → `{ ultimoDiaConAtrasados: 'YYYY-MM-DD' | null }` (never throws; missing/corrupt file → `null`).
  - `registrar(fecha: Date, huboAtrasados: boolean)` → writes `{ ultimoDiaConAtrasados: diaLocal(fecha) }` to `filePath` ONLY if `huboAtrasados` is true; does nothing otherwise (the streak is never explicitly "incremented" — it's derived at read time from how long ago this was last written).
  - `diaLocal(fecha)` → `'YYYY-MM-DD'` string in `timeZone` (exposed for the test and for reuse).

- [ ] **Step 1: Write the failing tests**

Create `backend/test/rachaAtrasados.test.js`:

```javascript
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
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/rachaAtrasados.test.js`
Expected: FAIL — `Cannot find module '../lib/rachaAtrasados'`.

- [ ] **Step 3: Implement `backend/lib/rachaAtrasados.js`**

```javascript
const fs = require('fs');
const path = require('path');

function createRachaAtrasados({ filePath, timeZone = 'America/Monterrey' }) {
  const formato = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });

  function diaLocal(fecha) {
    return formato.format(new Date(fecha));
  }

  function leer() {
    if (!filePath || !fs.existsSync(filePath)) return { ultimoDiaConAtrasados: null };
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      return { ultimoDiaConAtrasados: typeof data.ultimoDiaConAtrasados === 'string' ? data.ultimoDiaConAtrasados : null };
    } catch {
      return { ultimoDiaConAtrasados: null };
    }
  }

  function registrar(fecha, huboAtrasados) {
    if (!huboAtrasados) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ ultimoDiaConAtrasados: diaLocal(fecha) }, null, 2));
  }

  return { leer, registrar, diaLocal };
}

module.exports = { createRachaAtrasados };
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd backend && node --test test/rachaAtrasados.test.js`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add backend/lib/rachaAtrasados.js backend/test/rachaAtrasados.test.js
git commit -m "feat: add rachaAtrasados store for the TV streak panel"
```

---

### Task 2: Wire the streak store into `lib/atrasados.js`

**Files:**
- Modify: `backend/lib/atrasados.js`
- Modify: `backend/test/atrasados.test.js`

**Interfaces:**
- Consumes: `createRachaAtrasados` shape `{ registrar(fecha, huboAtrasados) }` (Task 1) — injected as a new optional dep `registrarRachaAtrasados` on `createAtrasadosFlow`.
- Produces: `createAtrasadosFlow({ ..., registrarRachaAtrasados = null })` calls `registrarRachaAtrasados?.(fecha, datos.total > 0)` exactly once per `ejecutar()` call, right after computing `datos`, regardless of which branch (`sin_atrasados` vs normal) the function takes afterward.

- [ ] **Step 1: Add the failing tests**

In `backend/test/atrasados.test.js`, modify the `setup()` helper to accept and pass through the new dep, and add new test cases. Replace the `setup` function:

```javascript
function setup({ tools = { 'seguimiento-crm': ['baseDatos'], pm: ['correo'] }, canTalk = true, rows = ROWS, mailerConfigured = true, registrarRachaAtrasados } = {}) {
  const departments = [
    { id: 'comercial', agents: [{ id: 'seguimiento-crm', label: 'Seguimiento de Proyectos' }] },
    { id: 'administracion', agents: [{ id: 'pm', label: 'PM' }] },
  ];
  const comunicacion = createComunicacionStore({ configPath: path.join(os.tmpdir(), `com-${Date.now()}-${Math.random()}.json`), departments });
  if (canTalk) comunicacion.setRule('seguimiento-crm', { alcance: 'todos' });
  const conversaciones = createConversacionesStore({ filePath: path.join(os.tmpdir(), `conv-${Date.now()}-${Math.random()}.json`) });
  const sent = [];
  const mailer = {
    isConfigured: () => mailerConfigured,
    list: () => sent,
    enviar: async ({ agentId, para, asunto, cuerpo }) => {
      const estado = para[0].endsWith('@intelekia.cloud') ? 'enviado' : 'por_aprobar';
      const item = { agentId, para, asunto, cuerpo, estado, motivo: estado === 'por_aprobar' ? 'fuera de la lista' : null };
      sent.push(item);
      return item;
    },
  };
  const remembered = [];
  const pmActions = [];
  const queries = [];
  const flow = createAtrasadosFlow({
    database: {
      isConfigured: () => true,
      queryInterna: async (sql, params, opts) => {
        queries.push({ sql, opts });
        return rows;
      },
    },
    mailer,
    comunicacion,
    conversaciones,
    profiles: { hasTool: (id, h) => (tools[id] || []).includes(h), remember: (id, t) => remembered.push({ id, t }) },
    onPmAction: (id, patch) => pmActions.push({ id, patch }),
    registrarRachaAtrasados,
    now: () => new Date('2026-11-07T18:00:00Z'),
  });
  return { flow, sent, conversaciones, remembered, pmActions, queries };
}
```

Then add these two new tests (after the `'sin tickets atrasados no molesta a nadie ni registra conversación'` test):

```javascript
test('registra en la racha que SÍ hubo atrasados hoy', async () => {
  const llamadas = [];
  const { flow } = setup({ registrarRachaAtrasados: (fecha, hubo) => llamadas.push({ fecha, hubo }) });
  await flow.ejecutar();
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].hubo, true);
  assert.equal(llamadas[0].fecha.toISOString(), '2026-11-07T18:00:00.000Z');
});

test('registra en la racha que NO hubo atrasados cuando la lista viene vacía', async () => {
  const llamadas = [];
  const { flow } = setup({ rows: [], registrarRachaAtrasados: (fecha, hubo) => llamadas.push({ fecha, hubo }) });
  await flow.ejecutar();
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].hubo, false);
});

test('ejecutar() no truena si no se pasa registrarRachaAtrasados', async () => {
  const { flow } = setup({ registrarRachaAtrasados: undefined });
  const r = await flow.ejecutar();
  assert.equal(r.estado, 'ok');
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/atrasados.test.js`
Expected: FAIL — the two new tests expecting a call to `registrarRachaAtrasados` find `llamadas.length === 0`.

- [ ] **Step 3: Wire the call into `backend/lib/atrasados.js`**

Change the `createAtrasadosFlow` destructured parameters (currently `database, mailer, comunicacion, conversaciones, profiles, origenId = 'seguimiento-crm', pmId = 'pm', onPmAction = () => {}, actividad = null, now = () => new Date(),`) to add `registrarRachaAtrasados = null,`:

```javascript
function createAtrasadosFlow({
  database,
  mailer,
  comunicacion,
  conversaciones,
  profiles,
  origenId = 'seguimiento-crm',
  pmId = 'pm',
  onPmAction = () => {},
  actividad = null,
  registrarRachaAtrasados = null,
  now = () => new Date(),
}) {
```

Then, inside `ejecutar()`, right after `const datos = agrupar(filas);` and BEFORE the `if (!datos.total) { ... }` check, add:

```javascript
    const datos = agrupar(filas);
    registrarRachaAtrasados?.(fecha, datos.total > 0);
    if (!datos.total) {
```

(This single insertion point covers both the `sin_atrasados` early-return branch and the normal branch, since it runs before the branch check.)

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd backend && node --test test/atrasados.test.js`
Expected: PASS (all tests, old and new).

- [ ] **Step 5: Run the full backend suite**

Run: `cd backend && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/lib/atrasados.js backend/test/atrasados.test.js
git commit -m "feat: record the overdue-tickets streak each time atrasados runs"
```

---

### Task 3: Extend `lib/tvEstado.js` with `proximosCiclos` and `rachas`

**Files:**
- Modify: `backend/lib/tvEstado.js`
- Modify: `backend/test/tvEstado.test.js`

**Interfaces:**
- Consumes: `scheduler.proximos()` shape `{ [agentId]: { cadaHoras, ultimaVez, proxima, enCurso, enCola } }` (from `backend/scheduler.js`, unchanged); `leerRachaAtrasados()` shape `{ ultimoDiaConAtrasados }` (Task 1's `rachaAtrasados.leer`); `actividad.list(agentId, { limite })` (existing, unchanged).
- Produces: `createTvEstado({ ..., scheduler = null, leerRachaAtrasados = null })`. `estado()` now additionally returns:
  - `proximosCiclos: Array<{ agente, cadaHoras, proxima, enCurso }>`
  - `rachas: { diasSinAtrasados: number|null, diasSinError: number|null, porAgente: Array<{ agente, ciclosSeguidos }> }`
- Also exports a new pure function `rachaDeEventos(eventos)` for direct unit testing.

**⚠️ This task MUST update the existing exact-shape assertion** at `backend/test/tvEstado.test.js` (the `'estado devuelve exactamente la forma pública'` test currently asserts `Object.keys(e).sort()` equals a 7-key list) — add `'proximosCiclos'` and `'rachas'` to that list, in alphabetical order, and add assertions for their computed values given the existing fixture (see Step 1 below — the brief gives you the exact expected values).

- [ ] **Step 1: Update the failing tests**

In `backend/test/tvEstado.test.js`:

1. Change this line inside `'estado devuelve exactamente la forma pública'`:

```javascript
  assert.deepEqual(Object.keys(e).sort(), ['actividad', 'celebraciones', 'departamentos', 'dia', 'gasto', 'oficina', 'whatsapp']);
```

to:

```javascript
  assert.deepEqual(Object.keys(e).sort(), ['actividad', 'celebraciones', 'departamentos', 'dia', 'gasto', 'oficina', 'proximosCiclos', 'rachas', 'whatsapp']);
```

and, in the same test, right after the existing `assert.doesNotMatch(json, ...)` line, add:

```javascript
  assert.deepEqual(e.proximosCiclos, []); // deps() no pasa scheduler
  assert.deepEqual(e.rachas, {
    diasSinAtrasados: null, // deps() no pasa leerRachaAtrasados
    diasSinError: null, // la bitácora de deps() no tiene ningún evento 'error'
    porAgente: [
      { agente: 'Publicador', ciclosSeguidos: 0 },
      { agente: 'Cotizador', ciclosSeguidos: 0 },
    ],
  });
```

2. In the `'una fuente que falla deja ceros o vacío, nunca rompe'` test, after the existing `assert.equal(typeof e.oficina.puedeTrabajar, 'boolean');` line, add:

```javascript
  assert.deepEqual(e.proximosCiclos, []);
  assert.deepEqual(e.rachas, { diasSinAtrasados: null, diasSinError: null, porAgente: [] });
```

3. Update the top `require` line of the test file from:

```javascript
const { createTvEstado, limpiarTexto } = require('../lib/tvEstado');
```

to:

```javascript
const { createTvEstado, limpiarTexto, rachaDeEventos } = require('../lib/tvEstado');
```

Then add these new, dedicated tests at the end of the file (after the last existing test):

```javascript
test('rachaDeEventos cuenta los "fin" seguidos desde el final hasta el primer "error"', () => {
  assert.equal(rachaDeEventos([]), 0);
  assert.equal(rachaDeEventos([{ tipo: 'inicio' }, { tipo: 'fin' }]), 1);
  assert.equal(rachaDeEventos([{ tipo: 'fin' }, { tipo: 'error' }, { tipo: 'fin' }, { tipo: 'fin' }]), 2);
  assert.equal(rachaDeEventos([{ tipo: 'error' }, { tipo: 'fin' }, { tipo: 'fin' }]), 0);
  assert.equal(rachaDeEventos([{ tipo: 'fin' }, { tipo: 'fin' }, { tipo: 'fin' }]), 3);
});

test('proximosCiclos sale de scheduler.proximos(), con la etiqueta del agente y sin los que no tienen ciclo', () => {
  const scheduler = {
    proximos: () => ({
      publicador: { cadaHoras: 6, proxima: '2026-11-11T22:00:00.000Z', enCurso: false },
      cotizador: { cadaHoras: null, proxima: null, enCurso: false }, // sin ciclo automático: se excluye
      'revisor-prs': { cadaHoras: 0.08, proxima: '2026-11-11T16:05:00.000Z', enCurso: true },
    }),
  };
  const { proximosCiclos } = createTvEstado(deps({ scheduler })).estado();
  assert.deepEqual(proximosCiclos, [
    { agente: 'Publicador', cadaHoras: 6, proxima: '2026-11-11T22:00:00.000Z', enCurso: false },
    { agente: 'revisor-prs', cadaHoras: 0.08, proxima: '2026-11-11T16:05:00.000Z', enCurso: true }, // sin etiqueta conocida: usa el id
  ]);
});

test('diasSinError cuenta desde el último evento tipo error de CUALQUIER agente', () => {
  const eventos = [
    { agentId: 'publicador', tipo: 'inicio', fecha: hace(50), texto: 'x' },
    { agentId: 'cotizador', tipo: 'error', fecha: hace(26), texto: '❌ falló' }, // hace poco más de 1 día local
    { agentId: 'publicador', tipo: 'fin', fecha: hace(1), texto: 'ok' },
  ];
  const { rachas } = createTvEstado(deps({ actividad: actividadCon(eventos) })).estado();
  assert.equal(rachas.diasSinError, 1);
});

test('diasSinAtrasados sale de leerRachaAtrasados(), null si nunca se ha registrado', () => {
  const sinRegistro = createTvEstado(deps({ leerRachaAtrasados: () => ({ ultimoDiaConAtrasados: null }) })).estado();
  assert.equal(sinRegistro.rachas.diasSinAtrasados, null);

  // AHORA es 2026-11-11 10:00 local; "hace 2 días" local (en Monterrey) es 2026-11-09.
  const conRegistro = createTvEstado(deps({ leerRachaAtrasados: () => ({ ultimoDiaConAtrasados: '2026-11-09' }) })).estado();
  assert.equal(conRegistro.rachas.diasSinAtrasados, 2);
});

test('rachas.porAgente cuenta fin seguidos por cada agente, independiente de los demás', () => {
  const eventos = [
    { agentId: 'publicador', tipo: 'inicio', fecha: hace(5), texto: 'x' },
    { agentId: 'publicador', tipo: 'fin', fecha: hace(4), texto: 'ok' },
    { agentId: 'publicador', tipo: 'inicio', fecha: hace(3), texto: 'x' },
    { agentId: 'publicador', tipo: 'fin', fecha: hace(2), texto: 'ok' },
    { agentId: 'cotizador', tipo: 'inicio', fecha: hace(3), texto: 'x' },
    { agentId: 'cotizador', tipo: 'error', fecha: hace(2.5), texto: 'falló' },
    { agentId: 'cotizador', tipo: 'inicio', fecha: hace(1), texto: 'x' },
    { agentId: 'cotizador', tipo: 'fin', fecha: hace(0.5), texto: 'ok' },
  ];
  const { rachas } = createTvEstado(deps({ actividad: actividadCon(eventos) })).estado();
  assert.deepEqual(rachas.porAgente, [
    { agente: 'Publicador', ciclosSeguidos: 2 },
    { agente: 'Cotizador', ciclosSeguidos: 1 },
  ]);
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/tvEstado.test.js`
Expected: FAIL — `rachaDeEventos` is not exported, `proximosCiclos`/`rachas` are `undefined`, and the exact-shape assertion mismatches.

- [ ] **Step 3: Implement the changes in `backend/lib/tvEstado.js`**

Add this new pure function right before `function createTvEstado({` (after the existing helper functions like `repoDe`, before the `createTvEstado` declaration):

```javascript
/** Cuenta cuántos 'fin' seguidos hay en la bitácora de un agente antes de toparse con un 'error' (o el inicio). */
function rachaDeEventos(eventos) {
  let racha = 0;
  for (let i = eventos.length - 1; i >= 0; i -= 1) {
    if (eventos[i].tipo === 'error') break;
    if (eventos[i].tipo === 'fin') racha += 1;
  }
  return racha;
}
```

Change the `createTvEstado` function signature from:

```javascript
function createTvEstado({
  estadoOficina,
  departamentos,
  estatus,
  actividad,
  conversaciones,
  leerIdeas,
  leerProspectos,
  revisiones = null,
  aprobaciones,
  avisosWhatsapp = null,
  now = () => new Date(),
  timeZone = 'America/Monterrey',
}) {
```

to:

```javascript
function createTvEstado({
  estadoOficina,
  departamentos,
  estatus,
  actividad,
  conversaciones,
  leerIdeas,
  leerProspectos,
  revisiones = null,
  aprobaciones,
  avisosWhatsapp = null,
  scheduler = null,
  leerRachaAtrasados = null,
  now = () => new Date(),
  timeZone = 'America/Monterrey',
}) {
```

Inside `estado()`, right before the final `return { oficina, gasto, departamentos: departamentosPublicos, dia, actividad: actividadPublica, celebraciones, whatsapp };` line, insert:

```javascript
    const proximosRaw = seguro(() => (scheduler ? scheduler.proximos() : {}), {});
    const proximosCiclos = Object.entries(proximosRaw)
      .filter(([, info]) => info && info.cadaHoras)
      .map(([agentId, info]) => ({
        agente: etiquetas[agentId] || agentId,
        cadaHoras: info.cadaHoras,
        proxima: info.proxima || null,
        enCurso: Boolean(info.enCurso),
      }));

    const diasEntre = (desde, hasta) => {
      if (!desde) return null;
      const ms = Date.parse(hasta) - Date.parse(desde);
      return Number.isFinite(ms) ? Math.max(0, Math.round(ms / DIA_MS)) : null;
    };

    const errorReciente = ultimos.find((e) => e.tipo === 'error');
    const diasSinError = errorReciente ? diasEntre(diaLocal(errorReciente.fecha), hoy) : null;

    const rachaAtrasadosInfo = seguro(() => (leerRachaAtrasados ? leerRachaAtrasados() : null), null) || { ultimoDiaConAtrasados: null };
    const diasSinAtrasados = diasEntre(rachaAtrasadosInfo.ultimoDiaConAtrasados, hoy);

    const rachaPorAgente = [];
    deptos.forEach((d) =>
      lista(d.agents).forEach((a) => {
        const eventosAgente = lista(seguro(() => actividad.list(a.id, { limite: Infinity }), []));
        rachaPorAgente.push({ agente: etiquetas[a.id] || a.id, ciclosSeguidos: rachaDeEventos(eventosAgente) });
      })
    );

    const rachas = { diasSinAtrasados, diasSinError, porAgente: rachaPorAgente };

    return { oficina, gasto, departamentos: departamentosPublicos, dia, actividad: actividadPublica, celebraciones, whatsapp, proximosCiclos, rachas };
```

(Remove the old `return` line you just replaced — don't leave two `return` statements.)

Finally, change the module exports from:

```javascript
module.exports = { createTvEstado, limpiarTexto };
```

to:

```javascript
module.exports = { createTvEstado, limpiarTexto, rachaDeEventos };
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd backend && node --test test/tvEstado.test.js`
Expected: PASS (all tests, old and new).

- [ ] **Step 5: Run the full backend suite**

Run: `cd backend && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/lib/tvEstado.js backend/test/tvEstado.test.js
git commit -m "feat: add proximosCiclos and rachas to /api/tv/estado"
```

---

### Task 4: Wire `scheduler` and the streak store into `server.js`

**Files:**
- Modify: `backend/server.js`

**Interfaces:**
- Consumes: `createRachaAtrasados` (Task 1), `scheduler` (already created earlier in `server.js`, unchanged), `createTvEstado`/`createAtrasadosFlow` (already required, unchanged signatures now accept the new optional deps from Tasks 2–3).

This task has no dedicated automated test (`server.js` has no test file in this repo, consistent with how the Google Places and Radar Tecnológico server.js wiring was handled in earlier sessions) — verification is the full suite plus a syntax check.

- [ ] **Step 1: Add the require**

Near the other `lib` requires in `backend/server.js` (close to `const { createAtrasadosFlow } = require('./lib/atrasados');`), add:

```javascript
const { createRachaAtrasados } = require('./lib/rachaAtrasados');
```

- [ ] **Step 2: Create the store instance**

Near where `atrasadosFlow` is created (right before `const atrasadosFlow = createAtrasadosFlow({`), add:

```javascript
// Racha de días sin tickets atrasados, para el panel de rachas de la TV.
const rachaAtrasados = createRachaAtrasados({ filePath: path.join(__dirname, 'state', 'racha-atrasados.json') });
```

- [ ] **Step 3: Pass it into `createAtrasadosFlow`**

Find the existing `createAtrasadosFlow({ ... })` call and add `registrarRachaAtrasados: rachaAtrasados.registrar,` to its options object (anywhere among the existing keys, e.g. right after `actividad,`):

```javascript
const atrasadosFlow = createAtrasadosFlow({
  database,
  mailer,
  comunicacion,
  conversaciones,
  profiles,
  origenId: 'seguimiento-crm',
  pmId: 'pm',
  onPmAction: (id, patch) => updateAgentStatus(STATUS_PATH, id, patch),
  actividad,
  registrarRachaAtrasados: rachaAtrasados.registrar,
});
```

- [ ] **Step 4: Pass `scheduler` and `leerRachaAtrasados` into `createTvEstado`**

Find the existing `const tvEstado = createTvEstado({ ... });` call and add two new keys:

```javascript
const tvEstado = createTvEstado({
  estadoOficina: () => estadoOficina({ horario, gasto }),
  departamentos: () => departments,
  estatus: () => readStatus(STATUS_PATH),
  actividad,
  conversaciones,
  leerIdeas: () => readIdeas(path.join(ROOT, 'departamentos', 'marketing', 'content', 'ideas.json')),
  leerProspectos: () => readProspectos(path.join(ROOT, 'departamentos', 'comercial', 'content', 'prospectos.json')),
  revisiones: revisorPRsAgent ? () => createRevisionesStore({ filePath: revisorPRsAgent.deps.revisionesPath }).lista() : null,
  aprobaciones,
  avisosWhatsapp,
  scheduler,
  leerRachaAtrasados: rachaAtrasados.leer,
  timeZone: process.env.TZ || 'America/Monterrey',
});
```

**Confirmed:** `const scheduler = createScheduler({...})` (line ~244) already appears before `const tvEstado = createTvEstado({...})` (line ~325) in the current file, so `scheduler` is already in scope at that point — no reordering needed.

- [ ] **Step 5: Verify syntax and run the full suite**

Run: `cd backend && node -c server.js`
Expected: exit code 0, no output.

Run: `cd backend && npm test`
Expected: PASS (full suite — this task has no new tests of its own, but must not break anything).

- [ ] **Step 6: Commit**

```bash
git add backend/server.js
git commit -m "feat: wire scheduler and the overdue-ticket streak into /api/tv/estado"
```

---

### Task 5: Frontend — 4th TV panel (rachas y próximos ciclos)

**Files:**
- Modify: `frontend/tv.html`
- Modify: `frontend/tv.css`
- Modify: `frontend/src/tv.js`

**Interfaces:**
- Consumes: `estado.proximosCiclos` (`Array<{ agente, cadaHoras, proxima, enCurso }>`) and `estado.rachas` (`{ diasSinAtrasados, diasSinError, porAgente: Array<{ agente, ciclosSeguidos }> }`), both from `GET /api/tv/estado` (Task 3).

This project has no automated frontend test suite — verification for this task is: `node --check` on the modified JS file (catches syntax errors only) and a manual description of what changed. Final visual polish (exact spacing/sizing) is explicitly NOT required to pass this task — correct data rendering with no console errors is what matters; the founder will do a visual pass separately since there's no browser available in this environment.

- [ ] **Step 1: Add the new panel markup to `frontend/tv.html`**

Find this block (inside `<section id="tv-panel"> ... <div class="tv-panel-body">`):

```html
          <div class="tv-vista" data-vista="gasto">
            <div id="tv-gasto" class="tv-gasto"></div>
          </div>
```

and add immediately after it (still inside `.tv-panel-body`):

```html
          <div class="tv-vista" data-vista="rachas">
            <div class="tv-rachas">
              <div id="tv-rachas-cards" class="tv-tablero tv-rachas-cards"></div>
              <ol id="tv-rachas-agentes" class="tv-actividad tv-rachas-agentes"></ol>
            </div>
          </div>
```

- [ ] **Step 2: Add minimal new CSS to `frontend/tv.css`**

Find the existing `.tv-gasto { ... }` rule block and add right after it (these rules only apply additional constraints on top of the existing `.tv-tablero`/`.tv-actividad` classes already reused above):

```css
.tv-rachas { height: 100%; display: flex; flex-direction: column; gap: calc(var(--u) * 2); }
.tv-rachas-cards { flex: 0 0 auto; max-height: 42%; grid-template-columns: 1fr 1fr; }
.tv-rachas-agentes { flex: 1 1 auto; overflow: hidden; height: auto; }
```

- [ ] **Step 3: Add the render function and wire it in, in `frontend/src/tv.js`**

Add `{ id: 'rachas', titulo: '🔥 Rachas y próximos ciclos' }` to the `VISTAS` array:

```javascript
const VISTAS = [
  { id: 'tablero', titulo: '📊 Hoy en la oficina' },
  { id: 'actividad', titulo: '⚡ Actividad en vivo' },
  { id: 'gasto', titulo: '💵 Gasto de hoy' },
  { id: 'rachas', titulo: '🔥 Rachas y próximos ciclos' },
];
```

In `normalizar(estado)`, add two new fields to the returned object (alongside the existing `oficina`, `gasto`, etc.):

```javascript
function normalizar(estado) {
  return {
    oficina: { abierta: true, puedeTrabajar: true, motivo: '', ...(estado?.oficina || {}) },
    gasto: { usd: 0, limiteUsd: null, excedido: false, ...(estado?.gasto || {}) },
    departamentos: Array.isArray(estado?.departamentos) ? estado.departamentos : [],
    dia: estado?.dia || {},
    actividad: Array.isArray(estado?.actividad) ? estado.actividad : [],
    celebraciones: Array.isArray(estado?.celebraciones) ? estado.celebraciones : [],
    whatsapp: Array.isArray(estado?.whatsapp) ? estado.whatsapp : [],
    proximosCiclos: Array.isArray(estado?.proximosCiclos) ? estado.proximosCiclos : [],
    rachas: estado?.rachas && typeof estado.rachas === 'object'
      ? estado.rachas
      : { diasSinAtrasados: null, diasSinError: null, porAgente: [] },
  };
}
```

Add a new countdown-formatting helper and the panel render function, right after the existing `pintarGasto` function:

```javascript
function faltanTexto(proxima, enCurso) {
  if (enCurso) return 'en curso';
  if (!proxima) return '—';
  const ms = new Date(proxima).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '—';
  if (ms <= 60000) return 'en breve';
  const minutos = Math.round(ms / 60000);
  if (minutos < 60) return `en ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto ? `en ${horas}h ${resto}min` : `en ${horas}h`;
}

function pintarRachas(rachas, proximosCiclos) {
  const tarjetas = [
    { num: rachas.diasSinAtrasados ?? '—', label: 'Días sin tickets atrasados' },
    { num: rachas.diasSinError ?? '—', label: 'Días sin ningún error' },
  ];
  const cont = $('tv-rachas-cards');
  cont.replaceChildren(...tarjetas.map((t) => {
    const card = el('div', 'tv-card');
    card.append(el('div', 'tv-card-num', String(t.num)), el('div', 'tv-card-label', t.label));
    return card;
  }));

  const porAgente = new Map((rachas.porAgente || []).map((p) => [p.agente, p.ciclosSeguidos]));
  const lista = $('tv-rachas-agentes');
  if (!proximosCiclos.length) {
    lista.replaceChildren(el('li', 'tv-vacio', 'Sin agentes con ciclo automático.'));
    return;
  }
  lista.replaceChildren(...proximosCiclos.map((p) => {
    const li = el('li');
    const ciclosSeguidos = porAgente.get(p.agente);
    const racha = Number.isFinite(ciclosSeguidos) ? `${ciclosSeguidos} ciclos seguidos` : '';
    li.append(
      el('span', 'tv-act-hora', faltanTexto(p.proxima, p.enCurso)),
      el('span', 'tv-act-agente', p.agente),
      el('span', 'tv-act-texto', racha)
    );
    return li;
  }));
}
```

Finally, in `aplicarEstado(estado)`, add a new `pintarSeguro` call alongside the existing ones (e.g. right after `pintarSeguro('gasto', () => pintarGasto(estado.gasto));`):

```javascript
  pintarSeguro('rachas', () => pintarRachas(estado.rachas, estado.proximosCiclos));
```

- [ ] **Step 4: Verify there are no syntax errors**

Run: `cd frontend && node --check src/tv.js`
Expected: exit code 0, no output.

- [ ] **Step 5: Commit**

```bash
git add frontend/tv.html frontend/tv.css frontend/src/tv.js
git commit -m "feat: add streaks and next-cycle countdown panel to the office TV"
```

---

### Task 6: Final verification

**Files:** none (verification only).

- [ ] **Step 1: Run the full backend suite**

Run: `cd backend && npm test`
Expected: PASS, 0 failures.

- [ ] **Step 2: Syntax-check every touched frontend file**

Run: `cd frontend && node --check src/tv.js`
Expected: exit code 0.

- [ ] **Step 3: Note for the founder (not a code step)**

This plan has no way to visually verify the new TV panel in this environment (no browser). Before trusting the layout on the real TV, open `/tv.html` in a browser once (local or after deploy) and confirm:
- The panel rotation now cycles through 4 views (not 3) and the new one shows "🔥 Rachas y próximos ciclos".
- The two streak numbers and the per-agent countdown list render without visual overlap (the CSS in this plan is a reasonable starting point, not pixel-perfect — adjust `.tv-rachas-cards`/`.tv-rachas-agentes` sizing if something looks cramped).
- After the next real daily cycle of Seguimiento de Proyectos runs, `backend/state/racha-atrasados.json` should appear (or update) — confirms the streak is actually being recorded, not just defaulting to "—".

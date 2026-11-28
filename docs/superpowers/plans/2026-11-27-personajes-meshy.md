# Personajes 3D animados con Meshy.ai (reemplaza a Higgsfield) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the flat Higgsfield sprite with a real 3D character model that walks with genuine skeletal animation, picked from a fixed catalog of 12 pre-built looks (generated once via Meshy.ai, outside of production), and remove Higgsfield from the codebase entirely (including reverting the room/floor/wall/window art to its pre-Higgsfield procedural version).

**Architecture:** A fixed catalog of 12 `.glb` files (each: skinned mesh + skeleton + a baked-in walking animation clip, produced by Meshy's text-to-3D + rigging pipeline) lives in `frontend/assets/personajes/` and is committed to git like any other static asset. Each agent stores only an integer `lookId` (0–11) — no live generation, no API calls, no credits spent at runtime. The office's `character.js` loads the agent's look via `GLTFLoader`, clones it per-instance with `SkeletonUtils.clone` (so each character has independent animation state), and uses `THREE.AnimationMixer` to play the walk clip while moving and hold it paused (frozen on frame 0) while idle/seated.

**Tech Stack:** Node.js, Express, `node:test`, Three.js (`GLTFLoader`, `SkeletonUtils`, `AnimationMixer`) via the existing `three/addons/` import map (no new import-map entries needed — both modules resolve under the existing `https://unpkg.com/three@0.160.0/examples/jsm/` mapping).

## Global Constraints

- No live third-party API calls for character generation at runtime, in dev or in production — the 12 looks are a fixed, pre-built, git-committed catalog. The random `lookId` assignment at server startup is pure in-memory arithmetic (`Math.floor(rng() * 12)`), never a network call.
- `TOTAL_LOOKS = 12` is the single source of truth for the catalog size; it must be defined once (in `backend/lib/agentProfiles.js`) and imported everywhere else that needs it (never hardcoded as a second literal `12`).
- Higgsfield is removed completely: no remaining references to `higgsfieldClient.js`, `retratos.js`, `HIGGSFIELD_*` env vars, `apariencia`/`retrato` fields, or the Higgsfield CLI install step, anywhere in the repo (code, Dockerfile, entrypoint, `.env.example`).
- The walking/crowd-avoidance/status-ring/hover/select/name-tag/conversation-arc logic in `character.js` must be preserved exactly as it exists today — only the body-rendering portion (previously a `THREE.Sprite`, now a loaded 3D model) and the no-longer-relevant `setLookAt` behavior change.
- Room/environment art (`textures.js`, `room.js`, `decor.js`) reverts to the exact procedural version from commit `b728929^` (the parent of "feat: replace procedural floor/wall/skyline art with Higgsfield-generated images") — no later commit touched these three files, so this is a clean revert with no conflicts.

---

### Task 1: `backend/lib/agentProfiles.js` — replace `apariencia`/`retrato` with `lookId`

**Files:**
- Modify: `backend/lib/agentProfiles.js`
- Modify: `backend/test/agentProfiles.test.js`

**Interfaces:**
- Produces: top-level exported `TOTAL_LOOKS = 12` constant. `getProfile(agentId)` now returns `lookId: number|null` (no more `apariencia`/`retrato`). `updateProfile(agentId, {...})` no longer accepts an `apariencia` field. New: `lookOf(agentId)` → `number|null`. New: `setLook(agentId, lookId)` → validates `lookId` is an integer in `[0, TOTAL_LOOKS)`, throws a clear error otherwise, direct-writes (same pattern `setRetrato` used), returns the stored `lookId`.

- [ ] **Step 1: Write the failing tests**

In `backend/test/agentProfiles.test.js`, find and DELETE these four existing tests (they test the `apariencia`/`retrato` fields being removed in this task):
- `'getProfile incluye apariencia vacía y retrato null por defecto'`
- `'updateProfile guarda apariencia y la devuelve en getProfile'`
- `'updateProfile rechaza apariencia inválida sin escribir nada'`
- `'setRetrato escribe directo sin pasar por updateProfile y retratoOf lo lee'`

Add these in their place:

```javascript
test('getProfile incluye lookId null por defecto', () => {
  const { profiles } = setup();
  const profile = profiles.getProfile('publicador');
  assert.equal(profile.lookId, null);
});

test('setLook escribe directo y lookOf/getProfile lo reflejan', () => {
  const { profiles } = setup();
  assert.equal(profiles.lookOf('publicador'), null);
  profiles.setLook('publicador', 7);
  assert.equal(profiles.lookOf('publicador'), 7);
  assert.equal(profiles.getProfile('publicador').lookId, 7);
});

test('setLook rechaza valores fuera de rango o no enteros', () => {
  const { profiles } = setup();
  assert.throws(() => profiles.setLook('publicador', -1), /lookId debe ser un entero entre 0 y 11/);
  assert.throws(() => profiles.setLook('publicador', 12), /lookId debe ser un entero entre 0 y 11/);
  assert.throws(() => profiles.setLook('publicador', 2.5), /lookId debe ser un entero entre 0 y 11/);
  assert.throws(() => profiles.setLook('publicador', 'tres'), /lookId debe ser un entero entre 0 y 11/);
  assert.equal(profiles.lookOf('publicador'), null);
});

test('setLook en un agente desconocido lanza error', () => {
  const { profiles } = setup();
  assert.throws(() => profiles.setLook('no-existe', 0), /Agente desconocido/);
});

test('updateProfile ya no acepta apariencia (el campo se ignora silenciosamente)', () => {
  const { profiles } = setup();
  const saved = profiles.updateProfile('publicador', { apariencia: { genero: 'mujer' } });
  assert.equal(saved.apariencia, undefined);
  assert.equal(saved.lookId, null);
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/agentProfiles.test.js`
Expected: FAIL — `profiles.setLook is not a function`, `profiles.lookOf is not a function`, and `profile.lookId` is `undefined`.

- [ ] **Step 3: Implement the changes in `backend/lib/agentProfiles.js`**

Add a new top-level constant right after the existing top-level constants (after `const MAX_CICLO_HORAS = 720; // 30 días` around line 13):

```javascript
const TOTAL_LOOKS = 12;
```

Replace the entire block from `const APARIENCIA_CAMPOS = ['genero', 'cabello', 'rostro', 'ropa'];` through the end of `setRetrato` (originally lines 96–123) with:

```javascript
  function lookOf(agentId) {
    const saved = readAll()[agentId]?.lookId;
    return typeof saved === 'number' && Number.isInteger(saved) && saved >= 0 && saved < TOTAL_LOOKS ? saved : null;
  }

  function setLook(agentId, lookId) {
    requireAgent(agentId);
    if (!Number.isInteger(lookId) || lookId < 0 || lookId >= TOTAL_LOOKS) {
      throw new Error(`lookId debe ser un entero entre 0 y ${TOTAL_LOOKS - 1}`);
    }
    const all = readAll();
    all[agentId] = { ...all[agentId], lookId };
    writeAll(all);
    return lookId;
  }
```

In `getProfile`, replace the line `apariencia: aparienciaOf(agentId),\n      retrato: retratoOf(agentId),` with:

```javascript
      lookId: lookOf(agentId),
```

Change `updateProfile`'s signature (originally line 274) from:

```javascript
  function updateProfile(agentId, { rol, label, autonomous, skills, herramientas, cicloHoras, instalados, autonomia, plantilla, apariencia } = {}) {
```

to (drop `apariencia`):

```javascript
  function updateProfile(agentId, { rol, label, autonomous, skills, herramientas, cicloHoras, instalados, autonomia, plantilla } = {}) {
```

Remove this line entirely (originally line 292):

```javascript
    const normalizedApariencia = apariencia !== undefined ? normalizeApariencia(apariencia) : undefined;
```

Change the persistence condition (originally line 319) from:

```javascript
    if (normalizedSkills !== undefined || normalizedHerramientas !== undefined || normalizedInstalados !== undefined || cicloHoras !== undefined || autonomia !== undefined || normalizedApariencia !== undefined) {
```

to:

```javascript
    if (normalizedSkills !== undefined || normalizedHerramientas !== undefined || normalizedInstalados !== undefined || cicloHoras !== undefined || autonomia !== undefined) {
```

Remove this line entirely (originally line 325):

```javascript
      if (normalizedApariencia !== undefined) all[agentId].apariencia = normalizedApariencia;
```

Change the returned object of `createAgentProfiles` (originally line 359) from:

```javascript
  return { getProfile, updateProfile, hasTool, instaladosOf, cicloOf, autonomiaOf, getMemory, setMemory, remember, compressMemory, decorate, retratoOf, setRetrato, TIPOS, HERRAMIENTAS };
```

to:

```javascript
  return { getProfile, updateProfile, hasTool, instaladosOf, cicloOf, autonomiaOf, getMemory, setMemory, remember, compressMemory, decorate, lookOf, setLook, TIPOS, HERRAMIENTAS };
```

Change the final `module.exports` (originally the last line) from:

```javascript
module.exports = { createAgentProfiles, TIPOS, HERRAMIENTAS, MAX_CONTENIDO, AUTONOMIAS };
```

to:

```javascript
module.exports = { createAgentProfiles, TIPOS, HERRAMIENTAS, MAX_CONTENIDO, AUTONOMIAS, TOTAL_LOOKS };
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd backend && node --test test/agentProfiles.test.js`
Expected: PASS (all tests, old and new).

- [ ] **Step 5: Run the full backend suite**

Run: `cd backend && npm test`
Expected: Several OTHER test files will now fail (`perfilesRoute.test.js`, `departmentsRoute.test.js`) because they reference the old `apariencia`/`retrato` shape — this is expected and will be fixed in Tasks 2 and 3. Confirm `agentProfiles.test.js` itself is fully green.

- [ ] **Step 6: Commit**

```bash
git add backend/lib/agentProfiles.js backend/test/agentProfiles.test.js
git commit -m "feat: replace apariencia/retrato fields with a fixed-catalog lookId"
```

---

### Task 2: `backend/lib/looks.js` — automatic random assignment (replaces `retratos.js`)

**Files:**
- Create: `backend/lib/looks.js`
- Create: `backend/test/looks.test.js`
- Delete: `backend/lib/retratos.js`
- Delete: `backend/lib/higgsfieldClient.js`
- Delete: `backend/test/retratos.test.js`
- Delete: `backend/test/higgsfieldClient.test.js`

**Interfaces:**
- Consumes: `profiles` shape `{ lookOf(agentId), setLook(agentId, lookId) }` (Task 1).
- Produces: `asignarLooksFaltantes({ agentIds, profiles, totalLooks, rng = Math.random, log = () => {} })` → synchronous, returns the count of agents that received a new `lookId`. For each id in `agentIds` lacking a look (`profiles.lookOf(id) === null`), assigns `Math.floor(rng() * totalLooks)` via `profiles.setLook`. Never touches an agent that already has one. No network calls, no async.

- [ ] **Step 1: Write the failing tests**

Create `backend/test/looks.test.js`:

```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const { asignarLooksFaltantes } = require('../lib/looks');

function fakeProfiles(initial = {}) {
  const looks = { ...initial };
  return {
    lookOf: (id) => (id in looks ? looks[id] : null),
    setLook: (id, lookId) => {
      looks[id] = lookId;
    },
    _looks: looks,
  };
}

test('asigna un look aleatorio solo a los agentes sin uno', () => {
  const profiles = fakeProfiles({ 'ya-tiene': 5 });
  const asignados = asignarLooksFaltantes({
    agentIds: ['ya-tiene', 'agente-a', 'agente-b'],
    profiles,
    totalLooks: 12,
    rng: () => 0,
  });
  assert.equal(asignados, 2);
  assert.equal(profiles._looks['ya-tiene'], 5); // sin tocar
  assert.equal(profiles._looks['agente-a'], 0);
  assert.equal(profiles._looks['agente-b'], 0);
});

test('usa rng para escoger el índice dentro del rango', () => {
  const profiles = fakeProfiles();
  asignarLooksFaltantes({ agentIds: ['a'], profiles, totalLooks: 12, rng: () => 0.999 });
  assert.equal(profiles._looks.a, 11);
});

test('no hace nada si todos ya tienen look', () => {
  const profiles = fakeProfiles({ a: 0, b: 1 });
  const asignados = asignarLooksFaltantes({ agentIds: ['a', 'b'], profiles, totalLooks: 12, rng: () => 0.5 });
  assert.equal(asignados, 0);
});

test('registra en el log cuántos se asignaron, nada si ninguno', () => {
  const profiles = fakeProfiles();
  const logs = [];
  asignarLooksFaltantes({ agentIds: ['a', 'b'], profiles, totalLooks: 12, rng: () => 0, log: (m) => logs.push(m) });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /2/);

  const profiles2 = fakeProfiles({ a: 0 });
  const logs2 = [];
  asignarLooksFaltantes({ agentIds: ['a'], profiles: profiles2, totalLooks: 12, rng: () => 0, log: (m) => logs2.push(m) });
  assert.equal(logs2.length, 0);
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/looks.test.js`
Expected: FAIL — `Cannot find module '../lib/looks'`.

- [ ] **Step 3: Implement `backend/lib/looks.js`**

```javascript
function asignarLooksFaltantes({ agentIds, profiles, totalLooks, rng = Math.random, log = () => {} }) {
  let asignados = 0;
  for (const agentId of agentIds) {
    if (profiles.lookOf(agentId) !== null) continue;
    const lookId = Math.floor(rng() * totalLooks);
    profiles.setLook(agentId, lookId);
    asignados += 1;
  }
  if (asignados > 0) log(`Se asignó un look aleatorio a ${asignados} agente(s) sin apariencia configurada.`);
  return asignados;
}

module.exports = { asignarLooksFaltantes };
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd backend && node --test test/looks.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Delete the obsolete Higgsfield files**

```bash
git rm backend/lib/retratos.js backend/lib/higgsfieldClient.js backend/test/retratos.test.js backend/test/higgsfieldClient.test.js
```

- [ ] **Step 6: Run the full backend suite**

Run: `cd backend && npm test`
Expected: `looks.test.js` and `agentProfiles.test.js` pass; `server.js`-dependent tests are unaffected (server.js wiring changes in Task 4); `perfilesRoute.test.js`/`departmentsRoute.test.js` still fail until Tasks 3/4 — expected at this point.

- [ ] **Step 7: Commit**

```bash
git add backend/lib/looks.js backend/test/looks.test.js
git commit -m "feat: add synchronous random look assignment, remove Higgsfield generation modules"
```

---

### Task 3: `backend/routes/perfiles.js` and `backend/routes/departments.js` — `lookId` instead of `retrato`

**Files:**
- Modify: `backend/routes/perfiles.js`
- Modify: `backend/routes/departments.js`
- Modify: `backend/test/perfilesRoute.test.js`
- Modify: `backend/test/departmentsRoute.test.js`

**Interfaces:**
- Consumes: `profiles.setLook`/`profiles.getProfile` (Task 1).
- Produces: `createPerfilesRouter({ profiles })` (no more `higgsfield`/`assetsDir`/`fetchImpl` params). New route `POST /:agentId/look` with body `{ lookId }`. `sanitizeDepartments(departments, { lookIdDe = () => null } = {})` — each agent gains `lookId: lookIdDe(agent.id)` instead of `retrato`. `createDepartmentsHandler`/`createDepartmentsRouter` accept `lookIdDe` instead of `retratoDe`.

- [ ] **Step 1: Write the failing tests**

Replace the ENTIRE content of `backend/test/perfilesRoute.test.js` with:

```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPerfilesRouter } = require('../routes/perfiles');
const { createAgentProfiles } = require('../lib/agentProfiles');

function setupProfiles() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perfiles-route-'));
  const rolePath = path.join(dir, 'pm.md');
  fs.writeFileSync(rolePath, 'Eres el PM.');
  const departments = [{ id: 'administracion', label: 'Administración', agents: [{ id: 'pm', label: 'PM', deps: { rolePath } }] }];
  return createAgentProfiles({
    profilesPath: path.join(dir, 'perfiles.json'),
    memoriasDir: path.join(dir, 'memorias'),
    departments,
    createChatCompletion: async () => '',
    config: { openaiApiKey: 'k', openaiModel: 'm' },
    updateCustomAgent: () => {},
  });
}

function findRoute(router, method, routePath) {
  const layer = router.stack.find((l) => l.route?.path === routePath && l.route.methods[method]);
  if (!layer) throw new Error(`No se encontró la ruta ${method.toUpperCase()} ${routePath}`);
  return layer.route.stack[0].handle;
}

function fakeReqRes({ params = {}, body = {} } = {}) {
  const req = { params, body };
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return { req, res };
}

test('GET /:agentId devuelve el perfil con lookId null por defecto', async () => {
  const profiles = setupProfiles();
  const router = createPerfilesRouter({ profiles });
  const handler = findRoute(router, 'get', '/:agentId');
  const { req, res } = fakeReqRes({ params: { agentId: 'pm' } });
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.lookId, null);
});

test('POST /:agentId/look guarda el lookId y lo devuelve en el perfil', async () => {
  const profiles = setupProfiles();
  const router = createPerfilesRouter({ profiles });
  const handler = findRoute(router, 'post', '/:agentId/look');
  const { req, res } = fakeReqRes({ params: { agentId: 'pm' }, body: { lookId: 4 } });
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.lookId, 4);
});

test('POST /:agentId/look responde 400 con un lookId inválido', async () => {
  const profiles = setupProfiles();
  const router = createPerfilesRouter({ profiles });
  const handler = findRoute(router, 'post', '/:agentId/look');
  const { req, res } = fakeReqRes({ params: { agentId: 'pm' }, body: { lookId: 99 } });
  await handler(req, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /lookId debe ser un entero entre 0 y 11/);
});
```

In `backend/test/departmentsRoute.test.js`, find the test `'sanitizeDepartments strips module and deps, keeping only id/label'` and change its expected output from `retrato: null` to `lookId: null` for both agents (same structure, just the field name/value — `null` either way since neither agent has one assigned in the fixture). Find the test `'sanitizeDepartments pasa la ruta del retrato cuando retratoDe la devuelve'` and replace it with:

```javascript
test('sanitizeDepartments pasa el lookId cuando lookIdDe lo devuelve', () => {
  const sanitized = sanitizeDepartments(FAKE_DEPARTMENTS, { lookIdDe: (id) => (id === 'publicador' ? 3 : null) });
  assert.equal(sanitized[0].agents[0].lookId, null);
  assert.equal(sanitized[0].agents[1].lookId, 3);
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/perfilesRoute.test.js test/departmentsRoute.test.js`
Expected: FAIL — route `/:agentId/look` doesn't exist yet; `retrato`/`lookId` mismatches in departments tests.

- [ ] **Step 3: Implement `backend/routes/perfiles.js`**

Replace the entire file with:

```javascript
const express = require('express');

function wrap(fn) {
  return async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      const status = /desconocido/i.test(err.message) ? 404 : 400;
      res.status(status).json({ error: err.message });
    }
  };
}

function createPerfilesRouter({ profiles }) {
  const router = express.Router();
  router.get('/:agentId', wrap((req) => profiles.getProfile(req.params.agentId)));
  router.put(
    '/:agentId',
    wrap((req) => {
      const { rol, label, autonomous, skills, herramientas, cicloHoras, instalados, autonomia, plantilla } = req.body || {};
      return profiles.updateProfile(req.params.agentId, { rol, label, autonomous, skills, herramientas, cicloHoras, instalados, autonomia, plantilla });
    })
  );
  router.post(
    '/:agentId/look',
    wrap((req) => {
      profiles.setLook(req.params.agentId, (req.body || {}).lookId);
      return profiles.getProfile(req.params.agentId);
    })
  );
  router.get('/:agentId/memoria', wrap((req) => ({ content: profiles.getMemory(req.params.agentId) })));
  router.put('/:agentId/memoria', wrap((req) => ({ content: profiles.setMemory(req.params.agentId, (req.body || {}).content) })));
  router.post('/:agentId/memoria/comprimir', wrap(async (req) => ({ content: await profiles.compressMemory(req.params.agentId) })));
  return router;
}

module.exports = { createPerfilesRouter };
```

- [ ] **Step 4: Implement the changes in `backend/routes/departments.js`**

Change:

```javascript
function sanitizeDepartments(departments, { retratoDe = () => null } = {}) {
  return departments.map((dept) => ({
    id: dept.id,
    label: dept.label,
    agents: dept.agents.map((agent) => ({ id: agent.id, label: agent.label, retrato: retratoDe(agent.id) })),
  }));
}
```

to:

```javascript
function sanitizeDepartments(departments, { lookIdDe = () => null } = {}) {
  return departments.map((dept) => ({
    id: dept.id,
    label: dept.label,
    agents: dept.agents.map((agent) => ({ id: agent.id, label: agent.label, lookId: lookIdDe(agent.id) })),
  }));
}
```

Change:

```javascript
function createDepartmentsHandler({ departments, retratoDe }) {
  return (req, res) => {
    res.json(sanitizeDepartments(departments, { retratoDe }));
  };
}
```

to:

```javascript
function createDepartmentsHandler({ departments, lookIdDe }) {
  return (req, res) => {
    res.json(sanitizeDepartments(departments, { lookIdDe }));
  };
}
```

Change:

```javascript
function createDepartmentsRouter({ departments, createCustomAgent, updateCustomAgent, getMemory, setMemory, compressMemory, retratoDe }) {
  const router = express.Router();
  router.get('/', createDepartmentsHandler({ departments, retratoDe }));
```

to:

```javascript
function createDepartmentsRouter({ departments, createCustomAgent, updateCustomAgent, getMemory, setMemory, compressMemory, lookIdDe }) {
  const router = express.Router();
  router.get('/', createDepartmentsHandler({ departments, lookIdDe }));
```

(leave the rest of that function unchanged).

- [ ] **Step 5: Run the tests and verify they pass**

Run: `cd backend && node --test test/perfilesRoute.test.js test/departmentsRoute.test.js`
Expected: PASS.

- [ ] **Step 6: Run the full backend suite**

Run: `cd backend && npm test`
Expected: Only `server.js`-adjacent breakage remains (fixed in Task 4) — confirm both of these two test files are fully green.

- [ ] **Step 7: Commit**

```bash
git add backend/routes/perfiles.js backend/routes/departments.js backend/test/perfilesRoute.test.js backend/test/departmentsRoute.test.js
git commit -m "feat: replace retrato route/field with look across perfiles and departments routes"
```

---

### Task 4: `backend/server.js` — remove Higgsfield wiring, wire the new look assignment

**Files:**
- Modify: `backend/server.js`

No dedicated test file for `server.js` (established project convention) — verification is a syntax check plus the full suite.

**Interfaces:**
- Consumes: `asignarLooksFaltantes` (Task 2), `TOTAL_LOOKS` export from `agentProfiles.js` (Task 1), `profiles.lookOf` (Task 1), `createPerfilesRouter({ profiles })` (Task 3), `createDepartmentsRouter({ ..., lookIdDe })` (Task 3).

- [ ] **Step 1: Remove the Higgsfield requires**

Delete these two lines (currently lines 36–37):

```javascript
const { createHiggsfieldClient } = require('./lib/higgsfieldClient');
const { generarFaltantes } = require('./lib/retratos');
```

Add in their place:

```javascript
const { asignarLooksFaltantes } = require('./lib/looks');
```

Find wherever `agentProfiles` (or `createAgentProfiles`/`TOTAL_LOOKS`) is already required near the top of the file (it already requires `createAgentProfiles` from `./lib/agentProfiles` — find that existing require line) and add `TOTAL_LOOKS` to its destructured import, e.g. if the line currently reads:

```javascript
const { createAgentProfiles } = require('./lib/agentProfiles');
```

change it to:

```javascript
const { createAgentProfiles, TOTAL_LOOKS } = require('./lib/agentProfiles');
```

(If the existing require already destructures other names, add `TOTAL_LOOKS` alongside them — read the actual current line first and preserve every existing imported name.)

- [ ] **Step 2: Remove the Higgsfield client instantiation and the retratos static directory**

Delete these lines (currently lines 164–166):

```javascript
// Cliente directo a la CLI de Higgsfield, para los retratos de los personajes.
const higgsfield = createHiggsfieldClient({});
const RETRATOS_DIR = path.join(__dirname, 'state', 'retratos');
```

Nothing replaces them — there is no backend-held client or directory for this feature anymore (the look catalog lives entirely under `frontend/assets/personajes/`, already served by the existing general `express.static(path.join(ROOT, 'frontend'))` call).

- [ ] **Step 3: Update the `createDepartmentsRouter` and `createPerfilesRouter` call sites**

Change:

```javascript
    retratoDe: (agentId) => profiles.retratoOf(agentId)?.ruta || null,
```

to:

```javascript
    lookIdDe: (agentId) => profiles.lookOf(agentId),
```

Change:

```javascript
app.use('/api/perfiles', createPerfilesRouter({ profiles, higgsfield, assetsDir: RETRATOS_DIR }));
```

to:

```javascript
app.use('/api/perfiles', createPerfilesRouter({ profiles }));
```

- [ ] **Step 4: Remove the `/assets/retratos` static route**

Delete this line entirely (it served the old runtime-generated Higgsfield images; the new look catalog is a plain static asset under `frontend/assets/`, already covered by the general static middleware on the next line):

```javascript
app.use('/assets/retratos', express.static(RETRATOS_DIR));
```

- [ ] **Step 5: Replace the automatic generation call with the automatic assignment call**

Replace this entire block:

```javascript
// Genera un retrato aleatorio para cualquier agente que aún no tenga uno. Corre en segundo plano
// (nunca bloquea el arranque del servidor) y, si Higgsfield no está configurado, no hace nada.
generarFaltantes({
  agentIds: allAgents.map((a) => a.id),
  profiles,
  higgsfield,
  assetsDir: RETRATOS_DIR,
  log: (msg) => actividad.log('oficina', 'nota', `🖼️ ${msg}`),
}).catch((err) => console.error('Error generando retratos automáticos:', err.message));
```

with:

```javascript
// Asigna un look aleatorio a cualquier agente que aún no tenga uno. Es una elección de índice en
// memoria (no llama a ninguna API ni gasta créditos), así que corre de forma síncrona aquí mismo.
asignarLooksFaltantes({
  agentIds: allAgents.map((a) => a.id),
  profiles,
  totalLooks: TOTAL_LOOKS,
  log: (msg) => actividad.log('oficina', 'nota', `🧑‍🤝‍🧑 ${msg}`),
});
```

- [ ] **Step 6: Verify syntax**

Run: `cd backend && node -c server.js`
Expected: exit code 0.

- [ ] **Step 7: Run the full backend suite**

Run: `cd backend && npm test`
Expected: PASS, full suite green (no remaining `apariencia`/`retrato`/Higgsfield-shaped test expectations anywhere).

- [ ] **Step 8: Commit**

```bash
git add backend/server.js
git commit -m "feat: wire synchronous look assignment into server.js, remove Higgsfield client"
```

---

### Task 5: Remove Higgsfield from production config (Dockerfile / entrypoint / `.env.example`)

**Files:**
- Modify: `Dockerfile`
- Modify: `docker-entrypoint.sh`
- Modify: `backend/.env.example`

No automated test — infrastructure, verified by a syntax check.

- [ ] **Step 1: Remove the Higgsfield CLI install from the Dockerfile**

Delete these two lines:

```dockerfile
# CLI de Higgsfield para los retratos de los personajes (ver backend/lib/higgsfieldClient.js).
RUN npm i -g @higgsfield/cli
```

- [ ] **Step 2: Remove the Higgsfield credentials block from the entrypoint**

In `docker-entrypoint.sh`, delete this entire block:

```sh
# Credenciales de Higgsfield (si están configuradas): se guardó `~/.config/higgsfield/credentials.json`
# en base64 como HIGGSFIELD_CREDENTIALS_B64 para no requerir login interactivo (imposible en un
# contenedor sin navegador). Sin esta variable, el servidor sigue funcionando normal: los retratos
# simplemente no se generan (ver backend/lib/higgsfieldClient.js -> estado()).
if [ -n "$HIGGSFIELD_CREDENTIALS_B64" ]; then
  mkdir -p /app/.higgsfield
  if echo "$HIGGSFIELD_CREDENTIALS_B64" | base64 -d > /app/.higgsfield/credentials.json 2>/dev/null; then
    export HIGGSFIELD_CREDENTIALS_PATH=/app/.higgsfield/credentials.json
  else
    echo "Advertencia: HIGGSFIELD_CREDENTIALS_B64 no es base64 válido; se omite (los retratos no se generarán)." >&2
  fi
fi
```

The file should end with just:

```sh
exec "$@"
```

right after the existing `departamentos`/`state` seeding block (do not remove that seeding block — only the Higgsfield block above it).

- [ ] **Step 3: Remove the Higgsfield block from `.env.example`**

Delete this entire block:

```
# Retratos de personajes (Higgsfield). En tu máquina ya hiciste login interactivo (higgsfield auth
# login) — en producción no hay navegador, así que en vez de eso le pasas el archivo de
# credenciales ya autenticado, codificado en base64, y el id de tu workspace.
# Para generar el valor de HIGGSFIELD_CREDENTIALS_B64 en tu máquina (donde ya hiciste login):
#   node -e "console.log(require('fs').readFileSync(require('path').join(require('os').homedir(),'.config','higgsfield','credentials.json')).toString('base64'))"
# Pega el resultado como variable de entorno en EasyPanel (NO la subas al repo ni la compartas).
HIGGSFIELD_CREDENTIALS_B64=
# HIGGSFIELD_WORKSPACE_ID también hace falta en LOCAL si "higgsfield account status" funciona en tu
# terminal pero el servidor igual falla con "No workspace selected": el proceso del servidor no
# siempre hereda la configuración guardada por "higgsfield auth login" (~/.config/higgsfield/config.json).
# Consíguelo con: higgsfield workspace list --json (columna "id" donde "is_selected" sea true).
HIGGSFIELD_WORKSPACE_ID=
```

- [ ] **Step 4: Verify shell syntax**

Run: `sh -n docker-entrypoint.sh`
Expected: exit code 0, no output.

- [ ] **Step 5: Commit**

```bash
git add Dockerfile docker-entrypoint.sh backend/.env.example
git commit -m "chore: remove Higgsfield from production configuration"
```

---

### Task 6: Revert room/environment art to procedural (pre-Higgsfield)

**Files:**
- Modify: `frontend/src/world/textures.js`
- Modify: `frontend/src/world/room.js`
- Modify: `frontend/src/world/decor.js`
- Delete: `frontend/assets/ambiente/piso.jpg`, `frontend/assets/ambiente/pared.jpg`, `frontend/assets/ambiente/skyline.jpg`

No automated test (established convention for frontend/visual code). This is a clean, conflict-free git revert: no commit after `b728929` (the commit that introduced the Higgsfield room art) touched any of these three files, confirmed by `git log --oneline b728929..HEAD -- frontend/src/world/textures.js frontend/src/world/room.js frontend/src/world/decor.js` returning empty.

- [ ] **Step 1: Revert the three files to their pre-Higgsfield content**

```bash
git checkout b728929^ -- frontend/src/world/textures.js frontend/src/world/room.js frontend/src/world/decor.js
```

- [ ] **Step 2: Remove the now-unused Higgsfield-generated image assets**

```bash
git rm frontend/assets/ambiente/piso.jpg frontend/assets/ambiente/pared.jpg frontend/assets/ambiente/skyline.jpg
```

- [ ] **Step 3: Verify syntax**

Run: `cd frontend && node --check src/world/textures.js && node --check src/world/room.js && node --check src/world/decor.js`
Expected: exit code 0 for all three, no output (these files were valid JS both before and after Higgsfield, so this should pass trivially — it only catches a bad revert/merge).

- [ ] **Step 4: Confirm no other file still references the removed image paths**

Run: `grep -rn "ambiente/piso\|ambiente/pared\|ambiente/skyline" frontend/src/`
Expected: no matches (both `textures.js`'s reverted content and everything else should be clean of these paths — if any match appears, STOP and report NEEDS_CONTEXT, since it means some other file was relying on the Higgsfield asset paths and needs to be identified before proceeding).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/world/textures.js frontend/src/world/room.js frontend/src/world/decor.js
git commit -m "revert: restore procedural floor/wall/skyline art (drop Higgsfield room assets)"
```

---

### Task 7: Copy the generated look catalog into `frontend/assets/personajes/`

**Files:**
- Create: `frontend/assets/personajes/look-00.glb` … `look-11.glb` (12 files)
- Create: `frontend/assets/personajes/look-00-thumb.png` … `look-11-thumb.png` (12 files)

No automated test — these are binary asset files already generated and validated (visually reviewed) earlier in this session. This task is pure file placement, not generation.

**Important naming note:** the 12 looks were generated and downloaded during this session under the names `look-01` through `look-12` (1-indexed, matching the order they were created in). The code (Task 1's `TOTAL_LOOKS = 12`, Task 8's `character.js`, Task 9's frontend) all use **0-indexed** `lookId` values (0 through 11). This task is responsible for the renumbering: `look-01` → `look-00`, `look-02` → `look-01`, …, `look-12` → `look-11`.

- [ ] **Step 1: Locate the generated files**

The 12 generated pairs (`look-XX.glb` + `look-XX-thumb.png`, 1-indexed `01`–`12`) are in the session's scratchpad directory under `looks-output/`. Confirm all 24 files are present and non-empty before copying:

```bash
ls -la "<scratchpad-path>/looks-output/"
```

Expected: 12 `.glb` files (each several MB) and 12 `-thumb.png` files (each 100–200 KB), named `look-01.glb`/`look-01-thumb.png` through `look-12.glb`/`look-12-thumb.png`. If any are missing or 0 bytes, STOP and report NEEDS_CONTEXT — do not proceed with an incomplete catalog.

- [ ] **Step 2: Create the destination directory and copy with renumbering**

```bash
mkdir -p frontend/assets/personajes
for i in $(seq 1 12); do
  src_num=$(printf "%02d" "$i")
  dst_num=$(printf "%02d" "$((i - 1))")
  cp "<scratchpad-path>/looks-output/look-${src_num}.glb" "frontend/assets/personajes/look-${dst_num}.glb"
  cp "<scratchpad-path>/looks-output/look-${src_num}-thumb.png" "frontend/assets/personajes/look-${dst_num}-thumb.png"
done
```

- [ ] **Step 3: Verify the destination**

```bash
ls -la frontend/assets/personajes/
```

Expected: exactly 24 files, `look-00.glb`/`look-00-thumb.png` through `look-11.glb`/`look-11-thumb.png`, each with a plausible non-zero size matching its source file.

- [ ] **Step 4: Commit**

```bash
git add frontend/assets/personajes/
git commit -m "feat: add the 12-look Meshy.ai character catalog (glb + thumbnails)"
```

(This commit will be large — each `.glb` is several MB, ~12 of them — this is expected and intentional; they are the actual game assets, not generated-then-discarded intermediates.)

---

### Task 8: `frontend/src/world/character.js` — load the 3D look instead of a sprite

**Files:**
- Modify: `frontend/src/world/character.js`
- Modify: `frontend/src/scene.js`

No automated test (established convention). This is the highest-risk task — read the entire current file first (reproduced in full below as the exact starting point) before editing.

**Interfaces:**
- Consumes: nothing new from other tasks (this task is self-contained aside from asset files already placed in Task 7).
- Produces: `createCharacter({ agentId, rng, accent, crowd = null, lookId = null })` — note the renamed/changed last parameter (was `retratoRuta: string|null`, now `lookId: number|null`). Returns the same 10-member object as before: `root`, `ringMaterial`, `setSeat`, `setStatus`, `update`, `setHovered`, `setSelected`, `activity`, `setLookAt`, `focusPoint` — all with the same call signatures as today, so no other file besides `scene.js`'s `createCharacter(...)` call site needs to change.

- [ ] **Step 1: Replace the entire content of `frontend/src/world/character.js`**

```javascript
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SkeletonUtils } from 'three/addons/utils/SkeletonUtils.js';
import { keepDynamic, mergeStatic } from './optimize.js';

const WALK_SPEED = 1.15;
// Distancia mínima entre los centros de dos personas (cuerpo + espacio personal).
const PERSONAL_SPACE = 0.62;
// Si alguien le bloquea el paso más de esto, se rinde y regresa a su lugar.
const MAX_WAIT = 3.5;
// Direcciones alternativas para esquivar (primero hacia su derecha, como en un pasillo).
const DETOURS = [-0.6, 0.6, -1.15, 1.15];
const HALF_PI = Math.PI / 2;

const loader = new GLTFLoader();
// Una sola carga de red por look, sin importar cuántos agentes lo compartan.
const lookCache = new Map();

function loadLook(lookId) {
  if (!lookCache.has(lookId)) {
    const url = `/assets/personajes/look-${String(lookId).padStart(2, '0')}.glb`;
    lookCache.set(
      lookId,
      new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject))
    );
  }
  return lookCache.get(lookId);
}

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Persona representada con un modelo 3D real (uno de los 12 looks del catálogo de Meshy.ai, cada
 * uno con su propia animación de caminar ya incluida). Toda la lógica de movimiento y de estados
 * (caminar a la zona de café y volver, esquivar a los demás, anillo de estatus, hover/selección,
 * conversación) se conserva igual que antes. `crowd` (opcional) le dice dónde están los demás y le
 * reparte lugares libres en la zona de café, para que nunca ocupen el mismo espacio.
 */
export function createCharacter({ agentId, rng, accent, crowd = null, lookId = null }) {
  const root = new THREE.Group();
  root.userData.agentId = agentId;

  // Anillo de estatus en el piso
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x9aa0a6, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 64), ringMat);
  ring.rotation.x = -HALF_PI;
  ring.position.y = 0.012;
  ring.renderOrder = 2;
  ring.userData.agentId = agentId;
  root.add(ring);
  ring.castShadow = false;
  keepDynamic(ring);
  mergeStatic(root);

  // El modelo 3D se agrega cuando termine de cargar (asíncrono); el esqueleto animado nunca se
  // fusiona con mergeStatic (isSkinnedMesh queda siempre excluido), así que no hace falta volver
  // a llamarlo después de agregarlo.
  let mixer = null;
  let walkAction = null;
  const resolvedLookId = Number.isInteger(lookId) ? lookId : 0;
  loadLook(resolvedLookId).then((gltf) => {
    const model = SkeletonUtils.clone(gltf.scene);
    model.userData.agentId = agentId;
    model.traverse((o) => {
      if (o.isMesh) o.userData.agentId = agentId;
    });
    root.add(model);
    const clip = gltf.animations[0];
    if (clip) {
      mixer = new THREE.AnimationMixer(model);
      walkAction = mixer.clipAction(clip);
      walkAction.play();
      mixer.update(0); // aplica la pose inicial del ciclo (se ve como un alto natural a medio paso)
      walkAction.paused = true;
    }
  });

  const state = {
    status: 'idle',
    mode: 'seated',
    seat: new THREE.Vector3(),
    route: [],
    path: [],
    passed: [],
    returning: false,
    timer: 0,
    spotTime: 0,
    targetYaw: 0,
    nextOutingAt: 8 + rng() * 35,
    hovered: false,
    selected: false,
    waited: 0,
  };

  function setSeat(position, route) {
    state.seat.copy(position);
    state.route = route;
    root.position.copy(position);
    root.rotation.y = 0;
  }

  function setStatus(status) {
    state.status = status || 'idle';
  }

  function startReturn() {
    state.returning = true;
    state.path = [...state.passed].reverse().map((p) => p.clone());
    state.path.push(state.seat.clone());
    state.mode = 'walking';
    state.passed = [];
  }

  /** ¿Se puede parar en (x, z) sin invadir el espacio de nadie? */
  function isFree(x, z) {
    if (!crowd) return true;
    const here = root.position;
    return crowd.others().every((o) => {
      const after = Math.hypot(o.x - x, o.z - z);
      if (after >= PERSONAL_SPACE) return true;
      // Si ya estaban encimados (p. ej. al cargar), solo se permite alejarse.
      return after > Math.hypot(o.x - here.x, o.z - here.z) + 1e-4;
    });
  }

  /** Avanza hacia (ux, uz); si alguien estorba, prueba rodearlo. Devuelve si se movió. */
  function tryStep(ux, uz, step) {
    const options = [0, ...DETOURS];
    for (const angle of options) {
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      const vx = ux * c + uz * sn;
      const vz = -ux * sn + uz * c;
      const len = angle === 0 ? step : step * 0.75;
      const nx = root.position.x + vx * len;
      const nz = root.position.z + vz * len;
      if (isFree(nx, nz)) {
        root.position.x = nx;
        root.position.z = nz;
        state.targetYaw = Math.atan2(vx, vz);
        return true;
      }
    }
    return false;
  }

  /** Paso lateral o hacia atrás (orden aleatorio) para destrabar a dos que se bloquean. */
  function sidestep(ux, uz, step) {
    const angles = [HALF_PI, -HALF_PI, Math.PI * 0.75, -Math.PI * 0.75, Math.PI].sort(() => Math.random() - 0.5);
    for (const angle of angles) {
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      const nx = root.position.x + (ux * c + uz * sn) * step;
      const nz = root.position.z + (-ux * sn + uz * c) * step;
      if (isFree(nx, nz)) {
        root.position.x = nx;
        root.position.z = nz;
        return true;
      }
    }
    return false;
  }

  function think(dt, t) {
    const out = state.mode !== 'seated';
    if (out && state.status !== 'idle' && !state.returning && state.mode !== 'toSit') {
      if (state.mode === 'toStand') state.mode = 'seated';
      else startReturn();
    }

    switch (state.mode) {
      case 'seated':
        if (state.status === 'idle' && state.route.length && t > state.nextOutingAt) {
          // Pide un lugar libre en la zona de café; si están todos ocupados, lo intenta más tarde.
          const spot = crowd ? crowd.reserveSpot() : null;
          if (crowd && !spot) {
            state.nextOutingAt = t + 10 + Math.random() * 15;
            break;
          }
          state.mode = 'toStand';
          state.timer = 0.7;
          state.returning = false;
          state.passed = [];
          state.waited = 0;
          state.path = state.route.map((p) => p.clone());
          if (spot) state.path.push(new THREE.Vector3(spot.x, 0, state.path[state.path.length - 1].z), spot);
        }
        break;
      case 'toStand':
        state.timer -= dt;
        if (state.timer <= 0) state.mode = 'walking';
        break;
      case 'walking': {
        const wp = state.path[0];
        if (!wp) break;
        const dx = wp.x - root.position.x;
        const dz = wp.z - root.position.z;
        const dist = Math.hypot(dx, dz);
        const arrived = () => {
          state.path.shift();
          if (!state.returning) state.passed.push(wp);
          if (!state.path.length) {
            if (state.returning) {
              state.mode = 'toSit';
              state.timer = 0.8;
              state.targetYaw = 0;
            } else {
              state.mode = 'atSpot';
              state.timer = 6 + Math.random() * 5;
              state.spotTime = 0;
            }
          }
        };
        if (dist < 0.04) {
          // Se acomoda en el punto exacto solo si no invade a nadie.
          if (isFree(wp.x, wp.z)) {
            root.position.x = wp.x;
            root.position.z = wp.z;
          }
          arrived();
        } else {
          const step = Math.min(dist, WALK_SPEED * dt);
          const moved = tryStep(dx / dist, dz / dist, step);
          if (moved) {
            state.waited = 0;
          } else if (state.path.length > 1 && dist < PERSONAL_SPACE + 0.15) {
            // Alguien está parado sobre un punto intermedio de la ruta: lo da por alcanzado.
            arrived();
          } else {
            // Bloqueado: espera mirando hacia donde iba.
            state.targetYaw = Math.atan2(dx, dz);
            state.waited += dt;
            if (state.waited > 1.2 && sidestep(dx / dist, dz / dist, WALK_SPEED * dt * 0.6)) {
              // Se hizo a un lado para destrabar un cara a cara.
            }
            if (state.waited > MAX_WAIT && !state.returning) {
              state.waited = 0;
              startReturn();
            }
          }
        }
        break;
      }
      case 'atSpot':
        state.spotTime += dt;
        state.timer -= dt;
        if (state.timer <= 0) startReturn();
        break;
      case 'toSit':
        state.timer -= dt;
        if (state.timer <= 0) {
          state.mode = 'seated';
          state.returning = false;
          crowd?.releaseSpot();
          state.nextOutingAt = t + 30 + Math.random() * 60;
        }
        break;
      default:
        break;
    }

    root.rotation.y += angleDiff(state.targetYaw, root.rotation.y) * Math.min(1, dt * 7);
  }

  function update(dt, t) {
    think(dt, t);

    let opacity = 0.85;
    if (state.status === 'trabajando') opacity = 0.55 + Math.sin(t * 5) * 0.3;
    if (state.status === 'error') opacity = 0.5 + Math.sin(t * 9) * 0.4;
    ringMat.opacity = opacity;
    const f = 1 - Math.exp(-dt * 11);
    const s = state.selected ? 1.25 : state.hovered ? 1.15 : 1;
    ring.scale.setScalar(ring.scale.x + (s - ring.scale.x) * f);

    if (walkAction) {
      const isWalking = state.mode === 'walking';
      walkAction.paused = !isWalking;
      if (isWalking) mixer.update(dt);
    }
  }

  return {
    root,
    ringMaterial: ringMat,
    setSeat,
    setStatus,
    update,
    setHovered: (v) => {
      state.hovered = v;
    },
    setSelected: (v) => {
      state.selected = v;
    },
    /** Lo que está haciendo físicamente (para la etiqueta). */
    activity: () => (state.mode === 'seated' ? null : 'coffee'),
    /** Ya no aplica: un modelo 3D real no gira la cabeza por separado del cuerpo. Se conserva como
     * no-op porque scene.js la sigue llamando para la animación de conversación. */
    setLookAt: () => {},
    focusPoint: (target) => target.set(root.position.x, 1.2, root.position.z),
  };
}
```

- [ ] **Step 2: Update `frontend/src/scene.js`'s `createCharacter` call**

Change:

```javascript
      const character = createCharacter({
        agentId: agent.id,
        rng: seededRandom(hashString(agent.id) ^ 0x9e3779b9),
        accent: theme.accent,
        crowd: crowdFor(agent.id, department.id),
        retratoRuta: agent.retrato,
      });
```

to:

```javascript
      const character = createCharacter({
        agentId: agent.id,
        rng: seededRandom(hashString(agent.id) ^ 0x9e3779b9),
        accent: theme.accent,
        crowd: crowdFor(agent.id, department.id),
        lookId: agent.lookId,
      });
```

Everything else in `scene.js` (the pickables traversal at line 216, the `tag.position.set(0, 1.85, 0)` / `character.root.add(tag)` lines, the `character.update(dt, t, camera.position)` call, the conversation-arc `focusPoint`/`setLookAt` call sites) needs NO changes — they all already call methods that still exist with the same signatures on the returned object.

- [ ] **Step 3: Verify syntax**

Run: `cd frontend && node --check src/world/character.js && node --check src/scene.js`
Expected: exit code 0 for both, no output.

- [ ] **Step 4: Confirm no stale references remain**

Run: `grep -rn "retratoRuta\|fallbackAvatarTexture\|THREE.Sprite\|SpriteMaterial" frontend/src/world/character.js frontend/src/scene.js`
Expected: no matches. If any appear, STOP and report NEEDS_CONTEXT with what you found.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/world/character.js frontend/src/scene.js
git commit -m "feat: render characters as animated 3D models from the Meshy.ai look catalog"
```

---

### Task 9: Frontend — "Apariencia" tab becomes a look browser

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/src/api.js`
- Modify: `frontend/src/perfilEditor.js`
- Modify: `frontend/src/ui.js`
- Modify: `frontend/src/main.js`

No automated test (established convention). All avatar `<img>` elements across this task point at the pre-generated thumbnail PNGs from Task 7 (`frontend/assets/personajes/look-XX-thumb.png`) — no backend call is needed to render an avatar, only to persist a chosen `lookId`.

- [ ] **Step 1: Replace the "Apariencia" pane markup in `frontend/index.html`**

Replace the entire `<section class="perfil-pane" data-pane="apariencia">...</section>` block with:

```html
        <section class="perfil-pane" data-pane="apariencia">
          <p class="perfil-help">Cómo se ve este trabajador en la oficina 3D. Navega entre los looks
            disponibles con las flechas y guarda el que más le quede.</p>
          <div id="look-preview" class="perfil-retrato-preview"></div>
          <div class="perfil-actions" style="justify-content: center; gap: 16px;">
            <button id="look-prev" class="btn ghost" aria-label="Look anterior">←</button>
            <span id="look-label" class="muted"></span>
            <button id="look-next" class="btn ghost" aria-label="Look siguiente">→</button>
          </div>
          <div class="perfil-actions">
            <span id="look-result" class="muted"></span>
            <button id="look-guardar" class="btn primary">Guardar look</button>
          </div>
        </section>
```

(The `<button class="perfil-tab" data-tab="apariencia">` tab button itself, right above this pane, needs no change — same tab id, same label, just different pane content.)

- [ ] **Step 2: Replace `generarRetrato` with `guardarLook` in `frontend/src/api.js`**

Change:

```javascript
export async function generarRetrato(agentId, apariencia) {
  return jsonOrThrow(
    await fetch(`${PERFILES_URL}/${encodeURIComponent(agentId)}/retrato`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apariencia }),
    })
  );
}
```

to:

```javascript
export async function guardarLook(agentId, lookId) {
  return jsonOrThrow(
    await fetch(`${PERFILES_URL}/${encodeURIComponent(agentId)}/look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lookId }),
    })
  );
}
```

- [ ] **Step 3: Update `frontend/src/perfilEditor.js`**

Change the import line at the top from:

```javascript
import { fetchPerfil, savePerfil, fetchMemoria, saveMemoria, comprimirMemoria, fetchBaseDatosEstado, probarBaseDatos, fetchConsultasBD, fetchCorreoEstado, saveCorreoConfig, probarCorreo, fetchCorreos, fetchCiclos, fetchInstalables, instalarSkill, quitarSkillInstalada, instalarPlugin, probarPlugin, quitarPlugin, generarRetrato } from './api.js';
```

to:

```javascript
import { fetchPerfil, savePerfil, fetchMemoria, saveMemoria, comprimirMemoria, fetchBaseDatosEstado, probarBaseDatos, fetchConsultasBD, fetchCorreoEstado, saveCorreoConfig, probarCorreo, fetchCorreos, fetchCiclos, fetchInstalables, instalarSkill, quitarSkillInstalada, instalarPlugin, probarPlugin, quitarPlugin, guardarLook } from './api.js';
```

Add this constant near the top of the module (outside any function), alongside other module-level constants:

```javascript
const TOTAL_LOOKS = 12;
```

In `fillRol()`, change:

```javascript
    const avatar = $('perfil-avatar');
    if (perfil.retrato?.ruta) {
      avatar.innerHTML = `<img src="${perfil.retrato.ruta}" alt="" />`;
      avatar.style.background = 'transparent';
    } else {
      avatar.textContent = perfil.label.charAt(0).toUpperCase();
      avatar.style.background = accentOf(perfil.departmentId);
    }
```

to:

```javascript
    const avatar = $('perfil-avatar');
    if (perfil.lookId !== null && perfil.lookId !== undefined) {
      avatar.innerHTML = `<img src="/assets/personajes/look-${String(perfil.lookId).padStart(2, '0')}-thumb.png" alt="" />`;
      avatar.style.background = 'transparent';
    } else {
      avatar.textContent = perfil.label.charAt(0).toUpperCase();
      avatar.style.background = accentOf(perfil.departmentId);
    }
```

Replace the entire `renderRetratoPreview`/`fillApariencia`/`generarRetratoClick` block (originally lines 186–229) with:

```javascript
  let lookEnEdicion = 0;

  function renderLookPreview() {
    const box = $('look-preview');
    box.innerHTML = `<img src="/assets/personajes/look-${String(lookEnEdicion).padStart(2, '0')}-thumb.png" alt="Look ${lookEnEdicion + 1}" />`;
    $('look-label').textContent = `Look ${lookEnEdicion + 1} de ${TOTAL_LOOKS}`;
  }

  function fillApariencia() {
    lookEnEdicion = typeof perfil.lookId === 'number' ? perfil.lookId : 0;
    $('look-result').textContent = '';
    renderLookPreview();
  }

  function cambiarLook(delta) {
    lookEnEdicion = (lookEnEdicion + delta + TOTAL_LOOKS) % TOTAL_LOOKS;
    renderLookPreview();
  }

  async function guardarLookClick() {
    const button = $('look-guardar');
    setBusy(button, true);
    try {
      perfil = await guardarLook(agentId, lookEnEdicion);
      $('look-result').textContent = '✓ Look guardado';
      fillRol(); // refresca el avatar (#perfil-avatar) con el nuevo look
      onSaved?.(perfil, { labelChanged: false });
    } catch (err) {
      $('look-result').textContent = `✕ ${err.message}`;
    } finally {
      setBusy(button, false);
    }
  }
```

Find the call to `fillApariencia();` inside `open(id)` (right after `fillRol();`) — leave it exactly as-is, it now calls the new function above.

Near the other `$(...).addEventListener(...)` calls at the bottom of the setup function, change:

```javascript
  $('apariencia-generar').addEventListener('click', generarRetratoClick);
```

to:

```javascript
  $('look-prev').addEventListener('click', () => cambiarLook(-1));
  $('look-next').addEventListener('click', () => cambiarLook(1));
  $('look-guardar').addEventListener('click', guardarLookClick);
```

- [ ] **Step 4: Update `frontend/src/ui.js`**

Change the `open` function's signature and avatar-rendering lines from:

```javascript
  function open(agentId, label, agentStatus, accent, retratoRuta) {
    currentAgentId = agentId;
    currentLabel = label;
    title.textContent = label;
    if (retratoRuta) {
      avatar.innerHTML = `<img src="${retratoRuta}" alt="" />`;
    } else {
      avatar.innerHTML = '';
      avatar.textContent = label.charAt(0).toUpperCase();
    }
```

to:

```javascript
  function open(agentId, label, agentStatus, accent, lookId) {
    currentAgentId = agentId;
    currentLabel = label;
    title.textContent = label;
    if (lookId !== null && lookId !== undefined) {
      avatar.innerHTML = `<img src="/assets/personajes/look-${String(lookId).padStart(2, '0')}-thumb.png" alt="" />`;
    } else {
      avatar.innerHTML = '';
      avatar.textContent = label.charAt(0).toUpperCase();
    }
```

(leave the rest of the function body unchanged).

- [ ] **Step 5: Update `frontend/src/main.js`**

Rename the tracking map and update its three use sites. Change:

```javascript
const agentRetratos = {};
```

to:

```javascript
const agentLooks = {};
```

Change:

```javascript
    agentRetratos[perfil.id] = perfil.retrato?.ruta || null;
```

to:

```javascript
    agentLooks[perfil.id] = typeof perfil.lookId === 'number' ? perfil.lookId : null;
```

Change:

```javascript
      panel.open(perfil.id, perfil.label, latestStatus[perfil.id], agentAccents[perfil.id], perfil.retrato?.ruta || null);
```

to:

```javascript
      panel.open(perfil.id, perfil.label, latestStatus[perfil.id], agentAccents[perfil.id], typeof perfil.lookId === 'number' ? perfil.lookId : null);
```

Change:

```javascript
  panel.open(agentId, agentLabels[agentId] || agentId, latestStatus[agentId], agentAccents[agentId], agentRetratos[agentId]);
```

to:

```javascript
  panel.open(agentId, agentLabels[agentId] || agentId, latestStatus[agentId], agentAccents[agentId], agentLooks[agentId]);
```

Change:

```javascript
      agentRetratos[agent.id] = agent.retrato || null;
```

to:

```javascript
      agentLooks[agent.id] = typeof agent.lookId === 'number' ? agent.lookId : null;
```

- [ ] **Step 6: Verify syntax**

Run: `cd frontend && node --check src/api.js && node --check src/perfilEditor.js && node --check src/ui.js && node --check src/main.js`
Expected: exit code 0 for all four, no output.

- [ ] **Step 7: Confirm no stale references remain**

Run: `grep -rn "retrato\|Retrato\|apariencia\|Apariencia-genero\|apariencia-cabello" frontend/src/api.js frontend/src/perfilEditor.js frontend/src/ui.js frontend/src/main.js`
Expected: no matches (the literal string "Apariencia" as a tab label in `index.html` is fine and untouched; this check is only against the four JS files). If any match appears, STOP and report NEEDS_CONTEXT.

- [ ] **Step 8: Commit**

```bash
git add frontend/index.html frontend/src/api.js frontend/src/perfilEditor.js frontend/src/ui.js frontend/src/main.js
git commit -m "feat: turn the Apariencia tab into a look-catalog browser"
```

---

### Task 10: Final verification

**Files:** none (verification only).

- [ ] **Step 1: Run the full backend suite**

Run: `cd backend && npm test`
Expected: PASS, 0 failures, and zero remaining references anywhere in test output to `apariencia`, `retrato`, or `higgsfield`.

- [ ] **Step 2: Confirm no backend code references Higgsfield or the old fields**

Run: `grep -rln "higgsfield\|Higgsfield\|apariencia\|retrato" backend/ --include=*.js`
Expected: no matches. (If `backend/state/perfiles.json` or similar JSON data files still contain old `apariencia`/`retrato` keys from before this migration, that's fine — dead JSON keys in already-committed runtime state are harmless and out of scope for this plan; this check is for `.js` source files only.)

- [ ] **Step 3: Syntax-check every touched frontend file**

Run: `cd frontend && node --check src/api.js && node --check src/perfilEditor.js && node --check src/ui.js && node --check src/main.js && node --check src/world/character.js && node --check src/scene.js && node --check src/world/textures.js && node --check src/world/room.js && node --check src/world/decor.js`
Expected: exit code 0 for all.

- [ ] **Step 4: Verify Docker files**

Run: `sh -n docker-entrypoint.sh`
Expected: exit code 0.

- [ ] **Step 5: Confirm the asset catalog is complete and committed**

Run: `git ls-files frontend/assets/personajes/ | wc -l`
Expected: `24` (12 `.glb` + 12 `-thumb.png`).

- [ ] **Step 6: Note for the founder (not a code step)**

This plan cannot be visually verified in this environment (no browser). Before trusting this in production, open the office app in a browser and confirm: characters render as real 3D models that visibly walk (legs/arms moving) when going to the coffee station and back, and stand still (not mid-air or T-posed) the rest of the time; clicking a character still selects it; the conversation arc between two talking agents still draws correctly; the floor/walls/window look like the original procedural pattern again (not the photo-like Higgsfield art); the "Apariencia" tab shows a look preview with working `←`/`→` navigation and a working "Guardar look" button that updates the 3D character after reload.

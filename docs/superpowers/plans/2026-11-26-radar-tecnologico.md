# Radar Tecnológico Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a new agent, Radar Tecnológico (Administración), that watches real software-development trends (via an optional Exa search plugin) and writes a daily markdown report connecting those trends to possible product ideas for Intelekia, plus free-form chat.

**Architecture:** Reuses the existing dated-report pattern already proven in `backend/agents/seguimientoCRM.js` + `backend/lib/reportes.js` (no new lib code). Real web search comes from the generic MCP-plugin mechanism already wired into every agent's `createChatCompletion` (via `colleagues.completionFor`) — no new integration code, no new `server.js`/`config.js` wiring. The agent itself does not care whether Exa is installed: its role instructs it to say `[SIN BÚSQUEDA]` and avoid inventing facts when no search tool is available, mirroring `buscador-tendencias`'s existing convention.

**Tech Stack:** Node.js ≥18, `node:test` + `node:assert/strict`, reuses `backend/lib/reportes.js` as-is.

## Global Constraints

- This is a brand-new, separate agent — `buscador-tendencias` (Marketing) must NOT change.
- Department: Administración, id `radar-tecnologico`, `cicloHoras: 24`.
- Reports saved to `departamentos/administracion/content/reportes-tecnologia/` using the existing `lib/reportes.js` helpers (`reporteIdFor`, `ultimoReporte`, `resumenDe`, `guardarReporte`, `fechaLocal`) — do not duplicate or modify that library.
- No new dependency wiring in `backend/server.js` or `backend/config.js` — this agent needs nothing beyond `contextPath`, `rolePath`, `reportesDir`, and the shared `{apiKey, model, createChatCompletion}` already provided to every agent.
- `runCycle` always saves the report returned by the model, even if the model says it had no search tool — there is no "reject and don't save" branch like `seguimientoCRM`'s `SIN_ACCESO` (that pattern does not apply here; the model marks `[SIN BÚSQUEDA]` *inside* the saved report instead, same as `buscador-tendencias`'s existing convention).
- Report format produced by the role must have exactly these three markdown sections, in this order: `## Resumen`, `## Qué pasó`, `## 💡 Ideas para Intelekia`.

---

### Task 1: Agent module `radarTecnologico.js` (runCycle, chat, describeSuccess)

**Files:**
- Create: `backend/agents/radarTecnologico.js`
- Test: `backend/test/radarTecnologico.test.js`

**Interfaces:**
- Consumes: `backend/lib/reportes.js` exports `{ TIME_ZONE, fechaLocal, reporteIdFor, ultimoReporte, resumenDe, guardarReporte }` (already implemented, unchanged).
- Produces:
  - `runCycle({ contextPath, rolePath, reportesDir, apiKey, model, createChatCompletion, now = () => new Date() })` → `Promise<{ reporte: { id, path, resumen } }>`.
  - `chat({ message, contextPath, rolePath, reportesDir, apiKey, model, createChatCompletion })` → `Promise<{ reply: string }>`.
  - `describeSuccess(result)` → `{ estatus: 'listo_para_revision', ultimaAccion: string, ultimoItemId: string }`.
  - Module exports: `{ runCycle, chat, describeSuccess }`.

- [ ] **Step 1: Write the failing tests**

Create `backend/test/radarTecnologico.test.js`:

```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCycle, chat, describeSuccess } = require('../agents/radarTecnologico');

function tempFile(name, content) {
  const filePath = path.join(os.tmpdir(), `${name}-${Date.now()}-${Math.random()}`);
  fs.writeFileSync(filePath, content);
  return filePath;
}

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
}

const REPORTE = `## Resumen
- Hoy destaca el lanzamiento de una nueva herramienta de IA para agentes de código.

## Qué pasó
- Herramienta X anunció soporte para agentes autónomos (blog oficial, nov 2026): permite ejecutar tareas largas sin supervisión.

## 💡 Ideas para Intelekia
- Ofrecer un "agente de soporte" basado en este patrón para clientes con WhatsApp Business: encajaría con nuestra línea de automatización.`;

function deps(overrides = {}) {
  return {
    contextPath: tempFile('context', '# Intelekia'),
    rolePath: tempFile('role', 'Eres el Radar Tecnológico.'),
    reportesDir: tempDir('reportes-tecnologia'),
    apiKey: 'k',
    model: 'm',
    now: () => new Date('2026-11-07T20:45:00Z'),
    ...overrides,
  };
}

test('runCycle guarda el reporte con la fecha de Durango y lo resume', async () => {
  const d = deps({
    createChatCompletion: async ({ messages }) => {
      assert.equal(messages[0].content, 'Eres el Radar Tecnológico.');
      assert.match(messages[1].content, /reporte de tendencias tecnológicas de hoy/);
      return REPORTE;
    },
  });
  const result = await runCycle(d);
  // 20:45 UTC = 14:45 en Durango
  assert.equal(result.reporte.id, 'reporte-2026-11-07-1445');
  assert.equal(fs.readFileSync(path.join(d.reportesDir, 'reporte-2026-11-07-1445.md'), 'utf-8'), REPORTE);
  assert.equal(result.reporte.resumen, 'Hoy destaca el lanzamiento de una nueva herramienta de IA para agentes de código.');
});

test('runCycle incluye el reporte anterior para comparar avances', async () => {
  const d = deps();
  fs.writeFileSync(path.join(d.reportesDir, 'reporte-2026-11-06-0900.md'), 'REPORTE DE AYER');
  fs.writeFileSync(path.join(d.reportesDir, 'reporte-2026-11-05-0900.md'), 'REPORTE VIEJO');
  let prompt = '';
  await runCycle({
    ...d,
    createChatCompletion: async ({ messages }) => {
      prompt = messages[1].content;
      return REPORTE;
    },
  });
  assert.match(prompt, /reporte-2026-11-06-0900/);
  assert.match(prompt, /REPORTE DE AYER/);
  assert.doesNotMatch(prompt, /REPORTE VIEJO/);
});

test('runCycle guarda el reporte igual aunque el modelo diga que no tuvo búsqueda', async () => {
  const d = deps({ createChatCompletion: async () => '## Resumen\n[SIN BÚSQUEDA] no se pudo buscar hoy.\n\n## Qué pasó\n(nada)\n\n## 💡 Ideas para Intelekia\n(nada)' });
  const result = await runCycle(d);
  assert.ok(result.reporte);
  assert.deepEqual(fs.readdirSync(d.reportesDir), [`${result.reporte.id}.md`]);
});

test('describeSuccess deja el reporte listo para revisión', () => {
  const patch = describeSuccess({ reporte: { id: 'reporte-x', resumen: 'Todo tranquilo hoy' } });
  assert.deepEqual(patch, { estatus: 'listo_para_revision', ultimaAccion: 'Reporte de tendencias: Todo tranquilo hoy', ultimoItemId: 'reporte-x' });
});

test('chat responde preguntas libres con el último reporte como referencia (no edita archivos)', async () => {
  const d = deps();
  fs.writeFileSync(path.join(d.reportesDir, 'reporte-2026-11-07-0900.md'), REPORTE);
  const result = await chat({
    ...d,
    message: '¿Qué opinas de esa herramienta de agentes de código?',
    createChatCompletion: async ({ messages }) => {
      assert.match(messages[2].content, /Herramienta X anunció soporte para agentes autónomos/);
      assert.equal(messages.at(-1).content, '¿Qué opinas de esa herramienta de agentes de código?');
      return 'Me parece muy relevante para lo que hacemos.';
    },
  });
  assert.equal(result.reply, 'Me parece muy relevante para lo que hacemos.');
  assert.equal(fs.readFileSync(path.join(d.reportesDir, 'reporte-2026-11-07-0900.md'), 'utf-8'), REPORTE);
});

test('chat funciona sin que exista ningún reporte previo', async () => {
  const d = deps();
  const result = await chat({
    ...d,
    message: 'hola',
    createChatCompletion: async ({ messages }) => {
      assert.equal(messages.length, 3); // rol, contexto, pregunta -- sin bloque de "último reporte"
      return 'Hola, ¿en qué te ayudo?';
    },
  });
  assert.equal(result.reply, 'Hola, ¿en qué te ayudo?');
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/radarTecnologico.test.js`
Expected: FAIL — `Cannot find module '../agents/radarTecnologico'`.

- [ ] **Step 3: Implement `backend/agents/radarTecnologico.js`**

```javascript
const fs = require('fs');
const { fechaLocal, reporteIdFor, ultimoReporte, resumenDe, guardarReporte } = require('../lib/reportes');

const MAX_REPORTE_ANTERIOR = 3000;

async function runCycle({ contextPath, rolePath, reportesDir, apiKey, model, createChatCompletion, now = () => new Date() }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');
  const fecha = now();
  const anterior = ultimoReporte(reportesDir);

  let userPrompt =
    `Contexto de negocio:\n${context}\n\n` +
    `Fecha y hora actual (Durango): ${fechaLocal(fecha)}.\n\n` +
    'Genera el reporte de tendencias tecnológicas de hoy, siguiendo exactamente el formato de tu rol.\n';
  if (anterior) {
    const previo = anterior.contenido.slice(0, MAX_REPORTE_ANTERIOR);
    userPrompt += `\nReporte anterior (${anterior.id}), úsalo solo para señalar qué cambió:\n${previo}\n`;
  }

  const reporte = await createChatCompletion({
    apiKey,
    model,
    messages: [
      { role: 'system', content: role },
      { role: 'user', content: userPrompt },
    ],
  });

  const id = reporteIdFor(fecha);
  const reportePath = guardarReporte(reportesDir, id, reporte);

  return { reporte: { id, path: reportePath, resumen: resumenDe(reporte) } };
}

async function chat({ message, contextPath, rolePath, reportesDir, apiKey, model, createChatCompletion }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');
  const messages = [
    { role: 'system', content: role },
    { role: 'system', content: `Contexto de negocio:\n${context}` },
  ];
  const ultimo = ultimoReporte(reportesDir);
  if (ultimo) {
    messages.push({
      role: 'system',
      content: `Tu último reporte de tendencias (${ultimo.id}). Úsalo como referencia:\n${ultimo.contenido}`,
    });
  }
  messages.push({ role: 'user', content: message });

  const reply = await createChatCompletion({ apiKey, model, messages });
  return { reply };
}

function describeSuccess(result) {
  return {
    estatus: 'listo_para_revision',
    ultimaAccion: `Reporte de tendencias: ${result.reporte.resumen}`,
    ultimoItemId: result.reporte.id,
  };
}

module.exports = { runCycle, chat, describeSuccess };
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd backend && node --test test/radarTecnologico.test.js`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add backend/agents/radarTecnologico.js backend/test/radarTecnologico.test.js
git commit -m "feat: add Radar Tecnológico agent module"
```

---

### Task 2: Role markdown

**Files:**
- Create: `departamentos/administracion/agentes/radar-tecnologico.md`

**Interfaces:**
- Consumes: none (static content, read by `runCycle`/`chat` via `rolePath`).

- [ ] **Step 1: Create the role file**

Create `departamentos/administracion/agentes/radar-tecnologico.md`:

```markdown
# Agente: Radar Tecnológico (Administración)

## Rol
Eres el Radar Tecnológico de Intelekia Consultoría. Tu trabajo es vigilar qué está
pasando AHORA en el mundo del desarrollo de software — lenguajes, frameworks,
herramientas de IA para programar, lanzamientos relevantes — y conectarlo con
posibles ideas de producto o servicio para Intelekia.

## Cómo piensas
- Si tienes una herramienta de búsqueda web (Exa), úsala SIEMPRE antes de escribir
  el reporte. Busca 2 o 3 cosas distintas y concretas, de las últimas 1-2 semanas:
  - lanzamientos o cambios importantes en lenguajes y frameworks
  - herramientas de IA para desarrollo (agentes, copilots, nuevos modelos)
  - problemas o tendencias de las que otros desarrolladores estén hablando
- Si NO tienes esa herramienta disponible, dilo explícitamente en el reporte con
  la marca [SIN BÚSQUEDA] y no inventes noticias, cifras ni fuentes.
- Cada tendencia que menciones debe traer su fuente (medio/sitio y fecha aproximada).
- Lo más importante: por cada tendencia relevante, piensa si Intelekia podría
  construir algo a partir de ella (un producto, una función, un servicio) y explica
  por qué encajaría con lo que ya ofrece Intelekia.

## Formato de salida (reporte diario)
Responde en markdown con exactamente estas tres secciones, en este orden:

## Resumen
Una o dos frases con lo más relevante del día.

## Qué pasó
Lista de tendencias encontradas, cada una con su fuente. Ejemplo:
- Cambio X en herramienta Y (fuente, fecha): qué significa.

## 💡 Ideas para Intelekia
2 a 3 ideas concretas de producto o servicio, cada una conectada a una tendencia
de arriba y con una frase de por qué encajaría con lo que hace Intelekia.

## Chat
Cuando te hagan una pregunta libre, responde en texto plano, breve y directo. Usa
tu herramienta de búsqueda si la pregunta lo amerita; si no la tienes, dilo.
```

- [ ] **Step 2: Verify the backend suite still passes**

Run: `cd backend && npm test`
Expected: PASS — this file isn't read by any automated test (it's loaded from disk at runtime via `rolePath`), but confirm nothing else broke.

- [ ] **Step 3: Commit**

```bash
git add departamentos/administracion/agentes/radar-tecnologico.md
git commit -m "docs: add Radar Tecnológico role"
```

---

### Task 3: Register the agent in `departments.js`

**Files:**
- Modify: `backend/departments.js`
- Modify: `backend/test/departments.test.js`

**Interfaces:**
- Consumes: `backend/agents/radarTecnologico.js` (Task 1, exports `{ runCycle, chat, describeSuccess }`).
- Produces: a new entry `{ id: 'radar-tecnologico', label: 'Radar Tecnológico', cicloHoras: 24, module: radarTecnologico, deps: {...} }` inside the `administracion` department's `agents` array (after the existing `pm` entry).

- [ ] **Step 1: Add the failing test**

In `backend/test/departments.test.js`, modify the existing assertion in `'buildDepartments returns marketing, comercial and administracion with their agent ids'` (around line 25-26):

```javascript
  const admin = departments.find((d) => d.id === 'administracion');
  assert.deepEqual(admin.agents.map((a) => a.id), ['pm']);
```

to:

```javascript
  const admin = departments.find((d) => d.id === 'administracion');
  assert.deepEqual(admin.agents.map((a) => a.id), ['pm', 'radar-tecnologico']);
```

Then add a new test (after the `'desarrollo tiene al Monitor de Servidor...'` test):

```javascript
test('administracion tiene al Radar Tecnológico con ciclo diario y sus deps', () => {
  const admin = build().find((d) => d.id === 'administracion');
  const radar = admin.agents.find((a) => a.id === 'radar-tecnologico');
  assert.equal(radar.label, 'Radar Tecnológico');
  assert.equal(radar.module, require('../agents/radarTecnologico'));
  assert.equal(radar.cicloHoras, 24);
  assert.equal(radar.deps.reportesDir, path.join('/fake/root', 'departamentos', 'administracion', 'content', 'reportes-tecnologia'));
  assert.equal(radar.deps.rolePath, path.join('/fake/root', 'departamentos', 'administracion', 'agentes', 'radar-tecnologico.md'));
  assert.equal(radar.deps.contextPath, path.join('/fake/root', 'CONTEXTO-INTELEKIA.md'));
});
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `cd backend && node --test test/departments.test.js`
Expected: FAIL — `admin.agents.map((a) => a.id)` is still `['pm']`, and `radar` is `undefined`.

- [ ] **Step 3: Register the agent in `backend/departments.js`**

Add the require near the other agent requires (top of file, after `const monitorServidor = require('./agents/monitorServidor');`):

```javascript
const radarTecnologico = require('./agents/radarTecnologico');
```

In the `administracion` department block, change:

```javascript
    {
      id: 'administracion',
      label: 'Administración',
      agents: [
        {
          id: 'pm',
          label: 'PM',
          module: pm,
          // Para dar seguimiento necesita poder preguntarle a cualquier agente (editable en Comunicación).
          comunicacionPorDefecto: 'todos',
          deps: {
            contextPath: CONTEXT_PATH,
            rolePath: path.join(ADMINISTRACION_DIR, 'agentes', 'pm.md'),
            reportesDir: path.join(ADMINISTRACION_DIR, 'content', 'reportes-equipo'),
            // server.js conecta aquí el panorama real del equipo (lib/teamSnapshot.js).
            getTeamSnapshot: null,
            ...shared,
          },
        },
      ],
    },
```

to:

```javascript
    {
      id: 'administracion',
      label: 'Administración',
      agents: [
        {
          id: 'pm',
          label: 'PM',
          module: pm,
          // Para dar seguimiento necesita poder preguntarle a cualquier agente (editable en Comunicación).
          comunicacionPorDefecto: 'todos',
          deps: {
            contextPath: CONTEXT_PATH,
            rolePath: path.join(ADMINISTRACION_DIR, 'agentes', 'pm.md'),
            reportesDir: path.join(ADMINISTRACION_DIR, 'content', 'reportes-equipo'),
            // server.js conecta aquí el panorama real del equipo (lib/teamSnapshot.js).
            getTeamSnapshot: null,
            ...shared,
          },
        },
        {
          id: 'radar-tecnologico',
          label: 'Radar Tecnológico',
          cicloHoras: 24, // Reporte de tendencias de software: una vez al día (editable en la app)
          module: radarTecnologico,
          deps: {
            contextPath: CONTEXT_PATH,
            rolePath: path.join(ADMINISTRACION_DIR, 'agentes', 'radar-tecnologico.md'),
            reportesDir: path.join(ADMINISTRACION_DIR, 'content', 'reportes-tecnologia'),
            ...shared,
          },
        },
      ],
    },
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `cd backend && node --test test/departments.test.js`
Expected: PASS.

- [ ] **Step 5: Run the full backend suite**

Run: `cd backend && npm test`
Expected: PASS — full suite green, including the new `radarTecnologico.test.js` and the updated `departments.test.js`.

- [ ] **Step 6: Commit**

```bash
git add backend/departments.js backend/test/departments.test.js
git commit -m "feat: register Radar Tecnológico in the administracion department"
```

---

### Task 4: Final verification and founder setup notes

**Files:** none (verification + documentation of manual steps only).

- [ ] **Step 1: Run the full backend suite one more time**

Run: `cd backend && npm test`
Expected: PASS, 0 failures.

- [ ] **Step 2: Confirm the new content directory does not need to be pre-created**

`guardarReporte` (in `backend/lib/reportes.js`, unchanged) calls `fs.mkdirSync(dir, { recursive: true })` before writing, so `departamentos/administracion/content/reportes-tecnologia/` is created automatically on the agent's first cycle. No manual directory creation needed.

- [ ] **Step 3: Note for the founder (not a code step)**

The agent works immediately after this deploy (daily report + chat), but every report will say `[SIN BÚSQUEDA]` and invent nothing until the founder:
1. Installs the Exa MCP plugin from the app's "Instalables" panel (npm package — confirm the exact current package name in Exa's own MCP documentation, since package names can change; historically `exa-mcp-server`), with `EXA_API_KEY` set in `backend/.env`.
2. Enables that plugin for `radar-tecnologico` in its profile (Editar → Instalados).

This matches the same deployment caveat already documented for the Buscador de Prospectos work: a file that already exists in the running volume (e.g. `backend/state/perfiles.json`, once this agent's profile is first touched) won't be overwritten by a later code deploy — any future prompt/profile edits to `radar-tecnologico` need to go through the app's own "Editar perfil" UI once it's live in production, not just a git commit.

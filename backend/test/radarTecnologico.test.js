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

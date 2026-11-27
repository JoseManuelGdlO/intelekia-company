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

function findRoute(router, method, path) {
  const layer = router.stack.find((l) => l.route?.path === path && l.route.methods[method]);
  if (!layer) throw new Error(`No se encontró la ruta ${method.toUpperCase()} ${path}`);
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

test('POST /:agentId/retrato genera, descarga, guarda y devuelve el perfil actualizado', async () => {
  const profiles = setupProfiles();
  const assetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retratos-dir-'));
  let promptRecibido;
  const higgsfield = {
    estado: async () => ({ ok: true }),
    generarRetrato: async ({ apariencia }) => {
      promptRecibido = apariencia;
      return { url: 'https://cdn.example.com/pm.png' };
    },
  };
  const fetchImpl = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('imagen-falsa') });
  const router = createPerfilesRouter({ profiles, higgsfield, assetsDir, fetchImpl });
  const handler = findRoute(router, 'post', '/:agentId/retrato');

  const { req, res } = fakeReqRes({ params: { agentId: 'pm' }, body: { apariencia: { genero: 'hombre', cabello: 'corto', rostro: '', ropa: 'camisa' } } });
  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.retrato.ruta, '/assets/retratos/pm.png');
  assert.equal(fs.readFileSync(path.join(assetsDir, 'pm.png'), 'utf-8'), 'imagen-falsa');
  assert.deepEqual(promptRecibido, { genero: 'hombre', cabello: 'corto', rostro: '', ropa: 'camisa' });
  assert.deepEqual(res.body.apariencia, { genero: 'hombre', cabello: 'corto', rostro: '', ropa: 'camisa' });
});

test('POST /:agentId/retrato responde error claro si Higgsfield no está configurado', async () => {
  const profiles = setupProfiles();
  const higgsfield = { estado: async () => ({ ok: false, motivo: 'CLI no encontrada' }), generarRetrato: async () => { throw new Error('no debería llamarse'); } };
  const router = createPerfilesRouter({ profiles, higgsfield, assetsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'retratos-dir-')), fetchImpl: async () => {} });
  const handler = findRoute(router, 'post', '/:agentId/retrato');

  const { req, res } = fakeReqRes({ params: { agentId: 'pm' } });
  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /Higgsfield no está configurado/);
});

test('POST /:agentId/retrato usa la apariencia ya guardada si el body no manda una nueva', async () => {
  const profiles = setupProfiles();
  profiles.updateProfile('pm', { apariencia: { genero: 'mujer', cabello: 'largo', rostro: 'pecas', ropa: 'suéter' } });
  let promptRecibido;
  const higgsfield = {
    estado: async () => ({ ok: true }),
    generarRetrato: async ({ apariencia }) => {
      promptRecibido = apariencia;
      return { url: 'https://cdn.example.com/pm.png' };
    },
  };
  const fetchImpl = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('img') });
  const router = createPerfilesRouter({ profiles, higgsfield, assetsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'retratos-dir-')), fetchImpl });
  const handler = findRoute(router, 'post', '/:agentId/retrato');

  const { req, res } = fakeReqRes({ params: { agentId: 'pm' } });
  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(promptRecibido, { genero: 'mujer', cabello: 'largo', rostro: 'pecas', ropa: 'suéter' });
});

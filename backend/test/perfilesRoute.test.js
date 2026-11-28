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

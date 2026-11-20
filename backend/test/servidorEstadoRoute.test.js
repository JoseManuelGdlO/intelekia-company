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

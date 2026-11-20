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

const express = require('express');
const { generarYGuardarRetrato } = require('../lib/retratos');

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

function createPerfilesRouter({ profiles, higgsfield = null, assetsDir = null, fetchImpl = (...a) => fetch(...a) }) {
  const router = express.Router();
  router.get('/:agentId', wrap((req) => profiles.getProfile(req.params.agentId)));
  router.put(
    '/:agentId',
    wrap((req) => {
      const { rol, label, autonomous, skills, herramientas, cicloHoras, instalados, autonomia, plantilla, apariencia } = req.body || {};
      return profiles.updateProfile(req.params.agentId, { rol, label, autonomous, skills, herramientas, cicloHoras, instalados, autonomia, plantilla, apariencia });
    })
  );
  router.post(
    '/:agentId/retrato',
    wrap(async (req) => {
      const { agentId } = req.params;
      const { apariencia } = req.body || {};
      if (apariencia !== undefined) profiles.updateProfile(agentId, { apariencia });
      if (!higgsfield) throw new Error('Higgsfield no está configurado en este servidor');
      const check = await higgsfield.estado();
      if (!check.ok) throw new Error(`Higgsfield no está configurado: ${check.motivo}`);
      const aparienciaActual = profiles.getProfile(agentId).apariencia;
      await generarYGuardarRetrato({ agentId, apariencia: aparienciaActual, higgsfield, profiles, assetsDir, fetchImpl });
      return profiles.getProfile(agentId);
    })
  );
  router.get('/:agentId/memoria', wrap((req) => ({ content: profiles.getMemory(req.params.agentId) })));
  router.put('/:agentId/memoria', wrap((req) => ({ content: profiles.setMemory(req.params.agentId, (req.body || {}).content) })));
  router.post('/:agentId/memoria/comprimir', wrap(async (req) => ({ content: await profiles.compressMemory(req.params.agentId) })));
  return router;
}

module.exports = { createPerfilesRouter };

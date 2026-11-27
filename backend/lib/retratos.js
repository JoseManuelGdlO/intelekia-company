const fs = require('fs');
const path = require('path');

const GENEROS = ['mujer', 'hombre', 'no binario'];
const CABELLOS = ['corto y negro', 'largo y castaño', 'rizado y rojizo', 'corto y canoso', 'coleta y rubio', 'calvo'];
const ROSTROS = ['piel morena, sin lentes', 'piel clara, lentes', 'piel morena clara, barba corta', 'piel clara, pecas'];
const ROPAS = ['blazer azul marino', 'camisa casual verde', 'suéter gris', 'blusa blanca y blazer', 'playera polo'];

function pick(lista, rng) {
  return lista[Math.floor(rng() * lista.length)];
}

function aparienciaAleatoria(rng = Math.random) {
  return { genero: pick(GENEROS, rng), cabello: pick(CABELLOS, rng), rostro: pick(ROSTROS, rng), ropa: pick(ROPAS, rng) };
}

async function generarYGuardarRetrato({ agentId, apariencia, higgsfield, profiles, assetsDir, fetchImpl = (...a) => fetch(...a) }) {
  const { url } = await higgsfield.generarRetrato({ apariencia });
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`Higgsfield: no se pudo descargar el retrato generado (status ${res.status})`);
  const buffer = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(assetsDir, { recursive: true });
  const fileName = `${agentId}.png`;
  fs.writeFileSync(path.join(assetsDir, fileName), buffer);
  const retrato = { ruta: `/assets/retratos/${fileName}`, actualizadoEn: new Date().toISOString() };
  profiles.setRetrato(agentId, retrato);
  return retrato;
}

async function generarFaltantes({ agentIds, profiles, higgsfield, assetsDir, fetchImpl, rng = Math.random, log = () => {} }) {
  const check = await higgsfield.estado();
  if (!check.ok) {
    log(`Higgsfield no está configurado (${check.motivo}); se omite la generación automática de retratos.`);
    return;
  }
  for (const agentId of agentIds) {
    if (profiles.retratoOf(agentId)) continue;
    try {
      const apariencia = aparienciaAleatoria(rng);
      profiles.updateProfile(agentId, { apariencia });
      await generarYGuardarRetrato({ agentId, apariencia, higgsfield, profiles, assetsDir, fetchImpl });
      log(`Retrato generado para ${agentId}.`);
    } catch (err) {
      log(`No se pudo generar el retrato de ${agentId}: ${err.message}`);
    }
  }
}

module.exports = { aparienciaAleatoria, generarYGuardarRetrato, generarFaltantes, GENEROS, CABELLOS, ROSTROS, ROPAS };

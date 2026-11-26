const fs = require('fs');
const { readProspectos, writeProspectos } = require('../lib/prospectosStore');
const { parseJsonArrayResponse } = require('../lib/parseJsonArrayResponse');

const AGENT_ID = 'buscador-prospectos';
const EMAIL_DESTINO = 'delsyfelixortiz@gmail.com';
const CIUDAD = 'Durango, México';
const GIROS = [
  'consultorio médico',
  'consultorio dental',
  'gimnasio',
  'restaurante',
  'salón de belleza',
  'inmobiliaria',
  'despacho legal',
  'taller mecánico',
  'veterinaria',
  'tienda de ropa',
  'organizador de eventos',
];
const MAX_GIROS_POR_CICLO = 2;
const MAX_DETALLES_POR_CICLO = 8;

/** Toma n giros al azar sin repetir, usando `random` (inyectable para pruebas). */
function elegirGiros(n = MAX_GIROS_POR_CICLO, random = Math.random) {
  const restantes = [...GIROS];
  const elegidos = [];
  while (elegidos.length < n && restantes.length) {
    const i = Math.floor(random() * restantes.length);
    elegidos.push(restantes.splice(i, 1)[0]);
  }
  return elegidos;
}

async function runCycle({ contextPath, rolePath, prospectosPath, apiKey, model, createChatCompletion, googlePlaces, mailer, profiles, random = Math.random }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');
  const existingProspectos = readProspectos(prospectosPath);
  const placeIdsConocidos = new Set(existingProspectos.map((p) => p.placeId).filter(Boolean));

  const giros = elegirGiros(MAX_GIROS_POR_CICLO, random);
  const candidatosPorId = new Map();
  for (const giro of giros) {
    const resultados = await googlePlaces.buscarNegocios({ query: `${giro} en ${CIUDAD}` });
    for (const r of resultados) {
      if (!placeIdsConocidos.has(r.placeId) && !candidatosPorId.has(r.placeId)) {
        candidatosPorId.set(r.placeId, { ...r, giro });
      }
    }
  }

  const candidatos = [...candidatosPorId.values()].slice(0, MAX_DETALLES_POR_CICLO);
  const detallados = [];
  for (const candidato of candidatos) {
    const detalle = await googlePlaces.detalleNegocio({ placeId: candidato.placeId });
    if (!detalle.telefono) continue;
    detallados.push({ ...candidato, ...detalle });
  }

  if (!detallados.length) {
    return { addedProspectos: [] };
  }

  const userPrompt =
    `Contexto de negocio:\n${context}\n\n` +
    'Candidatos reales encontrados en Durango (no inventes nada fuera de estos datos):\n' +
    JSON.stringify(
      detallados.map((d) => ({
        placeId: d.placeId,
        negocio: d.nombre,
        giro: d.giro,
        tieneSitioWeb: Boolean(d.sitioWeb),
        calificacion: d.calificacion,
        totalResenas: d.totalResenas,
        resenas: d.resenas,
      })),
      null,
      2
    ) +
    '\n\nElige los mejores 3 a 5 candidatos para Intelekia y redacta su necesidad.';

  const raw = await createChatCompletion({
    apiKey,
    model,
    messages: [
      { role: 'system', content: role },
      { role: 'user', content: userPrompt },
    ],
  });

  const elegidos = parseJsonArrayResponse(raw, {
    emptyArrayErrorMessage: 'La respuesta del modelo no es un arreglo de prospectos',
  });

  const detalladosPorId = new Map(detallados.map((d) => [d.placeId, d]));
  const addedProspectos = [];
  elegidos.forEach((e) => {
    const real = detalladosPorId.get(e.placeId);
    if (!real) return;
    addedProspectos.push({
      id: `prospecto-${Date.now()}-${addedProspectos.length}`,
      negocio: e.negocio || real.nombre,
      giro: e.giro || real.giro,
      necesidad: e.necesidad,
      telefono: real.telefono,
      sitioWeb: real.sitioWeb,
      placeId: real.placeId,
      estatus: 'nuevo',
      creadoEn: new Date().toISOString(),
    });
  });

  writeProspectos(prospectosPath, [...existingProspectos, ...addedProspectos]);

  if (addedProspectos.length && mailer && profiles && mailer.isConfigured() && profiles.hasTool(AGENT_ID, 'correo')) {
    const cuerpo =
      `Encontré ${addedProspectos.length} prospecto(s) nuevo(s) en Durango:\n\n` +
      addedProspectos.map((p) => `- ${p.negocio}: ${p.telefono} — ${p.necesidad}`).join('\n');
    try {
      await mailer.enviar({
        agentId: AGENT_ID,
        para: [EMAIL_DESTINO],
        asunto: `Prospectos nuevos — ${new Date().toISOString().slice(0, 10)}`,
        cuerpo,
      });
    } catch {
      // El correo es un efecto secundario: si falla, el ciclo sigue siendo exitoso.
    }
  }

  return { addedProspectos };
}

async function chat({ message, guardar, contextPath, rolePath, prospectosPath, apiKey, model, createChatCompletion }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');

  const reply = await createChatCompletion({
    apiKey,
    model,
    messages: [
      { role: 'system', content: role },
      { role: 'system', content: `Contexto de negocio:\n${context}` },
      { role: 'user', content: message },
    ],
  });

  let savedProspecto = null;
  if (guardar) {
    const existingProspectos = readProspectos(prospectosPath);
    savedProspecto = {
      id: `prospecto-${Date.now()}`,
      negocio: reply,
      giro: null,
      razon: null,
      estatus: 'nuevo',
      creadoEn: new Date().toISOString(),
    };
    writeProspectos(prospectosPath, [...existingProspectos, savedProspecto]);
  }

  return { reply, savedProspecto };
}

function describeSuccess(result) {
  return {
    estatus: 'idle',
    ultimaAccion: `Encontró ${result.addedProspectos.length} prospecto(s) nuevo(s)`,
  };
}

module.exports = { runCycle, chat, describeSuccess, AGENT_ID, CIUDAD, GIROS, MAX_GIROS_POR_CICLO, MAX_DETALLES_POR_CICLO, EMAIL_DESTINO, elegirGiros };

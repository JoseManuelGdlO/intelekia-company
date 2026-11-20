const fs = require('fs');
const { createServidorEstadoStore } = require('../lib/servidorEstado');
const { chequearUrls } = require('../lib/chequeoHttp');

const UMBRAL_RECURSO = 90;
const CLAVE_VPS = 'vps';

function claveUrl(url) {
  return `http:${url}`;
}

function detalleProblemaVps({ corriendo, metrics }) {
  if (!corriendo) return 'La máquina no está encendida';
  const partes = [];
  if (metrics.cpuPorcentaje > UMBRAL_RECURSO) partes.push(`CPU ${metrics.cpuPorcentaje}%`);
  if (metrics.ramPorcentaje > UMBRAL_RECURSO) partes.push(`RAM ${metrics.ramPorcentaje}%`);
  if (metrics.discoPorcentaje > UMBRAL_RECURSO) partes.push(`Disco ${metrics.discoPorcentaje}%`);
  return partes.length ? `Uso alto: ${partes.join(', ')}` : null;
}

async function chequearVps(hostinger) {
  const check = hostinger.estado();
  if (!check.ok) return { omitido: true, motivo: check.motivo };
  try {
    const [vm, metrics] = await Promise.all([hostinger.getVm(), hostinger.getMetrics()]);
    const problema = detalleProblemaVps({ corriendo: vm.corriendo, metrics });
    const detalleOk = `En línea (CPU ${metrics.cpuPorcentaje}%, RAM ${metrics.ramPorcentaje}%, Disco ${metrics.discoPorcentaje}%)`;
    return { omitido: false, ok: !problema, detalle: problema || detalleOk };
  } catch (err) {
    return { omitido: false, ok: false, detalle: `No se pudo consultar: ${err.message}` };
  }
}

async function avisarWhatsapp({ whatsapp, whatsappPermitidos, plantillaAlerta, plantillaIdioma, mensaje }) {
  if (!plantillaAlerta) return { enviado: false, motivo: 'Falta WHATSAPP_PLANTILLA_ALERTA' };
  if (!whatsapp || !whatsappPermitidos?.length) return { enviado: false, motivo: 'Sin destinatarios (WHATSAPP_PERMITIDOS)' };
  try {
    for (const numero of whatsappPermitidos) {
      await whatsapp.enviarPlantilla(numero, plantillaAlerta, plantillaIdioma || 'es_MX', [mensaje]);
    }
    return { enviado: true };
  } catch (err) {
    return { enviado: false, motivo: err.message };
  }
}

async function runCycle({
  estadoPath,
  urls = [],
  hostinger,
  whatsapp,
  whatsappPermitidos,
  plantillaAlerta,
  plantillaIdioma,
  fetchImpl,
  timeoutMs,
  now = () => new Date(),
}) {
  const hostingerConfigurado = Boolean(hostinger && hostinger.estado().ok);
  if (!urls.length && !hostingerConfigurado) {
    return { omitido: true, motivo: 'Falta SERVIDOR_URLS o la configuración de Hostinger (HOSTINGER_API_TOKEN/HOSTINGER_VPS_ID)', cambios: [] };
  }

  const store = createServidorEstadoStore({ filePath: estadoPath, now });
  const cambios = [];

  if (urls.length) {
    const resultados = await chequearUrls(urls, { fetchImpl, timeoutMs });
    for (const url of urls) {
      const { ok, detalle } = resultados[url];
      const { transicion, actual } = store.registrar(claveUrl(url), { ok, detalle });
      if (transicion !== 'sin_cambio' || (!actual.ok && !actual.avisado)) cambios.push({ clave: claveUrl(url), ok, detalle, transicion });
    }
  }

  if (hostinger) {
    const resultado = await chequearVps(hostinger);
    if (!resultado.omitido) {
      const { transicion, actual } = store.registrar(CLAVE_VPS, { ok: resultado.ok, detalle: resultado.detalle });
      if (transicion !== 'sin_cambio' || (!actual.ok && !actual.avisado)) cambios.push({ clave: CLAVE_VPS, ok: resultado.ok, detalle: resultado.detalle, transicion });
    }
  }

  for (const cambio of cambios) {
    if (!cambio.ok) {
      const r = await avisarWhatsapp({ whatsapp, whatsappPermitidos, plantillaAlerta, plantillaIdioma, mensaje: `⚠️ ${cambio.clave}: ${cambio.detalle}` });
      if (r.enviado) store.marcarAvisado(cambio.clave);
    } else if (cambio.transicion === 'problema_a_ok') {
      await avisarWhatsapp({ whatsapp, whatsappPermitidos, plantillaAlerta, plantillaIdioma, mensaje: `✅ Recuperado ${cambio.clave}: ${cambio.detalle}` });
    }
  }

  const problemasActivos = Object.entries(store.listar())
    .filter(([, v]) => !v.ok)
    .map(([clave, v]) => ({ clave, ok: false, detalle: v.detalle }));

  return { omitido: false, cambios, problemasActivos };
}

function describeSuccess(result) {
  if (result.omitido) return { estatus: 'idle', ultimaAccion: `No revisó el servidor: ${result.motivo}`, silencioso: true };
  const vistos = new Set();
  const problemas = [];
  for (const c of [...result.cambios.filter((c) => !c.ok), ...(result.problemasActivos || [])]) {
    if (vistos.has(c.clave)) continue;
    vistos.add(c.clave);
    problemas.push(c);
  }
  if (problemas.length) {
    return { estatus: 'listo_para_revision', ultimaAccion: `Problema: ${problemas.map((c) => `${c.clave} (${c.detalle})`).join('; ')}` };
  }
  if (!result.cambios.length) return { estatus: 'idle', ultimaAccion: 'Servidor en línea, sin cambios', silencioso: true };
  return { estatus: 'idle', ultimaAccion: `Recuperado: ${result.cambios.map((c) => c.clave).join(', ')}` };
}

async function chat({ message, contextPath, rolePath, estadoPath, apiKey, model, createChatCompletion }) {
  const role = fs.readFileSync(rolePath, 'utf-8');
  const context = fs.readFileSync(contextPath, 'utf-8');
  const estadoActual = createServidorEstadoStore({ filePath: estadoPath }).listar();
  const messages = [
    { role: 'system', content: role },
    { role: 'system', content: `Contexto de negocio:\n${context}` },
    {
      role: 'system',
      content: Object.keys(estadoActual).length
        ? `Último estado conocido del servidor (JSON):\n${JSON.stringify(estadoActual, null, 1)}`
        : 'Todavía no se ha corrido ningún chequeo del servidor.',
    },
    { role: 'user', content: message },
  ];
  const reply = await createChatCompletion({ apiKey, model, messages });
  return { reply };
}

module.exports = { runCycle, chat, describeSuccess };

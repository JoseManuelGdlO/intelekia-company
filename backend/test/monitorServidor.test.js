const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCycle, chat, describeSuccess } = require('../agents/monitorServidor');

function tmpFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-')), 'servidor-estado.json');
}

function fakeHostinger({ configurado = true, corriendo = true, metrics = { cpuPorcentaje: 10, ramPorcentaje: 10, discoPorcentaje: 10 }, error = null } = {}) {
  return {
    estado: () => (configurado ? { ok: true } : { ok: false, motivo: 'Falta configurar en backend/.env: HOSTINGER_API_TOKEN' }),
    getVm: async () => {
      if (error) throw error;
      return { corriendo, estado: corriendo ? 'running' : 'stopped', hostname: 'srv1' };
    },
    getMetrics: async () => {
      if (error) throw error;
      return metrics;
    },
  };
}

function fakeWhatsapp(enviados, { falla = false } = {}) {
  return {
    enviarPlantilla: async (to, nombre, idioma, params) => {
      if (falla) throw new Error('WhatsApp: Número inválido');
      enviados.push({ to, nombre, idioma, params });
    },
  };
}

test('runCycle se omite sin URLs ni Hostinger configurado', async () => {
  const result = await runCycle({ estadoPath: tmpFile(), urls: [] });
  assert.equal(result.omitido, true);
  assert.match(result.motivo, /SERVIDOR_URLS/);
  assert.deepEqual(result.cambios, []);
});

test('runCycle se omite si Hostinger está presente pero sin configurar (no solo si falta el objeto)', async () => {
  const hostinger = fakeHostinger({ configurado: false });
  const result = await runCycle({ estadoPath: tmpFile(), urls: [], hostinger });
  assert.equal(result.omitido, true);
  assert.match(result.motivo, /SERVIDOR_URLS/);
  assert.deepEqual(result.cambios, []);
});

test('primer chequeo OK no manda WhatsApp (transición nuevo_ok)', async () => {
  const enviados = [];
  const fetchImpl = async () => ({ ok: true, status: 200 });
  const result = await runCycle({
    estadoPath: tmpFile(), urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta', plantillaIdioma: 'es_MX',
  });
  assert.equal(result.cambios.length, 1);
  assert.equal(result.cambios[0].transicion, 'nuevo_ok');
  assert.deepEqual(enviados, []);
});

test('transición OK→problema manda WhatsApp una sola vez; problema→OK avisa recuperación', async () => {
  const estadoPath = tmpFile();
  const enviados = [];
  let status = 200;
  const fetchImpl = async () => ({ ok: status === 200, status });
  const deps = {
    estadoPath, urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta_servidor', plantillaIdioma: 'es_MX',
  };

  await runCycle(deps); // nuevo_ok: sin aviso

  status = 500;
  const r2 = await runCycle(deps); // ok_a_problema
  assert.equal(r2.cambios[0].transicion, 'ok_a_problema');
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].to, '528710000000');
  assert.equal(enviados[0].nombre, 'alerta_servidor');
  assert.match(enviados[0].params[0], /http:https:\/\/x\.com/);

  const r3 = await runCycle(deps); // sigue mal: sin_cambio
  assert.equal(r3.cambios.length, 0);
  assert.equal(enviados.length, 1, 'no reenvía mientras sigue igual de mal');

  status = 200;
  const r4 = await runCycle(deps); // problema_a_ok
  assert.equal(r4.cambios[0].transicion, 'problema_a_ok');
  assert.equal(enviados.length, 2);
  assert.match(enviados[1].params[0], /Recuperado/);
});

test('revisa el VPS con Hostinger y detecta uso alto de recursos', async () => {
  const hostinger = fakeHostinger({ metrics: { cpuPorcentaje: 95, ramPorcentaje: 10, discoPorcentaje: 10 } });
  const result = await runCycle({ estadoPath: tmpFile(), urls: [], hostinger });
  assert.equal(result.cambios[0].clave, 'vps');
  assert.equal(result.cambios[0].ok, false);
  assert.match(result.cambios[0].detalle, /CPU 95%/);
});

test('VPS apagado es un problema aunque las métricas estén bajas', async () => {
  const hostinger = fakeHostinger({ corriendo: false });
  const result = await runCycle({ estadoPath: tmpFile(), urls: [], hostinger });
  assert.equal(result.cambios[0].ok, false);
  assert.match(result.cambios[0].detalle, /no está encendida/);
});

test('Hostinger sin configurar se omite sin tumbar el chequeo HTTP', async () => {
  const hostinger = fakeHostinger({ configurado: false });
  const fetchImpl = async () => ({ ok: true, status: 200 });
  const result = await runCycle({ estadoPath: tmpFile(), urls: ['https://x.com'], fetchImpl, hostinger });
  assert.equal(result.cambios.length, 1);
  assert.equal(result.cambios[0].clave, 'http:https://x.com');
});

test('error al consultar Hostinger se registra como problema, no se omite', async () => {
  const hostinger = fakeHostinger({ error: new Error('Hostinger: respondió 500') });
  const result = await runCycle({ estadoPath: tmpFile(), urls: [], hostinger });
  assert.equal(result.cambios[0].ok, false);
  assert.match(result.cambios[0].detalle, /No se pudo consultar/);
});

test('sin plantilla configurada no manda WhatsApp pero sigue registrando el problema', async () => {
  const fetchImpl = async () => ({ ok: false, status: 500 });
  const result = await runCycle({ estadoPath: tmpFile(), urls: ['https://x.com'], fetchImpl });
  assert.equal(result.cambios[0].transicion, 'nuevo_problema');
});

test('si enviarPlantilla falla, el ciclo no truena y el cambio queda registrado sin marcar avisado', async () => {
  const estadoPath = tmpFile();
  const enviados = [];
  const fetchImpl = async () => ({ ok: false, status: 500 });
  const deps = {
    estadoPath, urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados, { falla: true }), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta', plantillaIdioma: 'es_MX',
  };
  const result = await runCycle(deps);
  assert.equal(result.omitido, false);
  assert.equal(result.cambios[0].transicion, 'nuevo_problema');
  assert.deepEqual(enviados, []);
});

test('si el envío de WhatsApp falla, el siguiente ciclo reintenta aunque siga sin_cambio', async () => {
  const estadoPath = tmpFile();
  const enviados = [];
  let intentos = 0;
  const fetchImpl = async () => ({ ok: false, status: 500 });
  const whatsapp = {
    enviarPlantilla: async (to, nombre, idioma, params) => {
      intentos += 1;
      throw new Error('WhatsApp: Número inválido');
    },
  };
  const deps = {
    estadoPath, urls: ['https://x.com'], fetchImpl,
    whatsapp, whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta', plantillaIdioma: 'es_MX',
  };

  const r1 = await runCycle(deps); // nuevo_problema: intenta y falla
  assert.equal(r1.cambios[0].transicion, 'nuevo_problema');
  assert.equal(intentos, 1);
  assert.deepEqual(enviados, []);

  const r2 = await runCycle(deps); // sigue mal (sin_cambio), pero nunca se avisó: debe reintentar
  assert.equal(r2.cambios.length, 1);
  assert.equal(r2.cambios[0].transicion, 'sin_cambio');
  assert.equal(intentos, 2, 'reintenta el envío de WhatsApp en el siguiente ciclo');
  assert.deepEqual(enviados, []);
});

test('si el envío de WhatsApp ya tuvo éxito, un ciclo posterior sin cambios no reintenta', async () => {
  const estadoPath = tmpFile();
  const enviados = [];
  const fetchImpl = async () => ({ ok: false, status: 500 });
  const deps = {
    estadoPath, urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta', plantillaIdioma: 'es_MX',
  };

  const r1 = await runCycle(deps); // nuevo_problema: se avisa con éxito
  assert.equal(r1.cambios[0].transicion, 'nuevo_problema');
  assert.equal(enviados.length, 1);

  const r2 = await runCycle(deps); // sigue mal (sin_cambio) pero ya se avisó: no debe reintentar
  assert.equal(r2.cambios.length, 0);
  assert.equal(enviados.length, 1, 'no reenvía porque el aviso anterior ya tuvo éxito');
});

test('describeSuccess sigue reportando un problema activo ya avisado aunque el ciclo lo marque sin_cambio', async () => {
  const estadoPath = tmpFile();
  const enviados = [];
  const fetchImpl = async () => ({ ok: false, status: 500 });
  const deps = {
    estadoPath, urls: ['https://x.com'], fetchImpl,
    whatsapp: fakeWhatsapp(enviados), whatsappPermitidos: ['528710000000'], plantillaAlerta: 'alerta', plantillaIdioma: 'es_MX',
  };

  const r1 = await runCycle(deps); // nuevo_problema: se avisa con éxito (avisado=true)
  assert.equal(r1.cambios[0].transicion, 'nuevo_problema');
  assert.equal(enviados.length, 1);
  const d1 = describeSuccess(r1);
  assert.equal(d1.estatus, 'listo_para_revision');
  assert.match(d1.ultimaAccion, /http:https:\/\/x\.com/);

  const r2 = await runCycle(deps); // sigue mal (sin_cambio), ya avisado: excluido de cambios
  assert.equal(r2.cambios.length, 0, 'el problema ya avisado no aparece en cambios de este ciclo');
  assert.equal(enviados.length, 1, 'no reenvía porque ya se avisó con éxito');

  const d2 = describeSuccess(r2);
  assert.equal(d2.estatus, 'listo_para_revision', 'el tile de estatus debe seguir reportando el problema activo');
  assert.match(d2.ultimaAccion, /http:https:\/\/x\.com/);
});

test('describeSuccess resume omitido, sin cambios, problema y recuperado', () => {
  assert.deepEqual(describeSuccess({ omitido: true, motivo: 'x' }), { estatus: 'idle', ultimaAccion: 'No revisó el servidor: x', silencioso: true });
  assert.deepEqual(describeSuccess({ omitido: false, cambios: [] }), { estatus: 'idle', ultimaAccion: 'Servidor en línea, sin cambios', silencioso: true });

  const problema = describeSuccess({ omitido: false, cambios: [{ clave: 'vps', ok: false, detalle: 'Caído', transicion: 'ok_a_problema' }] });
  assert.equal(problema.estatus, 'listo_para_revision');
  assert.match(problema.ultimaAccion, /Problema: vps \(Caído\)/);
  assert.equal(problema.silencioso, undefined);

  const recuperado = describeSuccess({ omitido: false, cambios: [{ clave: 'vps', ok: true, detalle: 'En línea', transicion: 'problema_a_ok' }] });
  assert.match(recuperado.ultimaAccion, /Recuperado: vps/);
});

test('chat responde con IA usando el último estado guardado como contexto', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-chat-'));
  const rolePath = path.join(dir, 'rol.md');
  const contextPath = path.join(dir, 'contexto.md');
  const estadoPath = path.join(dir, 'estado.json');
  fs.writeFileSync(rolePath, 'Eres el Monitor de Servidor.');
  fs.writeFileSync(contextPath, 'Contexto de Intelekia.');
  fs.writeFileSync(estadoPath, JSON.stringify({ vps: { ok: true, detalle: 'En línea' } }));

  let recibido;
  const createChatCompletion = async (args) => {
    recibido = args;
    return 'Todo bien.';
  };
  const result = await chat({ message: '¿Cómo está el servidor?', rolePath, contextPath, estadoPath, apiKey: 'k', model: 'm', createChatCompletion });

  assert.equal(result.reply, 'Todo bien.');
  assert.equal(recibido.messages[0].content, 'Eres el Monitor de Servidor.');
  assert.match(recibido.messages[1].content, /Contexto de Intelekia/);
  assert.match(recibido.messages[2].content, /En línea/);
  assert.equal(recibido.messages[3].content, '¿Cómo está el servidor?');
});

test('chat dice que no hay chequeos todavía si el estado está vacío', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-chat-vacio-'));
  const rolePath = path.join(dir, 'rol.md');
  const contextPath = path.join(dir, 'contexto.md');
  const estadoPath = path.join(dir, 'estado.json');
  fs.writeFileSync(rolePath, 'Rol');
  fs.writeFileSync(contextPath, 'Contexto');

  let recibido;
  const createChatCompletion = async (args) => { recibido = args; return 'ok'; };
  await chat({ message: 'hola', rolePath, contextPath, estadoPath, apiKey: 'k', model: 'm', createChatCompletion });
  assert.match(recibido.messages[2].content, /Todavía no se ha corrido ningún chequeo/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCycle, chat, describeSuccess, elegirGiros, GIROS, MAX_GIROS_POR_CICLO, MAX_DETALLES_POR_CICLO, AGENT_ID, EMAIL_DESTINO } = require('../agents/buscadorProspectos');

test('elegirGiros devuelve n giros distintos tomados de GIROS', () => {
  const random = () => 0; // siempre toma el primer elemento restante
  const elegidos = elegirGiros(MAX_GIROS_POR_CICLO, random);
  assert.equal(elegidos.length, MAX_GIROS_POR_CICLO);
  assert.deepEqual(elegidos, [GIROS[0], GIROS[1]]);
  elegidos.forEach((g) => assert.ok(GIROS.includes(g)));
  assert.equal(new Set(elegidos).size, elegidos.length);
});

test('elegirGiros no pide más giros de los que existen', () => {
  const elegidos = elegirGiros(GIROS.length + 5, () => 0);
  assert.equal(elegidos.length, GIROS.length);
});

function tempFile(name, content) {
  const filePath = path.join(os.tmpdir(), `${name}-${Date.now()}-${Math.random()}`);
  fs.writeFileSync(filePath, content);
  return filePath;
}

function fakeGooglePlaces({ busquedas = {}, detalles = {} } = {}) {
  return {
    buscarNegocios: async ({ query }) => busquedas[query] || [],
    detalleNegocio: async ({ placeId }) => detalles[placeId] || { placeId, telefono: null, sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] },
  };
}

test('runCycle busca con los giros elegidos, descarta ya conocidos y sin teléfono, y guarda con el nuevo esquema', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile(
    'prospectos',
    JSON.stringify([{ id: 'prospecto-1', negocio: 'Ya conocido', giro: 'Salud', necesidad: 'x', telefono: '+52 1', placeId: 'ChIJ-conocido', estatus: 'nuevo', creadoEn: '2026-01-01T00:00:00.000Z' }])
  );

  const googlePlaces = fakeGooglePlaces({
    busquedas: {
      'consultorio médico en Durango, México': [
        { placeId: 'ChIJ-conocido', nombre: 'Ya conocido', direccion: 'x' }, // debe descartarse: ya existe
        { placeId: 'ChIJ-sin-telefono', nombre: 'Sin Teléfono SA', direccion: 'x' }, // debe descartarse: sin teléfono
        { placeId: 'ChIJ-nuevo-1', nombre: 'Consultorio Dental Sonrisas', direccion: 'x' },
      ],
      'consultorio dental en Durango, México': [
        { placeId: 'ChIJ-nuevo-2', nombre: 'Gimnasio Fuerza Total', direccion: 'x' },
      ],
    },
    detalles: {
      'ChIJ-sin-telefono': { placeId: 'ChIJ-sin-telefono', telefono: null, sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] },
      'ChIJ-nuevo-1': { placeId: 'ChIJ-nuevo-1', telefono: '+52 618 100 0001', sitioWeb: null, calificacion: 3.1, totalResenas: 5, resenas: ['Se tardan mucho'] },
      'ChIJ-nuevo-2': { placeId: 'ChIJ-nuevo-2', telefono: '+52 618 100 0002', sitioWeb: 'https://gym.example.com', calificacion: 4.5, totalResenas: 40, resenas: [] },
    },
  });

  const fakeCreateChatCompletion = async ({ messages }) => {
    assert.match(messages[1].content, /ChIJ-nuevo-1/);
    assert.match(messages[1].content, /ChIJ-nuevo-2/);
    assert.doesNotMatch(messages[1].content, /ChIJ-conocido/);
    assert.doesNotMatch(messages[1].content, /ChIJ-sin-telefono/);
    return JSON.stringify([
      { placeId: 'ChIJ-nuevo-1', negocio: 'Consultorio Dental Sonrisas', giro: 'Consultorio dental', necesidad: 'Sin sitio web y reseñas de tardanza; le serviría un agendador automático' },
    ]);
  };

  const result = await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: fakeCreateChatCompletion,
    googlePlaces,
    random: () => 0, // elige GIROS[0] y GIROS[1]: 'consultorio médico', 'consultorio dental'
  });

  assert.equal(result.addedProspectos.length, 1);
  const p = result.addedProspectos[0];
  assert.equal(p.negocio, 'Consultorio Dental Sonrisas');
  assert.equal(p.giro, 'Consultorio dental');
  assert.equal(p.telefono, '+52 618 100 0001'); // viene de Google, no de la IA
  assert.equal(p.sitioWeb, null);
  assert.equal(p.placeId, 'ChIJ-nuevo-1');
  assert.equal(p.estatus, 'nuevo');
  assert.match(p.necesidad, /agendador automático/);

  const onDisk = JSON.parse(fs.readFileSync(prospectosPath, 'utf-8'));
  assert.equal(onDisk.length, 2);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no llama a la IA ni guarda nada si no hay candidatos nuevos con teléfono', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const googlePlaces = fakeGooglePlaces({ busquedas: {} }); // Google no regresa nada para ningún giro
  let llamadoIA = false;

  const result = await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => { llamadoIA = true; return '[]'; },
    googlePlaces,
    random: () => 0,
  });

  assert.deepEqual(result.addedProspectos, []);
  assert.equal(llamadoIA, false);
  assert.equal(JSON.parse(fs.readFileSync(prospectosPath, 'utf-8')).length, 0);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle ignora un placeId que la IA haya inventado (no está entre los candidatos reales)', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-real', nombre: 'Real SA', direccion: 'x' }] },
    detalles: { 'ChIJ-real': { placeId: 'ChIJ-real', telefono: '+52 618 2', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] } },
  });

  const result = await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-inventado', negocio: 'No Existe', giro: 'x', necesidad: 'x' }]),
    googlePlaces,
    random: () => 0,
  });

  assert.deepEqual(result.addedProspectos, []);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle respeta el tope de MAX_DETALLES_POR_CICLO llamadas a detalleNegocio', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const muchos = Array.from({ length: 20 }, (_, i) => ({ placeId: `ChIJ-${i}`, nombre: `Negocio ${i}`, direccion: 'x' }));
  let llamadasDetalle = 0;
  const googlePlaces = {
    buscarNegocios: async () => muchos,
    detalleNegocio: async ({ placeId }) => {
      llamadasDetalle += 1;
      return { placeId, telefono: '+52 618 0', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] };
    },
  };

  await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => '[]',
    googlePlaces,
    random: () => 0,
  });

  assert.equal(llamadasDetalle, MAX_DETALLES_POR_CICLO);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('chat returns the reply without saving a prospecto by default', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const result = await chat({
    message: 'dame un prospecto de ejemplo',
    guardar: false,
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => 'una respuesta cualquiera',
  });

  assert.equal(result.reply, 'una respuesta cualquiera');
  assert.equal(result.savedProspecto, null);
  assert.equal(JSON.parse(fs.readFileSync(prospectosPath, 'utf-8')).length, 0);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('chat saves the reply as a prospecto nuevo when guardar is true', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const result = await chat({
    message: 'dame un prospecto de ejemplo',
    guardar: true,
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => 'prospecto de respuesta',
  });

  assert.equal(result.savedProspecto.negocio, 'prospecto de respuesta');
  assert.equal(result.savedProspecto.estatus, 'nuevo');
  assert.equal(JSON.parse(fs.readFileSync(prospectosPath, 'utf-8')).length, 1);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('describeSuccess reports how many prospectos were found', () => {
  const patch = describeSuccess({ addedProspectos: [1, 2] });
  assert.deepEqual(patch, {
    estatus: 'idle',
    ultimaAccion: 'Encontró 2 prospecto(s) nuevo(s)',
  });
});

function fakeMailerYProfiles({ configurado = true, herramientaActiva = true, enviar } = {}) {
  const enviosHechos = [];
  const mailer = {
    isConfigured: () => configurado,
    enviar: async (datos) => {
      enviosHechos.push(datos);
      if (enviar) return enviar(datos);
      return { estado: 'enviado' };
    },
  };
  const profiles = { hasTool: () => herramientaActiva };
  return { mailer, profiles, enviosHechos };
}

test('runCycle manda un correo con negocio, teléfono y necesidad cuando hay prospectos nuevos', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));

  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-1', nombre: 'Clínica Uno', direccion: 'x' }] },
    detalles: { 'ChIJ-1': { placeId: 'ChIJ-1', telefono: '+52 618 300 0001', sitioWeb: null, calificacion: 3, totalResenas: 2, resenas: [] } },
  });
  const { mailer, profiles, enviosHechos } = fakeMailerYProfiles();

  await runCycle({
    contextPath,
    rolePath,
    prospectosPath,
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-1', negocio: 'Clínica Uno', giro: 'consultorio médico', necesidad: 'Sin sitio web' }]),
    googlePlaces,
    mailer,
    profiles,
    random: () => 0,
  });

  assert.equal(enviosHechos.length, 1);
  assert.equal(enviosHechos[0].agentId, AGENT_ID);
  assert.deepEqual(enviosHechos[0].para, [EMAIL_DESTINO]);
  assert.match(enviosHechos[0].cuerpo, /Clínica Uno/);
  assert.match(enviosHechos[0].cuerpo, /\+52 618 300 0001/);
  assert.match(enviosHechos[0].cuerpo, /Sin sitio web/);

  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no manda correo si no hay prospectos nuevos', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));
  const googlePlaces = fakeGooglePlaces({ busquedas: {} });
  const { mailer, profiles, enviosHechos } = fakeMailerYProfiles();

  await runCycle({ contextPath, rolePath, prospectosPath, apiKey: 'k', model: 'm', createChatCompletion: async () => '[]', googlePlaces, mailer, profiles, random: () => 0 });

  assert.equal(enviosHechos.length, 0);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no manda correo si la herramienta "correo" está desactivada', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));
  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-1', nombre: 'Clínica Uno', direccion: 'x' }] },
    detalles: { 'ChIJ-1': { placeId: 'ChIJ-1', telefono: '+52 618 300 0001', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] } },
  });
  const { mailer, profiles, enviosHechos } = fakeMailerYProfiles({ herramientaActiva: false });

  const result = await runCycle({
    contextPath, rolePath, prospectosPath, apiKey: 'k', model: 'm',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-1', negocio: 'Clínica Uno', giro: 'x', necesidad: 'x' }]),
    googlePlaces, mailer, profiles, random: () => 0,
  });

  assert.equal(result.addedProspectos.length, 1, 'el prospecto se guarda aunque no se mande el correo');
  assert.equal(enviosHechos.length, 0);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

test('runCycle no falla si el envío del correo lanza un error', async () => {
  const contextPath = tempFile('context', '# Intelekia');
  const rolePath = tempFile('role', 'Eres el buscador de prospectos.');
  const prospectosPath = tempFile('prospectos', JSON.stringify([]));
  const googlePlaces = fakeGooglePlaces({
    busquedas: { 'consultorio médico en Durango, México': [{ placeId: 'ChIJ-1', nombre: 'Clínica Uno', direccion: 'x' }] },
    detalles: { 'ChIJ-1': { placeId: 'ChIJ-1', telefono: '+52 618 300 0001', sitioWeb: null, calificacion: null, totalResenas: null, resenas: [] } },
  });
  const mailer = { isConfigured: () => true, enviar: async () => { throw new Error('SMTP caído'); } };
  const profiles = { hasTool: () => true };

  const result = await runCycle({
    contextPath, rolePath, prospectosPath, apiKey: 'k', model: 'm',
    createChatCompletion: async () => JSON.stringify([{ placeId: 'ChIJ-1', negocio: 'Clínica Uno', giro: 'x', necesidad: 'x' }]),
    googlePlaces, mailer, profiles, random: () => 0,
  });

  assert.equal(result.addedProspectos.length, 1);
  [contextPath, rolePath, prospectosPath].forEach((p) => fs.unlinkSync(p));
});

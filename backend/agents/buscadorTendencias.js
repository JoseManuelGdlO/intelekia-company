const fs = require('fs');
const { readIdeas, writeIdeas } = require('../lib/ideasStore');
const { parseJsonArrayResponse } = require('../lib/parseJsonArrayResponse');

// Su rol le pide varias búsquedas (tendencias + reels virales) y luego mandar un correo: más
// rondas de herramientas que el límite genérico (3), o se queda sin rondas antes de llegar al correo.
const MAX_RONDAS = 8;

async function runCycle({ contextPath, rolePath, ideasPath, apiKey, model, createChatCompletion }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');
  const existingIdeas = readIdeas(ideasPath);
  const existingTexts = existingIdeas.map((idea) => idea.texto);

  const userPrompt =
    `Contexto de negocio:\n${context}\n\n` +
    `Fecha y hora actual: ${new Date().toISOString()} (zona horaria de Intelekia: America/Monterrey). ` +
    'Usa esta fecha para calcular rangos como "últimos 30 días".\n\n' +
    `Ideas que ya existen (no las repitas):\n${JSON.stringify(existingTexts)}\n\n` +
    'Dame entre 3 y 5 ideas nuevas de post/reel.';

  const messages = [
    { role: 'system', content: role },
    { role: 'user', content: userPrompt },
  ];

  let raw = await createChatCompletion({ apiKey, model, messages, maxRondas: MAX_RONDAS });
  let nuevasIdeas;
  try {
    nuevasIdeas = parseJsonArrayResponse(raw, {
      emptyArrayErrorMessage: 'La respuesta del modelo no es un arreglo de ideas',
    });
  } catch (err) {
    // A veces el modelo rompe el formato (p. ej. explica que no pudo buscar en vez de
    // devolver el arreglo). Se le da una sola oportunidad de corregirlo antes de fallar el ciclo.
    raw = await createChatCompletion({
      apiKey,
      model,
      maxRondas: MAX_RONDAS,
      messages: [
        ...messages,
        { role: 'assistant', content: raw },
        {
          role: 'user',
          content: `Tu respuesta anterior no fue un arreglo JSON válido (${err.message}). Responde de nuevo ÚNICAMENTE con el arreglo JSON de ideas, sin texto antes ni después.`,
        },
      ],
    });
    nuevasIdeas = parseJsonArrayResponse(raw, {
      emptyArrayErrorMessage: 'La respuesta del modelo no es un arreglo de ideas',
    });
  }

  const addedIdeas = nuevasIdeas.map((texto, index) => ({
    id: `idea-${Date.now()}-${index}`,
    texto,
    estatus: 'pendiente',
    creadaEn: new Date().toISOString(),
  }));

  writeIdeas(ideasPath, [...existingIdeas, ...addedIdeas]);

  return { addedIdeas };
}

async function chat({ message, guardar, contextPath, rolePath, ideasPath, apiKey, model, createChatCompletion }) {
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

  let savedIdea = null;
  if (guardar) {
    const existingIdeas = readIdeas(ideasPath);
    savedIdea = {
      id: `idea-${Date.now()}`,
      texto: reply,
      estatus: 'pendiente',
      creadaEn: new Date().toISOString(),
    };
    writeIdeas(ideasPath, [...existingIdeas, savedIdea]);
  }

  return { reply, savedIdea };
}

function describeSuccess(result) {
  return {
    estatus: 'idle',
    ultimaAccion: `Encontró ${result.addedIdeas.length} idea(s) nueva(s)`,
  };
}

module.exports = { runCycle, chat, describeSuccess, MAX_RONDAS };

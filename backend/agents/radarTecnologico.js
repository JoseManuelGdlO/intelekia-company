const fs = require('fs');
const { fechaLocal, reporteIdFor, ultimoReporte, resumenDe, guardarReporte } = require('../lib/reportes');

const MAX_REPORTE_ANTERIOR = 3000;

async function runCycle({ contextPath, rolePath, reportesDir, apiKey, model, createChatCompletion, now = () => new Date() }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');
  const fecha = now();
  const anterior = ultimoReporte(reportesDir);

  let userPrompt =
    `Contexto de negocio:\n${context}\n\n` +
    `Fecha y hora actual (Durango): ${fechaLocal(fecha)}.\n\n` +
    'Genera el reporte de tendencias tecnológicas de hoy, siguiendo exactamente el formato de tu rol.\n';
  if (anterior) {
    const previo = anterior.contenido.slice(0, MAX_REPORTE_ANTERIOR);
    userPrompt += `\nReporte anterior (${anterior.id}), úsalo solo para señalar qué cambió:\n${previo}\n`;
  }

  const reporte = await createChatCompletion({
    apiKey,
    model,
    messages: [
      { role: 'system', content: role },
      { role: 'user', content: userPrompt },
    ],
  });

  const id = reporteIdFor(fecha);
  const reportePath = guardarReporte(reportesDir, id, reporte);

  return { reporte: { id, path: reportePath, resumen: resumenDe(reporte) } };
}

async function chat({ message, contextPath, rolePath, reportesDir, apiKey, model, createChatCompletion }) {
  const context = fs.readFileSync(contextPath, 'utf-8');
  const role = fs.readFileSync(rolePath, 'utf-8');
  const messages = [
    { role: 'system', content: role },
    { role: 'system', content: `Contexto de negocio:\n${context}` },
  ];
  const ultimo = ultimoReporte(reportesDir);
  if (ultimo) {
    messages.push({
      role: 'system',
      content: `Tu último reporte de tendencias (${ultimo.id}). Úsalo como referencia:\n${ultimo.contenido}`,
    });
  }
  messages.push({ role: 'user', content: message });

  const reply = await createChatCompletion({ apiKey, model, messages });
  return { reply };
}

function describeSuccess(result) {
  return {
    estatus: 'listo_para_revision',
    ultimaAccion: `Reporte de tendencias: ${result.reporte.resumen}`,
    ultimoItemId: result.reporte.id,
  };
}

module.exports = { runCycle, chat, describeSuccess };

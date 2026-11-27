const fs = require('fs');
const path = require('path');

function createRachaAtrasados({ filePath, timeZone = 'America/Monterrey' }) {
  const formato = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });

  function diaLocal(fecha) {
    return formato.format(new Date(fecha));
  }

  function leer() {
    if (!filePath || !fs.existsSync(filePath)) return { ultimoDiaConAtrasados: null };
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      return { ultimoDiaConAtrasados: typeof data.ultimoDiaConAtrasados === 'string' ? data.ultimoDiaConAtrasados : null };
    } catch {
      return { ultimoDiaConAtrasados: null };
    }
  }

  function registrar(fecha, huboAtrasados) {
    if (!huboAtrasados) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ ultimoDiaConAtrasados: diaLocal(fecha) }, null, 2));
  }

  return { leer, registrar, diaLocal };
}

module.exports = { createRachaAtrasados };

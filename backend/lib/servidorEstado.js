const fs = require('fs');

function leer(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return {};
  }
}

function escribir(filePath, estado) {
  fs.writeFileSync(filePath, JSON.stringify(estado, null, 2));
}

function createServidorEstadoStore({ filePath, now = () => new Date() }) {
  function get(clave) {
    return leer(filePath)[clave] || null;
  }

  function listar() {
    return leer(filePath);
  }

  function registrar(clave, { ok, detalle }) {
    const estado = leer(filePath);
    const anterior = estado[clave] || null;
    const cambioEstado = !anterior || anterior.ok !== ok;
    const momento = now().toISOString();
    const actual = {
      ok,
      detalle,
      desde: cambioEstado ? momento : anterior.desde,
      avisado: cambioEstado ? false : anterior.avisado,
      actualizadoEn: momento,
    };
    estado[clave] = actual;
    escribir(filePath, estado);

    let transicion = 'sin_cambio';
    if (!anterior) transicion = ok ? 'nuevo_ok' : 'nuevo_problema';
    else if (anterior.ok && !ok) transicion = 'ok_a_problema';
    else if (!anterior.ok && ok) transicion = 'problema_a_ok';

    return { anterior, actual, transicion };
  }

  function marcarAvisado(clave) {
    const estado = leer(filePath);
    if (!estado[clave]) return;
    estado[clave].avisado = true;
    escribir(filePath, estado);
  }

  return { get, listar, registrar, marcarAvisado };
}

module.exports = { createServidorEstadoStore };

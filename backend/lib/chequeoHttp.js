const TIMEOUT_MS = 10000;

async function chequearUrl(url, { fetchImpl = (...a) => fetch(...a), timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: Boolean(res.ok), detalle: `Responde ${res.status}` };
  } catch (err) {
    return { ok: false, detalle: `No responde: ${err.message}` };
  }
}

async function chequearUrls(urls, opts) {
  const resultados = {};
  for (const url of urls) resultados[url] = await chequearUrl(url, opts);
  return resultados;
}

module.exports = { chequearUrl, chequearUrls };

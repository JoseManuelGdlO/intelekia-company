const BASE = 'https://developers.hostinger.com/api/vps/v1/virtual-machines';
const TIMEOUT_MS = 10000;

function mapEstadoVm(data) {
  const estado = String(data?.state || data?.status || '').toLowerCase();
  return { estado, corriendo: estado === 'running', hostname: data?.hostname || data?.name || null };
}

function mapMetricas(data) {
  const punto = Array.isArray(data?.data) ? data.data[data.data.length - 1] : data;
  return {
    cpuPorcentaje: Number(punto?.cpu_usage ?? punto?.cpu ?? 0),
    ramPorcentaje: Number(punto?.memory_usage ?? punto?.ram ?? 0),
    discoPorcentaje: Number(punto?.disk_usage ?? punto?.disk ?? 0),
  };
}

function createHostingerClient({ apiToken, vpsId, fetchImpl = (...a) => fetch(...a), timeoutMs = TIMEOUT_MS }) {
  function estado() {
    const faltan = [
      ['HOSTINGER_API_TOKEN', apiToken],
      ['HOSTINGER_VPS_ID', vpsId],
    ]
      .filter(([, valor]) => !valor)
      .map(([nombre]) => nombre);
    return faltan.length ? { ok: false, motivo: `Falta configurar en backend/.env: ${faltan.join(', ')}` } : { ok: true };
  }

  async function llamar(sufijo) {
    const check = estado();
    if (!check.ok) throw new Error(check.motivo);
    let res;
    try {
      res = await fetchImpl(`${BASE}/${encodeURIComponent(vpsId)}${sufijo}`, {
        headers: { Authorization: `Bearer ${apiToken}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(`Hostinger: no se pudo conectar (${err.message})`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Hostinger: respondió ${res.status}${data?.message ? ` (${data.message})` : ''}`);
    return data;
  }

  async function getVm() {
    return mapEstadoVm(await llamar(''));
  }

  async function getMetrics() {
    return mapMetricas(await llamar('/metrics'));
  }

  return { estado, getVm, getMetrics };
}

module.exports = { createHostingerClient, mapEstadoVm, mapMetricas };

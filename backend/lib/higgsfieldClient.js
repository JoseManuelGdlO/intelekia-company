function createHiggsfieldClient({ exec = require('child_process').execFile, timeoutMs = 180000 } = {}) {
  function ejecutar(args) {
    return new Promise((resolve, reject) => {
      exec('higgsfield', args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`Higgsfield: ${err.killed ? 'se agotó el tiempo de espera' : String(stderr || err.message).trim()}`));
          return;
        }
        resolve(stdout);
      });
    });
  }

  async function estado() {
    try {
      const raw = await ejecutar(['account', 'status', '--json']);
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') throw new Error('respuesta inesperada');
      return { ok: true };
    } catch (err) {
      return { ok: false, motivo: err.message };
    }
  }

  function construirPrompt(apariencia = {}) {
    const campo = (v) => (v && String(v).trim()) || 'sin especificar';
    return (
      'Cute stylized 3D rendered character, full body, standing pose, Pixar-like toon-shaded 3D render, ' +
      'soft studio lighting, facing camera, plain solid white background, no shadow, no floor, no props, ' +
      'clean cutout look, game-character style, suitable for a virtual 3D office app. ' +
      `Género: ${campo(apariencia.genero)}. Cabello: ${campo(apariencia.cabello)}. ` +
      `Rostro: ${campo(apariencia.rostro)}. Ropa: ${campo(apariencia.ropa)}.`
    );
  }

  async function generarRetrato({ apariencia }) {
    const raw = await ejecutar([
      'generate',
      'create',
      'nano_banana_flash',
      '--prompt',
      construirPrompt(apariencia),
      '--aspect_ratio',
      '1:1',
      '--resolution',
      '2k',
      '--wait',
      '--json',
    ]);
    let jobs;
    try {
      jobs = JSON.parse(raw);
    } catch {
      throw new Error('Higgsfield: la respuesta no fue JSON válido');
    }
    const job = Array.isArray(jobs) ? jobs[0] : jobs;
    if (!job || job.status !== 'completed' || !job.result_url) {
      throw new Error(`Higgsfield: la generación no se completó (${job?.status || 'sin estado'})`);
    }
    return { url: job.result_url };
  }

  return { estado, generarRetrato, construirPrompt };
}

module.exports = { createHiggsfieldClient };

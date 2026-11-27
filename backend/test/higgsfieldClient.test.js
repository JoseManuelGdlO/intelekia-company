const test = require('node:test');
const assert = require('node:assert/strict');
const { createHiggsfieldClient } = require('../lib/higgsfieldClient');

function fakeExec(handler) {
  return (file, args, options, callback) => {
    try {
      const result = handler(file, args, options);
      callback(null, result, '');
    } catch (err) {
      callback(Object.assign(new Error(err.message), { killed: err.killed || false }), '', err.stderr || err.message);
    }
  };
}

test('construirPrompt arma el prompt con los 4 campos, usando "sin especificar" si faltan', () => {
  const client = createHiggsfieldClient({ exec: () => {} });
  const prompt = client.construirPrompt({ genero: 'mujer', cabello: 'corto', rostro: '', ropa: 'blazer azul' });
  assert.match(prompt, /Género: mujer\./);
  assert.match(prompt, /Cabello: corto\./);
  assert.match(prompt, /Rostro: sin especificar\./);
  assert.match(prompt, /Ropa: blazer azul\./);
  assert.match(prompt, /full body, standing pose/);
});

test('estado() devuelve ok:true cuando la CLI responde JSON válido', async () => {
  const exec = fakeExec((file, args) => {
    assert.equal(file, 'higgsfield');
    assert.deepEqual(args, ['account', 'status', '--json']);
    return JSON.stringify({ email: 'x@y.com', credits: 20 });
  });
  const client = createHiggsfieldClient({ exec });
  assert.deepEqual(await client.estado(), { ok: true });
});

test('estado() devuelve ok:false con el motivo si la CLI falla', async () => {
  const exec = fakeExec(() => {
    throw new Error('higgsfield: command not found');
  });
  const client = createHiggsfieldClient({ exec });
  const r = await client.estado();
  assert.equal(r.ok, false);
  assert.match(r.motivo, /command not found/);
});

test('generarRetrato pasa el prompt como argumento separado (nunca por shell) y extrae result_url', async () => {
  let capturedArgs;
  const exec = fakeExec((file, args) => {
    capturedArgs = args;
    return JSON.stringify([{ status: 'completed', result_url: 'https://cdn.example.com/x.png' }]);
  });
  const client = createHiggsfieldClient({ exec });
  const { url } = await client.generarRetrato({ apariencia: { genero: 'hombre', cabello: 'largo', rostro: 'barba', ropa: 'suéter; rm -rf /' } });
  assert.equal(url, 'https://cdn.example.com/x.png');
  assert.equal(capturedArgs[0], 'generate');
  assert.ok(!capturedArgs.includes('--remove_bg')); // nano_banana_flash no acepta este parámetro
  const promptIndex = capturedArgs.indexOf('--prompt');
  assert.match(capturedArgs[promptIndex + 1], /suéter; rm -rf \//); // literal text, not executed as a second command
});

test('generarRetrato lanza un error claro si el job no completó', async () => {
  const exec = fakeExec(() => JSON.stringify([{ status: 'failed' }]));
  const client = createHiggsfieldClient({ exec });
  await assert.rejects(client.generarRetrato({ apariencia: {} }), /no se completó/);
});

test('generarRetrato lanza un error claro si la salida no es JSON', async () => {
  const exec = fakeExec(() => 'esto no es json');
  const client = createHiggsfieldClient({ exec });
  await assert.rejects(client.generarRetrato({ apariencia: {} }), /no fue JSON válido/);
});

test('un timeout se reporta como tal', async () => {
  const exec = (file, args, options, callback) => {
    callback(Object.assign(new Error('timeout'), { killed: true }), '', '');
  };
  const client = createHiggsfieldClient({ exec });
  await assert.rejects(client.estado.call ? client.generarRetrato({ apariencia: {} }) : Promise.reject(new Error('x')), /se agotó el tiempo de espera/);
});

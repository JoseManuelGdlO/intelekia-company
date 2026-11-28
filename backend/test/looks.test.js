const test = require('node:test');
const assert = require('node:assert/strict');
const { asignarLooksFaltantes } = require('../lib/looks');

function fakeProfiles(initial = {}) {
  const looks = { ...initial };
  return {
    lookOf: (id) => (id in looks ? looks[id] : null),
    setLook: (id, lookId) => {
      looks[id] = lookId;
    },
    _looks: looks,
  };
}

test('asigna un look aleatorio solo a los agentes sin uno', () => {
  const profiles = fakeProfiles({ 'ya-tiene': 5 });
  const asignados = asignarLooksFaltantes({
    agentIds: ['ya-tiene', 'agente-a', 'agente-b'],
    profiles,
    totalLooks: 12,
    rng: () => 0,
  });
  assert.equal(asignados, 2);
  assert.equal(profiles._looks['ya-tiene'], 5); // sin tocar
  assert.equal(profiles._looks['agente-a'], 0);
  assert.equal(profiles._looks['agente-b'], 0);
});

test('usa rng para escoger el índice dentro del rango', () => {
  const profiles = fakeProfiles();
  asignarLooksFaltantes({ agentIds: ['a'], profiles, totalLooks: 12, rng: () => 0.999 });
  assert.equal(profiles._looks.a, 11);
});

test('no hace nada si todos ya tienen look', () => {
  const profiles = fakeProfiles({ a: 0, b: 1 });
  const asignados = asignarLooksFaltantes({ agentIds: ['a', 'b'], profiles, totalLooks: 12, rng: () => 0.5 });
  assert.equal(asignados, 0);
});

test('registra en el log cuántos se asignaron, nada si ninguno', () => {
  const profiles = fakeProfiles();
  const logs = [];
  asignarLooksFaltantes({ agentIds: ['a', 'b'], profiles, totalLooks: 12, rng: () => 0, log: (m) => logs.push(m) });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /2/);

  const profiles2 = fakeProfiles({ a: 0 });
  const logs2 = [];
  asignarLooksFaltantes({ agentIds: ['a'], profiles: profiles2, totalLooks: 12, rng: () => 0, log: (m) => logs2.push(m) });
  assert.equal(logs2.length, 0);
});

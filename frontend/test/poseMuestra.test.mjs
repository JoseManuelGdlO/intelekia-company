import assert from 'node:assert/strict';
import test from 'node:test';
import { clipForMode } from '../src/world/personajeAnim.mjs';
import { muestraPose } from '../src/world/poseMuestra.mjs';

function cerca(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
}

test('sentado usa Type si existe y Sit si no', () => {
  assert.equal(clipForMode('seated', new Set(['Walk', 'Sit', 'Idle'])), 'Sit');
  assert.equal(clipForMode('seated', new Set(['Walk', 'Sit', 'Type'])), 'Type');
});

test('la muestra promedia las manos y conserva la cadera', () => {
  const pose = muestraPose(
    { x: -0.2, y: 0.8, z: -0.4 },
    { x: 0.2, y: 0.6, z: -0.2 },
    { x: 0, y: 0.5, z: 0 },
  );
  cerca(pose.hand.x, 0);
  cerca(pose.hand.y, 0.7);
  cerca(pose.hand.z, -0.3);
  assert.equal(pose.hipY, 0.5);
  assert.throws(() => muestraPose(null, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), /LeftHand/);
});
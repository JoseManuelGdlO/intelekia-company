import assert from 'node:assert/strict';
import test from 'node:test';
import { superficieHorizontal, anclaPantalla, alturaModelo, posicionesGlb } from '../src/world/mesaSuperficie.mjs';

function plano(y, n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    out.push([-0.6 + (i % 10) * 0.12, y, -0.3 + Math.floor(i / 10) * 0.12]);
  }
  return out;
}

test('la cubierta es el plano ancho, no el monitor', () => {
  const vertices = [...plano(0.7, 40), ...plano(1.15, 8).map((v) => [v[0] * 0.2, v[1], v[2] * 0.2])];
  const y = superficieHorizontal(vertices);
  assert.ok(Math.abs(y - 0.7) < 0.02, y);
});

test('el ancla de la pantalla mira hacia -Z y no inventa un monitor vacío', () => {
  const monitor = [];
  for (let x = -0.2; x <= 0.2; x += 0.1) {
    for (let y = 1; y <= 1.4; y += 0.1) monitor.push([x, y, 0.3]);
  }
  const ancla = anclaPantalla([...plano(0.7, 20), ...monitor], 0.7);
  assert.ok(Math.abs(ancla.z - 0.3) < 1e-9);
  assert.ok(ancla.width > 0.2 && ancla.height > 0.2);
  assert.throws(() => anclaPantalla(plano(0.7, 20), 0.7), /sin monitor/);
  assert.ok(alturaModelo(monitor) > 0.3);
});

test('posicionesGlb lee un VEC3 float del binario', () => {
  const json = JSON.stringify({
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }],
  });
  const jsonBuf = Buffer.from(json);
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  const bin = Buffer.alloc(12);
  bin.writeFloatLE(1, 0);
  bin.writeFloatLE(2, 4);
  bin.writeFloatLE(3, 8);
  const total = 12 + 8 + jsonBuf.length + pad + 8 + 12;
  const glb = Buffer.alloc(total);
  glb.write('glTF', 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(total, 8);
  glb.writeUInt32LE(jsonBuf.length + pad, 12);
  glb.write('JSON', 16);
  jsonBuf.copy(glb, 20);
  const binAt = 20 + jsonBuf.length + pad;
  glb.writeUInt32LE(12, binAt);
  glb.write('BIN\0', binAt + 4);
  bin.copy(glb, binAt + 8);
  const puntos = posicionesGlb(glb);
  assert.equal(puntos.length, 1);
  assert.ok(Math.abs(puntos[0][0] - 1) < 1e-6);
  assert.ok(Math.abs(puntos[0][1] - 2) < 1e-6);
  assert.ok(Math.abs(puntos[0][2] - 3) < 1e-6);
});
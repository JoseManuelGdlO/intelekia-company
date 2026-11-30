import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAJAS, escalaCubierta, puntoApoyoLocal, giroEscritorio, posicionMueble,
  destinoManos, corrimientoRodillas, apoyoConHolgura, colocarSilla, escalaAltura,
} from '../src/world/apoyoEscritorio.mjs';

function cerca(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
}

test('la cubierta escala para llegar a las manos', () => {
  cerca(escalaCubierta(0.7, 1.4), 0.5);
  assert.throws(() => escalaCubierta(0.7, 0), /altura de cubierta/);
});

test('el apoyo está 15 cm hacia -Z del monitor y 2 cm bajo las manos', () => {
  const local = puntoApoyoLocal({ x: 0.1, y: 1, z: 0.2 }, 0.72);
  cerca(local.x, 0.1);
  cerca(local.y, 0.72);
  cerca(local.z, 0.05);
  const destino = destinoManos({ x: 1, z: 2 }, 0, { x: 0, y: 0.8, z: -0.4 });
  cerca(destino.x, 1);
  cerca(destino.y, 0.78);
  cerca(destino.z, 1.6);
});

test('el escritorio mira al revés que la persona y su origen cae donde el apoyo pide', () => {
  cerca(giroEscritorio(Math.PI), 0);
  cerca(giroEscritorio(0), Math.PI);
  const origen = posicionMueble({
    apoyoLocal: { x: 0, y: 0.72, z: -0.2 },
    scale: 1,
    yaw: 0,
    destino: { x: 3, y: 0.7, z: 4 },
  });
  cerca(origen.x, 3);
  cerca(origen.y, 0.7 - 0.72);
  cerca(origen.z, 4 - (-0.2));
});

test('las rodillas empujan el mueble hasta 40 cm y después lo rechazan', () => {
  assert.deepEqual(corrimientoRodillas(0), { shift: 0, rejected: false });
  assert.deepEqual(corrimientoRodillas(0.2), { shift: 0.2, rejected: false });
  assert.deepEqual(corrimientoRodillas(0.5), { shift: 0.4, rejected: true });
  const corrido = apoyoConHolgura({ x: 0, y: 0.72, z: 0.05 }, 0.2, 2);
  cerca(corrido.z, 0.05 - 0.1);
  cerca(corrido.y, 0.72);
});

test('la silla y el resto de los muebles escalan a una altura objetivo', () => {
  const silla = colocarSilla(0.76, CAJAS.seatY);
  cerca(silla.scale, 2);
  cerca(silla.back, 0.05);
  cerca(escalaAltura(2, 1), 0.5);
  assert.equal(CAJAS.desktopY, 0.72);
});
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLayout } from '../src/world/oficinaLayout.mjs';

const HAND = { x: 0, z: -1 };

function oficina() {
  return buildLayout([
    { id: 'desarrollo', agents: [{ id: 'monitor-servidor' }, { id: 'revisor-prs' }] },
    { id: 'marketing', agents: [{ id: 'publicador' }, { id: 'respuestas-redes' }, { id: 'buscador-tendencias' }] },
    { id: 'comercial', agents: [{ id: 'buscador-prospectos' }, { id: 'seguimiento-crm' }, { id: 'cotizador' }] },
    { id: 'administracion', agents: [{ id: 'pm' }, { id: 'radar-tecnologico' }] },
  ], HAND);
}

function cerca(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
}

function distPuntoRect(px, pz, cx, cz, hx, hz) {
  const dx = Math.max(Math.abs(px - cx) - hx, 0);
  const dz = Math.max(Math.abs(pz - cz) - hz, 0);
  return Math.hypot(dx, dz);
}

function distSeg(a, b, cx, cz, hx, hz) {
  let min = Infinity;
  for (let t = 0; t <= 1; t += 0.01) {
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    min = Math.min(min, distPuntoRect(x, z, cx, cz, hx, hz));
  }
  return min;
}

test('las cuatro islas conocidas usan el letrero y el centro de la tabla', () => {
  const layout = oficina();
  const porId = Object.fromEntries(layout.islands.map((i) => [i.id, i]));
  assert.equal(porId.desarrollo.label, 'Desarrollo');
  assert.equal(porId.marketing.label, 'Diseño');
  assert.equal(porId.comercial.label, 'Ventas');
  assert.equal(porId.administracion.label, 'Dirección');
  cerca(porId.desarrollo.center.x, -3.95);
  cerca(porId.desarrollo.center.z, -3.8);
  cerca(porId.marketing.center.x, 4);
  cerca(porId.comercial.center.x, -4);
  cerca(porId.administracion.center.x, 3.95);
  cerca(porId.desarrollo.width, 4.9);
  cerca(porId.marketing.width, 7.4);
  cerca(porId.desarrollo.depth, 3.2);
});

test('los escritorios y asientos de hoy coinciden con la tabla', () => {
  const layout = oficina();
  const de = (id) => layout.seats.filter((s) => s.departmentId === id);
  const esperado = {
    desarrollo: [['monitor-servidor', -5.2], ['revisor-prs', -2.7]],
    marketing: [['publicador', 1.5], ['respuestas-redes', 4], ['buscador-tendencias', 6.5]],
    comercial: [['buscador-prospectos', -6.5], ['seguimiento-crm', -4], ['cotizador', -1.5]],
    administracion: [['pm', 2.7], ['radar-tecnologico', 5.2]],
  };
  for (const [id, filas] of Object.entries(esperado)) {
    const seats = de(id);
    assert.equal(seats.length, filas.length);
    filas.forEach(([agentId, x], i) => {
      assert.equal(seats[i].agentId, agentId);
      cerca(seats[i].desk.x, x);
      const fondo = id === 'desarrollo' || id === 'marketing';
      cerca(seats[i].desk.z, fondo ? -3.8 : 3.8);
      cerca(seats[i].seat.z, fondo ? -4.7 : 4.7);
      cerca(seats[i].seat.x, x);
      cerca(seats[i].seat.y, 0);
    });
  }
  for (let i = 0; i < layout.seats.length; i += 1) {
    for (let j = i + 1; j < layout.seats.length; j += 1) {
      const a = layout.seats[i].seat;
      const b = layout.seats[j].seat;
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 1.6);
    }
  }
});

test('un departamento desconocido cae detrás y agranda el fondo', () => {
  const layout = buildLayout([
    { id: 'desarrollo', agents: [{ id: 'monitor-servidor' }, { id: 'revisor-prs' }] },
    { id: 'legal', agents: [{ id: 'abogado' }] },
  ], HAND);
  const extra = layout.seats.find((s) => s.agentId === 'abogado');
  assert.ok(extra.desk.z <= -8.8);
  assert.ok(layout.shell.minZ <= extra.desk.z - 1.5);
  const isla = layout.islands.find((i) => i.id === 'legal');
  assert.equal(isla.label, 'legal');
});

test('el café, la cámara y el cascarón estándar', () => {
  const layout = oficina();
  assert.deepEqual(layout.spots, [
    { x: 1.7, z: 1.7 }, { x: 1.7, z: -1.7 }, { x: -1.7, z: 1.7 }, { x: -1.7, z: -1.7 },
  ]);
  assert.deepEqual(layout.camera, { x: 0, z0: 8.6, z1: 2.2 });
  assert.deepEqual(layout.shell, { minX: -9.5, maxX: 9.5, minZ: -7.6, maxZ: 9.0 });
  assert.deepEqual(layout.props.mesaJuntas, { x: 7.6, z: 2.0 });
  assert.deepEqual(layout.props.monitores, { x: -3.95, z: -6.0 });
  assert.deepEqual(layout.props.tableroIdeas, { x: 4.0, z: -6.0 });
  assert.deepEqual(layout.props.tableroPipeline, { x: -4.0, z: 5.6 });
});

test('rutas, recodos y la cámara dejan 0.4 m de claro', () => {
  const layout = oficina();
  const escritorios = layout.seats.map((s) => s.desk);
  const obstaculos = [
    ...escritorios.map((d) => ({ x: d.x, z: d.z, hx: 0.75, hz: 0.4, r: 0 })),
    { x: 0, z: 0, hx: 1.2, hz: 0.55, r: 0 },
    { x: -3.4, z: 7.0, hx: 0.9, hz: 0.35, r: 0 },
    { x: 7.8, z: 7.2, hx: 1.3, hz: 1.1, r: 0 },
  ];
  const holgura = (a, b) => {
    let min = Infinity;
    for (const o of obstaculos) min = Math.min(min, distSeg(a, b, o.x, o.z, o.hx, o.hz));
    for (let t = 0; t <= 1; t += 0.01) {
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      min = Math.min(min, Math.hypot(x - (-4.6), z - 7.0) - 0.4);
    }
    return min;
  };
  for (const seat of layout.seats) {
    const puntos = [seat.seat, ...seat.route];
    for (let i = 0; i < puntos.length - 1; i += 1) {
      assert.ok(holgura(puntos[i], puntos[i + 1]) >= 0.4);
    }
    const ultimo = seat.route[2];
    for (const spot of layout.spots) {
      const medio = { x: spot.x, z: ultimo.z };
      assert.ok(holgura(ultimo, medio) >= 0.4);
      assert.ok(holgura(medio, spot) >= 0.4);
    }
  }
  assert.ok(holgura({ x: 0, z: 8.6 }, { x: 0, z: 2.2 }) >= 0.4);
});

test('con manos en -Z el fondo mira con yaw π y el frente con yaw 0', () => {
  const layout = oficina();
  const fondo = layout.seats.find((s) => s.departmentId === 'desarrollo');
  const frente = layout.seats.find((s) => s.departmentId === 'comercial');
  cerca(fondo.yaw, Math.PI);
  cerca(frente.yaw, 0);
});
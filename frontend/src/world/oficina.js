import * as THREE from 'three';
import { buildLayout } from './oficinaLayout.mjs';
import { measurePose } from './poseSentada.js';
import { loadCatalog, buildDesk, buildChair, buildScaled } from './props.js';
import { giroEscritorio } from './apoyoEscritorio.mjs';
import { themeFor, hashString, seededRandom, mat, box } from './materials.js';
import { signTexture, skylineTexture, Screen } from './textures.js';
import { createWindow, createEntrance, createDesk, createChair } from './furniture.js';
import { trimShadows, mergeStatic } from './optimize.js';

const ALTURAS = {
  barra: 1.05,
  recepcion: 1.1,
  'mesa-juntas': 0.74,
  planta: 1.15,
  monitores: 1.35,
  'tablero-ideas': 1.5,
  'tablero-pipeline': 1.5,
  lavabo: 0.85,
  maceta: 0.45,
};

function marcar(root, agentId) {
  root.traverse((o) => {
    if (o.isMesh) o.userData.agentId = agentId;
  });
}

function tramo(parent, { x, y, z, w, h, d, material }) {
  const mesh = box(w, h, d, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
}

export function buildOficina(departments) {
  const layout = buildLayout(departments, { x: 0, z: -1 });
  const { shell, props } = layout;
  const group = new THREE.Group();
  const cascaron = new THREE.Group();
  group.add(cascaron);
  const pared = mat(0xf4f7f6, { roughness: 0.9 });
  const vidrio = new THREE.MeshStandardMaterial({
    color: 0xd7e6ea, transparent: true, opacity: 0.15, roughness: 0.05, depthWrite: false,
  });
  const ancho = shell.maxX - shell.minX;
  const fondo = shell.maxZ - shell.minZ;
  const piso = box(ancho, 0.1, fondo, mat(0xe4ece8, { roughness: 0.85 }));
  piso.position.set((shell.minX + shell.maxX) / 2, -0.05, (shell.minZ + shell.maxZ) / 2);
  cascaron.add(piso);

  const solido = (x, z, w, d) => tramo(cascaron, { x, y: 0.525, z, w, h: 1.05, d, material: pared });
  const cristal = (x, z, w, d) => tramo(cascaron, { x, y: 1.725, z, w, h: 1.35, d, material: vidrio });
  solido((shell.minX + shell.maxX) / 2, shell.minZ, ancho, 0.12);
  cristal((shell.minX + shell.maxX) / 2, shell.minZ + 0.02, ancho, 0.02);
  solido(shell.minX, (shell.minZ + shell.maxZ) / 2, 0.12, fondo);
  cristal(shell.minX + 0.02, (shell.minZ + shell.maxZ) / 2, 0.02, fondo);
  solido(shell.maxX, (shell.minZ + shell.maxZ) / 2, 0.12, fondo);
  cristal(shell.maxX - 0.02, (shell.minZ + shell.maxZ) / 2, 0.02, fondo);
  const frenteIzq = (-1.6 - shell.minX);
  const frenteDer = (shell.maxX - 1.6);
  solido(shell.minX + frenteIzq / 2, shell.maxZ, frenteIzq, 0.12);
  solido(1.6 + frenteDer / 2, shell.maxZ, frenteDer, 0.12);
  cristal(shell.minX + frenteIzq / 2, shell.maxZ - 0.02, frenteIzq, 0.02);
  cristal(1.6 + frenteDer / 2, shell.maxZ - 0.02, frenteDer, 0.02);

  const rng = seededRandom(0x0f1c1a);
  [-4, 0, 4].forEach((x) => {
    const ventana = createWindow(skylineTexture(rng), 2.4, 1.2);
    ventana.position.set(x, 1.725, shell.minZ + 0.08);
    cascaron.add(ventana);
  });

  const b = props.bano;
  const bx0 = b.x - b.hx;
  const bz0 = b.z - b.hz;
  tramo(cascaron, { x: b.x + b.hx, y: 1.1, z: b.z, w: 0.12, h: 2.2, d: b.hz * 2, material: pared });
  tramo(cascaron, { x: b.x, y: 1.1, z: b.z + b.hz, w: b.hx * 2, h: 2.2, d: 0.12, material: pared });
  tramo(cascaron, { x: b.x, y: 1.1, z: b.z - b.hz, w: b.hx * 2, h: 2.2, d: 0.12, material: pared });
  const hoja = (b.hz * 2 - 0.9) / 2;
  tramo(cascaron, { x: bx0, y: 1.1, z: bz0 + hoja / 2, w: 0.12, h: 2.2, d: hoja, material: pared });
  tramo(cascaron, { x: bx0, y: 1.1, z: b.z + b.hz - hoja / 2, w: 0.12, h: 2.2, d: hoja, material: pared });

  const indexOf = new Map(departments.map((d, i) => [d.id, i]));
  const seats = layout.seats.map((seat) => {
    const accent = themeFor(seat.departmentId, indexOf.get(seat.departmentId)).accent;
    const screen = new Screen(accent, seat.agentId);
    const rngAsiento = seededRandom(hashString(seat.agentId));
    const pickRoot = new THREE.Group();
    const desk = createDesk({ rng: rngAsiento, accent, screen });
    desk.group.position.set(seat.desk.x, 0, seat.desk.z);
    desk.group.rotation.y = giroEscritorio(seat.yaw);
    const chair = createChair(accent);
    chair.position.set(seat.seat.x, 0, seat.seat.z);
    chair.rotation.y = seat.yaw;
    pickRoot.add(desk.group, chair);
    marcar(pickRoot, seat.agentId);
    group.add(pickRoot);
    return { ...seat, screen, led: desk.led, pickRoot, accent, rng: rngAsiento };
  });

  layout.islands.forEach((isla) => {
    const propios = seats.filter((s) => s.departmentId === isla.id);
    if (!propios.length) return;
    const xs = propios.map((s) => s.desk.x);
    const zs = propios.map((s) => s.desk.z);
    const seatZs = propios.map((s) => s.seat.z);
    const minX = Math.min(...xs) - 0.9;
    const maxX = Math.max(...xs) + 0.9;
    const exterior = zs[0] < 0 ? Math.min(...seatZs) - 0.4 : Math.max(...seatZs) + 0.4;
    const interior = zs[0] < 0 ? Math.max(...zs) + 0.5 : Math.min(...zs) - 0.5;
    const alfombra = box(maxX - minX, 0.02, Math.abs(exterior - interior), mat(0x06212c, { roughness: 1 }));
    alfombra.position.set((minX + maxX) / 2, 0.01, (exterior + interior) / 2);
    cascaron.add(alfombra);
    const accent = themeFor(isla.id, indexOf.get(isla.id)).accent;
    const letrero = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 0.6),
      new THREE.MeshStandardMaterial({ map: signTexture(isla.label, 'Intelekia Consultoría', accent), roughness: 0.4 }),
    );
    const zLetrero = zs[0] < 0 ? zs[0] - 1.6 : zs[0] + 1.6;
    letrero.position.set(isla.center.x, 2.15, zLetrero);
    if (zs[0] > 0) letrero.rotation.y = Math.PI;
    cascaron.add(letrero);
  });

  const entrada = createEntrance();
  entrada.position.set(-1.7, 0, 6.0);
  cascaron.add(entrada);
  trimShadows(cascaron);
  mergeStatic(cascaron);

  const ready = measurePose().then(async (pose) => {
    if (!pose) return null;
    const ajustado = buildLayout(departments, { x: pose.hand.x, z: pose.hand.z });
    const { manifest, gltfs } = await loadCatalog();
    seats.forEach((seat, i) => {
      const yaw = ajustado.seats[i].yaw;
      seat.led.removeFromParent();
      seat.pickRoot.clear();
      const desk = buildDesk({
        pose, yaw, seat: seat.seat, gltf: gltfs.escritorio, entry: manifest?.escritorio,
        screen: seat.screen, accent: seat.accent, rng: seat.rng, led: seat.led,
      });
      const chair = buildChair({
        pose, yaw, seat: seat.seat, gltf: gltfs.silla, entry: manifest?.silla, accent: seat.accent,
      });
      seat.pickRoot.add(desk.group, chair);
      seat.led = desk.led;
      marcar(seat.pickRoot, seat.agentId);
    });
    const poner = (nombre, punto, yaw = 0) => {
      if (!punto) return;
      const pieza = buildScaled({ gltf: gltfs[nombre], entry: manifest?.[nombre], targetHeight: ALTURAS[nombre] });
      if (!pieza) return;
      pieza.position.set(punto.x, 0, punto.z);
      pieza.rotation.y = yaw;
      group.add(pieza);
    };
    poner('barra', props.barra);
    poner('recepcion', props.recepcion);
    poner('mesa-juntas', props.mesaJuntas);
    poner('monitores', props.monitores);
    poner('tablero-ideas', props.tableroIdeas);
    poner('tablero-pipeline', props.tableroPipeline);
    poner('lavabo', props.lavabo, props.lavabo.yaw);
    props.plantas.forEach((p) => poner('planta', p));
    props.macetas.forEach((p) => poner('maceta', p));
    return ajustado;
  });

  return {
    group, islands: layout.islands, seats, spots: layout.spots, shell, camera: layout.camera, ready,
  };
}
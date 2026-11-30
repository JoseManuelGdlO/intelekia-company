import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createDesk, createChair } from './furniture.js';
import { keepDynamic } from './optimize.js';
import {
  CAJAS, escalaCubierta, puntoApoyoLocal, giroEscritorio, destinoManos,
  posicionMueble, corrimientoRodillas, apoyoConHolgura, colocarSilla, escalaAltura,
} from './apoyoEscritorio.mjs';

const NOMBRES = [
  'escritorio', 'silla', 'barra', 'recepcion', 'mesa-juntas', 'planta',
  'monitores', 'tablero-ideas', 'tablero-pipeline', 'lavabo', 'maceta',
];
const loader = new GLTFLoader();

function cargarGlb(url) {
  return new Promise((resolve) => {
    loader.load(url, (gltf) => resolve(gltf), undefined, (err) => {
      console.error(`No se pudo cargar ${url}:`, err?.message || err);
      resolve(null);
    });
  });
}

export function loadCatalog() {
  const manifiesto = fetch('/assets/oficina/props.json')
    .then((res) => (res.ok ? res.json() : null))
    .catch((err) => {
      console.error('No se pudo leer props.json:', err.message);
      return null;
    });
  const modelos = Promise.all(NOMBRES.map(async (nombre) => [nombre, await cargarGlb(`/assets/oficina/${nombre}.glb`)]));
  return Promise.all([manifiesto, modelos]).then(([manifest, pares]) => ({
    manifest,
    gltfs: Object.fromEntries(pares),
  }));
}

function conPiso(object) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  object.position.y -= box.min.y;
  const holder = new THREE.Group();
  holder.add(object);
  return holder;
}

function direccion(yaw, hand) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const x = hand.x * c + hand.z * s;
  const z = -hand.x * s + hand.z * c;
  const largo = Math.hypot(x, z) || 1;
  return { x: x / largo, z: z / largo };
}

export function penetracionRodillas(group, seat, yaw, hand) {
  const dir = direccion(yaw, hand);
  const perp = { x: -dir.z, z: dir.x };
  group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let minA = Infinity;
  let maxA = -Infinity;
  let minP = Infinity;
  let maxP = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let n = 0;
  group.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (v.y >= hand.y) continue;
      const dx = v.x - seat.x;
      const dz = v.z - seat.z;
      const a = dx * dir.x + dz * dir.z;
      const p = dx * perp.x + dz * perp.z;
      minA = Math.min(minA, a);
      maxA = Math.max(maxA, a);
      minP = Math.min(minP, p);
      maxP = Math.max(maxP, p);
      minY = Math.min(minY, v.y);
      maxY = Math.max(maxY, v.y);
      n += 1;
    }
  });
  if (!n) return 0;
  const solapeA = Math.min(maxA, 0.35) - Math.max(minA, 0);
  const solapeP = Math.min(maxP, 0.225) - Math.max(minP, -0.225);
  const solapeY = Math.min(maxY, hand.y - 0.05) - Math.max(minY, 0.2);
  if (solapeA <= 0 || solapeP <= 0 || solapeY <= 0) return 0;
  return solapeA;
}

function colocar(group, { pose, yaw, seat, desktopY, screenAnchor, scale }) {
  const yawMesa = giroEscritorio(yaw);
  const destino = destinoManos(seat, yaw, pose.hand);
  const poner = (shift) => {
    const origen = posicionMueble({
      apoyoLocal: apoyoConHolgura(puntoApoyoLocal(screenAnchor, desktopY), shift, scale),
      scale,
      yaw: yawMesa,
      destino,
    });
    group.scale.setScalar(scale);
    group.rotation.y = yawMesa;
    group.position.set(origen.x, origen.y, origen.z);
    group.updateMatrixWorld(true);
  };
  poner(0);
  const { shift } = corrimientoRodillas(penetracionRodillas(group, seat, yaw, pose.hand));
  if (shift > 0) poner(shift);
  return penetracionRodillas(group, seat, yaw, pose.hand);
}

function mesaDeCajas({ pose, yaw, seat, screen, accent, rng, led }) {
  const hecho = createDesk({ rng, accent, screen });
  if (led && led !== hecho.led) {
    hecho.led.removeFromParent();
    hecho.group.add(led);
  }
  const queda = colocar(hecho.group, {
    pose,
    yaw,
    seat,
    desktopY: CAJAS.desktopY,
    screenAnchor: CAJAS.screen,
    scale: escalaCubierta(pose.hand.y, CAJAS.desktopY),
  });
  if (queda > 0) console.error('escritorio cajas: el hueco de las rodillas sigue ocupado');
  return { group: hecho.group, led: led || hecho.led };
}

export function buildDesk({ pose, yaw, seat, gltf, entry, screen, accent, rng, led }) {
  if (!gltf || !entry || !(entry.desktopY > 0) || !entry.screen) {
    return mesaDeCajas({ pose, yaw, seat, screen, accent, rng, led });
  }
  const group = conPiso(gltf.scene.clone(true));
  const scale = escalaCubierta(pose.hand.y, entry.desktopY);
  const pantalla = new THREE.Mesh(
    new THREE.PlaneGeometry(entry.screen.width, entry.screen.height),
    screen.material,
  );
  pantalla.rotation.y = Math.PI;
  pantalla.position.set(entry.screen.x, entry.screen.y, entry.screen.z);
  group.add(keepDynamic(pantalla));
  const luz = led || new THREE.Mesh(
    new THREE.SphereGeometry(0.018, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0x888888, toneMapped: false }),
  );
  luz.position.set(entry.screen.x, entry.screen.y - 0.04, entry.screen.z);
  group.add(keepDynamic(luz));
  const queda = colocar(group, {
    pose, yaw, seat, desktopY: entry.desktopY, screenAnchor: entry.screen, scale,
  });
  if (queda > 0) console.error('escritorio GLB: el hueco de las rodillas sigue ocupado');
  return { group, led: luz };
}

export function buildChair({ pose, yaw, seat, gltf, entry, accent }) {
  const seatY = entry && entry.seatY > 0 ? entry.seatY : CAJAS.seatY;
  const { scale, back } = colocarSilla(pose.hipY, seatY);
  const dir = direccion(yaw, pose.hand);
  const group = gltf ? conPiso(gltf.scene.clone(true)) : createChair(accent);
  group.scale.setScalar(scale);
  group.rotation.y = yaw;
  group.position.set(seat.x - dir.x * back, 0, seat.z - dir.z * back);
  return group;
}

export function buildScaled({ gltf, entry, targetHeight }) {
  if (!gltf || !entry || !(entry.modelHeight > 0)) return null;
  const group = conPiso(gltf.scene.clone(true));
  group.scale.setScalar(escalaAltura(entry.modelHeight, targetHeight));
  return group;
}
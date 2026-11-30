function altura(nombre, valor) {
  if (!(valor > 0)) throw new Error(`altura de ${nombre} inválida`);
}

function normalizar(yaw) {
  let g = yaw;
  while (g > Math.PI) g -= Math.PI * 2;
  while (g <= -Math.PI) g += Math.PI * 2;
  return g;
}

function rotar(yaw, x, y, z) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: x * c + z * s, y, z: -x * s + z * c };
}

export const CAJAS = {
  desktopY: 0.72,
  screen: { x: 0, y: 1.08, z: 0.16 },
  seatY: 0.38,
};

export function escalaCubierta(handY, desktopY) {
  altura('cubierta', desktopY);
  altura('manos', handY);
  return handY / desktopY;
}

export function puntoApoyoLocal(screen, desktopY) {
  return { x: screen.x, y: desktopY, z: screen.z - 0.15 };
}

export function giroEscritorio(yawPersona) {
  return normalizar(yawPersona + Math.PI);
}

export function destinoManos(seat, yaw, hand) {
  const girado = rotar(yaw, hand.x, hand.y, hand.z);
  return { x: seat.x + girado.x, y: girado.y - 0.02, z: seat.z + girado.z };
}

export function posicionMueble({ apoyoLocal, scale, yaw, destino }) {
  const girado = rotar(yaw, apoyoLocal.x * scale, apoyoLocal.y * scale, apoyoLocal.z * scale);
  return { x: destino.x - girado.x, y: destino.y - girado.y, z: destino.z - girado.z };
}

export function corrimientoRodillas(penetracion) {
  if (!(penetracion > 0)) return { shift: 0, rejected: false };
  if (penetracion > 0.4) return { shift: 0.4, rejected: true };
  return { shift: penetracion, rejected: false };
}

export function apoyoConHolgura(apoyoLocal, shift, scale) {
  altura('escala', scale);
  return { x: apoyoLocal.x, y: apoyoLocal.y, z: apoyoLocal.z - shift / scale };
}

export function colocarSilla(hipY, seatY) {
  altura('cadera', hipY);
  altura('asiento', seatY);
  return { scale: hipY / seatY, back: 0.05 };
}

export function escalaAltura(modelHeight, targetHeight) {
  altura('modelo', modelHeight);
  altura('objetivo', targetHeight);
  return targetHeight / modelHeight;
}
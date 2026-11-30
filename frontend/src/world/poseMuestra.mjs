function hueso(nombre, punto) {
  if (!punto || !Number.isFinite(punto.x) || !Number.isFinite(punto.y) || !Number.isFinite(punto.z)) {
    throw new Error(`falta el hueso ${nombre}`);
  }
}

export function muestraPose(left, right, hips) {
  hueso('LeftHand', left);
  hueso('RightHand', right);
  hueso('Hips', hips);
  return {
    hand: {
      x: (left.x + right.x) / 2,
      y: (left.y + right.y) / 2,
      z: (left.z + right.z) / 2,
    },
    hipY: hips.y,
  };
}
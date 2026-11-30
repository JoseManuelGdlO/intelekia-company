export function superficieHorizontal(vertices) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const v of vertices) {
    minY = Math.min(minY, v[1]);
    maxY = Math.max(maxY, v[1]);
  }
  const techo = minY + (maxY - minY) * 0.7;
  const cubos = new Map();
  for (const v of vertices) {
    if (v[1] > techo) continue;
    const clave = Math.round(v[1] / 0.01);
    let cubo = cubos.get(clave);
    if (!cubo) {
      cubo = { n: 0, y: clave * 0.01, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      cubos.set(clave, cubo);
    }
    cubo.n += 1;
    cubo.minX = Math.min(cubo.minX, v[0]);
    cubo.maxX = Math.max(cubo.maxX, v[0]);
    cubo.minZ = Math.min(cubo.minZ, v[2]);
    cubo.maxZ = Math.max(cubo.maxZ, v[2]);
  }
  let mejor = null;
  for (const cubo of cubos.values()) {
    const area = Math.max(0, cubo.maxX - cubo.minX) * Math.max(0, cubo.maxZ - cubo.minZ);
    const puntaje = cubo.n * area;
    if (!mejor || puntaje > mejor.puntaje) mejor = { puntaje, y: cubo.y };
  }
  if (!mejor) throw new Error('sin superficie');
  return mejor.y;
}

export function anclaPantalla(vertices, desktopY) {
  const grupo = vertices.filter((v) => v[1] > desktopY + 0.15);
  if (grupo.length < 10) throw new Error('sin monitor');
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let sx = 0;
  let sy = 0;
  for (const v of grupo) {
    minX = Math.min(minX, v[0]);
    maxX = Math.max(maxX, v[0]);
    minY = Math.min(minY, v[1]);
    maxY = Math.max(maxY, v[1]);
    minZ = Math.min(minZ, v[2]);
    sx += v[0];
    sy += v[1];
  }
  return {
    x: sx / grupo.length,
    y: (minY + maxY) / 2,
    z: minZ,
    width: (maxX - minX) * 0.85,
    height: (maxY - minY) * 0.85,
  };
}

export function alturaModelo(vertices) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const v of vertices) {
    minY = Math.min(minY, v[1]);
    maxY = Math.max(maxY, v[1]);
  }
  return maxY - minY;
}

export function posicionesGlb(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const jsonLen = buf.readUInt32LE(12);
  const raw = buf.slice(20, 20 + jsonLen).toString('utf8').replace(/\0+$/g, '');
  const json = JSON.parse(raw);
  const binAt = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binAt);
  const bin = buf.slice(binAt + 8, binAt + 8 + binLen);
  const out = [];
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const indice = prim.attributes && prim.attributes.POSITION;
      if (indice == null) continue;
      const acc = json.accessors[indice];
      if (acc.componentType !== 5126 || acc.type !== 'VEC3') {
        throw new Error('POSITION no es VEC3 float');
      }
      const view = json.bufferViews[acc.bufferView];
      const stride = view.byteStride || 12;
      const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
      for (let i = 0; i < acc.count; i += 1) {
        const o = start + i * stride;
        out.push([bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)]);
      }
    }
  }
  return out;
}
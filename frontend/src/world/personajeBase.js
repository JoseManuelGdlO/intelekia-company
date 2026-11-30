import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();

/**
 * Meshy/Blender exporta el esqueleto con escala 0.01 (centímetros → metros) pero la malla
 * ya viene en metros (0–1.7). Esa escala se aplica otra vez sobre el mesh y el cuerpo queda
 * de ~1.7 cm, invisible junto a los escritorios. Se cancela solo en la malla: los huesos
 * deben conservar el 0.01 porque sus traslaciones siguen en centímetros.
 */
function correctArmatureScale(root) {
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const parentScale = o.parent?.scale.x || 1;
    if (parentScale > 0 && parentScale < 0.5) o.scale.setScalar(1 / parentScale);
    o.frustumCulled = false;
  });
}

const BASE_URL = '/assets/personajes/base.glb';
let basePromise = null;

export function loadBase() {
  if (!basePromise) {
    basePromise = new Promise((resolve, reject) => {
      loader.load(BASE_URL, (gltf) => {
        correctArmatureScale(gltf.scene);
        resolve(gltf);
      }, undefined, reject);
    });
  }
  return basePromise;
}
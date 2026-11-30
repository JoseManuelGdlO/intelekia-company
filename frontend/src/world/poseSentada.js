import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loadBase } from './personajeBase.js';
import { clipForMode } from './personajeAnim.mjs';
import { muestraPose } from './poseMuestra.mjs';

let pending = null;

export function measurePose() {
  if (!pending) {
    pending = loadBase().then((gltf) => {
      const nombres = gltf.animations.map((clip) => clip.name);
      const clipName = clipForMode('seated', new Set(nombres));
      const clip = gltf.animations.find((item) => item.name === clipName);
      if (!clip) throw new Error(`sin clip ${clipName}`);
      const root = SkeletonUtils.clone(gltf.scene);
      const mixer = new THREE.AnimationMixer(root);
      const action = mixer.clipAction(clip);
      action.play();
      mixer.setTime(clip.duration / 2);
      root.updateMatrixWorld(true);
      const huesos = {};
      root.traverse((o) => {
        if (!o.isBone) return;
        if (o.name !== 'LeftHand' && o.name !== 'RightHand' && o.name !== 'Hips') return;
        const p = new THREE.Vector3();
        o.getWorldPosition(p);
        huesos[o.name] = { x: p.x, y: p.y, z: p.z };
      });
      return muestraPose(huesos.LeftHand, huesos.RightHand, huesos.Hips);
    }).catch((err) => {
      console.error('No se pudo medir la pose sentada:', err.message);
      return null;
    });
  }
  return pending;
}
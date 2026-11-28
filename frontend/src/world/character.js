import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { BLINK_HOLD, blinkDelay, clipForMode } from './personajeAnim.mjs';
import { keepDynamic, mergeStatic } from './optimize.js';

const WALK_SPEED = 1.15;
// Distancia mínima entre los centros de dos personas (cuerpo + espacio personal).
const PERSONAL_SPACE = 0.62;
// Si alguien le bloquea el paso más de esto, se rinde y regresa a su lugar.
const MAX_WAIT = 3.5;
// Direcciones alternativas para esquivar (primero hacia su derecha, como en un pasillo).
const DETOURS = [-0.6, 0.6, -1.15, 1.15];
const HALF_PI = Math.PI / 2;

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

function loadBase() {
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

const textureLoader = new THREE.TextureLoader();

function applyLook(model, lookId) {
  const id = Number.isInteger(lookId) ? lookId : 0;
  const urlFor = (n) => `/assets/personajes/look-${String(n).padStart(2, '0')}.png`;
  const paint = (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false;
    model.traverse((o) => {
      if (o.name === 'parpado' || !o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      // SkeletonUtils.clone comparte el material. Sin una copia, el último look
      // pinta a los doce personajes con la misma ropa.
      const next = mats.map((m) => {
        if (!m || !m.map) return m;
        const copy = m.clone();
        copy.map = tex;
        copy.needsUpdate = true;
        return copy;
      });
      o.material = Array.isArray(o.material) ? next : next[0];
    });
  };
  textureLoader.load(urlFor(id), paint, undefined, () => {
    if (id !== 0) textureLoader.load(urlFor(0), paint);
  });
}

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Persona representada con un modelo 3D real (uno de los 12 looks del catálogo de Meshy.ai, cada
 * uno con su propia animación de caminar ya incluida). Toda la lógica de movimiento y de estados
 * (caminar a la zona de café y volver, esquivar a los demás, anillo de estatus, hover/selección,
 * conversación) se conserva igual que antes. `crowd` (opcional) le dice dónde están los demás y le
 * reparte lugares libres en la zona de café, para que nunca ocupen el mismo espacio.
 */
export function createCharacter({ agentId, rng, accent, crowd = null, lookId = null, onModelReady = () => {} }) {
  const root = new THREE.Group();
  root.userData.agentId = agentId;

  // Anillo de estatus en el piso
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x9aa0a6, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 64), ringMat);
  ring.rotation.x = -HALF_PI;
  ring.position.y = 0.012;
  ring.renderOrder = 2;
  ring.userData.agentId = agentId;
  root.add(ring);
  ring.castShadow = false;
  keepDynamic(ring);
  mergeStatic(root);

  // El modelo 3D se agrega cuando termine de cargar (asíncrono); el esqueleto animado nunca se
  // fusiona con mergeStatic (isSkinnedMesh queda siempre excluido), así que no hace falta volver
  // a llamarlo después de agregarlo.
  let mixer = null;
  const actions = {};
  let present = new Set();
  let currentClip = null;
  const warned = new Set();
  const eyelids = [];
  let blinkIn = blinkDelay(rng);
  let blinkLeft = 0;
  const resolvedLookId = Number.isInteger(lookId) ? lookId : 0;

  function playClip(name) {
    let next = name;
    if (!actions[next]) {
      if (!warned.has(next)) {
        warned.add(next);
        console.error(`Clip ${next} no está en base.glb`);
      }
      next = 'Idle';
    }
    if (!actions[next] || currentClip === next) return;
    actions[next].reset().fadeIn(0.25).play();
    if (currentClip && actions[currentClip]) actions[currentClip].fadeOut(0.25);
    currentClip = next;
  }

  function attachEyelids(model) {
    let head = null;
    model.traverse((o) => {
      if (o.isBone && o.name === 'Head') head = o;
    });
    if (!head) return;
    const mat = new THREE.MeshBasicMaterial({ color: 0x3a2a24 });
    for (const side of [-1, 1]) {
      const lid = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.025), mat);
      lid.name = 'parpado';
      // El hueso Head está en el esqueleto a escala 0.01 (centímetros). La malla
      // compensa con escala 100; el párpado, que cuelga del hueso, tiene que
      // hablar en centímetros y compensar igual, o queda de un milímetro en el cuello.
      lid.position.set(side * 3.5, 10, 22);
      lid.scale.set(100, 0.1, 100);
      lid.userData.agentId = agentId;
      head.add(lid);
      eyelids.push(lid);
    }
  }

  function updateBlink(dt) {
    if (!eyelids.length) return;
    const closed = 100;
    const open = 0.1;
    if (blinkLeft > 0) {
      blinkLeft -= dt;
      eyelids.forEach((lid) => { lid.scale.y = closed; });
      return;
    }
    eyelids.forEach((lid) => { lid.scale.y = open; });
    blinkIn -= dt;
    if (blinkIn <= 0) {
      blinkLeft = BLINK_HOLD;
      blinkIn = blinkDelay(rng);
    }
  }

  const state = {
    status: 'idle',
    mode: 'seated',
    seat: new THREE.Vector3(),
    route: [],
    path: [],
    passed: [],
    returning: false,
    timer: 0,
    spotTime: 0,
    targetYaw: 0,
    nextOutingAt: 8 + rng() * 35,
    hovered: false,
    selected: false,
    waited: 0,
  };

  loadBase().then((gltf) => {
    const model = SkeletonUtils.clone(gltf.scene);
    model.userData.agentId = agentId;
    model.traverse((o) => {
      if (o.isMesh) o.userData.agentId = agentId;
    });
    attachEyelids(model);
    applyLook(model, resolvedLookId);
    root.add(model);
    mixer = new THREE.AnimationMixer(model);
    present = new Set(gltf.animations.map((clip) => clip.name));
    gltf.animations.forEach((clip) => {
      actions[clip.name] = mixer.clipAction(clip);
    });
    playClip(clipForMode(state.mode, present));
    onModelReady(model);
  }).catch((err) => {
    console.error(`No se pudo cargar base.glb para ${agentId}:`, err.message);
  });

  function setSeat(position, route) {
    state.seat.copy(position);
    state.route = route;
    root.position.copy(position);
    root.rotation.y = 0;
  }

  function setStatus(status) {
    state.status = status || 'idle';
  }

  function startReturn() {
    state.returning = true;
    state.path = [...state.passed].reverse().map((p) => p.clone());
    state.path.push(state.seat.clone());
    state.mode = 'walking';
    state.passed = [];
  }

  /** ¿Se puede parar en (x, z) sin invadir el espacio de nadie? */
  function isFree(x, z) {
    if (!crowd) return true;
    const here = root.position;
    return crowd.others().every((o) => {
      const after = Math.hypot(o.x - x, o.z - z);
      if (after >= PERSONAL_SPACE) return true;
      // Si ya estaban encimados (p. ej. al cargar), solo se permite alejarse.
      return after > Math.hypot(o.x - here.x, o.z - here.z) + 1e-4;
    });
  }

  /** Avanza hacia (ux, uz); si alguien estorba, prueba rodearlo. Devuelve si se movió. */
  function tryStep(ux, uz, step) {
    const options = [0, ...DETOURS];
    for (const angle of options) {
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      const vx = ux * c + uz * sn;
      const vz = -ux * sn + uz * c;
      const len = angle === 0 ? step : step * 0.75;
      const nx = root.position.x + vx * len;
      const nz = root.position.z + vz * len;
      if (isFree(nx, nz)) {
        root.position.x = nx;
        root.position.z = nz;
        state.targetYaw = Math.atan2(vx, vz);
        return true;
      }
    }
    return false;
  }

  /** Paso lateral o hacia atrás (orden aleatorio) para destrabar a dos que se bloquean. */
  function sidestep(ux, uz, step) {
    const angles = [HALF_PI, -HALF_PI, Math.PI * 0.75, -Math.PI * 0.75, Math.PI].sort(() => Math.random() - 0.5);
    for (const angle of angles) {
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      const nx = root.position.x + (ux * c + uz * sn) * step;
      const nz = root.position.z + (-ux * sn + uz * c) * step;
      if (isFree(nx, nz)) {
        root.position.x = nx;
        root.position.z = nz;
        return true;
      }
    }
    return false;
  }

  function think(dt, t) {
    const out = state.mode !== 'seated';
    if (out && state.status !== 'idle' && !state.returning && state.mode !== 'toSit') {
      if (state.mode === 'toStand') state.mode = 'seated';
      else startReturn();
    }

    switch (state.mode) {
      case 'seated':
        if (state.status === 'idle' && state.route.length && t > state.nextOutingAt) {
          // Pide un lugar libre en la zona de café; si están todos ocupados, lo intenta más tarde.
          const spot = crowd ? crowd.reserveSpot() : null;
          if (crowd && !spot) {
            state.nextOutingAt = t + 10 + Math.random() * 15;
            break;
          }
          state.mode = 'toStand';
          state.timer = 0.7;
          state.returning = false;
          state.passed = [];
          state.waited = 0;
          state.path = state.route.map((p) => p.clone());
          if (spot) state.path.push(new THREE.Vector3(spot.x, 0, state.path[state.path.length - 1].z), spot);
        }
        break;
      case 'toStand':
        state.timer -= dt;
        if (state.timer <= 0) state.mode = 'walking';
        break;
      case 'walking': {
        const wp = state.path[0];
        if (!wp) break;
        const dx = wp.x - root.position.x;
        const dz = wp.z - root.position.z;
        const dist = Math.hypot(dx, dz);
        const arrived = () => {
          state.path.shift();
          if (!state.returning) state.passed.push(wp);
          if (!state.path.length) {
            if (state.returning) {
              state.mode = 'toSit';
              state.timer = 0.8;
              state.targetYaw = 0;
            } else {
              state.mode = 'atSpot';
              state.timer = 6 + Math.random() * 5;
              state.spotTime = 0;
            }
          }
        };
        if (dist < 0.04) {
          // Se acomoda en el punto exacto solo si no invade a nadie.
          if (isFree(wp.x, wp.z)) {
            root.position.x = wp.x;
            root.position.z = wp.z;
          }
          arrived();
        } else {
          const step = Math.min(dist, WALK_SPEED * dt);
          const moved = tryStep(dx / dist, dz / dist, step);
          if (moved) {
            state.waited = 0;
          } else if (state.path.length > 1 && dist < PERSONAL_SPACE + 0.15) {
            // Alguien está parado sobre un punto intermedio de la ruta: lo da por alcanzado.
            arrived();
          } else {
            // Bloqueado: espera mirando hacia donde iba.
            state.targetYaw = Math.atan2(dx, dz);
            state.waited += dt;
            if (state.waited > 1.2 && sidestep(dx / dist, dz / dist, WALK_SPEED * dt * 0.6)) {
              // Se hizo a un lado para destrabar un cara a cara.
            }
            if (state.waited > MAX_WAIT && !state.returning) {
              state.waited = 0;
              startReturn();
            }
          }
        }
        break;
      }
      case 'atSpot':
        state.spotTime += dt;
        state.timer -= dt;
        if (state.timer <= 0) startReturn();
        break;
      case 'toSit':
        state.timer -= dt;
        if (state.timer <= 0) {
          state.mode = 'seated';
          state.returning = false;
          crowd?.releaseSpot();
          state.nextOutingAt = t + 30 + Math.random() * 60;
        }
        break;
      default:
        break;
    }

    root.rotation.y += angleDiff(state.targetYaw, root.rotation.y) * Math.min(1, dt * 7);
  }

  function update(dt, t) {
    think(dt, t);

    let opacity = 0.85;
    if (state.status === 'trabajando') opacity = 0.55 + Math.sin(t * 5) * 0.3;
    if (state.status === 'error') opacity = 0.5 + Math.sin(t * 9) * 0.4;
    ringMat.opacity = opacity;
    const f = 1 - Math.exp(-dt * 11);
    const s = state.selected ? 1.25 : state.hovered ? 1.15 : 1;
    ring.scale.setScalar(ring.scale.x + (s - ring.scale.x) * f);

    if (mixer) {
      playClip(clipForMode(state.mode, present));
      mixer.update(dt);
    }
    updateBlink(dt);
  }

  return {
    root,
    ringMaterial: ringMat,
    setSeat,
    setStatus,
    update,
    setHovered: (v) => {
      state.hovered = v;
    },
    setSelected: (v) => {
      state.selected = v;
    },
    /** Lo que está haciendo físicamente (para la etiqueta). */
    activity: () => (state.mode === 'seated' ? null : 'coffee'),
    /** Ya no aplica: un modelo 3D real no gira la cabeza por separado del cuerpo. Se conserva como
     * no-op porque scene.js la sigue llamando para la animación de conversación. */
    setLookAt: () => {},
    focusPoint: (target) => target.set(root.position.x, 1.2, root.position.z),
  };
}

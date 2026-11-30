import fs from 'node:fs';
import path from 'node:path';
import { posicionesGlb, superficieHorizontal, anclaPantalla, alturaModelo } from '../frontend/src/world/mesaSuperficie.mjs';

const PREFIJO = 'Clean stylized 3D cartoon prop, soft rounded forms, matte plastic and painted metal, navy #06212C and green #198F70 with warm off-white surfaces, no wood grain, no text, no logos, no letters, single object centered, plain background, game-ready, not a room, not a diorama.';
const NEGATIVO = 'text, letters, numbers, logo, watermark, wood grain, people, character, room, floor, diorama';
const PIEZAS = [
  ['escritorio.glb', 8000, 'Office desk with an open knee hole, thin off-white top, navy frame, one monitor frame on the back edge with a flat dark empty screen, empty keyboard area, sitter on the local -Z side'],
  ['silla.glb', 4000, 'Office chair, navy shell, green seat cushion, five wheels, sitter facing local -Z'],
  ['barra.glb', 8000, 'Cafe counter, navy body, off-white top, green cups and a small coffee machine, open standing space on all four sides'],
  ['recepcion.glb', 6000, 'Reception desk, navy front, off-white top, a single green stripe, no letters'],
  ['mesa-juntas.glb', 4000, 'Round meeting table, navy pedestal, off-white top, no chairs'],
  ['planta.glb', 3000, 'Single leafy plant in a navy pot'],
  ['monitores.glb', 6000, 'Low row of three dark monitors on a navy stand, screens empty'],
  ['tablero-ideas.glb', 3000, 'Vertical pinboard, off-white, a few blank colored notes, no readable text'],
  ['tablero-pipeline.glb', 3000, 'Vertical board with three empty columns, navy frame, no readable text'],
  ['lavabo.glb', 4000, 'Wall-hung sink, off-white basin, navy tap'],
  ['maceta.glb', 2000, 'Low rectangular planter, navy, with a short green hedge'],
];
const DIR = 'frontend/assets/oficina';
const API = 'https://api.meshy.ai/openapi/v2/text-to-3d';
const ESCRITORIO_PREVIEW = '01a22e4a-13c9-7745-921d-3dbbaa2fc894';
const ESPERA_MS = 50 * 60 * 1000;

function clave() {
  if (process.env.MESHY_API_KEY) return process.env.MESHY_API_KEY;
  const linea = fs.readFileSync('backend/.env', 'utf8').split('\n').find((l) => l.startsWith('MESHY_API_KEY='));
  if (!linea) {
    console.error('falta MESHY_API_KEY');
    process.exit(1);
  }
  return linea.slice('MESHY_API_KEY='.length).trim();
}

function log(msg) {
  console.log(`${new Date().toISOString().slice(11, 19)} ${msg}`);
}

async function pedir(token, cuerpo) {
  const res = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  if (res.status === 400 && cuerpo.art_style) {
    const { art_style, ai_model, ...resto } = cuerpo;
    return pedir(token, resto);
  }
  if (!res.ok) throw new Error(`Meshy ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.result;
}

async function esperar(token, id, etiqueta) {
  const limite = Date.now() + ESPERA_MS;
  while (Date.now() < limite) {
    const res = await fetch(`${API}/${id}`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (data.status === 'SUCCEEDED') return data;
    if (data.status === 'FAILED' || data.status === 'CANCELED') {
      throw new Error(`${etiqueta} ${data.status}: ${data.task_error?.message || ''}`);
    }
    log(`${etiqueta} ${data.status || '?'} ${data.progress ?? 0}%`);
    await new Promise((r) => setTimeout(r, 15000));
  }
  throw new Error(`tiempo agotado ${etiqueta} ${id}`);
}

function medir(archivo) {
  const vertices = posicionesGlb(fs.readFileSync(archivo));
  const modelHeight = alturaModelo(vertices);
  const nombre = path.basename(archivo);
  if (nombre === 'escritorio.glb') {
    const desktopY = superficieHorizontal(vertices);
    return { file: nombre, desktopY, screen: anclaPantalla(vertices, desktopY), modelHeight };
  }
  if (nombre === 'silla.glb') {
    const base = Math.min(...vertices.map((v) => v[1]));
    const techo = base + modelHeight * 0.6;
    return { file: nombre, seatY: superficieHorizontal(vertices.filter((v) => v[1] <= techo)), modelHeight };
  }
  return { file: nombre, modelHeight };
}

function guardar(nombre, entrada) {
  const ruta = path.join(DIR, 'props.json');
  const manifiesto = fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : {};
  manifiesto[nombre] = entrada;
  fs.writeFileSync(ruta, JSON.stringify(manifiesto, null, 2));
}

async function descargar(token, tarea, archivo) {
  const url = tarea.model_urls && tarea.model_urls.glb;
  if (!url) throw new Error(`sin glb en ${archivo}`);
  const destino = path.join(DIR, archivo);
  fs.writeFileSync(destino, Buffer.from(await (await fetch(url)).arrayBuffer()));
  if (tarea.thumbnail_url) {
    const thumb = path.join(DIR, archivo.replace('.glb', '-thumb.png'));
    fs.writeFileSync(thumb, Buffer.from(await (await fetch(tarea.thumbnail_url)).arrayBuffer()));
  }
  const entrada = medir(destino);
  guardar(archivo.replace('.glb', ''), entrada);
  log(`listo ${archivo} ${fs.statSync(destino).size} bytes`);
}

async function unaPieza(token, archivo, poligonos, frase) {
  if (fs.existsSync(path.join(DIR, archivo)) && fs.statSync(path.join(DIR, archivo)).size > 1000) {
    log(`ya existe ${archivo}`);
    return;
  }
  let previewId = archivo === 'escritorio.glb' ? ESCRITORIO_PREVIEW : null;
  if (!previewId) {
    log(`pidiendo forma ${archivo}`);
    previewId = await pedir(token, {
      mode: 'preview',
      prompt: `${PREFIJO} ${frase}`,
      negative_prompt: NEGATIVO,
      art_style: 'cartoon',
      ai_model: 'latest',
      topology: 'triangle',
      target_polycount: poligonos,
      should_remesh: true,
    });
    log(`forma ${archivo} ${previewId}`);
    await esperar(token, previewId, `forma ${archivo}`);
  } else {
    log(`reusando forma ${archivo} ${previewId}`);
  }
  log(`pidiendo color ${archivo}`);
  let refineId;
  try {
    refineId = await pedir(token, {
      mode: 'refine',
      preview_task_id: previewId,
      enable_pbr: false,
      target_formats: ['glb'],
    });
  } catch (err) {
    if (!String(err.message).includes('refine quieto')) throw err;
    refineId = await pedir(token, {
      mode: 'refine',
      preview_task_id: previewId,
      enable_pbr: false,
      target_formats: ['glb'],
    });
  }
  const pintado = await esperar(token, refineId, `color ${archivo}`);
  await descargar(token, pintado, archivo);
}

async function tanda(tareas, n) {
  const cola = [...tareas];
  await Promise.all(Array.from({ length: n }, async () => {
    while (cola.length) {
      const tarea = cola.shift();
      try {
        await tarea();
      } catch (err) {
        log(`fallo ${err.message}`);
      }
    }
  }));
}

const token = clave();
const solo = process.argv[2];
const pedidas = solo ? PIEZAS.filter((p) => p[0] === solo) : PIEZAS;
fs.mkdirSync(DIR, { recursive: true });
await tanda(pedidas.map(([archivo, poligonos, frase]) => () => unaPieza(token, archivo, poligonos, frase)), 3);
log('terminado');

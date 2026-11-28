# Personajes 3D animados con Meshy.ai (reemplaza a Higgsfield) — diseño

Fecha: 2026-11-27

## Objetivo

Reemplazar el sprite plano de Higgsfield por un modelo 3D real que camina con animación de
verdad (no una imagen flotando), y revertir el arte del ambiente (piso/pared/ventana) al dibujo
procedural que existía antes de usar Higgsfield. Higgsfield deja de usarse por completo.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Herramienta | Meshy.ai (texto → modelo 3D, auto-rigging, animación de caminar incluida) |
| Catálogo vs. generación en vivo | Catálogo fijo de 12 "looks" completos, generados UNA VEZ por mí durante esta implementación. Nada se genera en producción ni gasta créditos en tiempo de ejecución |
| Qué incluye cada look | Un solo archivo `.glb` por look: malla + esqueleto + animación de caminar ya horneada (`basic_animations.walking_glb_url` de la API de rigging de Meshy) |
| Personalización por partes (cabello/ojos/boca independientes) | Descartado por riesgo técnico (geometrías de tamaños distintos no encajan bien en el mismo esqueleto sin un artista 3D ajustando a mano) |
| Cómo se edita la apariencia | El fundador navega con flechas `←` `→` entre los 12 looks completos en la pestaña "Apariencia" de "Editar perfil" |
| Asignación automática | Al arrancar el servidor, cualquier agente sin `lookId` recibe uno al azar — es solo escoger un índice, no llama a ninguna API ni gasta créditos |
| Animación de "quieto" | Se usa el mismo `.glb` de caminar, pero con el `AnimationMixer` pausado en el cuadro 0 del clip — no se genera una animación de "idle" aparte (ahorra generar el doble de assets) |
| Arte de ambiente (piso/pared/ventana) | Se revierte al dibujo procedural con Canvas/Three.js que existía antes de la tarea de Higgsfield (commit `b728929` revertido) |
| Dónde viven los `.glb` | `frontend/assets/personajes/look-00.glb` … `look-11.glb`, committeados a git (son un catálogo fijo, no contenido generado en producción) |

## Validado durante el diseño

- Probé el pipeline completo (texto → forma → textura → rig) con 4 personajes de muestra; el
  estilo "3D caricatura tipo Pixar" se ve bien y consistente.
- El paso de rig (`POST /openapi/v1/rigging`) ya incluye animación básica de caminar/correr en el
  mismo resultado (`result.basic_animations.walking_glb_url`), sin necesidad de una llamada
  aparte a la API de animaciones.
- Meshy no respeta siempre instrucciones de pose neutral (tiende a brazos cruzados o manos en la
  cintura en vez de A-pose), pero el rigging automático lo tolera razonablemente bien.
- Costo real: ~35 créditos por look completo (20 forma + 10 textura + 5 rig). Catálogo de 12
  looks ≈ 420 créditos, de un saldo de 1,130 disponibles.

## Modelo de datos

Se reemplaza el campo `apariencia`/`retrato` de `backend/lib/agentProfiles.js` por:

```json
{
  "pm": { "lookId": 3 }
}
```

`lookId` es un entero de 0 a 11 (índice en el catálogo fijo). Si no está asignado, es `null` y el
agente recibe uno aleatorio al arrancar el servidor.

## Backend

### `backend/lib/agentProfiles.js`

- Se elimina `apariencia`/`retrato`/`setRetrato`/`normalizeApariencia`.
- Se agrega `lookOf(agentId)` (getter, entero o `null`) y `setLook(agentId, lookId)` (valida que
  `lookId` sea un entero entre 0 y `TOTAL_LOOKS - 1`).
- `getProfile` agrega `lookId` al objeto devuelto.

### `backend/lib/retratos.js` y `backend/lib/higgsfieldClient.js`

Se eliminan por completo (ya no hace falta generar nada en producción).

### `POST /api/perfiles/:agentId/look` (reemplaza a `POST /api/perfiles/:agentId/retrato`)

Recibe `{ lookId }`, valida rango, llama `profiles.setLook`, devuelve el perfil actualizado. No
hay generación ni espera — es instantáneo.

### `backend/routes/departments.js`

`sanitizeDepartments` agrega `lookId` en vez de `retrato` a cada agente (mismo patrón, nuevo
nombre de campo).

### Asignación automática al arrancar (`backend/server.js`)

Reemplaza la llamada a `generarFaltantes`: por cada agente sin `lookId`, se le asigna
`Math.floor(rng() * TOTAL_LOOKS)`. Sin llamadas a red, sin esperar, no bloquea el arranque (de
hecho ya ni siquiera necesita correr en segundo plano, pero se mantiene esa forma por
consistencia y simplicidad).

### Producción (Dockerfile / entrypoint / `.env.example`)

Se elimina toda la configuración de Higgsfield (`HIGGSFIELD_*`, el paso de
`npm i -g @higgsfield/cli`, el bloque de credenciales en `docker-entrypoint.sh`). Nada que
configurar en producción para este feature — los `.glb` ya están en el repo.

## Frontend

### `frontend/src/perfilEditor.js` — pestaña "Apariencia"

Se reemplazan los campos de texto libre por: una vista previa (miniatura o render del look
actual), botones `←`/`→` que cambian un índice local (0–11) y un botón "Guardar" que llama a
`POST /api/perfilId/look`.

### Avatares 2D (`#panel-avatar`, `#perfil-avatar`)

Se muestra una miniatura PNG pre-generada por look (`frontend/assets/personajes/look-XX-thumb.png`,
ya la tengo de la generación) en vez de la imagen de Higgsfield.

### Oficina 3D — reescritura de `frontend/src/world/character.js`

- Se elimina `THREE.Sprite`/`SpriteMaterial`/`fallbackAvatarTexture`.
- Se agrega: `GLTFLoader` carga `frontend/assets/personajes/look-<lookId>.glb` (el mismo archivo
  para todos los agentes que compartan `lookId`, cacheado por índice para no recargarlo por
  agente), `THREE.AnimationMixer` sobre el modelo clonado (via `SkeletonUtils.clone` para poder
  tener el mismo modelo en varias posiciones con distinta pose/tiempo de animación).
- Se mantiene igual: la máquina de estados de caminar (`think`, `isFree`, `tryStep`, `sidestep`),
  el anillo de estatus, `setSeat`, `setStatus`, `setHovered`, `setSelected`, `activity`,
  `setLookAt`/`focusPoint` (ahora contra el modelo 3D en vez del sprite).
- `update(dt, t)`: si `state.mode === 'walking'`, `mixer.update(dt)` normal (reproduce el ciclo de
  caminar); si no, el mixer se pausa (no avanza tiempo) dejando el modelo congelado en el último
  cuadro alcanzado — se ve como un alto natural a medio paso, no una pose de "idle" perfecta, pero
  evita generar/cargar una animación aparte.

### `frontend/src/world/textures.js`, `room.js`, `decor.js`

Se revierten a la versión procedural anterior a la tarea de Higgsfield (antes del commit
`b728929`): el piso/pared se dibujan con patrones de Canvas, la vista de la ventana vuelve a ser
el skyline procedural con parallax.

## Fuera de alcance

- Edición de partes individuales del personaje (cabello/ojos/boca por separado).
- Generar looks adicionales más allá de los 12 (se puede hacer después, manualmente, con el mismo
  proceso, pero no es parte de este plan).
- Animaciones adicionales (correr, sentarse, saludar) — se usa únicamente caminar + el cuadro
  congelado como "quieto".

## Pruebas

- `backend/test/agentProfiles.test.js`: `lookOf`/`setLook` con rango válido/inválido.
- `backend/test/perfilesRoute.test.js`: nueva ruta `POST /:agentId/look`.
- `backend/test/departmentsRoute.test.js`: `lookId` en vez de `retrato`.
- Asignación automática al arrancar: todo agente sin `lookId` recibe uno válido (0–11), nunca
  sobreescribe uno ya asignado.
- Frontend: sin suite automatizada en este proyecto (ya establecido); verificación manual.

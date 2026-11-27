# Personajes con arte real de Higgsfield — diseño

Fecha: 2026-11-27

## Objetivo

Reemplazar el cuerpo de cápsulas/esferas de cada personaje por un retrato de cuerpo completo
generado por Higgsfield (estilo "render 3D" ya aprobado), personalizable (género, cabello, rostro,
ropa) desde un selector en vivo en "Editar perfil". Cada agente nuevo recibe automáticamente un
look aleatorio generado la primera vez que aparece.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Representación visual | `THREE.Sprite` (plano que siempre mira a la cámara) con la imagen generada como textura, en vez del rig de cápsulas actual |
| Encuadre de la imagen | Cuerpo completo, de pie, fondo removido (`--remove_bg true`) para que se vea como un recorte limpio |
| Qué se conserva del sistema actual | Caminar a la zona de café y volver, evitar chocar con compañeros, el anillo de estatus en el piso (color + pulso de opacidad), selección/hover, etiqueta de nombre |
| Qué se pierde | Las poses finas por estatus (escribiendo, saludando, agachar la cabeza en error) — el anillo de estatus sigue comunicando lo mismo con color |
| Rasgos personalizables | Género, cabello (estilo+color, texto libre), rostro (texto libre), ropa (texto libre) |
| Quién los edita | El fundador, pestaña nueva "Apariencia" en "Editar perfil" (ya existe el modal, se añade una pestaña) |
| Placeholder sin retrato | No aplica como estado final: todo agente recibe un look aleatorio automáticamente la primera vez (ver abajo). Mientras esa generación automática no haya corrido (p. ej. Higgsfield no configurado), se usa el círculo-con-inicial de siempre |
| Generación automática al inicio | Al arrancar el servidor, por cada agente sin `retrato` se le asigna un conjunto aleatorio de rasgos y se genera su imagen, una por una (no en paralelo), sin bloquear el arranque del servidor |
| Dónde se genera | Backend (Node), invocando la CLI de Higgsfield vía `child_process` |
| Dónde se guarda la imagen | `frontend/assets/retratos/<agentId>.png` |
| Autenticación en producción | `HIGGSFIELD_CREDENTIALS_PATH` (archivo, sin login interactivo) + `HIGGSFIELD_WORKSPACE_ID`, materializados por `docker-entrypoint.sh` desde una variable de entorno en base64 |
| Créditos | ~27 disponibles; la generación automática al inicio gasta ~1 por agente (10 agentes ≈ 10 créditos), cada regeneración manual gasta 1 más |

## Modelo de datos

Nuevo campo por agente en `backend/state/perfiles.json` (mismo archivo que ya guarda
`herramientas`, `instalados`, etc.):

```json
{
  "buscador-prospectos": {
    "apariencia": { "genero": "mujer", "cabello": "corto, castaño", "rostro": "piel morena, lentes", "ropa": "blazer verde, blusa blanca" },
    "retrato": { "ruta": "/assets/retratos/buscador-prospectos.png", "actualizadoEn": "2026-11-27T20:30:00.000Z" }
  }
}
```

`apariencia` es editable desde la pestaña nueva; `retrato` lo escribe el backend después de
generar (nunca se edita a mano).

## Backend

### `backend/lib/higgsfieldClient.js` (nuevo)

Cliente directo a la CLI de Higgsfield vía `child_process.execFile` (sin shell, para que el texto
libre de `apariencia` nunca pueda inyectar comandos), mismo espíritu que `hostingerClient.js`:
función pura inyectable para pruebas, nunca lanza silenciosamente.

- `estado()` → corre `higgsfield account status --json` (no gasta créditos); `{ ok, motivo? }`.
- `generarRetrato({ apariencia })` → arma el prompt (plantilla fija de estilo + los 4 campos),
  corre `higgsfield generate create nano_banana_flash --prompt "<prompt>" --aspect_ratio 1:1
  --resolution 2k --remove_bg true --wait --json`, extrae `result_url` del job `completed`.

Plantilla de prompt:
```
Cute stylized 3D rendered character, full body, standing pose, Pixar-like toon-shaded 3D render,
soft studio lighting, facing camera, clean cutout, game-character style, suitable for a virtual
3D office app. Género: {genero}. Cabello: {cabello}. Rostro: {rostro}. Ropa: {ropa}.
```

### Extensión de `backend/lib/agentProfiles.js`

- `apparienceOf(agentId)` / `retratoOf(agentId)`: getters, mismo patrón que `herramientasOf`.
- `normalizeApariencia(apariencia)`: valida objeto con las 4 llaves, recorta a 200 caracteres cada
  una.
- `getProfile` agrega `apariencia` y `retrato` al objeto devuelto.
- `updateProfile` acepta `apariencia` (igual patrón que `herramientas`).
- `setRetrato(agentId, { ruta, actualizadoEn })`: escritura directa (no pasa por `updateProfile`,
  la llama el backend después de generar — igual que `setMemory` es independiente de
  `updateProfile`).

### `POST /api/perfiles/:agentId/retrato` (nuevo, en `backend/routes/perfiles.js`)

1. Si el body trae `apariencia`, la guarda primero.
2. Llama a `higgsfieldClient.generarRetrato({ apariencia: perfil actual })`.
3. Descarga la imagen con `fetch` y la guarda en `frontend/assets/retratos/<agentId>.png`.
4. Guarda `retrato: { ruta, actualizadoEn }`.
5. Devuelve el perfil actualizado.

Si Higgsfield no está configurado, responde error claro (el fundador puede seguir editando los
campos de apariencia sin poder generar hasta que esté listo).

### Generación automática al arrancar (nuevo, en `backend/server.js`)

Después de levantar el servidor (no bloquea el arranque — corre en segundo plano):
por cada agente en `departments` sin `retrato` guardado, se le asigna un conjunto aleatorio de
`apariencia` (listas fijas y cortas de géneros/cabellos/rostros/ropa) y se llama la misma función
de generación, **una por una** (nunca en paralelo, para no saturar la cuenta de Higgsfield). Si
Higgsfield no está configurado, se omite por completo (no truena el arranque). Si una generación
individual falla, se registra el error y se sigue con el siguiente agente.

### `backend/routes/departments.js`

`sanitizeDepartments(departments, { retratoDe } = {})` agrega `retrato: retratoDe(agent.id)` (o
`null`) a cada agente — así tanto el panel de chat como la escena 3D reciben la ruta del retrato
desde la MISMA fuente (`/api/departments`), sin una llamada aparte.

### Producción (EasyPanel)

- `Dockerfile`: `RUN npm i -g @higgsfield/cli`.
- `docker-entrypoint.sh`: si existe `HIGGSFIELD_CREDENTIALS_B64`, la decodifica a un archivo y fija
  `HIGGSFIELD_CREDENTIALS_PATH`; `HIGGSFIELD_WORKSPACE_ID` se pasa directo.
- Documentado en `.env.example`; sin esto configurado, el servidor sigue funcionando normal (la
  generación automática simplemente se omite, como cualquier integración opcional de este
  proyecto).

## Frontend

### `frontend/src/perfilEditor.js` — pestaña nueva "Apariencia"

Género (select), cabello/rostro/ropa (texto libre), botón "Generar retrato" →
`POST /api/perfiles/:agentId/retrato`. Al terminar, refresca el avatar de ese perfil.

### Avatares (`#panel-avatar`, `#perfil-avatar`)

Si el perfil tiene `retrato.ruta`, se muestra esa imagen; si no, sigue el círculo-con-inicial de
hoy (debería ser raro, ya que todo agente se autogenera al inicio).

### Oficina 3D — reescritura de `frontend/src/world/character.js`

- Se elimina la construcción procedural del cuerpo (torso, cabeza, brazos, piernas, cabello,
  `buildHair`, `pose()`, `apply()`, el sistema de articulaciones).
- Se mantiene: `root` (grupo que se mueve/camina), el anillo de estatus en el piso, la máquina de
  estados de caminar a la zona de café (`think`, `isFree`, `tryStep`, `sidestep`, todo el manejo de
  `crowd`), `setSeat`, `setStatus`, `setHovered`, `update(dt, t)`.
- Se agrega: un `THREE.Sprite` con `SpriteMaterial({ map: texture })` cargado desde
  `retratoRuta` (o un sprite de respaldo con el círculo-con-inicial dibujado en canvas, mismo
  criterio de `drawCover`/canvas ya usado en otras texturas, si `retratoRuta` es null).
- Se elimina `setLookAt`/mirar a un compañero (un sprite no puede "voltear" de forma creíble; ya no
  aplica porque el sprite siempre mira a cámara automáticamente).
- `scene.js`: el `createCharacter({...})` gana `retratoRuta: agent.retrato` (ya disponible vía
  `/api/departments`, ver arriba).

## Fuera de alcance

- Video o animación real del personaje (sigue siendo una imagen fija; el anillo de estatus sigue
  cargando la señal de "qué está haciendo").
- Catálogo de presets visuales con miniaturas (los campos quedan como texto libre por ahora).
- Arte del resto del ambiente más allá de lo ya hecho (piso/pared/ventana).

## Pruebas

- `backend/test/higgsfieldClient.test.js`: `estado()` con CLI ausente/no autenticada/ok;
  `generarRetrato` parsea `result_url`; maneja un job que no completa.
- `backend/test/agentProfiles.test.js`: `apariencia`/`retrato` en `getProfile`; `updateProfile`
  normaliza/valida `apariencia`; `setRetrato` escribe directo.
- Nuevo test para la generación automática al inicio: con varios agentes sin retrato, genera uno
  por uno (nunca en paralelo), se salta los que ya tienen, no truena si Higgsfield no está
  configurado, sigue con el resto si uno falla.
- `backend/test/departmentsRoute.test.js`: se actualiza la aserción de forma exacta para incluir
  `retrato`.
- Frontend: sin suite automatizada en este proyecto (ya establecido); verificación manual.

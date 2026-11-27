# Personalización de personajes con Higgsfield — diseño

Fecha: 2026-11-27

## Objetivo

Cada agente de la oficina virtual gana un retrato generado por IA (estilo "render 3D", el
aprobado en la muestra con Nano Banana 2) que refleja género, cabello, rostro y ropa elegidos por
el fundador desde un selector en vivo en el panel "Editar perfil" — sin tocar el cuerpo
animado-por-estatus que ya existe.

**Fuera de alcance de este plan:** el arte del ambiente/salón (paredes, piso, letreros). Es un
problema distinto (no necesita selector en vivo) y se diseña aparte después.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Estilo de arte | "Render 3D" estilo Pixar (Nano Banana 2 / `nano_banana_flash`), igual a la muestra aprobada |
| Encuadre | Retrato de busto (hombros hacia arriba), no cuerpo completo — se usa como tarjeta flotante pequeña junto al escritorio |
| Fondo | `--remove_bg true` (recorte sin fondo) para que la tarjeta se vea limpia en la escena 3D |
| Cuerpo del personaje en 3D | Sin cambios — sigue siendo la cápsula-rig actual con sus animaciones por estatus |
| Dónde se genera | En el backend (Node), invocando la CLI de Higgsfield vía `child_process` — no en el navegador |
| Dónde se guarda la imagen | Descargada y guardada localmente en `frontend/assets/retratos/<agentId>.png` (no se depende del CDN de Higgsfield a largo plazo) |
| Rasgos personalizables | Género, estilo+color de cabello, rostro (texto libre), ropa (texto libre) |
| Quién los edita | El fundador, desde una pestaña nueva "Apariencia" en el panel "Editar perfil" ya existente |
| Autenticación en producción | Variable de entorno `HIGGSFIELD_CREDENTIALS_PATH` apuntando a un archivo con el token (sin login interactivo); `HIGGSFIELD_WORKSPACE_ID` fija el workspace |
| Créditos | Workspace tiene créditos limitados (quedan ~30 tras las 2 muestras) — cada clic en "Generar retrato" gasta uno; no hay regeneración automática en cada ciclo ni nada recurrente |

## Modelo de datos

Nuevo campo por agente en `backend/state/perfiles.json` (mismo archivo que ya guarda
`herramientas`, `instalados`, etc.):

```json
{
  "buscador-prospectos": {
    "apariencia": {
      "genero": "mujer",
      "cabello": "corto, castaño",
      "rostro": "piel morena, lentes",
      "ropa": "blazer verde, blusa blanca"
    },
    "retrato": {
      "ruta": "/assets/retratos/buscador-prospectos.png",
      "actualizadoEn": "2026-11-27T20:30:00.000Z"
    }
  }
}
```

`apariencia` es editable desde la pestaña nueva; `retrato` lo escribe el backend después de
generar (nunca se edita a mano). Si un agente no tiene `retrato` todavía, el avatar sigue
mostrando el círculo-con-inicial de hoy (sin romper nada para los agentes que aún no se
personalicen).

## Backend

### `backend/lib/higgsfieldClient.js` (nuevo)

Cliente directo a la CLI de Higgsfield (sin SDK oficial — la CLI es la única interfaz
documentada), mismo espíritu que `hostingerClient.js`/`googlePlaces.js`: función pura inyectable
para pruebas, nunca lanza silenciosamente, mensajes de error con el prefijo del servicio.

- `estado()` → corre `higgsfield account status --json` (comando barato, no gasta créditos) y
  devuelve `{ ok: true }` o `{ ok: false, motivo }` si la CLI no está instalada, no autenticada, o
  sin workspace.
- `generarRetrato({ apariencia })` → arma el prompt (plantilla fija de estilo + los 4 campos de
  `apariencia`), corre
  `higgsfield generate create nano_banana_flash --prompt "<prompt>" --aspect_ratio 1:1 --resolution 2k --remove_bg true --wait --json`,
  parsea el arreglo JSON de salida, extrae `result_url` del job con `status: "completed"`.
  Si el job no completa o la CLI falla, lanza un error claro (p. ej. "Higgsfield: la generación
  falló (`<motivo>`)").

### Plantilla de prompt

```
Cute stylized 3D rendered character portrait, bust shot, Pixar-like toon-shaded 3D render,
soft studio lighting, facing camera, shoulders up, game-character style, suitable for a
virtual 3D office app. Género: {genero}. Cabello: {cabello}. Rostro: {rostro}. Ropa: {ropa}.
```

### Ruta nueva: `POST /api/perfiles/:agentId/retrato`

1. Lee `apariencia` actual del perfil (si el body manda una `apariencia` nueva, la guarda primero
   igual que hace hoy `updateProfile`).
2. Llama a `higgsfieldClient.generarRetrato({ apariencia })`.
3. Descarga la imagen del `result_url` con `fetch` y la guarda en
   `frontend/assets/retratos/<agentId>.png` (sobrescribe si ya existía).
4. Actualiza `retrato: { ruta, actualizadoEn }` en `perfiles.json`.
5. Devuelve el perfil actualizado (mismo shape que ya devuelve `getProfile`, con `apariencia` y
   `retrato` agregados).

Si `higgsfieldClient.estado()` no está `ok` (CLI no configurada), responde error claro — el
fundador puede seguir editando los campos de apariencia sin poder generar hasta que la CLI esté
lista.

### Producción (EasyPanel)

- `docker-entrypoint.sh` gana un paso nuevo: si existe la variable de entorno
  `HIGGSFIELD_CREDENTIALS_B64` (el contenido de `~/.config/higgsfield/credentials.json` en base64),
  la decodifica y escribe a un archivo dentro del contenedor; `HIGGSFIELD_CREDENTIALS_PATH` apunta
  ahí. `HIGGSFIELD_WORKSPACE_ID` se fija directo como variable de entorno normal.
- El Dockerfile necesita instalar la CLI (`npm i -g @higgsfield/cli`) en la imagen.
- Esto es configuración/infraestructura, no código de la app — se documenta en `.env.example` y en
  las notas de deploy, pero no bloquea el resto del plan (sin esto configurado en producción, la
  ruta de generar retrato simplemente responde "Higgsfield no está configurado", igual que otros
  servicios opcionales de este proyecto).

## Frontend

### `frontend/src/perfilEditor.js` — pestaña nueva "Apariencia"

Junto a las pestañas existentes (Rol y contexto, Skills y plugins, Herramientas, Memoria):
- Género: select (mujer / hombre / no binario).
- Cabello: un campo de texto corto (p. ej. "corto, castaño") — se mantiene libre para no limitar
  combinaciones.
- Rostro: campo de texto libre.
- Ropa: campo de texto libre.
- Botón "Generar retrato" → `POST /api/perfiles/:agentId/retrato`; mientras corre muestra un
  estado de carga (puede tardar 10-30 s); al terminar, refresca el avatar con la imagen nueva.

### Avatares (`#panel-avatar`, `#perfil-avatar` en `frontend/src/ui.js`/`perfilEditor.js`)

Si el perfil tiene `retrato.ruta`, se muestra esa imagen (`<img>`) en vez del círculo-con-inicial
actual. Sin retrato, sigue igual que hoy — cambio puramente aditivo.

### Oficina 3D (`frontend/src/world/character.js`, `frontend/src/scene.js`)

Nueva pieza opcional por personaje: una tarjeta/billboard (plano con `THREE.TextureLoader`
cargando `/assets/retratos/<agentId>.png`, orientado siempre hacia la cámara) flotando junto al
escritorio. Si el agente no tiene retrato todavía, no se crea nada — el personaje se ve
exactamente igual que hoy. Esto es la primera vez que la escena usa `THREE.TextureLoader`/imágenes
reales sobre geometría (hoy todo es `CanvasTexture` procedural); se aísla en una función nueva
para no tocar el resto de `character.js`.

## Fuera de alcance

- Arte del ambiente/salón (paredes, piso, letreros, mobiliario) — fase aparte.
- Reemplazar el cuerpo/rig por el retrato (se pierde el sistema de animación por estatus).
- Regeneración automática o programada — siempre es una acción manual del fundador.
- Un catálogo de presets visuales (p. ej. selector de "estilos de cabello" con miniaturas) — por
  ahora los campos son texto libre; se puede refinar después si hace falta.

## Pruebas

- `backend/test/higgsfieldClient.test.js`: `estado()` con CLI ausente/no autenticada/ok (mock de
  `child_process`); `generarRetrato` parsea `result_url` de una respuesta `--json` real
  (fixture tomada de la forma confirmada en este diseño); maneja un job que no completa.
- `backend/test/perfiles.test.js` (o el que corresponda): la ruta nueva guarda `apariencia`, llama
  al cliente, descarga y guarda la imagen, actualiza `retrato`; responde error claro si Higgsfield
  no está configurado.
- Frontend: sin suite automatizada en este proyecto (ya establecido); verificación manual descrita
  en el plan de implementación.

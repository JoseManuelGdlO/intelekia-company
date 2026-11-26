# Buscador de Prospectos — datos reales + correo — diseño

Fecha: 2026-11-26

## Objetivo

Hoy el Buscador de Prospectos (`buscador-prospectos`, departamento Comercial) inventa negocios
ficticios en cada ciclo (campos `negocio`, `giro`, `razon`), sin buscar nada real ni incluir
teléfono. Se necesita que cada ciclo encuentre negocios **reales** en Durango, México, con su
**teléfono real** y una **necesidad** redactada a partir de señales reales de ese negocio, y que
mande esa lista por correo a `delsyfelixortiz@gmail.com`.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Fuente de datos | Google Places API (Nueva): Text Search + Place Details |
| Quién decide qué es real | Código (no la IA): el teléfono, sitio web, calificación y reseñas vienen directo de Google |
| Rol de la IA | Elegir los mejores 3-5 candidatos y redactar "necesidad" basada solo en las señales reales que se le entregan; no puede inventar ni alterar el teléfono |
| Zona de búsqueda | Solo Durango, México |
| Giros | Lista fija en código basada en los sectores de `CONTEXTO-INTELEKIA.md`; 2 giros al azar por ciclo |
| Dedupe | Por `placeId` de Google (nunca se vuelve a sugerir el mismo negocio) |
| Negocios sin teléfono público | Se descartan, no se guardan ni se envían |
| Límite de costo | Máximo 2 Text Search y 8 Place Details por ciclo |
| Correo | Un correo por ciclo (no uno por prospecto), a `delsyfelixortiz@gmail.com`, solo si hay ≥1 prospecto nuevo |
| Envío de correo | Por código (patrón `lib/atrasados.js`), no vía function-calling de la IA |
| Herramienta "Correo" | Se activa en `state/perfiles.json` para `buscador-prospectos` (ya está permitido `delsyfelixortiz@gmail.com` en `state/correo.json`) |
| `chat()` (preguntas libres) | Sin cambios: sigue siendo conversación libre con la IA, sin búsqueda real |

## Arquitectura

### Nuevo módulo `backend/lib/googlePlaces.js`

Cliente directo a la API REST de Google (sin IA), mismo patrón que `hostingerClient.js`:

- `createGooglePlaces({ apiKey, fetchImpl = fetch })`
- `buscarNegocios({ query })` → `POST https://places.googleapis.com/v1/places:searchText` con
  header `X-Goog-FieldMask: places.id,places.displayName,places.formattedAddress`. Devuelve
  `[{ placeId, nombre, direccion }]` (lista vacía si Google no regresa resultados).
- `detalleNegocio({ placeId })` → `GET https://places.googleapis.com/v1/places/{placeId}` con
  `X-Goog-FieldMask: internationalPhoneNumber,websiteUri,rating,userRatingCount,reviews`. Devuelve
  `{ placeId, telefono, sitioWeb, calificacion, totalResenas, resenas: [texto, ...] }` (hasta 3
  reseñas, solo el campo `text`). `telefono` es `null` si Google no lo tiene.
- Si falta `apiKey`, `isConfigured()` devuelve `false` y las llamadas lanzan un error claro (igual
  que `database.js`/`hostingerClient.js` cuando falta configuración).
- Errores HTTP de Google (4xx/5xx) se propagan como excepción con el mensaje de Google.

### Giros buscados

Lista fija en `buscadorProspectos.js` (o un archivo de datos aparte si crece), basada en los
sectores de `CONTEXTO-INTELEKIA.md`: consultorios médicos, consultorios dentales, gimnasios,
restaurantes, salones de belleza, inmobiliarias, despachos legales, talleres mecánicos,
veterinarias, tiendas de ropa, organizadores de eventos. Cada ciclo: `elegirGiros(n=2)` toma 2 al
azar y arma las queries `"${giro} en Durango, México"`.

### `runCycle` reescrito en `backend/agents/buscadorProspectos.js`

1. Leer `prospectos.json` existente → set de `placeId` ya conocidos.
2. Por cada uno de los 2 giros elegidos: `googlePlaces.buscarNegocios({ query })`.
3. Unir resultados, quitar los que ya están en el set de `placeId` conocidos.
4. Tomar hasta 8 candidatos nuevos → `googlePlaces.detalleNegocio({ placeId })` para cada uno.
5. Descartar los que no tengan `telefono`.
6. Si no queda ningún candidato → terminar con `addedProspectos: []` (ciclo normal, 0 encontrados).
7. Armar un prompt para la IA con los candidatos restantes (nombre, giro buscado, sitioWeb
   presente o no, calificación, total de reseñas, hasta 3 fragmentos de reseña) y pedirle que
   elija los mejores 3-5 para Intelekia y redacte `necesidad` para cada uno, usando ÚNICAMENTE las
   señales entregadas (instrucción explícita: no inventar nada que no esté en los datos). La IA
   responde JSON con `placeId`, `negocio`, `giro`, `necesidad` (el `placeId` sirve para volver a
   cruzar con los datos reales).
8. Por cada elegido: tomar `telefono`/`sitioWeb` de los datos reales de Google (paso 4-5), **no**
   de lo que haya escrito la IA, y armar el prospecto final:
   ```json
   {
     "id": "prospecto-...", "negocio": "...", "giro": "...",
     "necesidad": "...", "telefono": "+52 618 ...", "sitioWeb": "https://... | null",
     "placeId": "ChIJ...", "estatus": "nuevo", "creadoEn": "..."
   }
   ```
9. Guardar con `prospectosStore.writeProspectos` (igual que hoy).
10. Si hay ≥1 prospecto nuevo, `profiles.hasTool('buscador-prospectos', 'correo')` y
    `mailer.isConfigured()`: mandar UN correo a `delsyfelixortiz@gmail.com` con asunto tipo
    `Prospectos nuevos — <fecha>` y cuerpo con una línea por prospecto
    (`- <negocio>: <telefono> — <necesidad>`). Si el correo no se pudo enviar (herramienta
    desactivada, mailer no configurado, error de envío) el ciclo igual termina con éxito — el
    correo es un efecto secundario, no bloquea el guardado de los prospectos.
11. `describeSuccess` sigue reportando "Encontró N prospecto(s) nuevo(s)"; si se mandó correo se
    puede añadir "y avisó por correo" (opcional, cosmético).

Las entradas viejas de `prospectos.json` (con `razon`, sin `telefono`/`placeId`) se quedan tal
cual; no hay migración.

### Esquema nuevo de `prospectos.json`

Ver paso 8 arriba. Campos nuevos: `necesidad` (reemplaza `razon` para entradas nuevas),
`telefono`, `sitioWeb`, `placeId`.

### Rol del agente (`departamentos/comercial/agentes/buscador-prospectos.md`)

Se reescribe la sección "Cómo piensas" / "Formato de salida" para explicar el nuevo flujo: el
agente ya no inventa negocios, recibe una lista de candidatos reales (con sus señales) y debe
elegir los mejores y redactar `necesidad` solo con base en esas señales, respondiendo JSON con
`placeId`, `negocio`, `giro`, `necesidad`.

### Configuración

- `backend/config.js`: `googlePlaces: { apiKey: env.GOOGLE_PLACES_API_KEY || '' }`.
- `backend/.env.example`: documentar `GOOGLE_PLACES_API_KEY`.
- `backend/departments.js`: agregar `googlePlaces: null` y `mailer: null` a los `deps` de
  `buscador-prospectos` (mismo patrón que `hostinger`/`github` en otros agentes).
- `backend/server.js`: wiring `if ('googlePlaces' in agent.deps) agent.deps.googlePlaces =
  createGooglePlacesClient;` y `if ('mailer' in agent.deps) agent.deps.mailer = mailer;` dentro
  del loop que ya existe para `hostinger`/`github`/`meta`.
- `backend/state/perfiles.json`: activar `"buscador-prospectos": { "herramientas": { "correo":
  true } }` (cambio de configuración, no de código).

### Manejo de errores / casos límite

- Sin `GOOGLE_PLACES_API_KEY` configurada: el ciclo falla con un error claro (igual que otros
  agentes cuando falta configuración), se registra en la bitácora de actividad como siempre.
- Google Places sin resultados para un giro: se continúa con el otro giro; si ambos no dan nada,
  el ciclo termina con 0 prospectos nuevos (no es un error).
- Negocio sin teléfono: se descarta silenciosamente (no cuenta como candidato).
- Falla el envío del correo (SMTP caído, destinatario fuera de lista blanca, etc.): se registra el
  error pero el ciclo se considera exitoso igualmente (los prospectos ya se guardaron).

## Pruebas

- `backend/test/googlePlaces.test.js`: mock de `fetch`, casos feliz/sin resultados/sin
  teléfono/error HTTP.
- `backend/test/buscadorProspectos.test.js`: se reescribe para mockear `googlePlaces` y `mailer`
  como deps; casos: dedupe por `placeId`, descarte de negocios sin teléfono, tope de 8 Place
  Details, el teléfono final viene de los datos de Google y no de la respuesta de la IA, correo se
  manda solo si hay prospectos nuevos y la herramienta está activa, ciclo no falla si el correo
  falla.

## Fuera de alcance

- Búsqueda en otras ciudades (solo Durango por ahora).
- Cambios al flujo de `chat()` (preguntas libres siguen sin búsqueda real).
- Migrar las entradas viejas de `prospectos.json` al nuevo esquema.

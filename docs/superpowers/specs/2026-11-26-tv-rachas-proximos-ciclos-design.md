# TV: rachas y próximos ciclos — diseño

Fecha: 2026-11-26

## Objetivo

La pantalla de TV se siente "muerta" porque sus contadores son solo de **hoy** (con un equipo
chico, casi siempre están en cero). Se agrega un 4to panel a la rotación: cuenta regresiva al
próximo ciclo de cada agente, y tres rachas que no se resetean a medianoche.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Cuenta regresiva | Para TODOS los agentes con ciclo automático (incluidos los de 5-10 min) |
| Racha "ciclos exitosos por agente" | Incluye también a los agentes silenciosos (Revisor de PRs, Respuestas en Redes), aunque el número les sea menos representativo |
| Dónde en la pantalla | Nuevo panel en la rotación existente (4to, junto a Tablero/Actividad/Gasto) |
| Privacidad | Nada nuevo que sanitizar: solo etiquetas de agente + números + fechas, mismo nivel que lo que ya se expone hoy |

## Arquitectura

### 1. Cuenta regresiva — ya existe, solo falta exponerla

`backend/scheduler.js`'s `proximos()` (sin cambios) ya devuelve, por agente:
`{ cadaHoras, ultimaVez, proxima, enCurso, enCola }`. Se pasa `scheduler` como nuevo dep de
`createTvEstado` y se agrega al estado público:

```js
proximosCiclos: [{ agente: 'Buscador de Prospectos', cadaHoras: 6, proxima: '2026-...Z', enCurso: false }, ...]
```

Solo agentes con `cadaHoras` no nulo (los que tienen ciclo automático). `agente` es la etiqueta
(label), nunca el id interno ni nada más.

### 2. Racha "días sin ningún error" — de la bitácora que ya existe

Dentro de `tvEstado.js`: se busca, en `actividad.recientes({ limite: Infinity })` (ya viene
ordenado del más reciente al más antiguo), el primer evento con `tipo === 'error'`. Si existe, la
racha es la diferencia en días (zona Monterrey) entre ese día y hoy. Si nunca ha habido un error
registrado, la racha es `null` (el panel lo muestra como "sin registro" en vez de un número — no
hay forma honesta de saber desde cuándo, y es un caso que se resuelve solo con el tiempo).

### 3. Racha "ciclos exitosos por agente" — de la bitácora de cada agente

Por cada agente conocido (de `departamentos`): `actividad.list(agentId, { limite: Infinity })`
(viene del más viejo al más nuevo) se recorre **de atrás hacia adelante**, contando cuántos
eventos `fin` aparecen antes de toparse con un `error` (o hasta el inicio del arreglo). Es una
función pura, fácil de probar con arreglos de `{ tipo }` sueltos, sin necesitar un store real.

```js
rachaCiclos: [{ agente: 'Seguimiento de Proyectos', ciclosSeguidos: 12 }, ...]
```

### 4. Racha "días sin tickets atrasados" — necesita un estado nuevo, chiquito

Hoy este dato no se guarda limpio en ningún lado (solo texto suelto en la bitácora). Nuevo módulo
`backend/lib/rachaAtrasados.js`:

```js
function createRachaAtrasados({ filePath, timeZone = 'America/Monterrey' }) {
  function diaLocal(fecha) { /* 'YYYY-MM-DD' en timeZone, mismo criterio que tvEstado.js */ }
  function leer() { /* { ultimoDiaConAtrasados: 'YYYY-MM-DD' | null } */ }
  function registrar(fecha, huboAtrasados) {
    if (!huboAtrasados) return; // no se toca la racha si el día salió limpio
    /* guarda { ultimoDiaConAtrasados: diaLocal(fecha) } en filePath */
  }
  return { leer, registrar, diaLocal };
}
```

Persistido en `backend/state/racha-atrasados.json`. Se actualiza **una vez al día**, dentro del
flujo que ya corre: `backend/lib/atrasados.js`'s `ejecutar()` recibe un nuevo dep opcional
`registrarRachaAtrasados` y llama `registrarRachaAtrasados?.(fecha, datos.total > 0)` justo después
de calcular `datos` (sin bloquear el flujo si falla: igual que el resto de `atrasados.js`, nunca
debe tumbar el ciclo de Seguimiento de Proyectos).

`tvEstado.js` calcula la racha en días igual que la del punto 2, a partir de
`rachaAtrasados.leer().ultimoDiaConAtrasados` (dep nuevo `leerRachaAtrasados`). Si nunca se ha
registrado un día con atrasados, racha = `null` (mismo criterio que el punto 2).

### 5. Wiring (`backend/server.js`)

- `const rachaAtrasados = createRachaAtrasados({ filePath: path.join(__dirname, 'state', 'racha-atrasados.json') });`
- Pasar `registrarRachaAtrasados: rachaAtrasados.registrar` a `createAtrasadosFlow({...})` (ya existente).
- Pasar `scheduler` y `leerRachaAtrasados: rachaAtrasados.leer` a `createTvEstado({...})` (ya existente).

### 6. Pantalla (`frontend/tv.html` + `frontend/src/tv.js`)

- Nuevo `.tv-vista[data-vista="rachas"]` en `tv.html`, junto a los otros 3.
- `VISTAS` gana `{ id: 'rachas', titulo: '🔥 Rachas y próximos ciclos' }`.
- Nueva `pintarRachas(rachas, proximosCiclos)`: 2 tarjetas grandes (días sin atrasados, días sin
  error — "—" si es `null`), y una lista con, por agente: próximo ciclo ("en 2h 14min" / "en curso"
  / "esperando apertura" si la oficina está cerrada) + racha de ciclos seguidos.
- El countdown se recalcula en el cliente a partir del ISO `proxima` cada vez que llega un poll
  (cada 10 s, ya existente) — no hace falta un timer aparte de alta frecuencia.

## Fuera de alcance

- Sonidos, animaciones 3D nuevas en los avatares (idea descartada en esta ronda).
- Cambiar la frecuencia de rotación de paneles (sigue en 25 s).
- Pruebas automatizadas de `frontend/src/tv.js` (este proyecto no tiene suite de pruebas de
  frontend; se verifica manualmente, como el resto de cambios de la TV).

## Pruebas

- `backend/test/rachaAtrasados.test.js`: registrar no toca el archivo si no hubo atrasados; sí lo
  actualiza si hubo; `leer()` con archivo inexistente/corrupto devuelve `{ultimoDiaConAtrasados: null}`.
- `backend/test/atrasados.test.js`: se agrega el caso de que `ejecutar()` llama
  `registrarRachaAtrasados` con el total correcto de atrasados (y no truena si no se pasa el dep).
- `backend/test/tvEstado.test.js`: `proximosCiclos` sale de `scheduler.proximos()` sanitizado;
  `rachas.diasSinError` con/sin error en la bitácora; `rachas.porAgente` cuenta `fin` seguidos
  hasta el primer `error`; `rachas.diasSinAtrasados` con/sin registro.

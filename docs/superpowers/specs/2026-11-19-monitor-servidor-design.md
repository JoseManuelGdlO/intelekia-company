# Monitor de Servidor — diseño

Fecha: 2026-11-19

## Objetivo

Un nuevo trabajador, **Monitor de Servidor** (`monitor-servidor`), que revisa periódicamente el
estado del VPS de Hostinger donde corre la infraestructura de Intelekia y, cuando detecta un
problema, avisa por WhatsApp al fundador.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Departamento | Desarrollo (ya existe, junto al Revisor de PRs) |
| Qué revisa | HTTP (sitio/servicio responde) **y** estado del VPS vía API de Hostinger (máquina `running`, uso de CPU/RAM/disco) |
| Decisión de "hay problema" | Sin IA: comparación directa de datos (código HTTP, estado de la VM, umbrales de recursos) |
| Aviso | WhatsApp, con una plantilla aprobada nueva (fuera de la ventana de 24 h, Meta exige plantilla) |
| Intervalo | Cada 30 min (`cicloHoras: 0.5`), ciclo silencioso mientras todo esté bien |
| Chat | Responde con IA usando el último chequeo guardado, sin repetir el chequeo en cada pregunta |

## Arquitectura

### Departamento y agente

- Nuevo agente `monitor-servidor` en el departamento **Desarrollo** (`backend/departments.js`),
  `cicloHoras: 0.5`, `cicloSilencioso: true`.
- Rol en `departamentos/desarrollo/agentes/monitor-servidor.md`.
- Módulo `backend/agents/monitorServidor.js` con la interfaz habitual: `runCycle`, `chat`,
  `describeSuccess`.
- Estado persistente en `backend/state/servidor-estado.json`: último resultado por chequeo (HTTP por
  URL, VM), con `ok`, `detalle`, `desde` (cuándo empezó el estado actual) y `avisado` (si ya se
  mandó WhatsApp de esta caída).

### Cliente de Hostinger (sin IA) — `backend/lib/hostingerClient.js`

Mismo patrón que `githubPlugin.js`/`whatsapp.js`: cliente directo a la API REST de Hostinger VPS.

- `estado()` → `{ ok, motivo }` si falta `HOSTINGER_API_TOKEN` o `HOSTINGER_VPS_ID` en `.env`.
- `getVm()` → estado de la máquina (¿`running`?) y metadatos básicos.
- `getMetrics()` → uso de CPU/RAM/disco actuales.
- Los endpoints exactos de la API de Hostinger VPS (rutas, forma de la respuesta) se confirman
  contra su documentación oficial al implementar; este módulo aísla esos detalles para que un
  cambio de la API solo toque este archivo.

### Chequeo HTTP (sin IA) — dentro de `monitorServidor.js` o un `lib/chequeoHttp.js` aparte

- Lista de URLs desde `SERVIDOR_URLS` (separadas por coma).
- Por URL: `fetch` con timeout corto (~10 s); `ok` si responde 2xx/3xx, `problema` si no responde,
  da error de red, o tarda más del timeout.

### Umbrales de recursos

- Disco > 90 %, RAM > 90 %, CPU > 90 % en la lectura más reciente que da la API → problema.
- Umbrales como constantes en el módulo (no hace falta exponerlos en `.env` por ahora).

## Flujo de un ciclo

1. Si falta configuración (Hostinger o `SERVIDOR_URLS`), el ciclo se omite con motivo claro (como
   hace Revisor de PRs cuando falta el plugin de GitHub).
2. Corre el chequeo HTTP de cada URL y el chequeo del VPS (estado + métricas), todo sin IA.
3. Compara contra `servidor-estado.json`:
   - Si sigue todo bien → ciclo silencioso, no toca memoria ni bitácora ni WhatsApp.
   - Si algo que estaba bien pasa a mal (transición OK→problema) → se registra el problema, se
     actualiza `agents-status.json` a `listo_para_revision` con el detalle, y se manda WhatsApp con
     la plantilla de alerta.
   - Si algo que estaba mal sigue mal → se actualiza el detalle pero no se reenvía WhatsApp
     (`avisado: true` ya puesto).
   - Si algo que estaba mal se resuelve (problema→OK) → se registra la recuperación y se manda un
     WhatsApp de "ya volvió" con la misma plantilla de alerta (mismo parámetro de texto, con el
     mensaje de recuperación en vez del de problema).
4. Guarda el resultado en `servidor-estado.json`.

## Aviso por WhatsApp

- Plantilla aprobada nueva en Meta Business Manager (la crea el fundador), con un parámetro de texto
  para el detalle del problema. Nombre configurable: `WHATSAPP_PLANTILLA_ALERTA`.
- Se envía a los números en `WHATSAPP_PERMITIDOS` (ya existente), usando
  `whatsapp.enviarPlantilla(numero, nombre, idioma, [detalle])` (ya existe en `lib/whatsapp.js`).
- Si falta `WHATSAPP_PLANTILLA_ALERTA`, el ciclo sigue funcionando (actualiza el tablero) pero no
  intenta mandar WhatsApp; se nota en `ultimaAccion` que falta configurarlo.

## Configuración nueva (`backend/.env` / `config.js`)

```
HOSTINGER_API_TOKEN=
HOSTINGER_VPS_ID=
SERVIDOR_URLS=https://intelekia.cloud
WHATSAPP_PLANTILLA_ALERTA=
```

Reutiliza `WHATSAPP_PERMITIDOS`, `WHATSAPP_PLANTILLA_IDIOMA`, `WHATSAPP_API_VERSION` ya existentes.

## Chat

El fundador puede preguntarle al agente en la oficina (p. ej. "¿cómo está el servidor?"). El chat
usa IA con el contenido de `servidor-estado.json` como contexto (último chequeo de cada URL y del
VPS), sin volver a pegarle a Hostinger por cada pregunta. Si el fundador pide explícitamente un
chequeo nuevo, se puede usar el botón **Forzar ciclo** existente en la interfaz en vez de agregar
esa lógica al chat.

## Interfaz

- El agente aparece en la sala **Desarrollo** de la oficina 3D.
- Panel del agente: estado actual de cada URL y del VPS, con fecha del último chequeo (nueva ruta
  `GET /api/servidor-estado`).
- **Forzar ciclo** existente (ya lo da el scheduler).

## Errores

- Falta `HOSTINGER_API_TOKEN`/`HOSTINGER_VPS_ID` → el chequeo del VPS se omite con motivo claro; el
  chequeo HTTP sigue corriendo si `SERVIDOR_URLS` está configurado.
- Falta `SERVIDOR_URLS` → el chequeo HTTP se omite; el del VPS sigue corriendo si está configurado.
- Si ambos faltan → ciclo omitido por completo, visible en el tablero.
- Error de red al llamar a la API de Hostinger (no "VPS caído", sino "no pudimos preguntarle a
  Hostinger") se distingue de un problema real del VPS, para no mandar una alerta de "servidor
  caído" cuando en realidad fue un timeout de la propia API de Hostinger.
- Falta `WHATSAPP_PLANTILLA_ALERTA` → no se manda WhatsApp, pero el ciclo y el tablero siguen
  funcionando normalmente.

## Pruebas (`node:test`, cliente de Hostinger y WhatsApp simulados)

- `hostingerClient`: falta token/VPS id, VM `running` sin problema, VM detenida, métricas sobre
  umbral.
- Chequeo HTTP: 200 ok, 500/timeout/error de red como problema, varias URLs mezcladas.
- `monitorServidor.runCycle`: omitido sin configuración; sin cambios no manda WhatsApp ni escribe
  memoria (ciclo silencioso); transición OK→problema manda WhatsApp una sola vez; problema→problema
  no reenvía; problema→OK registra recuperación.
- Estado persistente: guardar/leer `servidor-estado.json`, archivo corrupto.

## Fuera de alcance

- Autoremediación (reiniciar servicios, reiniciar el VPS automáticamente).
- Métricas históricas/gráficas de uso de recursos (solo el último valor).
- Monitoreo de otros servicios que no sean este VPS (otros proyectos, otros hostings).
- Confirmar los endpoints exactos de la API de Hostinger antes de implementar (se hace durante la
  implementación, contra la documentación oficial vigente en ese momento).

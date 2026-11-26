# Buscador de Tendencias — reels/tiktoks virales por correo — diseño

Fecha: 2026-11-26

## Objetivo

El Buscador de Tendencias sigue generando ideas para `ideas.json`/Publicador exactamente igual
que hoy. Además, cada ciclo busca 2-3 reels/TikToks reales que estén pegando fuerte (con su link),
escribe una idea propia de Intelekia conectada a cada uno, y manda un correo a
`delsyfelixortiz@gmail.com` y `josemanuelgarciadelao@gmail.com`.

## Decisiones

| Tema | Decisión |
|---|---|
| Relación con su trabajo actual | Se agrega, no reemplaza; `ideas.json`/Publicador sin cambios |
| Fuente de los links reales | Exa (mismo plugin que Radar Tecnológico), buscando artículos/roundups que mencionen y enlacen reels/TikToks virales — no hay API directa de TikTok/Instagram para esto |
| Envío del correo | Vía la herramienta `enviar_correo` que el propio agente ya tiene disponible (igual que Radar Tecnológico) — sin código nuevo en `buscadorTendencias.js` |
| Frecuencia real de correo | El ciclo sigue siendo cada 6h, pero el asunto usa solo la fecha (sin hora); el anti-duplicado de 12h de `lib/correo.js` evita que se repita varias veces el mismo día |
| Destinatarios | `delsyfelixortiz@gmail.com` y `josemanuelgarciadelao@gmail.com` (ambos ya en la lista blanca de `state/correo.json`) |

## Cambios

- `departamentos/marketing/agentes/buscador-tendencias.md`: se agrega una sección nueva
  instruyendo al agente a, además de las ideas de siempre, buscar con Exa 2-3 reels/TikToks
  virales reales (con link), redactar una idea propia por cada uno, y enviarlos por correo a los
  dos destinatarios con asunto `Tendencias virales — <fecha, sin hora>`.
- `backend/state/perfiles.json`: se activa `herramientas.correo: true` para `buscador-tendencias`
  y se agrega `instalados.plugins: ["exa"]` (id esperado del plugin una vez instalado; si al
  instalarlo en la app le toca otro id, hay que ajustarlo ahí).

## Fuera de alcance

- Cualquier cambio a `backend/agents/buscadorTendencias.js` (sin código nuevo).
- Instalar el plugin de Exa en sí (acción del founder vía la UI de Instalables, compartida con
  Radar Tecnológico).

# Radar Tecnológico — diseño

Fecha: 2026-11-26

## Objetivo

Un nuevo trabajador, **Radar Tecnológico** (`radar-tecnologico`), separado del Buscador de
Tendencias (que sigue dedicado a ideas de Instagram/Facebook). Vigila tendencias **reales** del
mundo del desarrollo de software (lenguajes, frameworks, herramientas de IA para programar,
lanzamientos relevantes) y conecta esas tendencias con posibles ideas de producto/servicio para
Intelekia. Se consume de dos formas: un reporte automático diario y chat libre en cualquier
momento.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Relación con Buscador de Tendencias | Agente completamente nuevo y separado; el Buscador de Tendencias no cambia |
| Departamento | Administración (junto al PM) |
| Búsqueda real | Plugin MCP de Exa, instalado por el founder vía "Instalables" (mecanismo genérico ya existente, sin código nuevo de integración) |
| Entrega | Reporte diario automático (`cicloHoras: 24`) **y** chat libre en cualquier momento |
| Dónde se guardan los reportes | `departamentos/administracion/content/reportes-tecnologia/` |
| Patrón de código a reutilizar | El mismo de `seguimientoCRM.js` + `lib/reportes.js` (reporte fechado, compara contra el anterior) — sin "atrasados", sin base de datos |
| Contenido del reporte | Resumen, qué pasó (con fuente), y una sección **💡 Ideas para Intelekia** con 2-3 ideas concretas de producto a partir de las tendencias |
| Si Exa no está disponible | El agente lo dice explícitamente (no inventa noticias) |
| Instalación de Exa | Responsabilidad del founder vía la UI de Instalables (plugin npm `exa-mcp-server` o el que indique la doc oficial de Exa) + `EXA_API_KEY` en `.env` — fuera del alcance de este plan de código |

## Arquitectura

### Departamento y agente

- Nuevo agente `radar-tecnologico` en el departamento **Administración** (`backend/departments.js`),
  `cicloHoras: 24`.
- Rol en `departamentos/administracion/agentes/radar-tecnologico.md`.
- Módulo `backend/agents/radarTecnologico.js` con la interfaz habitual: `runCycle`, `chat`,
  `describeSuccess`.
- Reportes guardados en `departamentos/administracion/content/reportes-tecnologia/`, usando
  `lib/reportes.js` (ya existente, sin cambios): `reporteIdFor`, `ultimoReporte`, `resumenDe`,
  `guardarReporte`, `fechaLocal`.

### `runCycle` (sin "atrasados", sin base de datos)

Mismo patrón que `seguimientoCRM.js` pero más simple:

1. Lee `contextPath` y `rolePath`.
2. Busca el último reporte con `ultimoReporte(reportesDir)` (si existe, se incluye recortado para
   que el agente señale qué cambió desde entonces).
3. Arma el prompt: fecha/hora actual (zona Durango), contenido del reporte anterior si existe, y
   la instrucción de generar el reporte de hoy exactamente en el formato de su rol.
4. Llama a `createChatCompletion` (ya viene envuelto por `colleagues.completionFor(agentId)` en
   `server.js` para TODOS los agentes — si el plugin de Exa está instalado y activado para este
   agente, la herramienta de búsqueda aparece automáticamente, sin código adicional aquí).
5. Guarda el reporte con `guardarReporte` + `reporteIdFor`.
6. Si el agente devuelve un marcador especial (p. ej. no pudo buscar nada porque Exa no está
   disponible), se guarda igual pero `describeSuccess` lo refleja en el estatus.

### `chat()`

Mismo patrón que `seguimientoCRM.chat`: arma mensajes con rol + contexto + el último reporte (si
existe) como referencia, y la pregunta del founder. La herramienta de Exa está disponible
automáticamente por el mismo mecanismo que en `runCycle`.

### Rol del agente (`departamentos/administracion/agentes/radar-tecnologico.md`)

- Busca en Exa (si está disponible) con fecha reciente (últimas 1-2 semanas), 2-3 ángulos
  distintos: lanzamientos/cambios en lenguajes y frameworks; herramientas de IA para desarrollo
  (agentes, copilots, nuevos modelos); problemas o tendencias que otros desarrolladores estén
  comentando.
- Si Exa no está disponible, el reporte lo dice explícitamente (`[SIN BÚSQUEDA]`) y no inventa
  noticias ni fuentes — mismo criterio anti-alucinación ya usado en Buscador de Prospectos.
- Formato de salida del reporte (markdown): `## Resumen`, `## Qué pasó` (cada punto con su fuente),
  `## 💡 Ideas para Intelekia` (2-3 ideas concretas de producto/servicio conectadas a lo que
  investigó, con una frase de por qué encajaría con lo que ya ofrece Intelekia).
- En chat libre responde en texto plano, usando Exa si la pregunta lo amerita.

### Configuración (`backend/departments.js`)

```js
{
  id: 'radar-tecnologico',
  label: 'Radar Tecnológico',
  cicloHoras: 24,
  module: radarTecnologico,
  deps: {
    contextPath: CONTEXT_PATH,
    rolePath: path.join(ADMINISTRACION_DIR, 'agentes', 'radar-tecnologico.md'),
    reportesDir: path.join(ADMINISTRACION_DIR, 'content', 'reportes-tecnologia'),
    ...shared,
  },
},
```

No requiere nuevas dependencias en `server.js` (no usa `mailer`, `database`, `hostinger`, etc.) — el
acceso a Exa se resuelve enteramente por el mecanismo de plugins instalados por perfil, que ya
existe y funciona igual para cualquier agente.

### Fuera de alcance de este plan (configuración del founder, no código)

- Instalar el plugin de Exa vía la UI de "Instalables" (paquete npm, confirmar nombre exacto en la
  documentación oficial de Exa) y poner `EXA_API_KEY` en `backend/.env`.
- Activar ese plugin para `radar-tecnologico` en su perfil (Editar → Instalados).
- Sin ese plugin instalado y activado, el agente sigue funcionando (reporte + chat) pero siempre
  dirá que no pudo buscar, en vez de inventar tendencias.

## Pruebas

- `backend/test/radarTecnologico.test.js`: mismo estilo que `seguimientoCRM.test.js` sin la parte
  de "atrasados" ni base de datos — casos: genera y guarda el primer reporte, incluye el reporte
  anterior en el prompt del segundo ciclo, `chat()` usa el último reporte como contexto,
  `describeSuccess` reporta el resumen del reporte.
- `backend/test/departments.test.js`: nuevo agente registrado en `administracion` con los deps
  correctos.

## Fuera de alcance

- Cambios al Buscador de Tendencias existente.
- Cualquier integración de código nueva para Exa (se instala como plugin genérico, no como cliente
  dedicado).
- Envío por correo del reporte (a diferencia de Prospectos, aquí solo se guarda el archivo y se
  puede leer por chat o por la lista de reportes — no se pidió correo para este agente).

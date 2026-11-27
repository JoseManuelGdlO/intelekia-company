#!/bin/sh
set -e

# Los volúmenes de EasyPanel empiezan vacíos: la primera vez se llenan con la copia de fábrica.
# "-n" no pisa nada que ya exista, así que tus datos (memorias, ideas, roles editados) se conservan
# entre despliegues y solo se agregan archivos nuevos que traiga una versión nueva.
mkdir -p /app/departamentos /app/backend/state
cp -rn /app/seed/departamentos/. /app/departamentos/ 2>/dev/null || true
cp -rn /app/seed/state/. /app/backend/state/ 2>/dev/null || true

# Credenciales de Higgsfield (si están configuradas): se guardó `~/.config/higgsfield/credentials.json`
# en base64 como HIGGSFIELD_CREDENTIALS_B64 para no requerir login interactivo (imposible en un
# contenedor sin navegador). Sin esta variable, el servidor sigue funcionando normal: los retratos
# simplemente no se generan (ver backend/lib/higgsfieldClient.js -> estado()).
if [ -n "$HIGGSFIELD_CREDENTIALS_B64" ]; then
  mkdir -p /app/.higgsfield
  if echo "$HIGGSFIELD_CREDENTIALS_B64" | base64 -d > /app/.higgsfield/credentials.json 2>/dev/null; then
    export HIGGSFIELD_CREDENTIALS_PATH=/app/.higgsfield/credentials.json
  else
    echo "Advertencia: HIGGSFIELD_CREDENTIALS_B64 no es base64 válido; se omite (los retratos no se generarán)." >&2
  fi
fi

exec "$@"

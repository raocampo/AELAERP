#!/bin/sh
# ============================================================
#  AELA ERP — Script de arranque para Railway
#  Aplica schema a la BD y luego inicia el servidor.
# ============================================================

echo ""
echo "======================================"
echo "  AELA ERP — Iniciando backend..."
echo "======================================"
echo "  NODE_ENV : $NODE_ENV"
echo "  PORT     : $PORT"
# Mostrar URL enmascarada para verificar que DATABASE_URL está inyectada
DB_MASKED=$(echo "$DATABASE_URL" | sed 's|://[^:]*:[^@]*@|://***:***@|')
echo "  DB URL   : $DB_MASKED"
echo ""

if [ -z "$DATABASE_URL" ]; then
  echo "ERROR: DATABASE_URL no está definida. Revisa las variables en Railway."
  exit 1
fi

# Migraciones, ajustes de esquema y servidor. Se detiene si falla una migración.
exec node scripts/arranque.js --railway

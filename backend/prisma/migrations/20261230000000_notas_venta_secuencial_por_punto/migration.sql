-- Sucursales (2026-12-22): el secuencial de las notas de venta pasa a ser
-- por punto de emisión (establecimiento + punto), como en los demás
-- comprobantes. Antes era uno solo por empresa y la 002-001 heredaba los
-- números que consumía la 001-001.
-- Los datos existentes ya cumplen la regla nueva (era más estricta la
-- anterior), así que no se modifica ninguna fila. Idempotente
-- (applySchemaFixes la repite en cada arranque).

DROP INDEX IF EXISTS "notas_venta_empresaId_secuencial_key";

CREATE UNIQUE INDEX IF NOT EXISTS "notas_venta_empresaId_establecimiento_puntoEmision_secuencial_key"
  ON "notas_venta" ("empresaId", "establecimiento", "puntoEmision", "secuencial");

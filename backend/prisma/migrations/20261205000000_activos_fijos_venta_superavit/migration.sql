-- Activos Fijos (2026-12-05): factura de venta vinculada (para el F104,
-- casilleros 402/412/422 y 404-406) y superávit por revaluación trasladado a
-- resultados acumulados en la baja (NIC 16 párr. 41). Idempotente: también
-- lo ejecuta scripts/applySchemaFixes.js en las BDs de tenants.
ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "facturaVentaId" INTEGER;
ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "tarifaIvaVenta" INTEGER;
ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "superavitTrasladado" DECIMAL(14,2);
CREATE INDEX IF NOT EXISTS "activos_fijos_facturaVentaId_idx" ON "activos_fijos"("facturaVentaId");

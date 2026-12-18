-- Fase 1 del módulo Equipos (2026-12-18): IMEI/serie en compras y ventas.
-- Productos que se venden por unidad identificada (celulares, laptops...).
-- Idempotente: applySchemaFixes la vuelve a ejecutar en las BD de empresas.
ALTER TABLE "productos_servicios" ADD COLUMN IF NOT EXISTS "controlSerie" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "productos_servicios" ADD COLUMN IF NOT EXISTS "equipoTipoId" INTEGER;

-- Unidades ingresadas desde una compra: de qué compra y de qué línea vienen
-- (para controlar cuántas se registran y para anular la compra).
ALTER TABLE "equipos" ADD COLUMN IF NOT EXISTS "compraId" INTEGER;
ALTER TABLE "equipos" ADD COLUMN IF NOT EXISTS "compraLinea" INTEGER;
CREATE INDEX IF NOT EXISTS "equipos_empresaId_compraId_idx" ON "equipos"("empresaId", "compraId");

-- Nota de venta: campos adicionales (p. ej. el texto de la garantía de los
-- equipos vendidos), igual que facturas."infoAdicional".
ALTER TABLE "notas_venta" ADD COLUMN IF NOT EXISTS "infoAdicional" JSONB;

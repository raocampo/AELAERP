-- Sucursales fase 3 (2026-12-21): stock por sucursal.
-- "productos_servicios"."stockActual" sigue siendo el TOTAL de la empresa.
-- "stock_sucursal" guarda lo que tiene cada sucursal que NO es la principal
-- (la Matriz); la principal tiene el resto (total - suma de las demás). Así
-- el stock que ya existía queda en la Matriz sin migrar datos, y con el
-- módulo apagado nada cambia. "movimientos_inventario"."sucursalId" registra
-- dónde ocurrió cada movimiento. Idempotente (applySchemaFixes la repite).

CREATE TABLE IF NOT EXISTS "stock_sucursal" (
  "id"          SERIAL NOT NULL,
  "empresaId"   INTEGER NOT NULL,
  "productoId"  INTEGER NOT NULL,
  "sucursalId"  INTEGER NOT NULL,
  "stockActual" DECIMAL(14,3) NOT NULL DEFAULT 0,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stock_sucursal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "stock_sucursal_productoId_sucursalId_key" ON "stock_sucursal" ("productoId", "sucursalId");
CREATE INDEX IF NOT EXISTS "stock_sucursal_empresaId_idx" ON "stock_sucursal" ("empresaId");
CREATE INDEX IF NOT EXISTS "stock_sucursal_sucursalId_idx" ON "stock_sucursal" ("sucursalId");

ALTER TABLE "movimientos_inventario" ADD COLUMN IF NOT EXISTS "sucursalId" INTEGER;
CREATE INDEX IF NOT EXISTS "movimientos_inventario_sucursalId_idx" ON "movimientos_inventario" ("sucursalId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_sucursal_empresaId_fkey') THEN
    ALTER TABLE "stock_sucursal" ADD CONSTRAINT "stock_sucursal_empresaId_fkey"
      FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_sucursal_productoId_fkey') THEN
    ALTER TABLE "stock_sucursal" ADD CONSTRAINT "stock_sucursal_productoId_fkey"
      FOREIGN KEY ("productoId") REFERENCES "productos_servicios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_sucursal_sucursalId_fkey') THEN
    ALTER TABLE "stock_sucursal" ADD CONSTRAINT "stock_sucursal_sucursalId_fkey"
      FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'movimientos_inventario_sucursalId_fkey') THEN
    ALTER TABLE "movimientos_inventario" ADD CONSTRAINT "movimientos_inventario_sucursalId_fkey"
      FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

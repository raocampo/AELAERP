-- Restaurante con varios locales (2026-12-22).
-- 1) productos_servicios."sucursalesMenu": ids de las sucursales en cuyo menú
--    digital sale el plato. Vacío = en todos los locales (lo de siempre).
-- 2) restaurante_mesas."sucursalId": local al que pertenece la mesa. NULL =
--    sin local asignado (lo de siempre). El QR de una mesa abre el menú de
--    su local.
-- 3) El nombre de la mesa pasa a ser único POR LOCAL: cada local puede tener
--    su «Mesa 1». Índice de expresión (COALESCE) para que las mesas sin local
--    sigan sin repetirse entre sí.
-- Idempotente (applySchemaFixes la repite en cada arranque).

ALTER TABLE "productos_servicios" ADD COLUMN IF NOT EXISTS "sucursalesMenu" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];

ALTER TABLE "restaurante_mesas" ADD COLUMN IF NOT EXISTS "sucursalId" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurante_mesas_sucursalId_fkey') THEN
    ALTER TABLE "restaurante_mesas"
      ADD CONSTRAINT "restaurante_mesas_sucursalId_fkey"
      FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "restaurante_mesas_empresaId_sucursalId_idx" ON "restaurante_mesas" ("empresaId", "sucursalId");

DROP INDEX IF EXISTS "restaurante_mesas_empresaId_nombre_key";
CREATE UNIQUE INDEX IF NOT EXISTS "restaurante_mesas_empresa_local_nombre_key"
  ON "restaurante_mesas" ("empresaId", COALESCE("sucursalId", 0), "nombre");

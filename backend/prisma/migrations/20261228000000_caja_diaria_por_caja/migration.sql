-- Sucursales fase 2 (2026-12-21): caja diaria independiente por caja física.
-- Con el módulo de sucursales activo, cada caja física (tabla "cajas") tiene
-- su propia caja diaria por fecha; sin el módulo, "cajaFisicaId" queda NULL y
-- sigue habiendo una sola caja por empresa y día, como antes.
-- La unicidad pasa a dos índices parciales: uno para la caja general
-- (cajaFisicaId NULL) y otro por caja física. Idempotente: applySchemaFixes
-- la vuelve a ejecutar en cada base.

ALTER TABLE "cajas_diarias" ADD COLUMN IF NOT EXISTS "cajaFisicaId" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cajas_diarias_cajaFisicaId_fkey') THEN
    ALTER TABLE "cajas_diarias"
      ADD CONSTRAINT "cajas_diarias_cajaFisicaId_fkey"
      FOREIGN KEY ("cajaFisicaId") REFERENCES "cajas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DROP INDEX IF EXISTS "cajas_diarias_empresaId_fechaOperacion_key";

CREATE UNIQUE INDEX IF NOT EXISTS "cajas_diarias_empresa_fecha_general_key"
  ON "cajas_diarias" ("empresaId", "fechaOperacion") WHERE "cajaFisicaId" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "cajas_diarias_empresa_caja_fecha_key"
  ON "cajas_diarias" ("empresaId", "cajaFisicaId", "fechaOperacion") WHERE "cajaFisicaId" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "cajas_diarias_empresaId_fechaOperacion_idx" ON "cajas_diarias" ("empresaId", "fechaOperacion");
CREATE INDEX IF NOT EXISTS "cajas_diarias_cajaFisicaId_idx" ON "cajas_diarias" ("cajaFisicaId");

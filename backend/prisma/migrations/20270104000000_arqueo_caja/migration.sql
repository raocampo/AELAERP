-- Conteo por billetes y monedas al cerrar la caja (original y recuentos)
ALTER TABLE "cajas_diarias" ADD COLUMN IF NOT EXISTS "arqueoCierre" JSONB;

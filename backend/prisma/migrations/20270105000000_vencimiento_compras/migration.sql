ALTER TABLE "facturas_compra" ADD COLUMN IF NOT EXISTS "condicionPago" VARCHAR(10);
ALTER TABLE "facturas_compra" ADD COLUMN IF NOT EXISTS "fechaVencimiento" DATE;

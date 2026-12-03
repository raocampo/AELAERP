-- Registro del envío por correo de cada factura (2026-12-03). Idempotente.
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "correoEstado" VARCHAR(20);
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "correoDestinatario" VARCHAR(300);
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "correoEnviadoEn" TIMESTAMP(3);
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "correoMensajeId" VARCHAR(150);
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "correoError" VARCHAR(500);
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "correoIntentos" INTEGER NOT NULL DEFAULT 0;

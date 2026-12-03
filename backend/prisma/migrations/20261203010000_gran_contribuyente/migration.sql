-- Anexo 24 de la Ficha Técnica de comprobantes electrónicos: resolución de
-- designación de gran contribuyente (2026-12-03). Idempotente.
ALTER TABLE "configuracion_sri" ADD COLUMN IF NOT EXISTS "granContribuyente" VARCHAR(60);

-- Agente de impresión (2026-12-17): programa que corre en un computador del
-- local y envía los tickets a la impresora de red (IP privada), que el
-- servidor en la nube no puede alcanzar. Se guarda solo el SHA-256 de la
-- clave del agente. Idempotente: también lo ejecuta
-- scripts/applySchemaFixes.js en las BDs de tenants.
ALTER TABLE "configuracion_sistema" ADD COLUMN IF NOT EXISTS "agenteImpresionTokenHash" VARCHAR(64);
ALTER TABLE "configuracion_sistema" ADD COLUMN IF NOT EXISTS "agenteImpresionCreadoEn" TIMESTAMP(3);

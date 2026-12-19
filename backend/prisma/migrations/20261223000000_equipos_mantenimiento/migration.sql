-- Módulo Equipos, fase 5 (2026-12-19): mantenimiento preventivo de los
-- equipos de clientes. Idempotente: applySchemaFixes la vuelve a ejecutar.

ALTER TABLE "equipos" ADD COLUMN IF NOT EXISTS "proximoMantenimiento" TIMESTAMP(3);
ALTER TABLE "equipos" ADD COLUMN IF NOT EXISTS "mantenimientoAvisadoEn" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "equipos_empresaId_proximoMantenimiento_idx" ON "equipos"("empresaId", "proximoMantenimiento");

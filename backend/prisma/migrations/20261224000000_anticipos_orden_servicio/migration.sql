-- Módulo Equipos (2026-12-20): anticipo del cliente al recibir el equipo.
-- El anticipo queda ligado a la orden de servicio y, al cobrarla, se aplica
-- en la factura como compensación (forma de pago SRI 15), igual que el saldo
-- de un trade-in. cobros_cliente.anticipoId permite devolver el saldo si la
-- factura se anula. Idempotente: applySchemaFixes la vuelve a ejecutar.

ALTER TABLE "anticipos_cliente" ADD COLUMN IF NOT EXISTS "ordenServicioId" INTEGER;
CREATE INDEX IF NOT EXISTS "anticipos_cliente_ordenServicioId_idx" ON "anticipos_cliente"("ordenServicioId");
ALTER TABLE "cobros_cliente" ADD COLUMN IF NOT EXISTS "anticipoId" INTEGER;
CREATE INDEX IF NOT EXISTS "cobros_cliente_anticipoId_idx" ON "cobros_cliente"("anticipoId");

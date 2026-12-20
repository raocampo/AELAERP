-- Anticipos de clientes por transferencia, tarjeta o cheque (2026-12-20):
-- cuenta bancaria real (su cuenta contable) y movimiento en el Libro de
-- Bancos. Antes iban a la cuenta genérica 1.1.02.001 sin movimiento.
-- Idempotente: applySchemaFixes la vuelve a ejecutar.

ALTER TABLE "anticipos_cliente" ADD COLUMN IF NOT EXISTS "bancoId" INTEGER;
ALTER TABLE "anticipos_cliente" ADD COLUMN IF NOT EXISTS "movimientoBancarioId" INTEGER;

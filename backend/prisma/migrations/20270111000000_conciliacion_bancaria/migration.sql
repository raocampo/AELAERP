-- Conciliación bancaria: períodos cerrados.
CREATE TABLE IF NOT EXISTS "conciliaciones_bancarias" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "bancoId" INTEGER NOT NULL REFERENCES "bancos"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "hasta" TIMESTAMP(3) NOT NULL,
  "estado" VARCHAR(10) NOT NULL DEFAULT 'CERRADA',
  "saldoExtracto" DECIMAL(14,2) NOT NULL,
  "saldoLibro" DECIMAL(14,2) NOT NULL,
  "ingresosPendientes" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "salidasPendientes" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "usuarioId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "conciliaciones_bancarias_bancoId_hasta_idx" ON "conciliaciones_bancarias"("bancoId", "hasta");
ALTER TABLE "movimientos_bancarios" ADD COLUMN IF NOT EXISTS "conciliacionId" INTEGER;

-- Faltante de un cierre de caja: por cobrar al responsable hasta que se pague.
CREATE TABLE IF NOT EXISTS "faltantes_caja" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "cajaId" INTEGER NOT NULL,
  "usuarioId" INTEGER NOT NULL,
  "monto" DECIMAL(14,2) NOT NULL,
  "saldo" DECIMAL(14,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "faltantes_caja_cajaId_key" ON "faltantes_caja"("cajaId");
CREATE INDEX IF NOT EXISTS "faltantes_caja_empresaId_idx" ON "faltantes_caja"("empresaId");

CREATE TABLE IF NOT EXISTS "faltantes_caja_pagos" (
  "id" SERIAL PRIMARY KEY,
  "faltanteId" INTEGER NOT NULL REFERENCES "faltantes_caja"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "empresaId" INTEGER NOT NULL,
  "forma" VARCHAR(20) NOT NULL,
  "monto" DECIMAL(14,2) NOT NULL,
  "respaldo" TEXT NOT NULL,
  "usuarioId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "faltantes_caja_pagos_faltanteId_idx" ON "faltantes_caja_pagos"("faltanteId");

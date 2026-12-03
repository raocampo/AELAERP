-- Activos Fijos fase PRO (2026-12-03): ajustes de valor, traslados y
-- cuentas/vida útil tributaria por categoría. Idempotente: también lo
-- ejecuta scripts/applySchemaFixes.js en las BDs de tenants.
ALTER TABLE "activos_fijos_categorias" ADD COLUMN IF NOT EXISTS "cuentaDeterioroAcumId" INTEGER;
ALTER TABLE "activos_fijos_categorias" ADD COLUMN IF NOT EXISTS "cuentaGastoDeterioroId" INTEGER;
ALTER TABLE "activos_fijos_categorias" ADD COLUMN IF NOT EXISTS "cuentaSuperavitRevalId" INTEGER;
ALTER TABLE "activos_fijos_categorias" ADD COLUMN IF NOT EXISTS "vidaUtilTributariaAnios" DECIMAL(5,2);

CREATE TABLE IF NOT EXISTS "activos_fijos_ajustes" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activoFijoId" INTEGER NOT NULL,
    "tipo" VARCHAR(25) NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "periodo" VARCHAR(7) NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "valorLibrosAntes" DECIMAL(14,2) NOT NULL,
    "valorLibrosDespues" DECIMAL(14,2) NOT NULL,
    "vidaRestanteMeses" INTEGER NOT NULL,
    "descripcion" VARCHAR(500),
    "cuentaContrapartidaId" INTEGER,
    "asientoId" INTEGER,
    "anulado" BOOLEAN NOT NULL DEFAULT false,
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_ajustes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activos_fijos_ajustes_activoFijoId_fkey" FOREIGN KEY ("activoFijoId") REFERENCES "activos_fijos"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "activos_fijos_ajustes_empresaId_idx" ON "activos_fijos_ajustes"("empresaId");
CREATE INDEX IF NOT EXISTS "activos_fijos_ajustes_activoFijoId_idx" ON "activos_fijos_ajustes"("activoFijoId");

CREATE TABLE IF NOT EXISTS "activos_fijos_movimientos" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activoFijoId" INTEGER NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "ubicacionAnterior" VARCHAR(150),
    "ubicacionNueva" VARCHAR(150),
    "responsableAnterior" VARCHAR(150),
    "responsableNuevo" VARCHAR(150),
    "motivo" VARCHAR(500),
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_movimientos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activos_fijos_movimientos_activoFijoId_fkey" FOREIGN KEY ("activoFijoId") REFERENCES "activos_fijos"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "activos_fijos_movimientos_empresaId_idx" ON "activos_fijos_movimientos"("empresaId");
CREATE INDEX IF NOT EXISTS "activos_fijos_movimientos_activoFijoId_idx" ON "activos_fijos_movimientos"("activoFijoId");

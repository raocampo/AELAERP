-- Activos Fijos fase 3 (2026-12-04): ficha técnica, mantenimiento, adjuntos
-- y toma física de inventario. Idempotente: también lo ejecuta
-- scripts/applySchemaFixes.js en las BDs de tenants.
ALTER TABLE "activos_fijos_categorias" ADD COLUMN IF NOT EXISTS "camposFicha" JSONB;

ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "condicion" VARCHAR(20) NOT NULL DEFAULT 'BUENO';
ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "garantiaHasta" TIMESTAMP(3);
ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "especificaciones" JSONB;
ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "frecuenciaMantenimientoMeses" INTEGER;
ALTER TABLE "activos_fijos" ADD COLUMN IF NOT EXISTS "proximoMantenimiento" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "activos_fijos_mantenimientos" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activoFijoId" INTEGER NOT NULL,
    "numero" VARCHAR(20) NOT NULL,
    "tipo" VARCHAR(20) NOT NULL,
    "estado" VARCHAR(20) NOT NULL DEFAULT 'PROGRAMADO',
    "fechaProgramada" TIMESTAMP(3),
    "fechaRealizada" TIMESTAMP(3),
    "descripcion" VARCHAR(500) NOT NULL,
    "trabajoRealizado" TEXT,
    "proveedor" VARCHAR(200),
    "responsable" VARCHAR(150),
    "costo" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "resultado" VARCHAR(20),
    "cuentaGastoId" INTEGER,
    "cuentaContrapartidaId" INTEGER,
    "asientoId" INTEGER,
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_mantenimientos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activos_fijos_mantenimientos_activoFijoId_fkey" FOREIGN KEY ("activoFijoId") REFERENCES "activos_fijos"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "activos_fijos_mantenimientos_empresaId_numero_key" ON "activos_fijos_mantenimientos"("empresaId", "numero");
CREATE INDEX IF NOT EXISTS "activos_fijos_mantenimientos_empresaId_estado_idx" ON "activos_fijos_mantenimientos"("empresaId", "estado");
CREATE INDEX IF NOT EXISTS "activos_fijos_mantenimientos_activoFijoId_idx" ON "activos_fijos_mantenimientos"("activoFijoId");

CREATE TABLE IF NOT EXISTS "activos_fijos_adjuntos" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activoFijoId" INTEGER NOT NULL,
    "tipo" VARCHAR(20) NOT NULL,
    "nombre" VARCHAR(200) NOT NULL,
    "mime" VARCHAR(100) NOT NULL,
    "tamano" INTEGER NOT NULL,
    "contenido" BYTEA NOT NULL,
    "descripcion" VARCHAR(300),
    "principal" BOOLEAN NOT NULL DEFAULT false,
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_adjuntos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activos_fijos_adjuntos_activoFijoId_fkey" FOREIGN KEY ("activoFijoId") REFERENCES "activos_fijos"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "activos_fijos_adjuntos_activoFijoId_idx" ON "activos_fijos_adjuntos"("activoFijoId");

CREATE TABLE IF NOT EXISTS "activos_fijos_tomas" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "numero" VARCHAR(20) NOT NULL,
    "nombre" VARCHAR(150) NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "estado" VARCHAR(20) NOT NULL DEFAULT 'ABIERTA',
    "filtroUbicacion" VARCHAR(150),
    "filtroCategoriaId" INTEGER,
    "responsable" VARCHAR(150),
    "observaciones" TEXT,
    "cerradaEn" TIMESTAMP(3),
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_tomas_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "activos_fijos_tomas_empresaId_numero_key" ON "activos_fijos_tomas"("empresaId", "numero");
CREATE INDEX IF NOT EXISTS "activos_fijos_tomas_empresaId_idx" ON "activos_fijos_tomas"("empresaId");

CREATE TABLE IF NOT EXISTS "activos_fijos_tomas_items" (
    "id" SERIAL NOT NULL,
    "tomaId" INTEGER NOT NULL,
    "activoFijoId" INTEGER NOT NULL,
    "ubicacionEsperada" VARCHAR(150),
    "responsableEsperado" VARCHAR(150),
    "resultado" VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE',
    "ubicacionEncontrada" VARCHAR(150),
    "condicion" VARCHAR(20),
    "observacion" VARCHAR(300),
    "verificadoEn" TIMESTAMP(3),
    "usuarioId" INTEGER,
    CONSTRAINT "activos_fijos_tomas_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activos_fijos_tomas_items_tomaId_fkey" FOREIGN KEY ("tomaId") REFERENCES "activos_fijos_tomas"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "activos_fijos_tomas_items_activoFijoId_fkey" FOREIGN KEY ("activoFijoId") REFERENCES "activos_fijos"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "activos_fijos_tomas_items_tomaId_activoFijoId_key" ON "activos_fijos_tomas_items"("tomaId", "activoFijoId");
CREATE INDEX IF NOT EXISTS "activos_fijos_tomas_items_tomaId_resultado_idx" ON "activos_fijos_tomas_items"("tomaId", "resultado");

-- Bajas de inventario (2026-12-04): registro con su respaldo para la
-- deducibilidad (art. 28 num. 8 RLRTI, Circular NAC-DGECCGC26-00000006).
-- Idempotente: también lo ejecuta scripts/applySchemaFixes.js en los tenants.
CREATE TABLE IF NOT EXISTS "bajas_inventario" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "numero" VARCHAR(20) NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "causa" VARCHAR(30) NOT NULL,
    "destino" VARCHAR(20) NOT NULL,
    "descripcion" TEXT NOT NULL,
    "estado" VARCHAR(20) NOT NULL DEFAULT 'REGISTRADA',
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "beneficiarioRuc" VARCHAR(13),
    "beneficiarioNombre" VARCHAR(300),
    "beneficiarioRepresentante" VARCHAR(200),
    "representanteLegal" VARCHAR(200),
    "bodeguero" VARCHAR(200),
    "contador" VARCHAR(200),
    "declaracionFecha" TIMESTAMP(3),
    "declaracionNotaria" VARCHAR(200),
    "declaracionNumero" VARCHAR(80),
    "cuentaGastoId" INTEGER,
    "asientoId" INTEGER,
    "asientoAnulacionId" INTEGER,
    "motivoAnulacion" VARCHAR(500),
    "anuladaEn" TIMESTAMP(3),
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "bajas_inventario_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "bajas_inventario_empresaId_numero_key" ON "bajas_inventario"("empresaId", "numero");
CREATE INDEX IF NOT EXISTS "bajas_inventario_empresaId_fecha_idx" ON "bajas_inventario"("empresaId", "fecha");

CREATE TABLE IF NOT EXISTS "bajas_inventario_items" (
    "id" SERIAL NOT NULL,
    "bajaId" INTEGER NOT NULL,
    "productoId" INTEGER NOT NULL,
    "codigo" VARCHAR(50) NOT NULL,
    "nombre" VARCHAR(300) NOT NULL,
    "cantidad" DECIMAL(14,3) NOT NULL,
    "costoUnitario" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "observacion" VARCHAR(300),
    "movimientoId" INTEGER,
    CONSTRAINT "bajas_inventario_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "bajas_inventario_items_bajaId_idx" ON "bajas_inventario_items"("bajaId");
CREATE INDEX IF NOT EXISTS "bajas_inventario_items_productoId_idx" ON "bajas_inventario_items"("productoId");

CREATE TABLE IF NOT EXISTS "bajas_inventario_adjuntos" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "bajaId" INTEGER NOT NULL,
    "tipo" VARCHAR(20) NOT NULL,
    "nombre" VARCHAR(200) NOT NULL,
    "mime" VARCHAR(100) NOT NULL,
    "tamano" INTEGER NOT NULL,
    "contenido" BYTEA NOT NULL,
    "descripcion" VARCHAR(200),
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "bajas_inventario_adjuntos_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "bajas_inventario_adjuntos_bajaId_idx" ON "bajas_inventario_adjuntos"("bajaId");
CREATE INDEX IF NOT EXISTS "bajas_inventario_adjuntos_empresaId_idx" ON "bajas_inventario_adjuntos"("empresaId");

DO $$ BEGIN
  ALTER TABLE "bajas_inventario_items" ADD CONSTRAINT "bajas_inventario_items_bajaId_fkey"
    FOREIGN KEY ("bajaId") REFERENCES "bajas_inventario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "bajas_inventario_adjuntos" ADD CONSTRAINT "bajas_inventario_adjuntos_bajaId_fkey"
    FOREIGN KEY ("bajaId") REFERENCES "bajas_inventario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

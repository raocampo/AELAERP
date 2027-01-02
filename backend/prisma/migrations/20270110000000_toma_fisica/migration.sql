-- Toma física de inventario.
CREATE TABLE IF NOT EXISTS "tomas_inventario" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL REFERENCES "empresas"("id"),
  "numero" VARCHAR(20) NOT NULL,
  "estado" VARCHAR(10) NOT NULL DEFAULT 'ABIERTA',
  "sucursalId" INTEGER REFERENCES "sucursales"("id"),
  "observacion" VARCHAR(300),
  "usuarioId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "aplicadaPorId" INTEGER,
  "aplicadaEn" TIMESTAMP(3),
  "asientoId" INTEGER,
  "totalSobrante" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "totalFaltante" DECIMAL(14,2) NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS "tomas_inventario_empresaId_numero_key" ON "tomas_inventario"("empresaId", "numero");
CREATE TABLE IF NOT EXISTS "tomas_inventario_items" (
  "id" SERIAL PRIMARY KEY,
  "tomaId" INTEGER NOT NULL REFERENCES "tomas_inventario"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "productoId" INTEGER NOT NULL,
  "codigo" VARCHAR(50) NOT NULL,
  "codigoAuxiliar" VARCHAR(50),
  "nombre" VARCHAR(300) NOT NULL,
  "stockFoto" DECIMAL(14,3) NOT NULL,
  "esperado" DECIMAL(14,3),
  "contado" DECIMAL(14,3),
  "costoUnitario" DECIMAL(14,4) NOT NULL DEFAULT 0,
  "contadoPorId" INTEGER,
  "contadoEn" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "tomas_inventario_items_tomaId_codigo_idx" ON "tomas_inventario_items"("tomaId", "codigo");

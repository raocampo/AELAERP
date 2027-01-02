-- Listas de precios, precios fijos por producto y lista asignada al cliente.
CREATE TABLE IF NOT EXISTS "listas_precios" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL REFERENCES "empresas"("id"),
  "nombre" VARCHAR(80) NOT NULL,
  "descuentoPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "activo" BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS "listas_precios_empresaId_nombre_key" ON "listas_precios"("empresaId", "nombre");
CREATE TABLE IF NOT EXISTS "precios_lista" (
  "id" SERIAL PRIMARY KEY,
  "listaId" INTEGER NOT NULL REFERENCES "listas_precios"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "productoId" INTEGER NOT NULL REFERENCES "productos_servicios"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "precio" DECIMAL(14,4) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "precios_lista_listaId_productoId_key" ON "precios_lista"("listaId", "productoId");
ALTER TABLE "clientes" ADD COLUMN IF NOT EXISTS "listaPrecioId" INTEGER REFERENCES "listas_precios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

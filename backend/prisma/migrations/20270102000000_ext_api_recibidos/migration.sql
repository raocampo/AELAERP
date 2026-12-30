-- Copia de cada envío de la API externa, guardada antes de procesarlo: el sistema
-- que envía puede no tener forma de reenviar. Tabla fuera de schema.prisma.
CREATE TABLE IF NOT EXISTS "ext_api_recibidos" (
  "id" SERIAL PRIMARY KEY,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ruta" VARCHAR(200) NOT NULL,
  "cuerpo" JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS "ext_api_recibidos_createdAt_idx" ON "ext_api_recibidos"("createdAt");

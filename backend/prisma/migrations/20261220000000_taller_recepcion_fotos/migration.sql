-- Taller (2026-12-18): fecha y hora real de recepción del equipo (editable al
-- registrar la orden) y fotos del equipo (recepción, revisión, garantía).
-- Idempotente: applySchemaFixes la vuelve a ejecutar en las BD de empresas.
ALTER TABLE "ordenes_servicio" ADD COLUMN IF NOT EXISTS "recibidoEn" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "ordenes_servicio_fotos" (
  "id"          SERIAL PRIMARY KEY,
  "empresaId"   INTEGER NOT NULL,
  "ordenId"     INTEGER NOT NULL,
  "etapa"       VARCHAR(20) NOT NULL DEFAULT 'RECEPCION',
  "nombre"      VARCHAR(200) NOT NULL,
  "mime"        VARCHAR(100) NOT NULL,
  "tamano"      INTEGER NOT NULL,
  "contenido"   BYTEA NOT NULL,
  "descripcion" VARCHAR(200),
  "usuarioId"   INTEGER,
  "origen"      VARCHAR(10) NOT NULL DEFAULT 'PC',
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ordenes_servicio_fotos_ordenId_idx" ON "ordenes_servicio_fotos"("ordenId");
CREATE INDEX IF NOT EXISTS "ordenes_servicio_fotos_empresaId_idx" ON "ordenes_servicio_fotos"("empresaId");

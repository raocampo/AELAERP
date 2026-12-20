-- Notificaciones dentro del sistema (2026-12-20): una fila por destinatario.
-- Primer uso: el taller avisa a bodega qué repuestos entregar y cuáles pedir.
-- `clave` evita repetir el mismo aviso al mismo usuario.
-- Idempotente: applySchemaFixes la vuelve a ejecutar.

CREATE TABLE IF NOT EXISTS "notificaciones" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "usuarioId" INTEGER NOT NULL,
  "tipo" VARCHAR(40) NOT NULL,
  "titulo" VARCHAR(200) NOT NULL,
  "mensaje" TEXT,
  "enlace" VARCHAR(300),
  "clave" VARCHAR(120),
  "leida" BOOLEAN NOT NULL DEFAULT false,
  "leidaEn" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "notificaciones_usuarioId_leida_idx" ON "notificaciones"("usuarioId", "leida");
CREATE INDEX IF NOT EXISTS "notificaciones_empresaId_idx" ON "notificaciones"("empresaId");
CREATE INDEX IF NOT EXISTS "notificaciones_usuarioId_clave_idx" ON "notificaciones"("usuarioId", "clave");

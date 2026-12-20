-- Avisos automáticos al cliente del taller (2026-12-20): notificaciones push
-- del navegador (gratis, sin WhatsApp) y correo. Una fila por celular
-- suscrito a una orden; claves VAPID propias de cada base (la privada
-- cifrada). Idempotente: applySchemaFixes la vuelve a ejecutar.

CREATE TABLE IF NOT EXISTS "ordenes_avisos_suscripciones" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "ordenId" INTEGER NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" VARCHAR(200) NOT NULL,
  "auth" VARCHAR(100) NOT NULL,
  "url" VARCHAR(400),
  "userAgent" VARCHAR(300),
  "fallos" INTEGER NOT NULL DEFAULT 0,
  "ultimoEnvioEn" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "ordenes_avisos_suscripciones_ordenId_endpoint_key" ON "ordenes_avisos_suscripciones"("ordenId", "endpoint");
CREATE INDEX IF NOT EXISTS "ordenes_avisos_suscripciones_ordenId_idx" ON "ordenes_avisos_suscripciones"("ordenId");

CREATE TABLE IF NOT EXISTS "claves_push" (
  "id" SERIAL PRIMARY KEY,
  "publica" TEXT NOT NULL,
  "privada" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

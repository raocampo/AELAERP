-- Módulo Equipos, fase 4 (2026-12-18): trade-in (equipo usado recibido como
-- parte de pago) y reacondicionamiento con costo acumulado por unidad.
-- Idempotente: applySchemaFixes la vuelve a ejecutar en las BD de empresas.

-- Costo acumulado de repuestos y servicios del reacondicionamiento (ya
-- incluido en "costo"; aparte para ver el margen por unidad).
ALTER TABLE "equipos" ADD COLUMN IF NOT EXISTS "costoReparaciones" DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "equipos_tradein" (
  "id"              SERIAL PRIMARY KEY,
  "empresaId"       INTEGER NOT NULL,
  "numero"          INTEGER NOT NULL,
  "clienteId"       INTEGER NOT NULL,
  "equipoId"        INTEGER,
  "productoId"      INTEGER NOT NULL,
  "fecha"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "valorAcordado"   DECIMAL(12,2) NOT NULL,
  "revision"        JSONB NOT NULL DEFAULT '{}',
  "verificacion"    JSONB NOT NULL DEFAULT '{}',
  "declaracion"     JSONB NOT NULL DEFAULT '{}',
  "destino"         VARCHAR(20) NOT NULL DEFAULT 'STOCK',
  "estado"          VARCHAR(15) NOT NULL DEFAULT 'REGISTRADO',
  "anticipoId"      INTEGER,
  "liquidacionId"   INTEGER,
  "observaciones"   TEXT,
  "motivoAnulacion" TEXT,
  "usuarioId"       INTEGER,
  "anuladoPorId"    INTEGER,
  "anuladoEn"       TIMESTAMP(3),
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "equipos_tradein_empresaId_numero_key" ON "equipos_tradein"("empresaId", "numero");
CREATE INDEX IF NOT EXISTS "equipos_tradein_empresaId_estado_idx" ON "equipos_tradein"("empresaId", "estado");
CREATE INDEX IF NOT EXISTS "equipos_tradein_clienteId_idx" ON "equipos_tradein"("clienteId");

CREATE TABLE IF NOT EXISTS "equipos_tradein_fotos" (
  "id"          SERIAL PRIMARY KEY,
  "empresaId"   INTEGER NOT NULL,
  "tradeInId"   INTEGER NOT NULL,
  "nombre"      VARCHAR(200) NOT NULL,
  "mime"        VARCHAR(100) NOT NULL,
  "tamano"      INTEGER NOT NULL,
  "contenido"   BYTEA NOT NULL,
  "usuarioId"   INTEGER,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "equipos_tradein_fotos_tradeInId_idx" ON "equipos_tradein_fotos"("tradeInId");

-- Cobro de la factura con el valor del equipo recibido (forma de pago SRI 15,
-- compensación de deudas) y liquidación de compra emitida como respaldo.
ALTER TABLE "cobros_cliente" ADD COLUMN IF NOT EXISTS "tradeInId" INTEGER;
ALTER TABLE "liquidaciones_compra" ADD COLUMN IF NOT EXISTS "tradeInId" INTEGER;

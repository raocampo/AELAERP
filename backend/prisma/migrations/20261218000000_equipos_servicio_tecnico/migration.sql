-- Módulo Equipos y Servicio Técnico (2026-12-18). Apagado por defecto: se
-- activa por empresa en Configuración del sistema, igual que Mesas y
-- Comandas. Solo agrega tablas y columnas nuevas; no modifica nada existente.
-- Idempotente: scripts/applySchemaFixes.js ejecuta lo mismo en las BDs de tenants.
ALTER TABLE "configuracion_sistema" ADD COLUMN IF NOT EXISTS "equiposHabilitado" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "configuracion_sistema" ADD COLUMN IF NOT EXISTS "equiposOpciones" JSONB;

CREATE TABLE IF NOT EXISTS "equipos_tipos" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "nombre" VARCHAR(80) NOT NULL,
  "plantilla" VARCHAR(30) NOT NULL DEFAULT 'generico',
  "identificadores" JSONB NOT NULL DEFAULT '[]',
  "atributos" JSONB NOT NULL DEFAULT '[]',
  "garantiaMesesNuevo" INTEGER NOT NULL DEFAULT 12,
  "garantiaMesesReacond" INTEGER NOT NULL DEFAULT 3,
  "activo" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "equipos_tipos_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "equipos_tipos_empresaId_nombre_key" ON "equipos_tipos"("empresaId", "nombre");

CREATE TABLE IF NOT EXISTS "equipos" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "equipoTipoId" INTEGER,
  "productoId" INTEGER,
  "identificadorPrincipal" VARCHAR(60) NOT NULL,
  "identificadores" JSONB NOT NULL DEFAULT '{}',
  "atributos" JSONB NOT NULL DEFAULT '{}',
  "marca" VARCHAR(80),
  "modelo" VARCHAR(120),
  "propietario" VARCHAR(10) NOT NULL DEFAULT 'EMPRESA',
  "clienteId" INTEGER,
  "condicion" VARCHAR(20) NOT NULL DEFAULT 'NUEVO',
  "grado" VARCHAR(2),
  "estado" VARCHAR(30) NOT NULL DEFAULT 'EN_STOCK',
  "costo" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "precioSugerido" DECIMAL(12,2),
  "origen" VARCHAR(30) NOT NULL DEFAULT 'INGRESO_MANUAL',
  "fechaVenta" TIMESTAMP(3),
  "garantiaHasta" TIMESTAMP(3),
  "notas" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "equipos_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id"),
  CONSTRAINT "equipos_equipoTipoId_fkey" FOREIGN KEY ("equipoTipoId") REFERENCES "equipos_tipos"("id"),
  CONSTRAINT "equipos_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "clientes"("id")
);
CREATE INDEX IF NOT EXISTS "equipos_empresaId_estado_idx" ON "equipos"("empresaId", "estado");
CREATE INDEX IF NOT EXISTS "equipos_clienteId_idx" ON "equipos"("clienteId");

CREATE TABLE IF NOT EXISTS "equipos_identificadores" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "equipoId" INTEGER NOT NULL,
  "tipo" VARCHAR(30) NOT NULL,
  "valor" VARCHAR(60) NOT NULL,
  CONSTRAINT "equipos_identificadores_equipoId_fkey" FOREIGN KEY ("equipoId") REFERENCES "equipos"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "equipos_identificadores_empresaId_valor_key" ON "equipos_identificadores"("empresaId", "valor");
CREATE INDEX IF NOT EXISTS "equipos_identificadores_equipoId_idx" ON "equipos_identificadores"("equipoId");

CREATE TABLE IF NOT EXISTS "equipos_eventos" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "equipoId" INTEGER NOT NULL,
  "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tipo" VARCHAR(30) NOT NULL,
  "usuarioId" INTEGER,
  "documentoTipo" VARCHAR(30),
  "documentoId" INTEGER,
  "detalle" JSONB,
  "costo" DECIMAL(12,2),
  CONSTRAINT "equipos_eventos_equipoId_fkey" FOREIGN KEY ("equipoId") REFERENCES "equipos"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "equipos_eventos_equipoId_fecha_idx" ON "equipos_eventos"("equipoId", "fecha");

CREATE TABLE IF NOT EXISTS "ordenes_servicio" (
  "id" SERIAL PRIMARY KEY,
  "empresaId" INTEGER NOT NULL,
  "numero" INTEGER NOT NULL,
  "clienteId" INTEGER NOT NULL,
  "equipoId" INTEGER NOT NULL,
  "tipo" VARCHAR(20) NOT NULL DEFAULT 'REPARACION',
  "estado" VARCHAR(20) NOT NULL DEFAULT 'RECIBIDO',
  "prioridad" VARCHAR(10) NOT NULL DEFAULT 'NORMAL',
  "fallaReportada" TEXT NOT NULL,
  "accesoriosRecibidos" TEXT,
  "estadoFisico" TEXT,
  "claveDesbloqueo" TEXT,
  "diagnostico" TEXT,
  "presupuesto" DECIMAL(12,2),
  "aprobado" BOOLEAN,
  "aprobadoPor" VARCHAR(150),
  "fechaAprobacion" TIMESTAMP(3),
  "items" JSONB NOT NULL DEFAULT '[]',
  "tecnicoId" INTEGER,
  "recibidoPorId" INTEGER,
  "fechaPromesa" TIMESTAMP(3),
  "garantiaServicioDias" INTEGER,
  "facturaId" INTEGER,
  "notaVentaId" INTEGER,
  "observaciones" TEXT,
  "motivoAnulacion" TEXT,
  "codigoConsulta" VARCHAR(20) NOT NULL,
  "listoEn" TIMESTAMP(3),
  "entregadoEn" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ordenes_servicio_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id"),
  CONSTRAINT "ordenes_servicio_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "clientes"("id"),
  CONSTRAINT "ordenes_servicio_equipoId_fkey" FOREIGN KEY ("equipoId") REFERENCES "equipos"("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ordenes_servicio_empresaId_numero_key" ON "ordenes_servicio"("empresaId", "numero");
CREATE UNIQUE INDEX IF NOT EXISTS "ordenes_servicio_codigoConsulta_key" ON "ordenes_servicio"("codigoConsulta");
CREATE INDEX IF NOT EXISTS "ordenes_servicio_empresaId_estado_idx" ON "ordenes_servicio"("empresaId", "estado");
CREATE INDEX IF NOT EXISTS "ordenes_servicio_equipoId_idx" ON "ordenes_servicio"("equipoId");

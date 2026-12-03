-- Módulo de Activos Fijos (2026-12-03). Idempotente: también lo ejecuta
-- scripts/applySchemaFixes.js en las BDs de tenants.
CREATE TABLE IF NOT EXISTS "activos_fijos_categorias" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "codigo" VARCHAR(20) NOT NULL,
    "nombre" VARCHAR(150) NOT NULL,
    "vidaUtilAnios" DECIMAL(5,2) NOT NULL,
    "porcentajeValorResidual" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "metodo" VARCHAR(20) NOT NULL DEFAULT 'LINEA_RECTA',
    "depreciable" BOOLEAN NOT NULL DEFAULT true,
    "cuentaActivoId" INTEGER,
    "cuentaDepAcumuladaId" INTEGER,
    "cuentaGastoDepId" INTEGER,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_categorias_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "activos_fijos_categorias_empresaId_codigo_key" ON "activos_fijos_categorias"("empresaId", "codigo");
CREATE INDEX IF NOT EXISTS "activos_fijos_categorias_empresaId_idx" ON "activos_fijos_categorias"("empresaId");

CREATE TABLE IF NOT EXISTS "activos_fijos" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "codigo" VARCHAR(20) NOT NULL,
    "nombre" VARCHAR(200) NOT NULL,
    "descripcion" TEXT,
    "categoriaId" INTEGER NOT NULL,
    "marca" VARCHAR(100),
    "modelo" VARCHAR(100),
    "serie" VARCHAR(100),
    "ubicacion" VARCHAR(150),
    "responsable" VARCHAR(150),
    "centroCostoId" INTEGER,
    "proveedorId" INTEGER,
    "proveedorNombre" VARCHAR(300),
    "compraId" INTEGER,
    "numeroFactura" VARCHAR(20),
    "fechaAdquisicion" TIMESTAMP(3) NOT NULL,
    "fechaInicioDepreciacion" TIMESTAMP(3) NOT NULL,
    "costoAdquisicion" DECIMAL(14,2) NOT NULL,
    "valorResidual" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "vidaUtilMeses" INTEGER NOT NULL,
    "depreciacionAcumuladaInicial" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "origenAlta" VARCHAR(30) NOT NULL DEFAULT 'ADQUISICION',
    "estado" VARCHAR(20) NOT NULL DEFAULT 'ACTIVO',
    "fechaBaja" TIMESTAMP(3),
    "motivoBaja" VARCHAR(500),
    "valorVenta" DECIMAL(14,2),
    "asientoAltaId" INTEGER,
    "asientoBajaId" INTEGER,
    "observaciones" TEXT,
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activos_fijos_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "activos_fijos_categorias"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "activos_fijos_empresaId_codigo_key" ON "activos_fijos"("empresaId", "codigo");
CREATE INDEX IF NOT EXISTS "activos_fijos_empresaId_idx" ON "activos_fijos"("empresaId");
CREATE INDEX IF NOT EXISTS "activos_fijos_categoriaId_idx" ON "activos_fijos"("categoriaId");
CREATE INDEX IF NOT EXISTS "activos_fijos_estado_idx" ON "activos_fijos"("estado");

CREATE TABLE IF NOT EXISTS "activos_fijos_depreciaciones" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activoFijoId" INTEGER NOT NULL,
    "periodo" VARCHAR(7) NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "acumulada" DECIMAL(14,2) NOT NULL,
    "valorLibros" DECIMAL(14,2) NOT NULL,
    "asientoId" INTEGER,
    "anulada" BOOLEAN NOT NULL DEFAULT false,
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "activos_fijos_depreciaciones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activos_fijos_depreciaciones_activoFijoId_fkey" FOREIGN KEY ("activoFijoId") REFERENCES "activos_fijos"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "activos_fijos_depreciaciones_empresaId_periodo_idx" ON "activos_fijos_depreciaciones"("empresaId", "periodo");
CREATE INDEX IF NOT EXISTS "activos_fijos_depreciaciones_activoFijoId_idx" ON "activos_fijos_depreciaciones"("activoFijoId");

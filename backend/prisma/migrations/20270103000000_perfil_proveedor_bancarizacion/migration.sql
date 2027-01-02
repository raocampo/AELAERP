ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS "perfilTributario" JSONB;
ALTER TABLE configuracion_sistema ADD COLUMN IF NOT EXISTS "umbralBancarizacion" DECIMAL(14,2);

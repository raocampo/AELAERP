-- Modo de anulación de facturas (2026-12-15). Res. NAC-DGERCGC25-00000014/17:
-- una factura autorizada se anula en el portal del SRI (hasta el día 7 del mes
-- siguiente) o se compensa con nota de crédito, que NO la anula: sigue vigente
-- y se declara como venta. Idempotente: también lo ejecuta
-- scripts/applySchemaFixes.js en las BDs de tenants.
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "anulacionModo" VARCHAR(20);
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "anulacionSriConfirmadaEn" TIMESTAMP(3);

-- Facturas anuladas antes de este cambio (solo las que aún no tienen modo):
-- sin autorización → NO_AUTORIZADA; con nota de crédito vinculada →
-- NOTA_CREDITO; autorizadas sin nota de crédito → SRI_PENDIENTE (el usuario
-- confirma en AELA si ya la anuló en el portal del SRI).
UPDATE "facturas" f SET "anulacionModo" = CASE
    WHEN COALESCE(f."numeroAutorizacion", '') = '' THEN 'NO_AUTORIZADA'
    WHEN EXISTS (SELECT 1 FROM "notas_credito" n WHERE n."facturaId" = f."id") THEN 'NOTA_CREDITO'
    ELSE 'SRI_PENDIENTE'
  END
WHERE f."anulada" = true AND f."anulacionModo" IS NULL;

-- Ante el SRI siguen vigentes: se les devuelve el estado AUTORIZADO que
-- AELA les había cambiado por ANULADO.
UPDATE "facturas" SET "estadoSri" = 'AUTORIZADO'
WHERE "anulada" = true AND "anulacionModo" IN ('NOTA_CREDITO', 'SRI_PENDIENTE') AND "estadoSri" = 'ANULADO';

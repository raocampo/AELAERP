-- Tarifa diferenciada: no cambia la tarifa habitual de los productos.
ALTER TABLE "configuracion_sistema" ADD COLUMN IF NOT EXISTS "ivaTuristicoOpciones" JSONB;
ALTER TABLE "productos_servicios" ADD COLUMN IF NOT EXISTS "actividadTuristica" VARCHAR(40);
ALTER TABLE "facturas" ADD COLUMN IF NOT EXISTS "subtotal8" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "facturas_compra" ADD COLUMN IF NOT EXISTS "subtotal8" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "liquidaciones_compra" ADD COLUMN IF NOT EXISTS "subtotal8" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- Compras antiguas: el parser agrupaba 8% en subtotal12. Reclasificar solo
-- líneas reconocidas. En una compra solo al 8%, prevalece la cabecera (puede
-- diferir centavos de las líneas); en mezclas, exigir que las bases cuadren.
-- La suma de bases, IVA y total se conserva; no se reescriben los detalles.
WITH bases AS (
  SELECT c.id,
    ROUND(SUM(CASE WHEN d->>'porcentajeIva' = '8' AND d->>'subtotal' ~ '^[0-9]+(\.[0-9]+)?$'
      THEN (d->>'subtotal')::numeric ELSE 0 END), 2) AS base,
    ROUND(SUM(CASE WHEN d->>'porcentajeIva' IN ('12', '14') AND d->>'subtotal' ~ '^[0-9]+(\.[0-9]+)?$'
      THEN (d->>'subtotal')::numeric ELSE 0 END), 2) AS otras
  FROM "facturas_compra" c
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.detalles) = 'array' THEN c.detalles ELSE '[]'::jsonb END) d
  WHERE c."subtotal8" = 0
  GROUP BY c.id
)
UPDATE "facturas_compra" c
SET "subtotal8" = CASE WHEN b.otras = 0 THEN c."subtotal12" ELSE b.base END,
    "subtotal12" = CASE WHEN b.otras = 0 THEN 0 ELSE c."subtotal12" - b.base END
FROM bases b WHERE c.id = b.id AND b.base > 0 AND c."subtotal12" > 0
  AND (b.otras = 0 OR c."subtotal12" = b.base + b.otras);

-- Bajas de inventario por unidad (módulo Equipos): IMEI/series de cada línea.
-- [{ "equipoId": 12, "identificador": "356938035643809" }, ...]
ALTER TABLE "bajas_inventario_items" ADD COLUMN IF NOT EXISTS "series" JSONB;

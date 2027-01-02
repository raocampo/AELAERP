-- Estado del RUC del emisor informado por el SRI (NULL = no verificado).
ALTER TABLE "configuracion_sri" ADD COLUMN IF NOT EXISTS "estadoRucSri" VARCHAR(20);
ALTER TABLE "configuracion_sri" ADD COLUMN IF NOT EXISTS "estadoRucDe" VARCHAR(13);
ALTER TABLE "configuracion_sri" ADD COLUMN IF NOT EXISTS "estadoRucVerificadoEn" TIMESTAMP(3);

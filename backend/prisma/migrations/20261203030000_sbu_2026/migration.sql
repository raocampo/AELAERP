-- SBU 2026 = USD 482 (Acuerdo MDT-2025-195). 480 nunca fue un SBU oficial
-- (2024: 460, 2025: 470): se corrigen los valores por defecto anteriores.
-- La nómina usa el SBU oficial del año del período (utils/sbuEcuador.js).
ALTER TABLE "configuracion_sistema" ALTER COLUMN "sbuEcuador" SET DEFAULT 482.00;
UPDATE "configuracion_sistema" SET "sbuEcuador" = 482.00 WHERE "sbuEcuador" IN (460.00, 470.00, 480.00);

-- Plan Lite: hasta 3 usuarios
UPDATE "empresas" SET "maxUsuarios" = 3
 WHERE lower("plan"::text) = 'lite' AND "maxUsuarios" = 1
   AND ("modulosContratados" IS NULL OR "modulosContratados"::text = '[]');

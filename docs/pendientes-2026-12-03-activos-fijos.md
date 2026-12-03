# Módulo de Activos Fijos — 2026-12-03

## Punto de partida

AELA no tenía módulo de activos fijos ni estaba en pendientes. Solo existían
las cuentas de Propiedad, Planta y Equipo y de depreciación en los planes de
cuentas base y Supercias, y el tipo de gasto `ACTIVO_FIJO` de compras, que
únicamente cambia el código de sustento del ATS (03).

## Diseño

- Va dentro de Contabilidad: plan Pro, `contabilidadHabilitada`,
  `contabilidad.ver` para consultar y `contabilidad.gestionar` para
  registrar. No se agregó flag de módulo ni permisos nuevos.
- Tablas nuevas, sin relaciones Prisma hacia modelos existentes (las cuentas,
  compra, proveedor y asientos se guardan como `Int`):
  - `activos_fijos_categorias`: vida útil, % residual, si se deprecia y sus
    tres cuentas (activo, depreciación acumulada, gasto).
  - `activos_fijos`: ficha, costo, fechas de adquisición e inicio de
    depreciación, vida útil en meses, valor residual, depreciación acumulada
    previa, origen del alta, estado (ACTIVO, DEPRECIADO, BAJA, VENDIDO) y
    asientos de alta y baja.
  - `activos_fijos_depreciaciones`: una fila por activo y mes con su asiento;
    las anuladas quedan marcadas.
- Migración `20261203000000_activos_fijos` idempotente (`IF NOT EXISTS`);
  `applySchemaFixes.js` la ejecuta también en los tenants.

## Reglas contables

- **Línea recta mensual** sobre costo − residual. La cuota del mes k es la
  diferencia entre la base prorrateada a k y a k−1 meses, redondeadas, para
  que la suma cierre exacta en el último mes (sin un mes extra con centavos).
- **Saldo inicial**: la depreciación previa se resta y el activo continúa
  desde `fechaInicioDepreciacion` hasta completar la base. No genera asiento:
  los valores ya están en libros.
- **Asiento mensual único**: Debe gasto / Haber depreciación acumulada,
  agrupado por par de cuentas, fechado el último día del mes, referencia
  `AF-DEP-AAAA-MM`. Cada activo se deprecia mes a mes sin saltos; si falta un
  mes anterior se informa como pendiente y no se deprecia. Se valida que el
  período contable esté abierto (mismo criterio que los asientos manuales).
- **Anulación**: solo el último mes depreciado, con asiento de reverso; se
  bloquea si alguno de esos activos ya fue dado de baja.
- **Alta**: asiento opcional Debe activo / Haber contrapartida. Para una
  compra que se contabilizó como gasto, la contrapartida es esa cuenta y el
  asiento la reclasifica.
- **Baja o venta**: Debe depreciación acumulada, Debe cobro (venta), Haber
  costo del activo, y la diferencia como ganancia (Haber) o pérdida (Debe).
  Se rechaza si hay depreciaciones posteriores a la fecha de baja, y se avisa
  si faltan meses por depreciar antes de ella.
- **Categorías predeterminadas**: vidas útiles máximas del art. 28 del
  Reglamento a la LRTI (inmuebles 20 años, maquinaria y muebles 10,
  vehículos 5, cómputo 3; terrenos no se deprecian). Con el plan base usa
  1.2.01.xxx / 1.2.02.xxx / 5.1.03.001 y crea las cuentas faltantes solo si
  existe su grupo; nunca renombra una cuenta existente (a diferencia de
  `ensureCuentaMovimiento`). Con el plan Supercias usa 10201xx, 1020112 y
  52022101 sin crear nada.

## Archivos

- `backend/utils/activosFijos.js`: cálculo y asientos.
- `backend/routes/activosFijos.js`: API `/api/activos-fijos` (ver `docs/api.md`).
- `backend/prisma/schema.prisma`, migración y `scripts/applySchemaFixes.js`.
- `frontend/src/components/ActivosFijos/`: pestañas Activos, Depreciación y
  Categorías, detalle con tabla proyectada, alta, edición y baja/venta.
- Ruta `/activos-fijos` en `App.jsx` y entrada en el menú Contabilidad.

## Validación

- Backend: 244/244 (20 nuevas en `test/activosFijos.test.js`: períodos,
  cierre exacto de cuotas, residual, secuencia, saldo inicial, baja, asientos
  con BD simulada, categorías en ambos planes).
- PostgreSQL 17 temporal y local: `prisma migrate deploy` de toda la cadena,
  `applySchemaFixes` dos veces sin advertencias y `migrate diff` sin
  diferencias en las tablas nuevas (solo el default de `updatedAt`, igual que
  las tablas existentes).
- Integración HTTP real (40/40): categorías, altas con y sin asiento,
  validaciones, depreciación, duplicado, meses pendientes, anulación y
  regeneración, edición bloqueada, venta con ganancia, Excel, permisos de
  secretaria y bloqueo en plan Medium. Todos los asientos cuadran, la
  numeración no se repite y las cuentas de un activo vendido quedan en cero.
- Interfaz con Edge headless contra esa BD: listado, detalle, proyección,
  baja/venta, alta, depreciación y categorías; registro de un mes y alta con
  asiento desde los botones; sin errores de consola y sin scroll horizontal
  en 390 px.
- Frontend: lint sin errores (20 advertencias previas), 31/31 pruebas, build.

## Pendiente

- Deploy (incluye la migración; en tenants la aplica `applySchemaFixes`).
- No cubre: revaluación y deterioro (NIC 16/36), métodos distintos de línea
  recta, depreciación por centro de costo en el asiento mensual (el centro
  se guarda en el activo y se usa en alta y pérdida), mejoras que aumentan el
  costo de un activo ya depreciándose y casilleros de activos fijos del F104
  (402/412/422, 501/511/521), que siguen siendo manuales.
- Si una empresa ya lleva activos en otro sistema, cargarlos como Saldo
  inicial con su depreciación acumulada al corte.

# Activos Fijos — fase PRO — 2026-12-03

Continuación del módulo publicado el mismo día
(`pendientes-2026-12-03-activos-fijos.md`), con lo que había quedado fuera.

## Implementado

1. **Ajustes de valor** (`activos_fijos_ajustes`), con asiento y
   recálculo de la depreciación:
   - **Mejora** (adición capitalizable): Debe activo / Haber pago.
     Permite ampliar la vida útil restante.
   - **Revaluación** a valor razonable (NIC 16): al alza, Debe activo /
     Haber superávit por revaluación; a la baja, Debe cuenta elegida /
     Haber activo.
   - **Deterioro** (NIC 36): Debe gasto por deterioro / Haber deterioro
     acumulado; **reversión** hasta el deterioro acumulado.
   - El ajuste se aplica al cierre de su mes y exige la depreciación al día
     hasta ese mes. Desde el mes siguiente se deprecia el nuevo valor en
     libros (menos residual) en la vida restante, en tramos que cierran
     exacto.
   - Valor en libros = costo + mejoras ± revaluaciones − depreciación
     acumulada − deterioro.
   - Solo se anula el último ajuste de un activo sin depreciaciones
     posteriores (asiento de reverso). No se anula un mes de depreciación si
     hay un ajuste en ese mes o después.
   - Con ajustes no se editan costo, fechas ni vida útil.
   - La baja retira también el deterioro acumulado.
2. **Depreciación por centro de costo**: el gasto del asiento mensual se
   agrupa por cuenta y centro de costo del activo; la depreciación acumulada,
   solo por cuenta.
3. **Reporte tributario de depreciación** (pestaña nueva + Excel), como
   apoyo para la conciliación del F101:
   - Deducible: hasta costo histórico (con mejoras) / vida útil tributaria
     (art. 28 RLRTI; campo nuevo por categoría, por defecto la contable).
   - No deducible: el exceso sobre ese límite, la parte por revaluación y el
     deterioro no realizado; las reversiones se informan aparte.
4. **Traslados** (`activos_fijos_movimientos`): cambio de ubicación o
   custodio con historial y **acta de entrega-recepción en PDF** (también
   para la asignación vigente). Ubicación y responsable ya no se editan
   directamente; cambian solo por traslado.
5. **Importación desde Excel**:
   - Plantilla con hoja de categorías; acepta fechas de Excel o dd/mm/aaaa
     y montos con coma o punto.
   - Se valida con la misma regla del alta manual; vista previa y luego
     confirmación, todo o nada.
   - Los activos entran como saldo inicial, sin asiento.
6. **F104**: las compras clasificadas como Activo Fijo se separan en
   501/511/521 y se restan de 500/510/520 (el total 509/519/529 no cambia).
   Las ventas de activos fijos (402/412/422) siguen siendo manuales.
7. **Categorías**: cuentas de deterioro acumulado, gasto por deterioro y
   superávit por revaluación.
   - "Crear categorías predeterminadas" también completa esos campos vacíos
     en categorías ya creadas.
   - Plan base: crea 1.2.02.090, 5.1.03.003 y 3.1.02.002 si existe su grupo.
   - Plan Supercias: usa 1020113, 52022301 y 30502.

## Migración

`20261203020000_activos_fijos_pro` (idempotente, también en
`applySchemaFixes.js` para tenants): 4 columnas en categorías y las tablas
`activos_fijos_ajustes` y `activos_fijos_movimientos`.

## Validación

- Backend 270/270. Nuevas pruebas:
  - Tramos tras mejora y deterioro, asientos de cada tipo de ajuste y
    validaciones.
  - Baja con deterioro, anulación, traslado y reporte tributario.
  - Agrupación por centro de costo y casilleros del F104.
- PostgreSQL 17 temporal: cadena completa de migraciones, `applySchemaFixes`
  dos veces sin advertencias y `migrate diff` sin diferencias.
- Integración HTTP real, fase PRO en verde:
  - Categorías completadas, centro de costo en el asiento, ajustes y sus
    validaciones, cuotas recalculadas, anulaciones.
  - Revaluación, venta, acta PDF, reporte en JSON y Excel, importación con
    error y luego exitosa.
  - 10 asientos cuadrados y saldos de cuentas correctos tras las bajas.
- La integración de la fase 1 sigue en verde. Se ajustaron 2 expectativas
  por el cambio intencional: la ubicación solo cambia por traslado.
- Interfaz con Edge headless sin errores de consola:
  - Detalle con ajustes y traslados, formulario de revaluación con vista
    previa.
  - Reporte tributario, importación y categorías.
  - Listado y resumen con costo ajustado y columna de depreciación y
    deterioro que cuadra con el valor en libros.
- Frontend: lint sin errores, 31/31, build.

## Pendiente

- Superávit por revaluación al dar de baja: NIC 16 permite transferirlo a
  resultados acumulados; hoy queda en patrimonio y lo traslada el contador
  con un asiento manual.
- Impuesto diferido: el reporte identifica las diferencias temporarias,
  pero no registra el activo/pasivo por impuesto diferido.
- Métodos distintos de línea recta (no aceptados para deducibilidad sin
  autorización del SRI).

# Compras — revisión del contador en lote (2026-12-16)

## Problema reportado

Al filtrar Compras por RUC o proveedor no se podían seleccionar todas esas facturas
para que el contador las verifique y les dé el check para la declaración; había que
hacerlo factura por factura.

## Qué se implementó

### Backend
- `backend/utils/comprasFiltro.js` (nuevo): un solo lugar para los filtros de Compras.
  - `construirWhereCompras(query, empresaId)`: fechas, búsqueda (proveedor / RUC / número),
    origen, "A revisar (cédula)", tipo de gasto y **declaración** (`CUENTA`, `PENDIENTE`, `NO_CUENTA`).
    Los tres grupos son disjuntos: `NO_CUENTA` = anuladas o gasto personal; `PENDIENTE` = a cédula,
    desde el 2026-01-01, sin check del contador.
  - `estadoDeclaracionCompra(c)`: ANULADA | GASTO_PERSONAL | APROBADA | PENDIENTE | CUENTA (badge por fila).
  - `cambioLote(accion, valor)`: aprobar, quitarAprobacion, gastoPersonal, noGastoPersonal, tipoGasto.
- `GET /api/compras`: usa el mismo filtro; devuelve `estadoDeclaracion` por fila y
  `resumenDeclaracion { cuentan, pendientes, noCuentan }` de todo el filtro; límite 1–200 por página.
- Exportaciones PDF/Excel usan el mismo filtro (incluye el de declaración).
- `POST /api/compras/lote` (permiso `compras.gestionar`): recibe `ids[]` o `filtros`
  (todas las del filtro), máximo 5000, nunca toca anuladas; aprobar/quitar aprobación solo
  cambia facturas a cédula. Registra `UPDATE_LOTE` en auditoría. Responde
  `{ seleccionadas, actualizadas, sinEfecto, mensaje }`.

### Frontend (`ListaCompras.jsx/.css`)
- Casilla por fila y en el encabezado (página); enlace **"Seleccionar las N facturas del filtro"**.
- Barra de acciones: ✅ Aprobar para declaración, ↩ Quitar aprobación, 👤 Gasto personal,
  🏢 No es gasto personal, Tipo de gasto + Clasificar. Confirmación antes de aplicar.
- Resumen del filtro con contadores clicables (✅ cuentan / ⏳ falta check / 🚫 no cuentan).
- Filtro **Declaración** y selector **15/50/100/200 por página**; columna **Declaración** con badge.
- Ayuda: sección "Compras — Clasificación de gastos", apartado "Revisión del contador en lote".

## Pruebas
- `backend/test/comprasFiltro.test.js` (6 pruebas); backend completo 316/316.
- Frontend: lint, vitest 43/43, build OK.
- E2E con navegador real y base temporal: 23 facturas de un RUC (20 a cédula, 3 al RUC) +
  5 de otro proveedor. Filtro por RUC → 15 en página → "Seleccionar las 23" → Aprobar:
  20 actualizadas, 3 sin efecto (ya cuentan), el otro proveedor intacto; resumen pasó de
  "3 cuentan / 20 falta check" a "23 cuentan". Clasificación por ids y auditoría verificadas.

## Pendiente / ideas siguientes
- Probar en producción con un proveedor real del Buzón SRI.
- Posibles mejoras: guardar filtros favoritos del contador; marcar "revisada" sin aprobar;
  exportar solo las seleccionadas.

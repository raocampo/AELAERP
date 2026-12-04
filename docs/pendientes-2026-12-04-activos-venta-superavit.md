# Activos Fijos: superávit en la baja y ventas en el F104 — 2026-12-04

Cierra dos pendientes de las fases anteriores de Activos Fijos y limpia las
advertencias de lint del frontend.

## Implementado

1. **Superávit por revaluación en la baja** (NIC 16 párr. 41)
   - Al dar de baja o vender un activo revaluado, el superávit que sigue en
     patrimonio se traslada a resultados acumulados, sin pasar por el
     resultado del ejercicio: Debe superávit por revaluación / Haber
     resultados acumulados. Va en el mismo asiento de la baja.
   - Superávit del activo = revaluaciones al alza − disminuciones cargadas al
     mismo superávit. Las disminuciones cargadas a otra cuenta (p. ej. a
     gasto) y los ajustes anulados no cuentan.
   - Cuenta sugerida: 3.1.03.002 Resultados Acumulados (plan base) o 30601
     Ganancias Acumuladas (plan Supercias). Si no se indica otra, se usa la
     sugerida.
   - El formulario muestra el superávit e incluye la opción "Trasladar"
     (marcada por defecto) con su cuenta. El detalle del activo dado de baja
     muestra el valor trasladado (campo `superavitTrasladado`).
   - El formulario de baja ahora muestra también el deterioro acumulado.
2. **Ventas de activos fijos en el F104**
   - Al registrar una venta se puede vincular la factura emitida en AELA
     (autorizada, de los últimos 6 meses) y la tarifa de IVA del activo.
     - La tarifa se detecta sola si la factura tiene una sola tarifa.
     - Al elegir la factura se propone el valor de venta.
     - No se acepta un valor mayor que la base de esa tarifa en la factura,
       descontando otros activos ya vinculados a la misma factura.
   - En el F104, esas ventas pasan de 401/411/421 a **402/412/422** (tarifa
     general) y de 403/405 a **404/406/414/416** (tarifa 0%), sin cambiar el
     total 409.
   - Las ventas de activos facturadas fuera de AELA, o sin factura
     vinculada, siguen en 401/403. La tarifa 5% no tiene casillero propio de
     activos y queda en 425.
3. **Lint del frontend: de 20 advertencias a 0**
   - Se eliminó código sin uso:
     - captura del portal en el Buzón SRI;
     - exportación CSV de compras;
     - variables de relleno en productos y en caja chica;
     - parámetro sin uso en restaurante.
   - Se documentaron los bloques `catch` vacíos.
   - En los `useEffect` que corren a propósito solo al abrir o al cambiar de
     registro se dejó un comentario que lo explica, sin cambiar su
     comportamiento. En AuthContext se quitó una dependencia innecesaria de
     `cambiarEmpresa`.

## Base de datos

- Migración `20261205000000_activos_fijos_venta_superavit` (idempotente).
  También está incluida en `applySchemaFixes.js`.
- Campos nuevos en `activos_fijos`: `facturaVentaId`, `tarifaIvaVenta` y
  `superavitTrasladado`, más un índice por `facturaVentaId`.

## API

- `GET /api/activos-fijos/facturas-venta?q=`: facturas autorizadas para
  vincular.
- `GET /api/activos-fijos/cuentas-sugeridas`: ahora incluye
  `resultadosAcumulados`.
- `GET /api/activos-fijos/:id/baja/calculo`: ahora incluye `superavit`.
- `POST /api/activos-fijos/:id/baja`: acepta además `trasladarSuperavit`
  (por defecto true), `cuentaResultadosAcumuladosId`, `facturaVentaId` y
  `tarifaIvaVenta`.

## Verificación

- Pruebas del backend: 286/286. Las nuevas cubren el superávit, la base de
  la factura por tarifa y los casilleros 402 y 404/406 del F104.
- Frontend: 31/31, lint sin advertencias y build correcto.
- PostgreSQL 17 temporal:
  - migración aplicada;
  - fixes aplicados dos veces sin advertencias (290 sentencias);
  - `migrate diff` sin diferencias en las columnas nuevas.
- Integración nueva: 22/22 verificaciones.
  - Terreno revaluado y vendido con factura 0%: asiento cuadrado con el
    traslado de 12.000.
  - Equipo vendido con factura 15%.
  - Rechazos: valor mayor que la base de la factura y factura anulada.
  - Baja sin trasladar el superávit, y baja sin indicar la cuenta (usa la
    sugerida).
  - F104: 401, 402, 403/405, 404/406 y total 409.
- Integraciones de las fases anteriores: OK.
  - La prueba de la fase PRO esperaba que el superávit siguiera en
    patrimonio después de la venta. Se actualizó: ahora queda en 0 y pasa a
    resultados acumulados.
- Interfaz revisada con una captura del formulario de venta (factura
  vinculada, superávit y cuenta sugerida).

## Pendiente

- Impuesto diferido de la revaluación y del deterioro (NIC 12).
- Traslado gradual del superávit mientras se usa el activo (opcional según
  NIC 16; hoy se traslada todo en la baja).
- Registro de bajas de inventario (circular NAC-DGECCGC26-00000006).
- SBU 2027 en diciembre.

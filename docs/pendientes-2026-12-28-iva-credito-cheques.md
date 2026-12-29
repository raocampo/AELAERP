# 28-dic-2026 — IVA en el libro de ventas, venta a crédito y control de cheques

## Estado

Implementado y probado sobre `8361a3d`, y publicado en `main`. Falta probarlo
en producción. Ninguno de los tres cambios necesita migración de base de datos.

## Libro de ventas (PDF)
- Columna **IVA**. Columna «Otras» (bases 5 %, 8 %, 12 % y no objeto) solo
  cuando hay valores, para que bases + IVA cuadren con el total.
- Los totales siguen sumando las facturas anuladas, como antes (por revisar).

## Venta a crédito (factura web)
- Forma de pago «Crédito»: va al SRI como código 20 con plazo (**confirmar con
  el contador** si prefiere el código 01).
- Imprime en XML y RIDE «Forma de venta», «Fecha de vencimiento» y
  «Condiciones de crédito» (texto editable, hasta 300 caracteres; se recuerda
  en el equipo).
- Exige cliente identificado y que sea la única forma de pago; los abonos se
  registran en Cuentas por Cobrar.
- No entra a caja ni a bancos. Cuentas por Cobrar muestra el vencimiento.
- No incluye POS, app móvil ni notas de venta.
- Cuentas por Cobrar sigue listando las ventas de contado sin cobro registrado,
  como antes.

## Control de cheques (Bancos → Control de Cheques)
- Estados: emitido, entregado, posfechado (según la fecha de cobro), pagado,
  protestado y anulado. Filtros, totales, Excel y números sin registrar.
- Anular o protestar devuelve el valor al saldo y reversa el asiento. Si el
  cheque paga una compra, está en un comprobante o en Caja Chica, se anula desde
  allí.
- Los cheques de Cuentas por Pagar y de comprobantes de egreso se registran
  solos (en Cuentas por Pagar hace falta elegir el banco y escribir el número).
- Los cheques anulados antes de este cambio no devolvieron el saldo: revisarlos
  en el Libro de Bancos.

## Validación
Backend 535/535, integración con PostgreSQL 14/14, web 104/104, lint y
compilación. No se probaron las pantallas en un navegador ni en producción.

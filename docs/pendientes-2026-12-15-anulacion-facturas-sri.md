# Anulación de facturas y notas de crédito según el SRI — 2026-12-15

## Problema reportado

El usuario anuló una factura autorizada. AELA generó la nota de crédito,
pero en el SRI la factura no quedó anulada, y al declarar los datos no
cuadraban con lo que tenía el SRI.

## Norma oficial verificada

Se leyó el texto de la **Res. NAC-DGERCGC25-00000014** (R.O. 3er Supl. 70,
30-jun-2025), en su PDF del sitio del SRI, y de su reforma, la
**NAC-DGERCGC25-00000017** (R.O. 3er Supl. 92, 30-jul-2025):

- **Art. 2**: una factura electrónica se anula **en línea** (portal del SRI
  o Facturador SRI) o **mediante nota de crédito**. El SRI no ofrece un
  servicio web de anulación: la anulación en línea la hace el emisor en el
  portal.
- **Art. 3**:
  - En línea se puede anular hasta el **día 7 del mes siguiente** a la
    emisión. Si ese día es de descanso o feriado, hasta el siguiente día
    hábil. La reforma 00000017 cambió el plazo del día 10 al día 7, para
    comprobantes emitidos desde el 01-ago-2025.
  - Después de ese plazo, **solo con nota de crédito**.
  - Las facturas a **consumidor final** no se anulan ni admiten nota de
    crédito (desde el 01-ene-2026).
- **Art. 4**: las **facturas no requieren aceptación** del receptor. Sí la
  requieren las notas de crédito, las notas de débito y las retenciones,
  con 5 días hábiles para aceptar.
- **Art. 5** (reformado): las notas de crédito solo se emiten en los casos
  del Reglamento de Comprobantes de Venta (anular operaciones, aceptar
  devoluciones, conceder descuentos). Ya no hay plazo de 12 meses.

Consecuencia: **una nota de crédito no anula la factura en el SRI**. La
factura sigue vigente y la nota de crédito es otro comprobante que la
compensa. Ambas se declaran: la factura en su mes y la nota de crédito en
el mes en que se emite.

## Causa en AELA

Al anular una factura autorizada, AELA emitía la nota de crédito, pero
además marcaba la factura como anulada (`anulada = true` y
`estadoSri = ANULADO`). Con eso:

- **ATS**: la factura salía de `<ventas>` y se informaba en `<anulados>`
  aunque seguía vigente en el SRI. Además, la nota de crédito se restaba
  como tipo 04, así que la venta quedaba descontada dos veces.
- **F104**: la factura y su nota de crédito desaparecían juntas. Las ventas
  brutas no coincidían con las del SRI.
- **F104**: las notas de crédito se tomaban solo de las facturas del mismo
  mes. Una nota de crédito de este mes sobre una factura de un mes anterior
  nunca se descontaba.
- **F101**: no restaba ninguna nota de crédito.
- **Plazo**: AELA cortaba el día 7 a las 00:00, es decir el día 6, y no
  consideraba los fines de semana.

## Corrección implementada

1. **Modo de anulación por factura** (`facturas.anulacionModo`):

   | Modo | Cuándo | Ante el SRI | En F104/ATS |
   |---|---|---|---|
   | `NO_AUTORIZADA` | nunca se autorizó | no existe | fuera |
   | `NOTA_CREDITO` | se compensó con nota de crédito | **vigente** | venta de su mes; la NC se resta en su mes |
   | `SRI_PENDIENTE` | se eligió anular en el portal y aún no se confirma | **vigente** | venta (con aviso en el F104) |
   | `SRI` | el usuario confirmó que la anuló en el portal | anulada | fuera de ventas; en `<anulados>` del ATS |

   En todos los casos AELA revierte la venta (inventario, caja, bancos y el
   asiento, o el asiento de la NC), porque la operación no se realizó. Lo
   que cambia es solo la parte tributaria.
2. **Anular** (detalle y listado de facturas):
   - Si está dentro del plazo, se muestra la fecha límite y se elige entre
     emitir la nota de crédito o anularla en el portal del SRI.
   - Fuera de plazo solo queda la nota de crédito.
   - El plazo es el día 7 del mes siguiente, inclusive. Si cae en sábado o
     domingo pasa al lunes. Los feriados no se conocen: anule antes si el
     día 7 es feriado.
3. **Anulación pendiente en el SRI**: el detalle de la factura muestra un
   aviso con la fecha límite y dos acciones:
   - **Confirmar anulación en el SRI**
     (`POST /api/facturas/:id/confirmar-anulacion-sri`).
   - **Emitir nota de crédito** (`POST /api/facturas/:id/anular-con-nc`),
     para cuando venció el plazo o no se alcanzó a anular. No duplica el
     reverso contable.
4. **F104**:
   - Incluye las facturas vigentes en el SRI.
   - Resta las notas de crédito **autorizadas en el mes**, sean de facturas
     de ese mes o de meses anteriores, separando su base por tarifa según
     sus propias líneas.
   - Avisa cuando hay anulaciones pendientes en el SRI.
5. **F101**: resta las notas de crédito autorizadas del año.
6. **ATS**: en `<anulados>` solo van las facturas anuladas en el portal del
   SRI. Las compensadas con nota de crédito siguen en `<ventas>` (tipo 18)
   y la nota de crédito va como tipo 04.
7. **Listado**: el filtro "Anulado" muestra todas las anuladas y el filtro
   "Autorizado" solo las vigentes. La etiqueta dice cómo se anuló cada una:
   "Anulada con NC", "Anular en el SRI" o "Anulada en el SRI".
8. **API externa** (`POST /api/ext/v1/facturas/anular`, la que usa AVALAB):
   ya registraba facturas anuladas en el SRI. Ahora guarda el modo `SRI`.

## Facturas anuladas antes de este cambio

La migración `20261215000000_facturas_modo_anulacion` (idempotente, incluida
en `applySchemaFixes.js`) clasifica las facturas ya anuladas:

- **con nota de crédito vinculada** → `NOTA_CREDITO`, y su estado vuelve a
  `AUTORIZADO`. Es el caso del problema reportado: ahora se declaran igual
  que en el SRI.
- **autorizadas sin nota de crédito** → `SRI_PENDIENTE`. Antes se le pedía
  al usuario que las anulara en el portal, pero AELA no sabe si lo hizo.
  **Hay que revisarlas una por una**: confirmar las que sí se anularon en el
  SRI o emitir la nota de crédito. Mientras tanto cuentan como venta.
- **nunca autorizadas** → `NO_AUTORIZADA` (sin cambios).

**Efecto en declaraciones ya presentadas**: al recalcular en AELA un mes
anterior, sus ventas pueden subir, porque ahora incluyen las facturas
compensadas con nota de crédito y las anulaciones sin confirmar. Ese
resultado coincide con lo que registra el SRI. Si una declaración
presentada se hizo con los valores anteriores de AELA, conviene revisarla
con el contador para ver si necesita una sustitutiva.

## Verificación

- Backend: 296/296 pruebas.
  - Nuevas: plazo del día 7 con fin de semana y cruce de año, hora de
    Ecuador, base de la NC por tarifa.
- Frontend: 34/34 pruebas (3 nuevas del plazo), lint sin advertencias y
  build correcto.
- Integración contra PostgreSQL temporal: 25/25.
  - NC forzada fuera de plazo; la factura queda vigente.
  - F104 de noviembre y diciembre.
  - Pendiente → confirmar; pendiente → NC sin duplicar el reverso.
  - Factura no autorizada.
  - Filtros del listado.
  - F101.
  - Migración de anulaciones antiguas, aplicada dos veces.
- XML del ATS:
  - noviembre: la factura con NC sigue en ventas, sin anulados;
  - diciembre: la anulada en el SRI va en `<anulados>` y la NC como tipo 04.
- `totalVentas` del ATS sigue en 0.00 a propósito: las ventas electrónicas
  no se suman al talón (ficha técnica, validado con el DIMM el 10-nov).

## Pendiente

- Revisar en producción las facturas que queden como **"Anular en el SRI"**
  después del despliegue (anulaciones antiguas sin nota de crédito) y
  confirmarlas o emitir su nota de crédito.
- Consultar automáticamente en el SRI si un comprobante fue anulado.
  Hoy se confirma a mano, porque el servicio web de autorización no informa
  anulaciones de forma documentada.
- Feriados nacionales y locales en el cálculo del plazo (hoy solo fines de
  semana).

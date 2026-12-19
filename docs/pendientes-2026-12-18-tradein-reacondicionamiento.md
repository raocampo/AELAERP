# Fase 4 del módulo Equipos: trade-in y reacondicionamiento (2026-12-18)

Implementa los puntos §6.6 (trade-in) y §6.7 (reacondicionamiento) de
`plan-2026-12-17-modulo-equipos-servicio-tecnico.md`.

## 1. Qué se hizo

### Trade-in (equipo usado como parte de pago)

- Nueva pantalla *Equipos y Servicio Técnico → Trade-in (equipos usados)*:
  lista, nuevo y detalle (`/equipos/trade-in`). La API está en `/api/trade-in`.
- **Requisitos para registrar uno:**
  - el cliente está identificado (no consumidor final);
  - el producto se vende con IMEI / serie y tiene un tipo de equipo;
  - el valor es mayor que 0;
  - la revisión está completa (10 puntos). La **cuenta liberada** (iCloud/Google) es crítica: si falla, no se recibe;
  - la verificación de robo es *LIMPIO* con su fuente. *NO_APLICA* solo vale para tipos sin IMEI, y *REPORTADO* bloquea;
  - el cliente aceptó la declaración de procedencia. El texto se edita en *Configuración → Equipos*.
- **Qué hace al registrar:**
  - el equipo entra como *Usado / En stock* o pasa a *En reacondicionamiento*, con origen `TRADE_IN` y costo = valor acordado;
  - se registra la entrada al kárdex (`TI-n`) y se promedia el costo del producto;
  - se crea un **anticipo de cliente** (método `tradein`) con el asiento D Inventario / C 2.1.05.001 Anticipos de Clientes.
- **Acta PDF:** revisión, verificación, declaración y firmas. Las fotos se
  suben desde el detalle.
- **Al facturar** (POS y Facturación) al mismo cliente aparece el saldo del trade-in:
  - se aplica como forma de pago SRI **15 (compensación de deudas)**;
  - dentro de la transacción de la factura se crea un cobro `compensacion` con el asiento D 2.1.05.001 / C CxC, y baja el saldo del anticipo;
  - no cuenta como efectivo de la caja ni en el desglose del dashboard;
  - si se anula la factura, se revierte el cobro y el saldo vuelve al cliente.
- **Liquidación de compra:** se emite desde el trade-in si el vendedor no tiene
  RUC. Requiere plan Medium/Pro y el módulo de liquidaciones activo.
  - Va con IVA 0 % y pago 15.
  - No genera un asiento propio, porque el del trade-in ya registró el inventario.
  - La ruta de liquidaciones se refactorizó en `emitirLiquidacionCompra()`.
- **Anular un trade-in** solo se puede si:
  - el saldo no se usó en ninguna factura;
  - no hay una liquidación vigente;
  - el equipo sigue en stock o en reacondicionamiento, sin costos agregados.

  Al anular, el equipo pasa a baja y se libera el IMEI, sale del kárdex, y el asiento del anticipo se revierte.
- Permiso nuevo `tradein.aprobar`: administrador, supervisor, facturador y
  secretaria.
- Opción `tradeInHabilitado`: viene activa por defecto con el módulo y se puede apagar.

### Reacondicionamiento

- Desde la ficha de un equipo en stock: *Reacondicionar*. El estado
  *En reacondicionamiento* ya no se elige en «Cambiar estado».
- **Repuesto:** sale del inventario a su costo (kárdex) y sube el costo de la unidad. Se revalúa el costo promedio del producto del equipo.
- **Servicio:** suma solo al costo de la unidad (`equipos.costoReparaciones`).
- **Terminar:** si quedó reacondicionado se elige el grado (A/B/C) y la condición pasa a *Reacondicionado*. Si no, conserva su condición. En los dos casos vuelve a stock.

### Corrección de paso

- `routes/anticipos.js` pasaba el nombre del modelo como texto a la
  numeración (`modelo: 'anticipos_cliente'`), así que el número del anticipo no
  se calculaba bien. Ahora pasa el modelo de Prisma.

## 2. Supuestos a validar con el contador

1. La forma de pago **15 – compensación de deudas** en la factura por el valor
   del equipo recibido.
2. La **liquidación de compra con IVA 0 %**: bien usado comprado a una persona sin RUC.
3. Las cuentas: inventario (`codigoCuentaInventario`, por defecto 1.1.04.001)
   y **2.1.05.001 Anticipos de Clientes** como puente entre la recepción y la
   factura.
4. Los **servicios externos** de reacondicionamiento suben el costo de la unidad,
   pero no generan un asiento propio. El gasto se registra con la compra del
   servicio.

## 3. Limitaciones

- El saldo se aplica solo en **factura**: no en nota de venta y no sin conexión.
- Una factura puede aplicar varios trade-in del mismo cliente, pero solo si
  coincide la identificación del comprador.
- El cobro de compensación no se puede anular desde CxC; se revierte al anular
  la factura.

## 4. Archivos principales

- **Migración:** `20261222000000_equipos_tradein` (`equipos_tradein`, `equipos_tradein_fotos`, `equipos.costoReparaciones`, `tradeInId` en cobros y liquidaciones).
- **Backend:** `utils/equiposTradeIn.js`, `utils/pdfTradeIn.js`, `routes/equiposTradeIn.js`, `routes/facturas.js`, `routes/liquidacionesCompra.js`, `routes/equipos.js`, `utils/contabilidad.js`, `utils/formasPago.js`.
- **Frontend:** `Equipos/NuevoTradeIn.jsx`, `ListaTradeIn.jsx`, `DetalleTradeIn.jsx`, `PagoTradeIn.jsx`, `FichaEquipo.jsx`, POS y FormFactura.
- **Pruebas:** `backend/test/equiposTradeIn.test.js` (12 pruebas). La suite completa pasa 397/397.

# 2026-12-22 — App 1.2.2: cobro con apps financieras (De Una, Ahorita…)

El POS web ya permitía cobrar con las apps de los bancos; la app móvil no.

## Lo que faltaba o fallaba en la app

| Antes | Ahora |
|---|---|
| Factura: solo efectivo, tarjetas y transferencia | Igual que la web: Efectivo, **App financiera** (SRI 17, `uid: 'APP'`), Transferencia (`TRF`, SRI 20), Tarjeta débito/crédito, Cheque (`CHQ`, SRI 20) |
| Factura con tarjeta: el servidor la rechazaba («Debe seleccionar una cuenta bancaria…») porque la app no enviaba `bancoId` | La app pide la cuenta donde entra el dinero (app, transferencia, tarjeta); con una sola cuenta se elige sola |
| Nota de venta «Aplicaciones»: el servidor la contaba como **efectivo** (entraba a la caja) | Valor «Aplicaciones (Ahorita/De Una)» como en la web: va al banco elegido |
| Transferencia en factura como SRI 20 sin cuenta (no llegaba a Bancos) | `TRF` con cuenta y N° de comprobante |
| Cobro del vendedor: efectivo o transferencia | También «App financiera» (el servidor la registra como transferencia a la cuenta elegida) |

App financiera: elegir De Una (Banco Pichincha), Ahorita (Banco de Loja) u «Otra» (se escribe el nombre) y el código de la transacción (opcional). Se guarda en la referencia del pago: «De Una ABC123».

## Archivos

- `mobile/utils/formasPago.ts` — formas de pago, clasificación igual a `backend/utils/formasPago.js`, validación y armado de `pagos` para factura y nota de venta.
- `mobile/components/DetallePago.tsx` — app + código, N° de comprobante, cuenta bancaria (`GET /bancos`, permiso `bancos.consultar` que tienen cajero, facturador y vendedor).
- `mobile/app/(tabs)/pos/checkout.tsx`, `facturas/nueva.tsx`, `vendedor/cobro.tsx`; `app.json` 1.2.2.

## Para probar

- Cobrar en el POS de la app con «App financiera» → De Una, elegir la cuenta: la factura sale con forma de pago 17 y el movimiento aparece en Bancos.
- Nota de venta con «App financiera»: no debe sumar al efectivo de la caja diaria.
- Si no hay cuentas bancarias registradas, la app lo avisa: crearlas en la web (Bancos).

## App 1.2.3: cantidad con el teclado numérico

Pedido del usuario: con cantidades grandes los botones − / + no alcanzan.

- `mobile/components/CantidadInput.tsx`: − [cantidad] +; la cantidad se toca y se escribe con el teclado numérico (acepta decimales con punto o coma, hasta 3, p. ej. 1,5 kg). Se aplica al pulsar Listo o al salir del campo; vacío/cero/inválido vuelve al valor anterior.
- En POS, Nueva factura (antes solo subía tocando otra vez el producto), comanda del restaurante (− hasta 0 quita el plato, como antes) y pedido del vendedor.
- Probar: en el POS escribir 120 en la cantidad de un producto, pulsar Listo y revisar el total.

## App 1.2.4: venta cerrada al cobrar e «Imprimir» / «Enviar por WhatsApp»

- **El carrito del POS nunca se vaciaba**: después de cobrar, al tocar «POS» (o incluso «Nueva venta») aparecía la misma venta y se podía facturar dos veces. Ahora el cobro avisa (`mobile/utils/ventaPOS.ts`) y el POS vacía el carrito y vuelve a Consumidor final; la pestaña POS usa `popToTopOnBlur` para volver a la venta y no al recibo.
- Pantalla de éxito (POS y Nueva factura): **«Imprimir recibo»** (térmica; sin impresora, el menú del sistema) y **«Enviar por WhatsApp»** (`mobile/components/EnviarWhatsApp.tsx`):
  - factura: abre WhatsApp con «Su factura … por $… está disponible aquí: <enlace>» al celular escrito (opcional; sin número se elige el contacto). El servidor ahora devuelve `enlacePublico` al crear la factura (`POST /api/facturas`).
  - nota de venta: comparte el PDF del recibo (se elige WhatsApp).
- Probar: cobrar, tocar «POS» → carrito vacío; enviar una factura a su propio WhatsApp y abrir el enlace.

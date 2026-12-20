# Plan — AELA Tienda (comercio electrónico conectado al ERP) — 2026-12-20

**Estado:** PLAN. No hay nada implementado. Las decisiones del final hay que tomarlas antes de empezar.

**Objetivo:** una tienda en línea que se venda en dos formas:

- **AELA Tienda sola**, para negocios que solo quieren vender por internet;
- **AELA ERP + Tienda**, como un solo producto, donde el pedido web factura, descuenta stock y contabiliza solo.

---

## 1. Recomendación principal

**Una sola plataforma, no dos sistemas.** La tienda es un módulo más de AELA (`tiendaHabilitada`), igual que Restaurante o Equipos. Cada plan activa los módulos que corresponden:

| Producto que se vende | Módulos activos |
|---|---|
| AELA ERP (hoy) | los del plan Lite/Medium/Pro |
| **AELA Tienda sola** | catálogo, inventario básico, clientes, pedidos web, cobros. Facturación electrónica opcional (si el negocio tiene firma) |
| **AELA ERP + Tienda** | todo lo del plan ERP más la tienda, con descuento por paquete |

Ventajas:

- Un solo código, una sola base por cliente y un solo inicio de sesión.
- El que empieza solo con la tienda se pasa al ERP sin migrar datos; es la venta adicional natural.
- Se reutiliza lo que ya funciona en producción:

| Ya existe en AELA | Uso en la tienda |
|---|---|
| Productos, stock, IVA por producto, paquetes | Catálogo y stock en línea (el mismo stock del POS) |
| Campos del menú digital (`categoriaMenu`, `descripcionMenu`, `imagenMenuUrl`, `visibleEnMenu`) | Base de la ficha del producto web (hay que ampliarla) |
| Emisión de factura electrónica + cola SRI + RIDE por correo + página pública `/comprobante` | Factura automática del pedido pagado |
| Cobros, anticipos (saldo a favor), bancos, asientos | Pago del pedido contabilizado solo |
| PayPhone y Stripe (hoy para suscripciones) | Pago con tarjeta en el checkout |
| Páginas públicas por *slug* (menú por QR, estado de orden, comprobante) | Patrón de la tienda pública sin sesión |
| Notificaciones (campana, correo, push del navegador) | Aviso de pedido nuevo al negocio; avisos de estado al comprador |
| API externa con *API key* (AVALAB) | Conectores futuros (WooCommerce, Shopify) |
| Multiempresa / tenants, monitoreo de errores, pruebas de integración en el CI | Base de operación |

**No recomiendo integrarse primero con Shopify o WooCommerce.** Eso vende la tienda de otro y deja a AELA como back-office. Los conectores van en una fase posterior, para clientes que ya tienen tienda.

---

## 2. Cómo se ve para el comprador y para el negocio

**Comprador** (sin crear cuenta):

1. Recorre el catálogo con categorías, búsqueda, fotos y stock disponible.
2. Arma el carrito y va al checkout.
3. Ingresa sus datos: nombre, cédula o RUC (para la factura), correo y teléfono.
4. Elige la entrega: retiro en local o envío.
5. Elige el pago: tarjeta (PayPhone), transferencia con foto del comprobante, o pago contra entrega / en local.
6. Recibe:
   - la confirmación por correo;
   - un enlace de seguimiento del pedido, igual al de la orden de servicio, con avisos push en su celular;
   - la factura electrónica cuando el pago se confirma.

**Negocio** (en AELA):

- Pestaña **Tienda en línea**:
  - configuración: nombre, logo, colores, políticas, envíos y métodos de pago;
  - catálogo: qué productos se publican, fotos y descripción;
  - **pedidos** en pestañas por estado, como el taller: Nuevos, Por confirmar pago, Preparando, Enviados, Entregados, Cancelados.
- Pedido nuevo → aviso en la 🔔, por correo y push.
- Pago confirmado →
  - **con ERP**: factura electrónica automática, descuento de stock, cobro y asiento;
  - **sin ERP**: registro del pago y del comprobante.

---

## 3. Diseño técnico (resumen)

### Datos (tablas nuevas, por empresa)

- `tienda_config`: nombre, slug público, logo, colores, dominio propio, políticas, mensajes, métodos de pago activos, zonas y tarifas de envío, mínimo de compra.
- Productos (columnas nuevas): `visibleEnTienda`, `slugWeb`, `descripcionLarga`, `imagenes` (JSON con varias fotos), `precioWeb` (opcional; si no hay, el precio normal), `destacado`. **Variantes** (talla/color) en la fase 3.
- `pedidos_web`:
  - número;
  - datos del comprador y snapshot de ítems y precios;
  - totales con IVA, entrega y método de pago;
  - estado: `PENDIENTE_PAGO` → `PAGADO` → `PREPARANDO` → `ENVIADO`/`LISTO_RETIRO` → `ENTREGADO`, o `CANCELADO`;
  - `facturaId`, `clienteId`, código de seguimiento.
- `pedidos_web_pagos`: proveedor, referencia, estado y datos del *webhook* firmado.
- `reservas_stock`: unidades apartadas por un pedido pendiente de pago, con vencimiento (p. ej. 30 min). Evitan vender en la web lo que el POS ya vendió.

### API

- **Pública** (`/api/tienda-publica/:slug`, sin sesión, con límite por IP): catálogo, producto, cotizar carrito, crear pedido, estado del pedido, subir comprobante, *webhook* de pago.
- **Privada** (`/api/tienda`, con permisos nuevos `tienda.ver` / `tienda.gestionar`): configuración, catálogo y pedidos.
- Reglas firmes:
  - **el precio y el IVA siempre se recalculan en el servidor**;
  - pedido idempotente (no se duplica con doble clic);
  - el *webhook* de pago se verifica con firma y es idempotente;
  - el stock se valida al reservar y al confirmar.

### Factura automática

- Hoy la emisión vive dentro de `routes/facturas.js`. Hay que extraerla a un servicio reutilizable, `emitirFactura()`, con la misma transacción de secuencial, inventario, caja y bancos. La usarían la ruta actual y la tienda.
- Es el cambio más delicado: toca la facturación en producción. Lo cubrirían las pruebas de integración contra PostgreSQL que ya corren en el CI.

### Vitrina (la página que ve el comprador)

| Opción | A favor | En contra |
|---|---|---|
| **A. Dentro de la app actual** (rutas públicas `/tienda/:slug`, como el menú) | Rápida de construir, mismo despliegue | Google indexa peor una SPA; vistas previas en redes solo con el truco del HTML generado (ya usado en `/estado-orden`) |
| **B. App aparte** (Next.js o Astro en Vercel), con la API pública de AELA | Buen SEO, rápida, dominio propio por tienda (`mitienda.com` o `mitienda.aela…`) | Un proyecto más que mantener |

**Recomendación:**

- Empezar con la **A** para validar con clientes reales: en Ecuador mucha venta llega por WhatsApp e Instagram, y ahí basta con buena vista previa.
- Diseñar la API para que la **B** la reemplace en la fase 3 sin tocar el backend.

### Pagos (Ecuador)

- **PayPhone** para tarjeta, porque ya está integrado para suscripciones. Hay que revisar su comisión vigente y el tiempo de acreditación antes de ofrecerlo.
- **Transferencia** con comprobante subido por el comprador y confirmación manual. Más adelante se puede conciliar con el Libro de Bancos.
- **Contra entrega / en local.**
- Más adelante, según comisiones y demanda: Kushki, Datafast, De Una.

### Envíos

- Fase 1: retiro en local y envío propio con tarifa por zona o ciudad.
- Fase 3: guía de Servientrega u otro operador. Primero a mano; después por su API, si la ofrecen.

---

## 4. Fases

| Fase | Contenido | Resultado |
|---|---|---|
| **0. Base** | Módulo `tiendaHabilitada` y planes; tablas; campos web del producto; configuración de la tienda; permisos | Se puede preparar una tienda (aún no pública) |
| **1. MVP vendible** | Vitrina pública (opción A), carrito, checkout con retiro/envío propio, transferencia y contra entrega; pedidos en pestañas; reservas de stock; avisos por campana, correo y push; factura **desde el pedido con un botón** | Primer cliente vendiendo |
| **2. Cobro y factura automáticos** | PayPhone en el checkout con *webhook*; `emitirFactura()` compartido; factura automática al pagar (ERP + Tienda); cupones simples | El paquete ERP + Tienda funciona solo de punta a punta |
| **3. Crecimiento** | Variantes (talla/color); vitrina SSR (opción B) con SEO y dominio propio; envíos por operador; reportes de ventas web; recuperar carritos abandonados por correo | Tienda competitiva |
| **4. Conectores** | WooCommerce y Shopify (stock y precios hacia ellos, pedidos hacia AELA con factura), catálogo para Facebook/Instagram | Clientes que ya tienen tienda |

Cada fase se entrega con pruebas de integración contra PostgreSQL (checkout, reserva, pago, factura, anulación), como las del taller.

---

## 5. Aspectos legales y tributarios (validar con el contador y con un abogado)

- **Factura electrónica** de toda venta en línea. Revisar el monto máximo permitido para "consumidor final" y pedir siempre la cédula o RUC por encima de él.
- **Precios con IVA incluido** visibles para el consumidor (Ley Orgánica de Defensa del Consumidor).
- **Derecho de devolución en compras a distancia** (Ley Orgánica de Defensa del Consumidor): plazo y condiciones en las políticas de la tienda.
- **Ley Orgánica de Protección de Datos Personales**: aviso de privacidad, consentimiento en el checkout, finalidad y conservación de los datos del comprador.
- **Ley de Comercio Electrónico**: términos y condiciones visibles y aceptados.

---

## 6. Decisiones que necesito antes de empezar

1. **Primer tipo de negocio objetivo**: tecnología y celulares (aprovecha el módulo Equipos: IMEI y garantía en la factura), ferretería, ropa u otro. Define si las **variantes** suben a la fase 1.
2. **Tienda sola**: ¿exige facturación electrónica desde el día 1 (el negocio necesita firma) o puede vender solo con nota de venta o comprobante interno al inicio?
3. **Vitrina**: ¿opción A (rápida, dentro de AELA) para el MVP, como recomiendo, o directo la B?
4. **Pagos del MVP**: ¿transferencia y contra entrega primero, PayPhone en la fase 2? ¿O PayPhone desde el inicio?
5. **Precios de venta**: valor mensual de Tienda sola y del paquete ERP + Tienda. Sugerencia: **sin comisión por venta**, como argumento frente a otras plataformas.
6. **Dominios**: ¿subdominio por tienda bajo un dominio de CorpSimtelec, dominio propio del cliente, o ambos?

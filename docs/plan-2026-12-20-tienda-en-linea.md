# Plan — AELA Tienda (comercio electrónico independiente, conectable a AELA ERP) — 2026-12-20

**Estado:** PLAN. No hay nada implementado. El usuario está preparando las respuestas de la sección 7 y revisará diseños de tiendas antes de empezar.

**Condición del usuario (2026-12-20):** la tienda debe funcionar **sola**. Si después el cliente quiere unirla con AELA, solo se conecta; no hay que migrar nada ni rehacer la tienda.

**Objetivo:** un producto de comercio electrónico que se venda de dos formas:

- **AELA Tienda sola**: catálogo, carrito, pedidos y cobros propios, sin el ERP.
- **AELA Tienda + AELA ERP**: la misma tienda con el conector activado. Productos, precios y stock vienen del ERP; el pedido pagado vuelve al ERP con factura electrónica, descuento de stock, cobro y asiento.

---

## 1. Recomendación principal

**AELA Tienda es un producto propio, con su propia base de datos, y se une a AELA ERP por un conector** (API con clave), que el cliente activa cuando quiera.

| | Tienda sola | Tienda + ERP (conector activo) |
|---|---|---|
| Productos, precios, stock | Se administran en la tienda | Vienen de AELA ERP (sincronización) |
| Pedidos y clientes | En la tienda | En la tienda y copiados al ERP |
| Factura | Opcional: comprobante interno, o factura si el negocio configura su firma | AELA ERP emite la factura electrónica del pedido pagado |
| Inventario y contabilidad | Stock básico de la tienda | Los lleva AELA ERP |

**Por qué separado y no un módulo dentro del ERP:**

- Cumple la condición: se vende, se instala y se cancela sin depender del ERP.
- **Unir = pegar una clave de AELA ERP** en la configuración de la tienda. Sirve también para quien ya tiene AELA ERP en otra cuenta o instancia: no hay que juntar bases.
- La misma API que usa el conector deja abiertas dos puertas a futuro:
  - conectar AELA Tienda con otro ERP;
  - conectar AELA ERP con otras tiendas (WooCommerce, Shopify).

  Es la misma idea que ya funciona con AVALAB.
- La tienda puede tener su propio despliegue, con buen SEO y dominio propio, sin cargar al ERP.

**Costo de separar:** un segundo proyecto que mantener. Se reduce usando el mismo stack (Node, Prisma, PostgreSQL y React o Next.js), las mismas prácticas (pruebas de integración en el CI, monitoreo de errores) y reutilizando código: avisos push y correo, pagos PayPhone, factura electrónica vía ERP.

---

## 2. Cómo se ve

**Comprador** (sin crear cuenta):

1. Recorre el catálogo con categorías, búsqueda, fotos y disponibilidad.
2. Arma el carrito y va al checkout.
3. Ingresa sus datos: nombre, cédula o RUC (para la factura), correo y teléfono.
4. Elige la entrega: retiro en local o envío.
5. Elige el pago: tarjeta (PayPhone), transferencia con foto del comprobante, o contra entrega.
6. Recibe:
   - la confirmación por correo;
   - un enlace de seguimiento con avisos push en su celular, el mismo mecanismo gratuito del taller;
   - la factura, si corresponde.

**Negocio** (panel de la tienda):

- **Configuración**: nombre, logo, colores, dominio, políticas, envíos y pagos.
- **Catálogo**: productos, fotos, categorías, destacados y, en la fase 3, variantes.
- **Pedidos** en pestañas por estado: Nuevos, Por confirmar pago, Preparando, Enviados, Entregados, Cancelados.
- **Avisos** de pedido nuevo por campana, correo y push.
- **Sección «Conectar con AELA ERP»**: pegar la clave, elegir la empresa y probar la conexión.

---

## 3. El conector con AELA ERP

En AELA ERP: ampliar la API externa (`/api/ext/v1`, la de AVALAB) con una **versión para tiendas**, protegida por una clave propia de cada conexión.

| Sentido | Qué viaja | Cuándo |
|---|---|---|
| ERP → Tienda | Productos publicables (código, nombre, precio con IVA, tarifa IVA, stock disponible, fotos) | Al conectar (carga inicial) y luego cambios cada pocos minutos o por aviso del ERP |
| Tienda → ERP | Pedido pagado: cliente, ítems, pagos, entrega | Al confirmarse el pago (idempotente, sin duplicar) |
| ERP → Tienda | Factura emitida (número, enlace al RIDE) y estado SRI | Cuando el SRI autoriza |
| Tienda → ERP | Cancelación o devolución | Al cancelar o devolver: anulación o nota de crédito en el ERP |

Reglas:

- **El ERP manda en precios y stock** cuando la conexión está activa.
- **Stock apartado:** el pedido pendiente de pago reserva unidades por un tiempo (p. ej. 30 min) para no vender en la web lo que ya vendió el POS. Con el conector, la reserva se confirma contra el ERP al pagar.
- **Factura:** el ERP la emite con su lógica actual. Hay que extraer la emisión de `routes/facturas.js` a un servicio `emitirFactura()` compartido. Es lo más delicado y lo cubren las pruebas de integración contra PostgreSQL.
- **Desconectar** no borra nada: la tienda vuelve a manejar su catálogo con lo último sincronizado.

---

## 4. Diseño técnico de la tienda

- **Datos:**
  - `tiendas` (configuración, dominio, conexión con ERP);
  - `productos_tienda` (con fotos y, en la fase 3, variantes);
  - `categorias`;
  - `pedidos` (snapshot de ítems y precios, totales con IVA, entrega, estado, código de seguimiento);
  - `pagos` (proveedor, referencia, *webhook* firmado);
  - `reservas_stock`;
  - `clientes_tienda`;
  - `suscripciones_push`.
- **Multi-tienda:** una sola instalación para muchas tiendas, igual que los tenants de AELA.
- **Vitrina:** **Next.js en Vercel**, con páginas generadas en el servidor (buen SEO y buena vista previa en WhatsApp e Instagram) y dominio propio por tienda. El panel del negocio puede vivir en la misma app.
- **API pública de la tienda** (catálogo, carrito, pedido, seguimiento, *webhooks*), con límite por IP. **Precios e IVA siempre recalculados en el servidor.**
- **Pagos en Ecuador:**
  - PayPhone: ya integrado en AELA para suscripciones; revisar comisión y tiempo de acreditación vigentes;
  - transferencia con comprobante;
  - contra entrega;
  - más adelante, Kushki, Datafast o De Una, según comisiones y demanda.
- **Envíos:** retiro en local y envío propio con tarifa por zona; más adelante, guía de Servientrega u otro operador.
- **Avisos:** correo y push del navegador, gratis, el mismo enfoque ya probado en el taller.

### Diseños de referencia (para la propuesta visual)

El usuario revisará tiendas de referencia antes de cerrar el diseño. Sugerencias para comparar:

- tiendas Shopify con el tema por defecto (Dawn);
- Tiendanube, muy usada en Latinoamérica;
- tiendas locales de tecnología y celulares, si ese es el primer nicho.

Puntos a fijarse:

- celular primero (la mayoría compra desde el teléfono);
- foto grande del producto;
- precio con IVA claro;
- botón de WhatsApp visible;
- checkout en una sola página;
- confianza: políticas, datos del negocio, métodos de pago.

---

## 5. Fases

| Fase | Contenido | Resultado |
|---|---|---|
| **0. Base** | Proyecto nuevo (Next.js + API + PostgreSQL), multi-tienda, panel con configuración y catálogo, CI con pruebas de integración | Se puede armar una tienda (aún no pública) |
| **1. MVP sola** | Vitrina pública, carrito, checkout con retiro o envío propio, transferencia y contra entrega, pedidos en pestañas, reserva de stock, avisos por correo y push | Primer cliente vendiendo **sin ERP** |
| **2. Conector + tarjeta** | API para tiendas en AELA ERP, `emitirFactura()` compartido, sincronización de productos y stock, pedido pagado → factura en el ERP; PayPhone en el checkout | **Tienda + ERP** de punta a punta |
| **3. Crecimiento** | Variantes (talla/color), dominio propio, cupones, envíos por operador, reportes, carritos abandonados | Tienda competitiva |
| **4. Más conexiones** | AELA ERP con WooCommerce y Shopify; catálogo para Facebook e Instagram | Clientes con tienda existente |

---

## 6. Aspectos legales y tributarios (validar con el contador y con un abogado)

- **Factura electrónica** de cada venta del negocio que esté obligado. Revisar el monto máximo para «consumidor final» y pedir cédula o RUC por encima de él.
- **Precios con IVA incluido** visibles (Ley Orgánica de Defensa del Consumidor).
- **Devoluciones en compras a distancia** (misma ley): plazo y condiciones en las políticas.
- **Ley Orgánica de Protección de Datos Personales**: aviso de privacidad, consentimiento en el checkout, finalidad y conservación.
- **Ley de Comercio Electrónico**: términos y condiciones visibles y aceptados.

---

## 7. Decisiones pendientes (el usuario las está preparando)

1. **Primer tipo de negocio objetivo**: tecnología y celulares, ferretería, ropa u otro. Define si las variantes suben a la fase 1.
2. **Tienda sola sin ERP**: ¿solo comprobante interno al inicio, o también factura electrónica propia si el negocio tiene firma? (Con el conector, la factura la emite el ERP.)
3. **Diseño**: referencias elegidas por el usuario (sección 4).
4. **Pagos del MVP**: transferencia y contra entrega primero y PayPhone en la fase 2, o PayPhone desde el inicio.
5. **Precios**: Tienda sola y paquete con ERP. Sugerencia: sin comisión por venta.
6. **Dominios**: subdominio bajo un dominio de CorpSimtelec, dominio propio del cliente, o ambos.

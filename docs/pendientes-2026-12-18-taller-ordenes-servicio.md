# Taller: nueva orden de servicio, bodega, fotos, WhatsApp, garantía y NC parcial (2026-12-18)

Pedido del usuario (con capturas de "Recibir equipo", Equipos y la orden de mantenimiento en papel de Sisconet):
registrar equipos desde Productos (no en el módulo, porque duplica), renombrar el botón, armar la orden con los
campos del formulario de papel, cliente desde la BD/catastro SRI sin botón "Cliente nuevo", marcas para escoger,
modelo por P/N, fotos desde el celular, fechas con atajos, fallas comunes por tipo, WhatsApp de la empresa,
costos de servicio y repuestos desde bodega ligados a la orden y al técnico, informe de garantía con fotos para
el proveedor, tiempo de garantía por serie y la devolución parcial con nota de crédito.

## 1. Equipos del stock: desde Productos y Compras
- Se quitó **"+ Registrar equipo"** de *Equipos (IMEI / serie)* (aviso en la pantalla). Las unidades entran:
  - desde **Compras** (botón *IMEI* de la línea, fase 1);
  - desde **Productos**: botón 📱 en productos con "Se vende con IMEI / serie" → `RegistrarSeriesProducto.jsx`.
    `GET /api/equipos/producto/:id` (unidades y faltantes) y `POST /api/equipos/ingreso-producto`
    (origen `INVENTARIO_INICIAL`, costo = costo del producto, **tope = stock − unidades ya registradas**; no mueve
    el inventario, solo identifica lo que ya está contado).
- Los equipos de clientes se registran al crear la orden.

## 2. Nueva orden de servicio (`NuevaOrdenServicio.jsx`)
- Botón del tablero: **"+ Nueva orden de servicio"**; título "Nueva orden de servicio".
- **Cliente** (`BuscadorCliente.jsx`): busca en clientes (`/clientes/buscar`) y, por nombre, en el catastro del SRI
  (`/clientes/buscar-catastro`); por cédula/RUC usa `/clientes/sri/:id` (BD → catastro local → SRI en línea; si lo
  encuentra lo crea). Sin botón "Cliente nuevo": solo si no existe se abre la **ventana** de registro (POST
  `/clientes`, teléfono obligatorio para WhatsApp). Si el cliente no tiene teléfono, se puede agregar ahí mismo.
- **Equipo**: búsqueda por serie/IMEI (botón "Leer código" = cámara para el código de barras). Si existe, muestra
  estado y garantía (tiempo restante, factura de venta, proveedor). Si no, se activan tipo, **marca** (lista base
  + marcas ya usadas, `GET /equipos/marcas`), **modelo** (modelos de esa marca) y **P/N** (`GET
  /equipos/sugerir-modelo?pn=`: equipo anterior con ese P/N o producto con ese código → completa el modelo). El P/N
  se guarda en `equipos.atributos.pn`. Sin botón "Equipo nuevo".
- **Trabajo**: tipo, prioridad, técnico, **fecha y hora de recibido** (columna nueva `ordenes_servicio.recibidoEn`,
  por defecto ahora, no futura), **entrega estimada** (Hoy / 1 / 2 / 3 días / 1 semana / otra fecha + hora),
  **fallas comunes** según tipo de trabajo y plantilla del equipo (Mantenimiento: solo Preventivo/Correctivo;
  Garantía: fallas de fábrica) + observaciones, accesorios (opciones + otros), estado físico + **fotos**, clave o
  patrón, **valor estimado** (presupuesto) y observaciones internas.
- **Orden impresa** (2 copias) con los campos del papel: fecha y hora, nombre, cédula, teléfono, equipo, serie,
  motivo, accesorios, estado, técnico, costo servicio, costo hardware, valor estimado y la **nota de días de
  permanencia** (= "Equipo abandonado después de (días)").

## 3. Fotos (`ordenes_servicio_fotos`, `FotosOrden.jsx`, `FotosTallerCelular.jsx`)
- Tabla nueva (BYTEA, como los adjuntos de bajas). El navegador las reduce a ~1600 px JPEG antes de subir.
  Máx. 6 MB por foto y 40 por orden. Etapas: al recibir, revisión, reparación, entrega.
- **Celular por QR**: `POST /servicio-tecnico/ordenes/:id/fotos/celular` crea un enlace (en memoria, 2 h, como el
  lector con celular) → página pública `/fotos-taller/:token` (cámara o galería) → `POST
  /api/taller-celular/t/:token/fotos`. El enlace solo sube fotos a esa orden; la página pública solo muestra el
  número, el equipo y el primer nombre del cliente. La orden abierta en el PC se actualiza sola (cada 4 s).

## 4. Servicio, repuestos y bodega
- Ítems con `uid` y `productoId`. Totales separados: **servicio (mano de obra)** y **repuestos (hardware)**.
- **Entregar desde bodega** (`POST .../bodega/entregar`, permiso `inventario.gestionar` o `equipos.gestionar`):
  exige técnico asignado; descuenta del inventario (movimiento `CONSUMO_TALLER` con orden, cliente y técnico en
  `metadata`) y marca el ítem `bodega`. **Devolver a bodega** = `DEVOLUCION_TALLER`.
- **No se descuenta dos veces**: al cobrar en el POS, el repuesto entregado por bodega va con código
  `OS<n.º>-<código>` (`itemsCobro`, armado en el servidor), que no coincide con ningún producto; los demás repuestos
  se descuentan al cobrar como siempre. Anular esa venta tampoco lo "devuelve" (quedó instalado).
- Un repuesto entregado no se puede quitar ni cambiar de cantidad sin devolverlo; la marca `bodega` nunca se acepta
  del cliente. El PUT de la orden y las acciones de bodega usan control de concurrencia por `updatedAt` (409).

## 5. WhatsApp y garantía
- **WhatsApp**: campo "WhatsApp de la empresa" (`equiposOpciones.whatsappEmpresa`, sale en la orden impresa).
  "WhatsApp al cliente": motivos recibido / hallazgo en la revisión / presupuesto / espera de repuesto / listo /
  libre; texto editable; abre `wa.me` en el WhatsApp de la empresa (Web o app) y registra el aviso
  (`POST .../whatsapp`, evento `WHATSAPP`). Historial de la orden: `GET .../historial`.
  *No se integra la API de WhatsApp Business (Meta)*: requiere verificación del negocio, plantillas aprobadas y
  costo por conversación; se puede evaluar después.
- **Garantía**: texto "Vigente: le quedan 4 meses y 14 días (hasta 01/05/2027)"; venta (documento y fecha) y
  compra (proveedor, factura) en `/equipos/buscar`, la ficha y la orden. **Consultar garantía** en el tablero.
  **Informe de garantía** (órdenes tipo Garantía): para el importador/distribuidor, con compra, venta, falla,
  diagnóstico, estado y hasta 12 fotos; se imprime o guarda en PDF.

## 6. Devolución parcial con nota de crédito
- Modal de NC (DetalleFactura): cantidad editable por línea (≤ la facturada) y, si hay equipos, lista de IMEI
  vendidos en esa factura (`GET /equipos/factura/:id`) para marcar los devueltos (la cantidad se ajusta sola).
- Backend (`prepararDevolucionNC` / `aplicarDevolucionNC`): valida que se vendieron en esa factura, siguen
  VENDIDO y cantidad = número de equipos; agrega `<detAdicional nombre="IMEI devuelto">` (ficha técnica: en la NC va
  después de `precioTotalSinImpuesto`); en la misma transacción que crea la NC, las unidades vuelven a `EN_STOCK`
  (sin cliente ni garantía, evento `DEVOLUCION`) y el producto suma esas unidades (`DEVOLUCION_NC`).
- Sin IMEI devueltos el XML de la NC es **idéntico** al anterior (comparado contra HEAD). El RIDE de la NC
  muestra "IMEI devuelto" bajo el producto.
- Las NC sin equipos siguen sin mover inventario (como antes).

## 7. Pruebas
- Backend 381/381 (7 nuevas en `test/equipos.test.js`: recepción/P/N, bodega sin doble descuento, WhatsApp,
  fotos PC y celular, garantía legible, IMEI desde producto con tope, NC parcial).
- Frontend vitest 49/49 (`equiposUtils.test.js`), `vite build` y eslint sin errores.

## 8. Pendiente
- ~~Registrar IMEI desde compras pendientes del buzón; bajas de inventario por unidad~~ — hecho: `pendientes-2026-12-18-imei-buzon-bajas-unidad.md`.
- Si la NC queda rechazada por el SRI, las unidades devueltas ya volvieron a stock (igual que hoy con la anulación).
- Patrón de desbloqueo dibujado (hoy se escribe, p. ej. 1-5-9-6).
- WhatsApp Business API (envío automático) si el cliente lo pide.
- ~~Fases 4 (trade-in) y 5 siguen sin autorizar.~~ Implementadas el 2026-12-18 y el 2026-12-19 (ver `pendientes-2026-12-19-cierre-sesion.md`).

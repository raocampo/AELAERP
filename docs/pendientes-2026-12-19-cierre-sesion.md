# Cierre de sesión — 2026-12-19

Resumen de lo realizado del 15 al 19 de diciembre de 2026 y lista de trabajo para retomar.

Cada entrega se subió a `main` y quedó verificada en producción:

- Railway `/api/health` responde `healthy`;
- Vercel publicado en `aela.corpsimtelec.com`;
- las rutas nuevas responden 401 sin sesión.

## Realizado

### 18 y 19 de diciembre — Módulo Equipos y Servicio Técnico (plan completo, fases 0 a 5)

| Commit | Qué se hizo | Detalle |
|---|---|---|
| `c45f5ad` | **Módulo Equipos y Servicio Técnico** activable por empresa (como Restaurante): tipos de equipo, IMEI y serie únicos, historial, garantías, taller con órdenes de servicio y cobro en el POS, rol Técnico. Además, sección «Módulos especializados» en la web. | `pendientes-2026-12-18-modulo-equipos-servicio-tecnico.md` |
| `fff4d88` | **Fase 1**: IMEI en compras, factura, nota de venta y POS; `<detallesAdicionales>` con IMEI, garantía y condición; garantía en la Información Adicional. | `pendientes-2026-12-18-fase1-imei-compras-ventas.md` |
| `e930f84` | Se quita el «rubro principal»: el tipo de equipo lo define cada producto. | mismo documento |
| `2fe19b9` | **Taller**: nueva orden de servicio con los campos de la orden en papel, bodega (repuestos entregados al técnico), fotos desde la PC o el celular, WhatsApp de la empresa, consulta e informe de garantía y nota de crédito parcial. | `pendientes-2026-12-18-taller-ordenes-servicio.md` |
| `d2fed97` | IMEI de las compras del buzón del SRI y **bajas de inventario por unidad**. | `pendientes-2026-12-18-imei-buzon-bajas-unidad.md` |
| `2a173d4` | **Fase 4**: trade-in (revisión, verificación de robo, acta, saldo a favor en la factura, liquidación de compra) y reacondicionamiento con costo acumulado. | `pendientes-2026-12-18-tradein-reacondicionamiento.md` |
| `6c9d860` | **Fase 5**: QR en la orden con página pública del estado, serie opcional (código interno `SS-…`), orden por WhatsApp, mantenimiento preventivo y reportes en Excel y PDF. | `pendientes-2026-12-19-equipos-fase5-qr-reportes.md` |
| `9af8826` | **Etiqueta adhesiva** (Code 128) del código interno, marca «Clon (armado)», modelo opcional, «Equipo» = marca + modelo, orden impresa en A4 con dos medias hojas o una hoja A5 por copia. **Importar ventas emitidas fuera de AELA** (sistema del SRI) por XML o claves de acceso, de cualquier fecha. **Paginación de facturas**. | `pendientes-2026-12-19-etiqueta-importar-xml-paginacion.md` |
| `87fa69d` | **Imagen de vista previa** del enlace de la orden en WhatsApp (`og-orden-servicio.png`, `estado-orden.html`) e imagen general del sistema. | `pendientes-2026-12-19-vista-previa-whatsapp-orden.md` |

### 15 al 17 de diciembre (resumen)

| Commit | Qué se hizo | Detalle |
|---|---|---|
| `ef1384f` | SBU 2027 (USD 500) y tabla de impuesto a la renta por año. | `estado-proyecto.md` |
| `d9f72df` | Anulación según el SRI: la nota de crédito no anula la factura. | `pendientes-2026-12-15-anulacion-facturas-sri.md` |
| `be37a91` … `572cf23` | Herramientas SRI gratuitas en la web, guía para anular facturas, despliegue de la landing desde GitHub. | `pendientes-2026-12-16-herramientas-sri-web.md` |
| `76374af` … `e4ca212` | Lector de códigos con la cámara y el celular como lector del computador; crear producto con el código leído. | `pendientes-2026-12-16-lector-codigos-celular.md` |
| `113e7ab` | Compras: aprobar en lote para la declaración. | `pendientes-2026-12-16-compras-contador-lote.md` |
| `dc11e90` … `cb25f3f` | Asistente IA: servidor MCP de solo lectura; proformas, cobros y facturar proformas, siempre con confirmación. | `pendientes-2026-12-16-asistente-ia-mcp.md`, `pendientes-2026-12-17-asistente-ia-facturar-proforma.md` |
| `33ab324`, `09db6b7` | RIDE con las formas de pago de la Tabla 24; una venta fallida ya no deja salto en la numeración. | — |
| `18f762f` … `1a66f45` | Portada empresarial, imagen para redes, solicitudes de demo por correo y nuevos precios. | `pendientes-2026-12-17-landing-empresarial.md`, `pendientes-2026-12-17-contacto-correo-precios.md` |
| `9a939ec` | Cámara en la app móvil y Agente de impresión para impresoras de red. | `pendientes-2026-12-17-app-camara-impresora-red.md` |
| `2749c8f` | Plan de la app móvil en terminales Sunmi, Zebra y PAX (sin implementar). | `plan-2026-12-17-app-movil-terminales.md` |

### Calidad al cierre

- Pruebas del backend: 417/417. Frontend: 62/62. Eslint sin errores. Build correcto.
- Ninguna prueba llama al SRI real. La descarga por claves de acceso se probó con un cliente simulado.

## Para retomar

### Pruebas en producción (las hace el usuario; no requieren código)

1. **Equipos y Servicio Técnico**, con una empresa que tenga el módulo activo:
   - crear una orden de un equipo sin serie;
   - imprimir la **orden** en A4 (dos medias hojas) y en A5 (*Configuración del sistema → Equipos*);
   - imprimir la **etiqueta** en la impresora térmica y leerla con la pistola;
   - enviar la orden por **WhatsApp** y comprobar que el enlace sale con imagen;
   - abrir el QR desde el celular del cliente.
2. **Importar ventas del SRI**: con un cliente del contador que facture en el portal del SRI:
   - subir los XML del día (sueltos y en ZIP);
   - probar el modo **Claves de acceso** con el `.txt` de «Comprobantes emitidos»;
   - revisar en el ATS y el F104 que las facturas cuadren.
3. **Paginación de facturas** en una empresa con muchas facturas: los totales de arriba deben sumar todo el filtro.
4. **App móvil**: generar el APK nuevo con EAS (`npm run build:apk` en `mobile/`) y probar en un Android real la cámara, «Usar como lector del computador» y la impresión directa a la impresora de red.
5. **Agente de impresión**: instalarlo en un computador del local de un cliente y probar a imprimir desde otro PC y desde la app.
6. Pendientes anteriores aún sin confirmar:
   - etiquetas de productos en la impresora térmica;
   - venta sin internet en el POS;
   - descarga automática del buzón SRI en Railway con `@sparticuz/chromium`.

### A validar con el contador (trade-in)

1. Forma de pago **15 – compensación de deudas** por el valor del equipo recibido.
2. **Liquidación de compra con IVA 0 %** por un bien usado comprado a una persona sin RUC.
3. Cuentas: inventario (1.1.04.001 por defecto) y **2.1.05.001 Anticipos de Clientes** como puente.
4. Servicios externos de reacondicionamiento: suben el costo de la unidad, pero no generan asiento propio.

### Desarrollo (en orden sugerido; nada está autorizado aún)

1. **Equipos**:
   - reporte de **tiempos por técnico**;
   - **anticipo** del cliente al recibir el equipo;
   - **patrón de desbloqueo dibujado** (hoy se escribe, p. ej. 1-5-9-6);
   - el margen por unidad debe prorratear el descuento general de la factura.
2. **WhatsApp Business API**, solo si el cliente lo pide: aviso automático cuando la orden pasa a «listo», sin que el usuario lo envíe.
3. **Equipos en la app móvil**, cuando el cliente lo pida (la lectura de IMEI con la cámara ya existe).
4. **App en terminales** Sunmi, Zebra y PAX, según `plan-2026-12-17-app-movil-terminales.md`.
5. **Agente de impresión como `.exe`**, para no pedir que se instale Node.js.
6. Revisar `estado-proyecto.md` a fondo: sigue teniendo secciones antiguas ya resueltas.

### Limitaciones conocidas (no son errores)

- El modo «Claves de acceso» depende del servicio del SRI, que solo guarda comprobantes recientes. Para los antiguos hay que subir los XML.
- WhatsApp guarda en caché la vista previa de cada enlace. Los mensajes enviados antes del cambio pueden seguir sin imagen.
- Si una nota de crédito queda rechazada por el SRI, las unidades devueltas ya volvieron a stock (igual que con la anulación).
- El stock de productos con IMEI que nunca se registró sigue apareciendo en el cuadre de Equipos. Se registra con el botón 📱 de Productos.

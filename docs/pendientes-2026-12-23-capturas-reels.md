# 2026-12-23 — Capturas reales en las diapositivas y reel para redes

Pedido: «Agrega capturas reales del sistema a las diapositivas, para luego poder crear un video corto o reels, poder compartir en cortos en la red.»

## Qué se hizo

- **Capturas reales con datos ficticios** (`docs/infografia/capturas/`). Se tomaron con la app web corriendo en local y una API simulada, con un negocio de ejemplo: «Comercial Ejemplo», RUC 0999999999001, clientes y proveedores inventados (cédulas/RUC con ceros). Así se pueden publicar sin datos de clientes reales. **No se usó** `docs/CAPTURAS SISTEMA`, que tiene capturas antiguas con datos reales.
  - 7 pantallas a 1440 × 900: Dashboard, POS con una venta en el carrito, lista de facturas, productos (pestaña Lista), caja diaria (Movimientos del día), estadísticas y compras.
  - `capturas/reel/`: recortes ampliados para el formato vertical. Dashboard, caja y estadísticas se tomaron con la ventana angosta para que la pantalla quede en columnas y se lea en el celular.
- **Diapositivas 16:9 (HTML y PowerPoint): de 18 a 25.** Se agregaron 7 diapositivas «Así se ve», cada una dentro de su nivel: captura a la izquierda, 3 puntos clave y la ruta del menú a la derecha. Las del PowerPoint traen notas del presentador.
- **Reel vertical 9:16** (`reel-aela-asi-se-ve.pptx`): portada («Factura electrónica, caja e inventario en un solo sistema»), 6 pantallas con título corto y cierre con «Pruebe AELA ERP gratis» y aela.corpsimtelec.com. Las notas de cada diapositiva tienen el texto sugerido para la voz en off. Tiene transición de desvanecido y avance automático (3,5 s en la portada, 4 s en cada pantalla, 5 s en el cierre).
- **Video listo** (`reel-aela-asi-se-ve.mp4`): lo exportó PowerPoint en 1080 × 1920, 30 fps, 37 s, sin audio (≈10 MB).
- `docs/infografia/README.md`: explica los archivos nuevos y cómo volver a exportar el video o grabar la voz desde PowerPoint.

## Reel solo del POS

Pedido: «Sí, haz un reel solo del POS».

- Capturas nuevas del flujo de una venta, con los mismos datos ficticios (`capturas/reel/pos-*.png`): búsqueda con la lista de resultados, carrito lleno, cliente con cédula (datos completados), cobro combinado efectivo + De Una con cuenta bancaria, ventana «Factura emitida» y la pantalla completa del POS para la portada.
- `reel-aela-pos.pptx`: portada «Cobre en segundos con el POS de AELA», 6 pasos (el último, la caja del día) y cierre con «Pruebe AELA ERP gratis». Notas con la voz en off sugerida, transiciones y tiempos.
- `reel-aela-pos.mp4`: 1080 × 1920, 37 s, sin audio (≈9 MB).
- El generador ahora arma los reels desde una configuración (portada, escenas, beneficios), así que hacer otro por tema es rápido.

## Revisión de UX sobre las capturas (análisis externo)

El usuario pegó un análisis de las capturas. Se verificó cada punto contra el código:

| Punto | ¿Era cierto? | Qué se hizo |
|---|---|---|
| POS sin desglose de IVA (Subtotal $35.75 → Total $40.25 sin explicar los $4.50) | Sí | El resumen del POS (factura) muestra «Base IVA 15%», «Base IVA 0%», «IVA 15%» (una fila por tarifa, ya con descuentos) y «Subtotal con descuento» cuando hay descuento general. Base + IVA = total cobrado. |
| Separador decimal mezclado ($486,35 en el Dashboard, $14.32 en Facturas, 40,25 en el pago) | Sí | Formato único con punto decimal y coma de miles ($6,120.50), igual que RIDE, ticket y XML: `fmtNumero` / `fmtMoneda` en `frontend/src/utils/formato.js` (con pruebas). 'es-EC' → 'en-US' solo en formato de números de 26 archivos (Dashboard, Estadísticas, Bancos, Cuentas por cobrar/pagar, Talento humano, Compras, Contabilidad…); las fechas siguen en 'es-EC'. |
| Montos del POS con coma (pago «40,25», precio «6,5») | Sí: los campos type="number" muestran la coma según el idioma del navegador | Cantidad, precio, descuento de línea, descuento general y monto de cada pago son ahora campos de texto con teclado decimal; aceptan coma o punto y guardan punto (`normalizarDecimal`). |
| Descripción truncada en el carrito | Sí | `title` y `aria-label` con la descripción completa. Además la tabla se compactó: a 1440 px la columna Total de cada línea quedaba fuera de la vista; ahora se ve, alineada a la derecha. |
| Íconos de acciones en Facturas sin leyenda | No | Ya tenían `title` (Ver detalle, Descargar RIDE PDF, Descargar XML, Reenviar al SRI, Anular). |
| El menú lateral de Facturación «omite» módulos | No | Es el mismo menú: en Facturación el grupo VENTAS está abierto y empuja el resto hacia abajo (se ve con desplazamiento). Sin cambios. |
| Badge de reintento/contingencia y fechas dd/mm/aaaa | No aplica | La lista ya muestra cada estado del SRI (pendiente, devuelta, error) y la cola SRI; la contingencia offline ya no existe en el esquema actual. Los filtros de fecha usan el selector nativo del navegador. |

Las capturas y los dos reels se regeneraron con el POS nuevo (desglose de IVA, montos con punto, total por línea).

## Reel de facturación electrónica y menú lateral compacto

- **Reel nuevo** `docs/infografia/reel-aela-facturacion.pptx` / `.mp4` (1080 × 1920, 37 s, 8 diapositivas): portada «Su factura autorizada por el SRI en un minuto», cliente con cédula + botón SRI, productos (cantidades 2/3/1/4), totales con IVA 15 % y 0 % + forma de pago, estado SRI (Generado → Enviado → Autorizado), RIDE enviado al correo, lista de facturas y cierre. Capturas en `capturas/reel/fac-*.png` (datos ficticios: Comercial Ejemplo, María Fernanda Torres).
- **Menú lateral compacto al abrir el sistema** (`Layout.jsx`): sale solo con íconos en cada sesión nueva. Si el usuario lo expande, se recuerda mientras dure la sesión de la pestaña (sessionStorage); en celular (≤ 768 px) sigue como siempre.
- Errores encontrados al capturar y corregidos:
  - Detalle de factura: la forma de pago mostraba el código del SRI («01:») → ahora el nombre («Efectivo», «Tarjeta de crédito», «Transferencia»…) con `nombreFormaPago` (`utils/formasPago.js`, con pruebas). Los totales usan `fmtMoneda` y muestran $0.00 si falta un valor en vez de «$NaN».
  - Nueva factura: cantidad, precio, descuento, descuento general y valor del pago son campos de texto con teclado decimal (aceptan coma o punto, guardan punto), igual que el POS. El selector de IVA es más ancho (antes se veía cortado).

## Reel de inventario

- **Reel nuevo** `docs/infografia/reel-aela-inventario.pptx` / `.mp4` (1080 × 1920, 42 s, 9 diapositivas): portada «Sepa cuánto tiene sin contar a mano», stock con alertas, registrar entrada, kardex, historial de un producto, stock por sucursal, transferencia y bajas de inventario. Capturas en `capturas/reel/inv-*.png` (datos ficticios; sucursales «Matriz Centro», «Sucursal Norte», «Sucursal Sur»).
- Mejoras encontradas al capturar:
  - Movimientos de inventario: el tipo salía como código interno («AJUSTE_POSITIVO», «VENTA_FACTURA», «TRANSFERENCIA_IN»). Ahora muestra un nombre legible («Ajuste +», «Venta (factura)», «Transferencia recibida»…) con `nombreMovimiento` (`utils/movimientosInventario.js`, con pruebas) y se pinta verde si el stock subió o rojo si bajó.
  - La fecha de los movimientos es corta («23/12/2026 10:34» en lugar de «23/12/2026, 10:34:00 a. m.») y el nombre del producto va en una sola línea.
  - Registrar movimiento y Transferir entre sucursales: cantidad y costo aceptan coma o punto y guardan punto, como en el POS y la factura. El campo Observación ya no sale con letra de máquina de escribir.
- Nota técnica de las capturas: un recorte de Puppeteer más grande que la ventana provoca un cambio de tamaño momentáneo que expandía el menú; se usa `captureBeyondViewport: false`. No es un fallo del sistema.

## Para el usuario

- Publicar el MP4 tal cual en Reels / TikTok / estados de WhatsApp, agregando música desde la propia app; o abrir el .pptx, ajustar y volver a exportarlo (Archivo → Exportar → Crear un video).
- Hay reels de: recorrido general, POS, facturación electrónica e inventario. Se pueden hacer más por tema (contabilidad, app móvil) con el mismo método.

## Pendiente / ideas

- Capturas de la app móvil (requieren el celular o un emulador).
- Versión con voz en off grabada.

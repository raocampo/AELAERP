# Infografía y diapositivas — AELA ERP de cero a experto

Material para enseñar a los usuarios (dueños de negocio, cajeros, contadores) a usar el sistema por niveles:

| Nivel | Tema |
|---|---|
| 0 | Primeros pasos: cuenta, Config SRI, firma electrónica, módulos, usuarios, ambiente de pruebas |
| 1 | Vender: caja diaria, POS, factura / nota de venta, apps financieras, impresión, cierre de caja |
| 2 | Inventario y compras: productos, etiquetas, compras con XML, Buzón SRI, bajas |
| 3 | Tributario: notas de crédito/débito, retenciones, liquidaciones, guías, ATS, anulación |
| 4 | Gestión: contabilidad, bancos, cuentas por cobrar/pagar, talento humano, activos fijos, estadísticas |
| 5 | Experto: sucursales, app móvil, restaurante, servicio técnico, sin conexión, auditoría |

## Archivos

- `infografia-aela-de-cero-a-experto.html` — póster vertical de una página.
- `diapositivas-aela-de-cero-a-experto.html` — presentación de 25 diapositivas (16:9), con 7 diapositivas «Así se ve» que muestran capturas reales del sistema.
- `diapositivas-aela-de-cero-a-experto.pptx` — las mismas 25 diapositivas en PowerPoint, editables: una sección por nivel, notas del presentador en la portada y diseños de diapositiva (Portada, Nivel, Contenido, Contenido oscuro) con los colores de AELA en el tema (Diseño → Variantes → Colores).
- `infografia-aela-de-cero-a-experto.pptx` — la infografía en PowerPoint: una sola lámina vertical (11 × 36,5 pulgadas), editable.
- `reel-aela-asi-se-ve.pptx` — presentación vertical 9:16 para reels, TikTok o estados: portada, 6 pantallas del sistema y cierre con la invitación a probarlo. Cada diapositiva trae en las notas un texto sugerido para la voz en off; ya tiene transiciones y tiempos.
- `reel-aela-asi-se-ve.mp4` — el reel listo para publicar: video vertical 1080 × 1920, 37 segundos, sin audio (agregue música o voz en la app de la red social o en CapCut).
- `reel-aela-pos.pptx` y `reel-aela-pos.mp4` — reel solo del POS (1080 × 1920, 37 s): buscar o escanear, carrito, cliente con cédula, cobro combinado (efectivo + De Una), factura emitida y caja del día.
- `reel-aela-facturacion.pptx` y `reel-aela-facturacion.mp4` — reel de facturación electrónica (1080 × 1920, 37 s): cliente con cédula y consulta SRI, productos, totales con IVA 15 % / 0 % y forma de pago, firmada y autorizada por el SRI, RIDE por correo y lista de facturas.
- `reel-aela-inventario.pptx` y `reel-aela-inventario.mp4` — reel de inventario (1080 × 1920, 42 s): stock con alertas, registrar una entrada, kardex (cada venta descuenta sola), historial de un producto, stock por sucursal, transferencia entre sucursales y bajas con respaldo para el SRI.
- `capturas/` — las capturas del sistema (1440 × 900) y, en `capturas/reel/`, los recortes ampliados que usa el reel.

## Capturas del sistema

Las capturas son de la aplicación real, pero con **datos ficticios** de un negocio de ejemplo («Comercial Ejemplo», RUC 0999999999001, clientes y proveedores inventados), así que se pueden publicar sin mostrar datos de clientes reales. Se tomaron con el sistema funcionando en local y una API simulada.

Pantallas: Dashboard, POS con una venta, lista de facturas, productos, caja diaria, estadísticas y compras. Para el reel del POS, los pasos de una venta (`capturas/reel/pos-*.png`); para el de facturación, los pasos de una factura (`capturas/reel/fac-*.png`); para el de inventario, `capturas/reel/inv-*.png`.

## Hacer otro video desde el PowerPoint

1. Abra `reel-aela-asi-se-ve.pptx` y cambie lo que quiera (textos, orden, tiempos en **Transiciones → Después de**).
2. **Archivo → Exportar → Crear un video** → calidad **Full HD (1080p)** → «Usar intervalos y narraciones grabados» → **Crear video**.
3. Para grabar su voz encima: **Presentación con diapositivas → Grabar**, y luego exporte igual que en el paso 2.

Los HTML funcionan sin internet: doble clic para abrirlos en el navegador (Chrome o Edge). Los .pptx se abren con PowerPoint (o Google Slides / LibreOffice Impress); los íconos son emojis, que PowerPoint en Windows muestra con la fuente Segoe UI Emoji.

## Presentar las diapositivas

- Flechas ← → (o clic en ◀ ▶) para avanzar; **F** para pantalla completa.
- Para abrir en una diapositiva concreta: agregue `#7` al final de la dirección.

## Guardar como PDF (para enviar o imprimir)

1. Abra el archivo en Chrome o Edge y presione **Ctrl + P**.
2. Destino: **Guardar como PDF**. En «Más opciones» active **Gráficos de fondo** y márgenes **Ninguno**.
3. La infografía sale en una sola página larga; las diapositivas, una por página.

## Mantenerlas al día

Los nombres de menú siguen el menú lateral (`frontend/src/components/Layout/Layout.jsx`). Si se agrega un módulo o cambia un nombre, actualizar aquí también.

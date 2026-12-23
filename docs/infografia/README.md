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
- `diapositivas-aela-de-cero-a-experto.html` — presentación de 18 diapositivas (16:9).
- `diapositivas-aela-de-cero-a-experto.pptx` — las mismas 18 diapositivas en PowerPoint, editables: una sección por nivel, notas del presentador en la portada y diseños de diapositiva (Portada, Nivel, Contenido, Contenido oscuro) con los colores de AELA en el tema (Diseño → Variantes → Colores).
- `infografia-aela-de-cero-a-experto.pptx` — la infografía en PowerPoint: una sola lámina vertical (11 × 36,5 pulgadas), editable.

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

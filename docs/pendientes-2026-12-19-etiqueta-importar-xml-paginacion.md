# 2026-12-19 — Etiqueta del equipo, orden A5, importar ventas por XML / claves del SRI y paginación de facturas

## Pedido

1. Etiqueta adhesiva con el código interno del equipo.
2. Paginador en el listado de ventas (facturas).
3. Consulta: ¿se pueden importar en «Importar históricas» las facturas de hoy por XML? Los contadores lo necesitan porque sus clientes facturan en el sistema del SRI y no en AELA.
4. Marca «CLON» (equipos armados a mano, sin modelo); el modelo debe ser opcional.
5. Orden impresa en A5: las dos copias, mitad y mitad.
6. En el campo «Equipo» no debe ir el tipo («Computadoras y laptops»), solo la marca y el modelo.

## Respuesta a la consulta (punto 3)

La importación por XML ya existía y **no tiene restricción de fecha**: las facturas de hoy se podían importar. Pero tenía tres limitaciones que la hacían poco útil para el contador:

- solo aceptaba un **ZIP** (no XML sueltos);
- rechazaba el XML **tal como lo descarga el portal del SRI** (con el sobre `<autorizacion>` y el comprobante en CDATA);
- no comprobaba que la factura fuera **emitida con el RUC de la empresa**.

Las tres se corrigieron y se agregó un modo **por claves de acceso**, en el que AELA descarga cada XML del SRI.

## Implementado

### Importar ventas emitidas fuera de AELA

- `backend/utils/importarVentasXmlLote.js` (nuevo):
  - lectura de varios `.xml` y/o `.zip` (hasta 1000 archivos);
  - extracción de claves de acceso de texto libre o del `.txt` de «Comprobantes electrónicos emitidos» (hasta 200 por vez);
  - validación de clave (tipo 01, RUC de la empresa);
  - validación del emisor contra `empresa.ruc` y `configuracion_sri.ruc`;
  - importación en estado `AUTORIZADO` con `origenRegistro = IMPORTACION`, número y fecha de autorización, cliente (crea o reutiliza) y asiento contable;
  - las repetidas se omiten.
- `backend/utils/importarFacturasVentaXML.js`:
  - `desenvolverAutorizacion()` acepta el sobre de autorización (CDATA o escapado) y rechaza los que no están `AUTORIZADO`;
  - mensaje claro si el XML es de otro tipo de comprobante.
- Rutas en `backend/routes/facturas.js`:
  - `POST /api/facturas/importar/xml-preview` y `/xml-ejecutar`: campo `archivos` (varios) o `archivo`, `.xml` o `.zip`;
  - `POST /api/facturas/importar/claves-preview` y `/claves-ejecutar` (`{ texto }`): descarga del SRI con concurrencia 4 y auditoría `IMPORTAR_FACTURAS_CLAVES_SRI`.
- Frontend `ImportarFacturasHistoricas.jsx`: modos **Excel / XML del SRI / Claves de acceso**, varios archivos con arrastrar y soltar, y carga del `.txt`.
- No se reenvían al SRI y no mueven inventario (el comprobante ya existe; solo se registra para la contabilidad, el ATS y el F104).
- El servicio de autorización del SRI solo tiene los comprobantes recientes; para los antiguos se usan los XML.

### Paginación de facturas

- `GET /api/facturas?page=&limit=`:
  - devuelve `{ data, resumen, total, page, limit, pages }`;
  - `limit` va de 10 a 200 (50 por defecto);
  - el resumen (totales) se calcula sobre **todas** las facturas filtradas, no solo la página;
  - sin `page` responde como antes (lista completa), por compatibilidad con otros usos.
- `ListaFacturas.jsx`:
  - paginador arriba y abajo de la tabla (Anterior / Página X de Y / Siguiente) y selector de 25, 50, 100 o 200 por página;
  - al cambiar un filtro vuelve a la página 1.

### Equipos

- **Etiqueta adhesiva**:
  - `frontend/src/utils/code128.js` es un generador Code 128 (B) en SVG, sin dependencias;
  - `htmlEtiquetaEquipo` / `imprimirEtiquetaEquipo` imprimen el nombre del negocio, el código de barras, el código en texto grande y una línea con la orden y la fecha;
  - tamaños 50×25, 60×40, 80×50 y 100×50 mm, con copias;
  - se imprime con el botón «🏷️ Etiqueta» en el detalle de la orden y en la ficha del equipo, y con «Imprimir etiqueta» en el aviso al registrar un equipo sin serie;
  - el tamaño elegido se recuerda en el navegador (`aela_etiqueta_equipo`).
- **Marca «Clon (armado)»** en la lista base. El **modelo es opcional** en la nueva orden de servicio.
- **«Equipo» = marca + modelo** (sin el tipo) en la orden impresa, el mensaje de WhatsApp, la página pública de consulta y el informe de garantía. Si no hay marca ni modelo, se muestra el tipo.
- **Formato de la orden impresa** (`equiposOpciones.formatoOrdenImpresa`, en Configuración del sistema → Equipos):
  - `A4_MEDIA` (por defecto): una hoja A4 vertical con las dos copias, cada una de 210 × 148,5 mm (tamaño A5) con línea de corte ✂;
  - `A5`: cada copia en su propia hoja A5 horizontal.

  Se comprobó con impresión a PDF (Edge headless) que el contenido completo, con las firmas, cabe en cada media hoja. La letra se agrandó un poco aprovechando el espacio.

## Pruebas

- Backend: `test/importarVentasXmlLote.test.js` cubre extracción de claves, validación de clave y emisor, sobre de autorización, ZIP y XML sueltos, duplicados e importación.
- Frontend:
  - `utils/code128.test.js` cubre patrones, checksum y SVG;
  - `equiposUtils.test.js` cubre etiqueta, «Clon» y WhatsApp sin el tipo.

## Pendiente / a validar

- Probar la etiqueta en la impresora térmica real del cliente: el ancho de barras se ajusta al tamaño, pero conviene verificar la lectura con la pistola.
- El modo «Claves de acceso» depende de la disponibilidad del servicio del SRI. Si falla, la vista previa marca cada clave con el error y se puede reintentar.

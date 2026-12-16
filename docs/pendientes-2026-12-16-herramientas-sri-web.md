# Herramientas SRI gratuitas en la página web — 2026-12-16

## Origen

El usuario compartió una captura del menú "Recursos" de Fiscalbase, otro
proveedor de facturación electrónica. Ese menú ofrece herramientas
gratuitas (consultar RUC, XML a PDF, comprobante por clave de acceso,
calculadora de retenciones) y guías de facturación.

Este tipo de herramientas atrae visitas de contadores y negocios desde los
buscadores y presenta el producto. Se implementó una versión propia de
AELA:

- con diseño, textos e identidad de AELA, sin copiar los de Fiscalbase;
- reutilizando lo que AELA ya tenía: consulta al catastro del SRI,
  consulta de autorización por clave, lector de XML de facturas, RIDE en
  PDF y tabla de retenciones.

## Implementado

### Página web (landing)

- **`landing/herramientas.html`** + `herramientas.js`. Pestañas con enlace
  directo (`#ruc`, `#clave`, `#xml`, `#retenciones`):
  1. **Consultar RUC**: razón social, estado, tipo, régimen, contabilidad,
     agente de retención, contribuyente especial, actividad, inicio de
     actividades y dirección. **No se muestran el correo ni el teléfono**
     del contribuyente.
  2. **Comprobante por clave de acceso**:
     - Valida los 49 dígitos y el dígito verificador (módulo 11) y lee de
       la clave la fecha, el tipo, el RUC, el ambiente y el número.
     - Consulta la autorización en el SRI.
     - Si está autorizado, descarga el XML (con su sobre de autorización)
       y, para facturas, el PDF.
     - Avisa cuando la clave es del ambiente de pruebas.
  3. **XML a PDF**: sube el XML de una factura, sea el comprobante solo o
     con su sobre de autorización, y descarga el RIDE.
  4. **Calculadora de retenciones**: base, tarifa de IVA, concepto de renta
     (catálogo de AELA, porcentajes vigentes desde el 01-mar-2026) y
     retención de IVA (10, 20, 30, 50, 70 y 100 %). Muestra el IVA, las
     retenciones y el valor a pagar. Se presenta como referencial.
- **`landing/guia-anular-factura.html`**: guía "¿Anular la factura o emitir
  una nota de crédito?". Usa el contenido verificado el 15-dic contra la
  Res. NAC-DGERCGC25-00000014/17 (plazo del día 7, consumidor final,
  aceptación del receptor, cómo se declara en el F104 y el ATS) y cita sus
  fuentes.
- **`index.html`**: enlace "Herramientas SRI" en el menú y en el pie, y una
  sección nueva con tarjetas hacia cada herramienta y la guía.
- Estilos en `style.css` (prefijo `hz-` y `guia`), adaptados a celular.
  Los enlaces a la hoja de estilos ahora usan `style.css?v=3` para que el
  navegador no use una versión vieja guardada.

### Backend

- **`/api/herramientas`** (`routes/herramientasPublicas.js`), sin sesión
  ni tenant:
  - `GET /ruc/:ruc`
  - `GET /comprobante/:clave`, `GET /comprobante/:clave/xml`,
    `GET /comprobante/:clave/pdf` (solo facturas)
  - `POST /xml-a-pdf` (multipart `archivo`, hasta 2 MB)
  - `GET /retenciones`
- **Protección**:
  - Límite por IP: 20 consultas al SRI y 60 locales cada 10 minutos.
  - La autorización se guarda en memoria 15 minutos, para que ver el PDF o
    descargar el XML no vuelva a consultar al SRI.
  - **No se guarda nada en la base de datos.**
- **`utils/herramientasSri.js`** (nuevo): `decodificarClaveAcceso`,
  `extraerXmlComprobante`, `facturaParaRide` (factura y emisor desde el
  XML) y `resumenComprobante`.
- **RIDE de un XML ajeno**: `generarRIDEFactura` acepta
  `opciones.camposAdicionales`. Así muestra la "Información adicional" tal
  como viene en el XML, sin agregar los datos de AELA (como "RUC
  Proveedor"), que en la factura de otra empresa confundirían. Los RIDE
  propios de AELA no cambian.

## Verificación

- Backend: 300/300 pruebas, 4 nuevas en `test/herramientasSri.test.js`.
- Endpoints probados **contra el SRI real**:
  - RUC del SRI (1760013210001): datos correctos.
  - RUC inválido: rechazado.
  - Clave inexistente: "no autorizado".
  - Clave con el dígito verificador alterado: rechazada.
  - XML de factura a PDF: correcto.
  - XML que no es factura: mensaje claro.
  - Catálogo de retenciones: 83 conceptos de renta.
- RIDE generado desde el XML revisado como imagen.
- Páginas revisadas con capturas en Chrome (escritorio y celular), sin
  errores de consola. En las pruebas se corrigieron:
  - las pestañas no cambiaban al cambiar solo el `#` de la dirección;
  - el tamaño de los campos de la calculadora;
  - el nombre del archivo descargado: el backend ahora expone
    `Content-Disposition` a la landing.

## Pendiente / ideas

- PDF para notas de crédito, retenciones y liquidaciones por clave de
  acceso. Hoy se genera solo para facturas; para los demás tipos se ofrece
  el XML.
- Más guías: comprobantes del SRI, errores frecuentes del SRI y cómo leerlos,
  retenciones 2026.
- Probar en producción con una clave real de una factura autorizada.
- Mostrar el dominio público de la landing en CORS si cambia (hoy la landing
  ya llama al backend desde `registro.html`).
- Entorno de desarrollo: Edge headless dejó de arrancar en esta máquina;
  las capturas usan el Chrome de pruebas de puppeteer
  (`~/.cache/puppeteer/chrome/.../chrome.exe`).

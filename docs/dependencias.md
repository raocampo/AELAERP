# Dependencias y entorno de desarrollo

El backend utiliza Node.js 24 LTS; `.nvmrc`, CI y la configuración raíz de Nixpacks usan esa versión. Después de actualizar el código, ejecutar `npm ci` en backend y frontend. El postinstall del backend genera los dos clientes Prisma.

La automatización utiliza Puppeteer 26 y Chromium 158 de Sparticuz como alternativa en Linux. Antes de desplegar, comprobar el binario disponible y el arranque en el entorno de pruebas. Las pruebas locales de navegador utilizan solo HTML local.

SheetJS se instala como `xlsx` desde el [paquete oficial 0.20.3](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/). El registro npm conserva una versión antigua. La URL y la integridad del paquete quedan registradas en package-lock.json; se mantienen las importaciones XLS/XLSX existentes.

ExcelJS conserva su API 4.x. Las resoluciones de `unzipper` y `uuid` se fijan mediante overrides; la generación y lectura de archivos se verifican en las pruebas. El override de minimatch corresponde a nodemon y utiliza su API con exportación `minimatch`.

Nodemailer 11 conserva `createTransport` y `sendMail`, y valida las direcciones con mayor rigor. Consultar la [guía oficial de actualización](https://nodemailer.com/guides/upgrading-to-v11). Las pruebas componen mensajes con adjuntos mediante streamTransport, sin enviar correos.

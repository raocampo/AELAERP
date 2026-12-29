# Estado del Proyecto AELA ERP

Fecha de referencia: **28 de diciembre de 2026**

Última revisión: copia local actualizada hasta `8926db2` (125 commits desde
`ca020d1`). Prioridad antes de continuar con funciones nuevas: comprobar en
producción el error de longitud al registrar una nota de venta de un proveedor
en Compras. Las validaciones están implementadas; falta comprobar su despliegue y el campo original
todavía no está identificado. Ver [seguimiento del 28-dic](pendientes-2026-12-28-compra-nota-venta.md).

La corrección de Compras se publicó en `main` como `c4774a4`. Después se
implementó localmente el IVA turístico: tarifa diferenciada 8%, habilitación
por establecimiento/actividad, web y app 1.2.7, XML, compras, ATS y F104.
El usuario autorizó commit y push de este segundo cambio; falta comprobar el despliegue/migración.
Fuentes y validación en [IVA turístico, 28-dic](plan-2026-12-28-iva-turistico.md).

Este documento es la **foto actual** del sistema: qué hace, cómo está montado,
qué hay que actualizar cada año y qué queda pendiente. No es un historial:

- El detalle de cada sesión (qué se hizo, por qué, cómo se probó) está en su
  `pendientes-AAAA-MM-DD-*.md`, indexado en [README.md](README.md).
- El historial anterior, de abril a diciembre de 2026, está guardado tal cual en
  [estado-proyecto-historial-hasta-2026-12-19.md](estado-proyecto-historial-hasta-2026-12-19.md).

Estado general: **en producción, en desarrollo activo.** Hay empresas facturando
con certificado real. Las funciones nuevas se publican a diario con pruebas
automáticas y CI en cada push. Los resultados de la revisión local del 28-dic
constan en el [seguimiento de la sesión](pendientes-2026-12-28-compra-nota-venta.md).

---

## 1. Plataforma e infraestructura

| Pieza | Tecnología | Dónde corre |
|---|---|---|
| Sistema web | React + Vite | Vercel |
| Página pública (landing) | HTML, CSS y JS sin framework (`landing/`) | Vercel, aelaerp.corpsimtelec.com |
| API | Node.js + Express + Prisma | Railway (aelaerp-production.up.railway.app) |
| Base de datos | PostgreSQL: una BD por empresa cliente (tenant) y una BD maestra (`aela_master`) | Railway |
| App móvil | Expo / React Native (`mobile/`) | APK de pruebas en GitHub Releases; Play Store con EAS |
| Agente de impresión | Node.js (`frontend/public/agente-impresion/`), `.exe` para Windows (workflow `agente-impresion`) y `.cjs` para macOS o Linux | PC del cliente |
| CI | GitHub Actions: `quality` (lint, pruebas, build), `integracion`, `app-android` (compila el APK) y `agente-impresion` (compila el .exe) | GitHub |

- **Multi-tenant SaaS:** registro en línea desde la landing, provisioning automático de la BD, panel SuperAdmin, suscripciones (PayPhone y transferencia), planes **Lite** (gratis), **Medium** y **Pro**.
- **Modos de empresa:** monoempresa o multiempresa (Macro empresa con subsidiarias y selector de empresa).
- **Módulos activables por empresa** en Configuración del Sistema: inventario, caja diaria, sucursales, talento humano, restaurante, equipos y servicio técnico, bancos y otros.
- **Correo:** SMTP con respaldo automático (`*_BACKUP`) y Resend. Buzones:

| Buzón | Uso |
|---|---|
| info@corpsimtelec.com | Información de los productos de CorpSimtelec |
| soporte@corpsimtelec.com | Avisos internos del sistema (`SMTP_SOPORTE`) y ayuda a clientes |
| ventas@corpsimtelec.com | Solicitudes de demo del formulario (`CONTACTO_DESTINO`) |
| ventas.firmaelectronica@corpsimtelec.com | Solicitudes de firma electrónica (`CONTACTO_FIRMA`) |
| corpsimtelec@gmail.com | Remitente actual de los correos (`SMTP_USER`); pendiente pasar a info@ |

## 2. Qué hace el sistema

### Acceso y seguridad
- Ingreso por usuario o correo. Primer arranque con creación de empresa y administrador.
- 12 roles: administrador, supervisor, contador, asistente de contabilidad, facturador, secretaria, operador, mesero, cajero, cocina, agente vendedor y técnico. Los permisos se validan en backend y frontend, y se pueden dar permisos extra por usuario.
- **Auditoría** (Administración → Auditoría):
  - registra automáticamente cada cambio, con quién, cuándo, IP y qué datos se enviaron;
  - guarda el antes y después en configuración, usuarios y precios;
  - registra los ingresos correctos y fallidos;
  - tiene filtros y exportación a CSV.
- Monitoreo de errores del servidor con aviso a soporte (máximo uno por hora). Credenciales del SRI cifradas.
- Trato de «usted» en todo el sistema, la app y los correos. La landing todavía usa «tú» (decisión pendiente).

### Facturación electrónica (SRI)
- Comprobantes: facturas, notas de crédito, notas de débito, notas de venta (RIMPE), retenciones, liquidaciones de compra y guías de remisión, firmados con el certificado .p12 del cliente. Ambientes de pruebas y producción.
- IVA turístico implementado (pendiente de despliegue): 8% en períodos expresos de decretos verificados, con Registro de Turismo/LUAF y servicios clasificados. El IVA general se mantiene; no se habilita el 12% como tarifa turística actual sin una norma que lo respalde.
- Salidas:
  - RIDE en PDF, con envío por correo y reenvío;
  - consulta pública del comprobante por clave de acceso.
- Anulación según las reglas del SRI: la nota de crédito no anula la factura. Hay modos de anulación configurables.
- Importación de ventas emitidas fuera de AELA, por XML o clave de acceso.
- Listado de facturas paginado, con totales de todo el filtro.
- Proformas convertibles en factura.
- Anticipos de clientes aplicados en la factura.

### Punto de venta y caja
- **POS:**
  - lectura de códigos con lector, cámara o celular;
  - ventas por unidad o paquete y pagos mixtos (efectivo, transferencia o tarjeta con banco);
  - funciona sin conexión: POS, Compras y Caja Diaria guardan la operación y la sincronizan sin duplicar.
- **Caja:**
  - caja diaria por caja física: apertura, movimientos, cierre con arqueo e historial;
  - caja chica.
- **Impresión:**
  - recibos térmicos por red, USB, Bluetooth o el Agente de impresión;
  - etiquetas de productos;
  - impresora interna en terminales Sunmi y lector DataWedge en Zebra.
- **Restaurante:** mesas, comandas, cocina y menú público con QR; pantalla «Menú digital» para armarlo con fotos, categorías y orden (precios con IVA); con varios locales, menú, mesas y QR por local.
- **Sucursales:**
  - puntos de emisión y varias cajas por punto;
  - stock por sucursal;
  - reportes de ventas e inventario por sucursal;
  - cada comprobante lleva en el XML y el RIDE el establecimiento, el punto y la dirección de la sucursal que lo emite, y el ATS informa el número de establecimientos (22-dic);
  - todos los comprobantes (también ND, retención, liquidación, guía y nota de venta) salen de la caja elegida o de la del navegador; las notas de venta tienen secuencial por punto (22-dic);
  - la app móvil elige la caja del equipo en Configuración y al cobrar.

### Productos, inventario y compras
- **Productos e inventario:**
  - catálogo de productos y servicios, con presentaciones por paquete;
  - importación desde Excel, XML o clave de acceso;
  - kardex con exportación;
  - bajas de inventario con acta y asiento (destrucción o donación);
  - control de IMEI y serie.
- **Compras:**
  - registro manual o desde XML o clave de acceso, con cuatro decimales;
  - Buzón SRI con descarga automática (sin confirmar en Railway);
  - clasificación de cada línea como inventario o gasto;
  - «Conciliar con XML»;
  - retenciones vinculadas a la compra.

### Contabilidad, bancos y tributario
- **Plan de cuentas:**
  - plan base o NIIF Supercias, con importación desde Excel;
  - asientos automáticos configurables por referencia (venta, costo, compras, nómina, bajas, activos).
- **Libros y estados:** períodos, mayor, balance de comprobación y estados financieros jerárquicos.
- **Bancos y cuentas:** libro de bancos, comprobantes, cheques, cuentas por cobrar y por pagar, y anticipos.
- **Tributario:**
  - ATS;
  - formulario 104 y declaraciones;
  - Anexos 23 y 24;
  - pago a cuenta de utilidades no distribuidas.
- **Activos fijos (Pro):**
  - depreciación con asiento;
  - ajustes de valor, traslados y mantenimiento;
  - toma física con QR, etiquetas, baja o venta.

### Talento humano (Medium y Pro)
- Departamentos, cargos, empleados, contratos y ausencias.
- **Nómina:**
  - IESS, décimos y fondos de reserva;
  - horas extras;
  - impuesto a la renta con la tabla del año y rebaja por gastos personales;
  - rol de pagos imprimible y en CSV.
- SBU oficial por año.

### Equipos y servicio técnico (activable)
- **Taller:**
  - órdenes de servicio (dos copias en una hoja A5) con QR de consulta, fotos y etiqueta;
  - presupuesto con aprobación en línea;
  - repuestos y bodega;
  - avisos push y correo al cliente;
  - tiempos y reporte por técnico.
- Trade-in y reacondicionamiento, garantías, mantenimiento preventivo y reportes en Excel y PDF.

### Otros
- **Ventas y clientes:** agente vendedor (cartera, pedidos, cobros en ruta y comisiones) y estadísticas.
- **Comunicación:** notificaciones en el sistema (campana) y avisos push.
- **Asistente de IA** (MCP): consultas de solo lectura, más proformas y cobros asistidos.
- **Configuración del Sistema** por pestañas:
  - General y Módulos;
  - Impresión y Equipos, con menú lateral;
  - Utilitarios: Agente de impresión por sistema operativo y QR del APK.
- **App móvil Android:**
  - versión de referencia 1.2.6 (24-dic): precios editables al vender y POS/notas de venta para contador y asistente de contabilidad;
  - POS y lector;
  - Taller;
  - pantalla Terminal (Sunmi, Zebra e impresoras Bluetooth).
  - APK de pruebas: https://github.com/raocampo/AELAERP/releases/download/app-android/aela-app.apk

### Landing (aelaerp.corpsimtelec.com)
- Menú: Producto ▾, Planes, Recursos ▾ y Contacto, igual en todas las páginas.
- Herramientas SRI gratis: RUC, clave de acceso, XML a PDF y calculadora de retenciones. Guías de uso.
- Formulario de contacto:
  - acuse automático al visitante;
  - «Revisar y enviar respuesta» desde el correo de ventas;
  - solicitudes de firma electrónica a su propio buzón.
- Sección **Firma electrónica**, todavía sin precios.

## 3. Valores que se actualizan cada año

| Valor | Archivo | Cuándo | Estado 2027 |
|---|---|---|---|
| SBU | `backend/utils/sbuEcuador.js` (`SBU_POR_ANIO`) | Diciembre | ✅ USD 500 (Decreto Ejecutivo 538) |
| Tabla de impuesto a la renta (personas naturales) | `backend/utils/tablaRentaPN.js` (`TABLAS_LORTI`) | Fines de diciembre | ⏳ El SRI aún no la publica; mientras falte, se usa la de 2026 y la calculadora lo indica |
| Canasta familiar básica | `backend/utils/rebajaGastosPersonales.js` (`CFB_2026`) | Enero o febrero | ⏳ Pendiente de publicación |

## 4. Consideraciones técnicas

- **Ambiente de producción del SRI:** no debe darse por listo solo por estar seleccionado. Requiere validación con certificado real.
- **Servicios públicos del SRI:** a veces no devuelven todo el detalle. Por eso el sistema permite la carga manual.
- **Migraciones:**
  - deben ser idempotentes;
  - hay que agregarlas también a `backend/scripts/applySchemaFixes.js`, que las aplica en las BD de todos los tenants;
  - `npm run db:migrate:safe` hace un respaldo antes de migrar.
- **Plan de cuentas:**
  - el plan base es un punto de partida que el contador adapta;
  - `ensureCuentaMovimiento` renombra una cuenta existente con el mismo código, por eso los módulos nuevos solo sugieren cuentas existentes.
- **En Windows:**
  - `prisma generate` puede fallar con `EPERM` si el backend está usando el cliente;
  - los archivos usan CRLF.
- **Copia de trabajo en MEGA:** no restaurar archivos sin revisar antes.
- **Pruebas:** nunca hacen llamadas reales al SRI ni envían correos reales.

## 5. Pendientes vigentes (28-dic-2026)

### Alta de proveedores y clientes con consulta al SRI
- Corregido el 28-dic (falta publicar y probar): en Proveedores y Clientes, la consulta por RUC o cédula guardaba el registro antes de pulsar «Guardar», y el guardado respondía «Ya existe…». Ver [seguimiento](pendientes-2026-12-28-compra-nota-venta.md).

### Prioridad: compra con nota de venta
- Comprobar el despliegue y las validaciones de longitud en `POST /api/compras`; probar una nota de venta física de USD 50, con secuencial corto y con el número completo.
- El usuario no recuerda los datos que originaron el error. No se ha confirmado qué columna excedió su longitud ni si el esquema del tenant difiere del esquema versionado. No ampliar columnas sin comprobarlo.
- Si reaparece con datos válidos, consultar los tamaños reales de `facturas_compra` en la BD de la empresa afectada y contrastarlos con `schema.prisma`. Instrucciones y pruebas en [pendientes-2026-12-28-compra-nota-venta.md](pendientes-2026-12-28-compra-nota-venta.md).
- Mantener los pendientes anteriores; revisar la tabla de IR 2027 en fuente oficial antes de la nómina de enero. La revisión normativa de esta sesión se centró en el IVA turístico.

### IVA turístico: comprobar despliegue
- Verificar despliegue, migración `20270101000000_iva_turistico`, cliente Prisma y APK 1.2.7. No se ha ejecutado esta migración en producción.
- Configurar Registro de Turismo y LUAF por actividad/establecimiento; identificar los servicios en Productos. Comprobar con el contador las habilitaciones reales.
- Nuevos decretos: revisar fuentes oficiales y ampliar el calendario, sin asumir que todo feriado tiene IVA reducido. No hay períodos de 2027 habilitados en el calendario al 28-dic.
- Compras antiguas: la migración reclasifica bases 8% antes agrupadas en 12%, conservando totales; las mezclas que no cuadran se dejan para conciliar con XML. Ventas históricas importadas antes del cambio requieren revisión del XML si perdieron la identificación del 8%; no se corrigen por inferencia.
- La revisión oficial distingue **8% de tarifa** frente al **límite de 12 días** restablecido por la sentencia 94-25-IN/26. No se encontró un decreto que fijara IVA turístico del 12% en las fuentes consultadas.

### Con fecha
- **Tabla de impuesto a la renta 2027:** cargarla apenas la publique el SRI y antes de la nómina de enero.
- **Canasta familiar básica 2027:** se publica en enero o febrero.
- **Pago a cuenta de utilidades:** confirmar con el contador los tramos del art. 39.2.1 antes de la primera declaración.

### Pruebas en producción (a cargo del usuario)
- Emitir en pruebas desde una caja del establecimiento 002 (factura, nota de venta, retención y guía) y revisar el número, el XML y el RIDE; armar el menú digital con fotos y probar el QR: ver [pendientes-2026-12-22-sucursales-establecimiento-ats.md](pendientes-2026-12-22-sucursales-establecimiento-ats.md).
- Pruebas del 19 al 21-dic:
  - Equipos y Servicio Técnico;
  - importar ventas del SRI;
  - paginación de facturas;
  - agente de impresión;
  - auditoría.
- App 1.2.6 publicada: cambiar el precio de una línea en el POS y cobrar; panel web con un usuario cajero (solo sus ventas). La versión 1.2.7 con IVA turístico está preparada localmente: ver [pendientes-2026-12-24-precio-app-dashboard-responsivo.md](pendientes-2026-12-24-precio-app-dashboard-responsivo.md).
- App en equipos reales:
  - Sunmi (V2, V2s o T2) y Zebra (TC21, TC26 o TC52);
  - impresora Bluetooth de 58 mm;
  - Taller desde el celular.
- Pendientes anteriores:
  - etiquetas en la impresora térmica;
  - venta sin internet;
  - conciliar con XML la compra del 10-dic;
  - primera baja de inventario real;
  - fichas de Activos Fijos;
  - Buzón SRI con Chromium en Railway.

### Solo si lo piden
- Control del precio al vender: hoy queda libre en web y app (decisión del 24-dic). Si un cliente lo pide, permiso «Cambiar precio al vender» (solo supervisor o descuento máximo): ver [pendientes-2026-12-24-precio-app-dashboard-responsivo.md](pendientes-2026-12-24-precio-app-dashboard-responsivo.md).

### Esperando decisión del usuario
- Precios de la firma electrónica (landing y respuesta sugerida).
- Trato de «tú» o «usted» en la landing.
- **AELA Tienda** (producto independiente): las 6 respuestas de la sección 7 de [plan-2026-12-20-tienda-en-linea.md](plan-2026-12-20-tienda-en-linea.md) y la revisión de diseños.
- **Remitente institucional de las facturas** (Gmail → info@ con Zoho): pasos en la sección 12 de [pendientes-2026-12-21-sucursales-sin-conexion-agente-terminales.md](pendientes-2026-12-21-sucursales-sin-conexion-agente-terminales.md).
- **Contacto del emisor en el pie de los comprobantes** (clientes grandes): está por analizar; ver la misma sección.

### Con el contador
- Trade-in: forma de pago 15, liquidación con IVA 0 % y cuenta puente 2.1.05.001.
- Anticipo aplicado como forma de pago 15 o con la forma de pago original.
- Cuentas de gasto para las bajas de inventario.
- Notas de venta RIMPE con productos gravados: hoy todas van con base 0 %.

### Dependen de terceros
- **AVALAB:** facturas faltantes, notas de crédito y cobros ([detalle](pendientes-2026-11-10-avalab-conciliacion-cobros-bancos.md)).
- **PAX:** su SDK (NeptuneLite) solo lo entrega el distribuidor.
- **Play Store:** hace falta EAS o una clave de firma propia.

### Desarrollo sugerido (nada autorizado todavía)
1. **Verificación en dos pasos** (app autenticadora) y política de contraseñas configurable.
2. Depuración automática de registros de auditoría antiguos, si la tabla crece mucho.
3. **Talento humano:** nómina en PDF o Excel, historial salarial y aviso de ausencias por aprobar.
4. **Reportes:** ventas por período y compras por proveedor, más allá de Estadísticas.
5. **Activos Fijos (opcional):** QR con la cámara dentro del sistema e impuesto diferido (NIC 12).
6. Pruebas de pantallas completas con navegador (Playwright) para venta, compra y cierre de caja. Hoy existen como pruebas de integración del backend.
7. WhatsApp Business API para el taller. Está detenido por costo; hoy se usan avisos push gratis y correo.

## 6. Documentos de referencia

- Arquitectura: [arquitectura.md](arquitectura.md) y [arquitectura-multitenant.md](arquitectura-multitenant.md).
- Instalación y despliegue: [instalacion.md](instalacion.md), [puesta-en-marcha.md](puesta-en-marcha.md) y [despliegue.md](despliegue.md).
- Funciones: [modulos.md](modulos.md), [api.md](api.md), [manual-usuario.md](manual-usuario.md) y [manual-tecnico.md](manual-tecnico.md).
- Planes:
  - [app móvil y terminales](plan-2026-12-17-app-movil-terminales.md);
  - [equipos y servicio técnico](plan-2026-12-17-modulo-equipos-servicio-tecnico.md);
  - [tienda en línea](plan-2026-12-20-tienda-en-linea.md);
  - [agente vendedor](roadmap-agente-vendedor.md).
- Seguridad:
  - [incidente de Railway](seguridad-2026-10-21-incidente-railway.md);
  - [rotación de credenciales](seguridad-2026-10-22-rotacion-credenciales.md).

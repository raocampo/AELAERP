# Documentación AELA ERP

Este directorio concentra la documentacion funcional y tecnica principal del proyecto.

## Indice

- [Guía de diseño de la interfaz](guia-diseno-ui.md) — **obligatoria antes de cambiar el frontend**.

- [Bitácora del 2027-01-01](bitacora-2027-01-01.md) — lo realizado y lo pendiente.

- [Retorno PayPhone](retorno-payphone.md) — regreso del navegador, aviso POST y validación pendiente del circuito de pago.

- [Despliegue de claves de certificado](despliegue-claves-certificado.md) — backfill automático al arrancar, respaldo previo y reversión.

- [Guardar factura sin firmar (28-dic)](pendientes-2026-12-28-guardar-factura-sin-firmar.md) — acciones separadas, contrato API y verificaciones; pendiente de publicación.

- [Dependencias y entorno](dependencias.md) — Node.js 24, instalación reproducible, compatibilidad y pruebas locales.
- [Índice completo de la API](api-prefijos.md) — los 60 prefijos y sus routers, generados desde la aplicación.
- [Almacenamiento local](almacenamiento-local.md) — ubicación de respaldos y certificados heredados fuera del repositorio.
- [Propuesta de arranque](propuesta-arranque.md) — unificar npm start y start.sh; pendiente de implementación y validación antes de desplegar.

- [IVA turístico: fuentes oficiales, implementación y pruebas (28-dic)](plan-2026-12-28-iva-turistico.md) — tarifa diferenciada 8%, distinción frente al límite de 12 días, configuración por establecimiento/actividad, web/app y comprobaciones del despliegue y migración.

- [Puesta al día y error al registrar una nota de venta en Compras (28-dic)](pendientes-2026-12-28-compra-nota-venta.md) — **leer primero para retomar**: pull de 125 commits, respaldo de cambios locales, validaciones de longitud y comprobaciones pendientes del incidente.

- `infografia/` — infografía y diapositivas «AELA ERP de cero a experto» en HTML (sin internet; PDF con Ctrl+P) y en PowerPoint (.pptx editables), con capturas reales del sistema; reel vertical 9:16 (.pptx y .mp4 listo para redes)

- `pendientes-2026-12-24-precio-app-dashboard-responsivo.md`
  - app 1.2.5: precio editable al vender (POS, factura, pedido); dashboard con una sola barra de accesos rápidos y ventas según el usuario (cajero ve solo las suyas); revisión responsiva de 64 pantallas (Nueva compra, Usuarios, Notas de venta, Pagos especiales, Ayuda, barra superior en celular)

- `pendientes-2026-12-23-capturas-reels.md`
  - capturas reales con datos ficticios (7 pantallas), 7 diapositivas «Así se ve» en las presentaciones 16:9 (25 en total), reel vertical en PowerPoint y video MP4 1080 × 1920 de 37 s para Reels/TikTok; reel solo del POS (buscar, carrito, cliente, cobro con De Una, factura emitida, caja); reels de facturación electrónica e inventario (tipos de movimiento con nombre legible); menú lateral compacto al abrir el sistema; nombre de la forma de pago en el detalle de factura

- `pendientes-2026-12-22-app-pagos-apps-financieras.md`
  - app 1.2.4: al cobrar se cierra la venta (el carrito del POS ya no queda lleno); «Imprimir recibo» y «Enviar por WhatsApp» (enlace de la factura al celular del cliente)
  - app 1.2.3: cantidad editable con el teclado numérico (POS, nueva factura, comanda, pedido del vendedor)
  - app 1.2.2: cobro con apps financieras (De Una, Ahorita u otra, con código de transacción) en POS, nueva factura y cobro del vendedor; cuenta bancaria en app/transferencia/tarjeta (antes la tarjeta se rechazaba y «Aplicaciones» contaba como efectivo)
- `pendientes-2026-12-22-impresion-termica.md`
  - app 1.2.1: ya no se cierra al cobrar (totales Decimal como texto) e imprime sola el recibo; ticket térmico completo (tildes PC437, hora de Ecuador, forma de pago, clave de acceso, enlace, dirección de la sucursal); web sin recibo doble; PDF del recibo a 80 mm; agente en Linux con systemd en vez de crontab
- `pendientes-2026-12-22-sucursales-establecimiento-ats.md`
  - app móvil 1.2.0 con selector de caja (Configuración, cobro del POS y nueva factura; mesas del local de la caja); restaurante con varios locales: menú por local (cada plato marca sus locales), mesas por local, QR por local y nombre de mesa único por local (migración)
  - sucursales para todos los giros: todos los comprobantes emiten desde la caja elegida o la del navegador (trade-in, taller, restaurante), selector «Emitir desde:» en ND, retención, liquidación y nota de venta, notas de venta con secuencial por punto (migración), guías sin «001» fijo; restaurante: pantalla Menú digital (QR) con fotos comprimidas, categorías y orden, precio con IVA en el menú público
  - facturar desde sucursales: el XML lleva estab/ptoEmi y dirección del establecimiento que emite (antes salían los de la configuración); RIDE con la dirección de la sucursal; ATS numEstabRuc como número de establecimientos; pendientes (selector en ND, retenciones y liquidaciones)
- `pendientes-2026-12-21-cierre-sesion.md`
  - cierre del 21-dic: tabla de lo realizado (26 commits), decisiones del usuario (buzones, pie de comprobantes, firma sin precios) y por dónde empezar mañana
- `pendientes-2026-12-21-sucursales-sin-conexion-agente-terminales.md`
  - estado-proyecto.md reescrito como foto actual (historial guardado aparte); auditoría ampliada (registro automático de cambios, antes/después, ingresos y pantalla Administración → Auditoría); menú de la landing unificado (Producto ▾, Planes, Recursos ▾, Contacto) en todas las páginas; pruebas automáticas del día completo (POS, compras, caja hasta el cierre); firma electrónica en la landing (sin precios) y en los correos de contacto; buzones: info@ (información), soporte@ (SMTP_SOPORTE y ayuda), ventas@, ventas.firmaelectronica@ (solicitudes de firma)
  - Configuración: Impresión y Utilitarios con menú lateral, Equipos en subpestañas, agente por sistema (Windows/macOS/Linux), QR del APK; solicitudes de demo: «Revisar y enviar respuesta» (página firmada) en lugar del mailto que Zoho bloqueaba, y aviso a ventas si falla el acuse
  - trato de «usted» unificado (web, app, mensajes del servidor y correos); Configuración del Sistema por pestañas (?seccion=) con nueva pestaña «Utilitarios» (agente .exe y APK de Android)
  - app móvil: pestaña «Taller» (tablero, detalle con fotos, estados, WhatsApp y aprobación, recepción de equipos); cobro y entrega siguen en la web/POS
  - agente de impresión como .exe de Windows (sin instalar Node, pide la clave, arranca con Windows), publicado por GitHub Actions en la versión agente-impresion
  - sucursales fase 2: caja diaria por caja física (cabecera X-Caja-Id, índices únicos parciales), tablero «Todas las cajas» con cierre de cualquier caja
  - terminales POS en la app: impresora interna Sunmi, lector Sunmi/Zebra (DataWedge), impresoras Bluetooth; PAX no (SDK propietario); APK de pruebas compilado por GitHub Actions: https://github.com/raocampo/AELAERP/releases/download/app-android/aela-app.apk (falta probar en Sunmi/Zebra reales)
  - sucursales fase 4: Estadísticas → ventas por sucursal y punto de venta (rango de fechas, CSV) y valor del inventario por sucursal
  - sucursales fase 3: stock por sucursal (la Matriz tiene el resto del total), transferencias, anulaciones vuelven a la sucursal de origen
  - modo sin conexión en Compras y Caja Diaria; la cola reenvía con la sesión actual y muestra las rechazadas (panel Reintentar/Descartar); se eliminó /api/sync sin uso
- `pendientes-2026-12-20-cierre-sesion.md` (historial del cierre del 20-dic)
  - cierre del 20-dic: 24 commits (taller completo, notificaciones, anticipos generales y por banco, CI con PostgreSQL, monitoreo de errores, avisos push gratis al cliente, menú Restaurante), pruebas en producción pendientes, AELA Tienda esperando decisiones del usuario, notas técnicas
- `plan-2026-12-20-tienda-en-linea.md` (PLAN, sin implementar)
  - AELA Tienda: producto propio que funciona sola y se une a AELA ERP con un conector (API con clave: productos/stock del ERP a la tienda, pedido pagado al ERP con factura); fases 0 a 4, diseños de referencia y decisiones pendientes
- `pendientes-2026-12-20-equipos-anticipo-a5-tecnicos.md`
  - parte 5: avisos automáticos y gratis al cliente (notificación push en su celular desde la página de la orden y correo) al pasar a presupuesto, espera de repuesto, listo o no reparado
  - parte 4: sugerencias de productos flotantes (ya no se recortan), órdenes de servicio en pestañas por estado, correo a bodega para pedir repuestos
  - parte 3: el cliente aprueba o rechaza el presupuesto en el enlace (no se envía presupuesto vacío), errores en el superadmin, anticipos por banco con Libro de Bancos y cliente ligado en CxC
  - parte 2: notificaciones (campana), presupuesto real (PDF/WhatsApp/página pública), repuestos con stock y avisos a bodega, cotización al recibir, anticipos en factura para todas las empresas, pruebas de integración con PostgreSQL en el CI, monitoreo de errores 500
  - enlace/QR de la orden reparado (500 por campo inexistente), orden con las dos copias en una hoja A5, anticipo del cliente aplicado solo al cobrar (SRI 15), reporte por técnico, patrón de desbloqueo dibujado, margen neto del descuento; ATS de Laboratorio San José confirmado resuelto; sugerencias PRO
- `pendientes-2026-12-20-puesta-al-dia.md`
  - copia local sincronizada con `main` (74 commits), 417/417 pruebas; resumen consolidado de pendientes (tabla de IR 2027 aún no publicada, ATS de Laboratorio San José sin validar en DIMM)
- `pendientes-2026-12-19-cierre-sesion.md`
  - resumen del 15 al 19 de diciembre (módulo Equipos y Servicio Técnico completo, importar ventas del SRI, paginación, vista previa en WhatsApp) y pendientes vigentes: pruebas en producción, validaciones con el contador y desarrollo sugerido
- `pendientes-2026-12-19-vista-previa-whatsapp-orden.md`
  - imagen y textos de vista previa (og:image) del enlace de consulta de la orden de servicio que se envía por WhatsApp: estado-orden.html generado en el build, reglas de Vercel; imagen general del sistema
- `pendientes-2026-12-19-etiqueta-importar-xml-paginacion.md`
  - importar ventas emitidas fuera de AELA (sistema del SRI) de cualquier fecha: XML sueltos o ZIP con el sobre de autorización, validación del RUC emisor, modo por claves de acceso o .txt del SRI que descarga los XML
  - paginación del listado de facturas; etiqueta adhesiva con código de barras del código interno del equipo; marca Clon (armado), modelo opcional, "Equipo" = marca + modelo; orden impresa A4 en dos medias hojas A5 o A5 por copia
- `pendientes-2026-12-19-equipos-fase5-qr-reportes.md`
  - fase 5 del módulo Equipos: QR en la orden impresa con página pública del estado de la reparación (imprimible), orden de ingreso por WhatsApp con enlace, equipos de servicio sin número de serie (código interno SS-…)
  - mantenimiento preventivo agendado al entregar con recordatorio por WhatsApp; reportes (stock, antigüedad, cuadre, margen, garantías, órdenes, trade-in) en Excel y PDF
- `pendientes-2026-12-18-tradein-reacondicionamiento.md`
  - fase 4 del módulo Equipos: trade-in (revisión, verificación de robo, declaración, acta PDF, equipo usado al stock, saldo a favor aplicado en la factura como forma de pago 15, liquidación de compra si no tiene RUC)
  - reacondicionamiento con costo acumulado (repuestos del inventario y servicios); supuestos tributarios a validar con el contador
- `pendientes-2026-12-18-imei-buzon-bajas-unidad.md`
  - IMEI de las compras del buzón del SRI (líneas sin producto reconocidas por código o alias), lista de equipos de compras sin IMEI con avisos en Equipos y en el buzón, registro al asignar en Ítems por revisar
  - bajas de inventario por unidad: se marcan los IMEI que salen, pasan a BAJA, van en el acta y vuelven a stock si se anula la baja
- `pendientes-2026-12-18-taller-ordenes-servicio.md`
  - nueva orden de servicio con los campos de la orden en papel: cliente desde clientes/catastro SRI (sin "cliente nuevo"), equipo por serie con marca, modelo y P/N, fecha y hora de recibido, entrega con atajos, fallas comunes por tipo, fotos (PC y celular por QR)
  - repuestos entregados por bodega al técnico (sin doble descuento al cobrar), WhatsApp de la empresa con historial, consulta e informe de garantía, IMEI del stock desde Productos, devolución parcial con nota de crédito
- `pendientes-2026-12-18-fase1-imei-compras-ventas.md`
  - fase 1 del módulo Equipos: IMEI/serie en compras, factura, nota de venta y POS (RCVRCD Art. 19/21); `<detallesAdicionales>` con IMEI, garantía y condición; texto de garantía en la Información Adicional (LODC Art. 11/12); anulación devuelve a stock
  - sin "rubro principal": se crean los tipos base (celulares, computadoras, electrodomésticos, otros) y cada producto indica su tipo
- `pendientes-2026-12-18-modulo-equipos-servicio-tecnico.md`
  - módulo Equipos y Servicio Técnico activable por empresa (como Restaurante): tipos de equipo, IMEI/serie únicos, historial, garantías, taller con órdenes de servicio y cobro en el POS; rol Técnico
  - página web: sección "Módulos especializados" (Restaurante y Equipos y Servicio Técnico)
- `pendientes-2026-12-17-app-camara-impresora-red.md`
  - app móvil: Expo SDK 54 alineado, lectura con cámara (POS, factura, pedido, comanda, inventario, nuevo producto), crear producto con el código, lector del computador
  - Agente de impresión: impresora de red (IP privada) desde cualquier equipo web o app; impresión directa desde la app (módulo nativo aela-impresora-red)
- `plan-2026-12-17-app-movil-terminales.md` (PLAN, sin implementar)
  - app móvil en terminales Sunmi V2s/V3, Zebra TC22/TC27 y PAX A920Pro: capa de terminal (impresora interna, Bluetooth, red directa, PDF), lectores (Sunmi, DataWedge, cámara), configuración por equipo
- `plan-2026-12-17-modulo-equipos-servicio-tecnico.md` (PLAN; fases 0 a 4 implementadas el 2026-12-18 y fase 5 el 2026-12-19)
  - módulo genérico por serie/IMEI activable por cliente: tipos de equipo, compras/ventas con serie, taller (mantenimiento y reparación), garantías, trade-in, reacondicionamiento, trazabilidad
- `pendientes-2026-12-17-contacto-correo-precios.md`
  - POST /api/contacto: el formulario "Solicita tu demo" llega por correo a ventas (Responder a = visitante), con campo trampa y límites
  - `trust proxy` en app.js (límites por IP reales en Railway); precios web: Esencial $35, Negocio $55, Completo $85
- `pendientes-2026-12-17-landing-empresarial.md`
  - portada de la web rediseñada: vista del producto, soluciones, asistente IA, seguridad, cómo empezar, preguntas frecuentes
  - íconos SVG en lugar de emojis, planes ordenados (Medium/Pro como prueba de 15 días), formulario de contacto por WhatsApp
- `pendientes-2026-12-17-asistente-ia-facturar-proforma.md`
  - asistente IA: facturar una proforma con confirmación (factura electrónica real al SRI), toma atómica, idempotencia
  - refactor: `emitirFacturaVenta` (POST /api/facturas) y `vincularFacturaAProforma` compartidas con las pantallas
- `pendientes-2026-12-16-asistente-ia-mcp.md`
  - comparación con fiscalbase.io; servidor MCP de solo lectura (/api/mcp) para Claude, ChatGPT, Cursor
  - claves por usuario (Configuración → 🤖 Asistente IA), 10 herramientas, permisos por rol
  - fase 2 (2026-12-17): preparar proformas y cobros con confirmación (preparar → “sí” → confirmar_operacion); también enviar proformas por correo y aprobar compras para la declaración
- `pendientes-2026-12-16-compras-contador-lote.md`
  - Compras: selección en lote (página o todas las del filtro) y check del contador para la declaración por RUC/proveedor
  - resumen ✅ cuentan / ⏳ falta check / 🚫 no cuentan, filtro Declaración, POST /api/compras/lote con auditoría
- `pendientes-2026-12-16-lector-codigos-celular.md`
  - botón 📷 Cámara (leer códigos con la cámara del equipo) en POS, Factura, Nota de venta, Compras, Etiquetas y Toma física de activos
  - celular como lector del computador: QR "📱 Lector celular", página pública /lector/:token, /api/lector-remoto (en memoria)
- `pendientes-2026-12-16-web-recursos-producto-manual.md`
  - producto escrito a mano en POS/Factura/Nota de venta ahora se guarda en el catálogo (también sin inventario)
  - web: WhatsApp flotante (número corregido), menú Recursos con herramientas y guías, "Prueba gratis"
- `pendientes-2026-12-16-herramientas-sri-web.md`
  - página web: herramientas SRI gratuitas (consultar RUC, comprobante por clave de acceso, XML a PDF, calculadora de retenciones) y guía para anular una factura
  - backend público /api/herramientas con límite por IP, sin guardar datos
- `pendientes-2026-12-15-anulacion-facturas-sri.md`
  - anular una factura: en el portal del SRI (hasta el día 7 del mes siguiente) o con nota de crédito, que NO anula la factura ante el SRI
  - corrige F104, F101 y ATS (la factura con NC sigue siendo venta; NC por su fecha) y reclasifica las anulaciones antiguas
- `pendientes-2026-12-15-estado-sbu-ir.md`
  - estado-proyecto.md con la lista de pendientes vigente; SBU 2027 (USD 500, Decreto 538) y tabla de impuesto a la renta por año
- [Precisión y conciliación de compras](pendientes-2026-12-10-precision-compras.md)
  - despliegues verificados y seguimiento de una factura histórica pendiente de conciliar en producción
- `pendientes-2026-12-04-cierre-sesion.md`
  - resumen de lo realizado el 3 y 4 de diciembre (commits y documentos) y lista para retomar: pruebas en producción, estado-proyecto, SBU 2027, sucursales, offline, seguridad
- `pendientes-2026-12-04-bajas-inventario.md`
  - bajas de inventario (destrucción o donación) con acta PDF, asiento y declaración juramentada (Circular NAC-DGECCGC26-00000006)
  - estado confirmado: LSAC y El Rincón resueltos; recibos térmicos OK; falta probar etiquetas y venta sin internet
- `pendientes-2026-12-04-activos-venta-superavit.md`
  - baja de activos revaluados: superávit trasladado a resultados acumulados (NIC 16 p.41)
  - ventas de activos con factura vinculada en el F104 (402/412/422 y 404/406); lint del frontend sin advertencias
- `pendientes-2026-12-04-activos-fijos-fase3.md`
  - Activos Fijos operativo (ideas de SVEHCSA): ficha técnica por categoría, fotos y documentos, mantenimiento con plan preventivo y alertas
  - toma física con lector de QR, etiquetas QR, hoja de vida y acta de baja en PDF
- `pendientes-2026-12-03-afinamiento.md`
  - SBU 2026 corregido a USD 482 (antes 480) y SBU oficial por año en nómina
  - ATS: liquidaciones de compra en compras (validado con el XSD oficial) y razón social del informante saneada
  - registro del envío por correo de cada factura y botón "Enviar por correo"
- `pendientes-2026-12-03-activos-fijos-pro.md`
  - fase PRO de Activos Fijos: mejoras, revaluación y deterioro con recálculo; depreciación por centro de costo
  - reporte tributario (deducible/no deducible), traslados con acta PDF, importación Excel y compras de activos en F104 (501/511/521)
- `pendientes-2026-12-03-sri-novedades.md`
  - revisión contra la Ficha Técnica v2.34 y resoluciones 2026: anexos 22, 25, 26 y retenciones ya cumplidos
  - nuevo: Anexo 24 (gran contribuyente), Anexo 23 (materiales de construcción), pago a cuenta de utilidades no distribuidas y aviso de declaración y pago conjunto
- `pendientes-2026-12-03-activos-fijos.md`
  - módulo nuevo de Activos Fijos: categorías, depreciación mensual en línea recta, alta y baja/venta con asiento
  - validado con PostgreSQL real (migración, integración HTTP e interfaz); pendiente el deploy
- `pendientes-2026-11-10-avalab-conciliacion-cobros-bancos.md`
  - conciliación AVALAB vs AELA: 54 facturas desde el 20/10 no llegaron; NC y anulaciones sin endpoint
  - cobros CxC no-efectivo ahora crean su movimiento en Libro de Bancos
- `pendientes-2026-11-10-ats-detalle-ventas.md`
  - DIMM rechazaba ventas: tipo de comprobante 18, tipoCliente solo con pasaporte, formas de cobro
- `seguridad-2026-10-22-rotacion-credenciales.md`
  - renovación coordinada y almacenamiento de las claves nuevas fuera de Git
  - migración transaccional del cifrado de contraseñas de tenants y comprobaciones
- `seguridad-2026-10-21-incidente-railway.md`
  - inventario sin valores secretos y plan de respuesta al aviso de seguridad de Railway
  - acceso público de PostgreSQL cerrado y disponibilidad verificada sin reiniciar servicios
  - rotación coordinada de PostgreSQL, correo, sesiones y contraseñas cifradas de tenants
- `pendientes-2026-10-21-factura-telefono-largo.md`
  - error al guardar una factura con dos números telefónicos: formulario de 50 y columna de 20
  - ampliación sin recortes, validación previa al secuencial y pruebas del SQL en PostgreSQL
- `pendientes-2026-10-20-correo-facturas-cola-sri.md`
  - caso confirmado de El Rincón de la Catedral dentro de corpsimtelec multiempresa
  - corrección del correo omitido por la cola SRI y del RIDE incompleto; recuperación de correos pendiente
- `revision-2026-10-20-envio-correos-facturas.md`
  - revisión preliminar de sys: destinatarios y envío normal y por cola SRI
  - diferencia entre autorización fiscal y entrega de correo; confirmación del proveedor pendiente
- `pendientes-2026-10-19-lavatodo-no-inventariable.md`
  - causa y corrección de una compra vinculada a un producto sin control de inventario
  - entrada autorizada de ocho unidades y verificación sin duplicados
- `pendientes-2026-10-17-factura-iva-no-vigente.md`
  - rechazo SRI 52 por IVA 12% en una factura de octubre de 2026
  - validación por fecha, corrección del selector en Facturación/POS y pasos para la factura rechazada
- `puesta-en-marcha.md`
  - instalacion local de desarrollo
  - variables de entorno
  - bootstrap inicial
  - problemas comunes
- `instalacion.md`
  - instalacion Linux/VPS con script automatizado
  - instalacion Windows local con autoarranque como servicio
  - actualizacion sin downtime
  - cambio de plan, backups, problemas comunes
- `arquitectura.md`
  - estructura backend y frontend
  - multiempresa
  - tipos de sistema y seguridad
- `modulos.md`
  - descripcion funcional de cada modulo
  - configuracion SRI y configuracion del sistema
  - plan de cuentas base editable
- `api.md`
  - endpoints principales del backend
  - notas sobre autenticacion y bloqueos por rol o modulo
- `estado-proyecto.md` (foto actual revisada el 28-dic-2026)
  - foto actual: plataforma e infraestructura, qué hace el sistema por área, buzones de correo
  - valores que se actualizan cada año (SBU, tabla de IR, canasta básica)
  - consideraciones técnicas y pendientes vigentes
- `estado-proyecto-historial-hasta-2026-12-19.md`
  - copia íntegra del documento anterior (historial de abril a diciembre de 2026)
- `arquitectura-multitenant.md`
  - modelo de despliegue una-BD-por-cliente
  - planes Lite / Medium / Pro / White-label
  - flujo de activacion y provisioning automatico
  - resolucion de tenant por subdominio
  - pool de conexiones Prisma
  - variables de entorno y seguridad
  - escalabilidad
- `guia-implementacion-sistemas-hermanos.md`
  - PWA Service Worker adaptable a SUJAM y SGD-LTYC
  - IndexedDB + cola de sincronizacion offline (copiar tal cual)
  - Endpoint /api/sync/flush con adaptacion por entidad
  - Banner offline + toast actualizacion SW
  - Scripts de instalacion: variables a cambiar por sistema
  - Checklist de implementacion para cada sistema

## Recomendacion de lectura

1. Empezar por `puesta-en-marcha.md`
2. Continuar con `modulos.md`
3. Revisar `arquitectura.md` para desarrollo y mantenimiento
4. Revisar `arquitectura-multitenant.md` para el modelo SaaS y ventas
5. Consultar `api.md` para integraciones o pruebas manuales
6. Revisar `estado-proyecto.md` para el estado funcional real y los pendientes
7. Revisar [cuentas-vencidas.md](cuentas-vencidas.md) para acceso de consulta, fechas y renovación

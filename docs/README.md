# Documentación AELA ERP

Este directorio concentra la documentacion funcional y tecnica principal del proyecto.

## Indice

- `pendientes-2026-12-18-modulo-equipos-servicio-tecnico.md`
  - módulo Equipos y Servicio Técnico activable por empresa (como Restaurante): tipos de equipo, IMEI/serie únicos, historial, garantías, taller con órdenes de servicio y cobro en el POS; rol Técnico
  - página web: sección "Módulos especializados" (Restaurante y Equipos y Servicio Técnico)
- `pendientes-2026-12-17-app-camara-impresora-red.md`
  - app móvil: Expo SDK 54 alineado, lectura con cámara (POS, factura, pedido, comanda, inventario, nuevo producto), crear producto con el código, lector del computador
  - Agente de impresión: impresora de red (IP privada) desde cualquier equipo web o app; impresión directa desde la app (módulo nativo aela-impresora-red)
- `plan-2026-12-17-app-movil-terminales.md` (PLAN, sin implementar)
  - app móvil en terminales Sunmi V2s/V3, Zebra TC22/TC27 y PAX A920Pro: capa de terminal (impresora interna, Bluetooth, red directa, PDF), lectores (Sunmi, DataWedge, cámara), configuración por equipo
- `plan-2026-12-17-modulo-equipos-servicio-tecnico.md` (PLAN; fases 0, 2 y 3 implementadas el 2026-12-18)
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
- `estado-proyecto.md`
  - realizado
  - validado
  - pendiente
  - riesgos y siguientes pasos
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

// ====================================
// AELA — Configuración de la app Express
// backend/app.js
// ====================================

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const { montarApi: registrarApi } = require('./utils/accesoSuscripcion');
const montarApi = (prefijo, ...handlers) => registrarApi(app, prefijo, ...handlers);

// Monitoreo de errores 500 (2026-12-20): primero, para ver todos los requests.
const monitorErrores = require('./utils/monitorErrores');
app.use(monitorErrores.middlewareMonitor);
monitorErrores.vigilarProceso();
app.disable('x-powered-by');
app.use(require('./utils/cabeceras').cabeceras());
app.use(require('./utils/respuestasSeguras').respuestasSeguras);
// En Railway las peticiones llegan a través de un proxy: confiar en el primer
// salto para que req.ip sea la IP del visitante (límites por IP de las rutas
// públicas: herramientas, contacto, registro, comprobantes, lector remoto).
app.set('trust proxy', 1);

const { esEnvioPortalSri } = require('./utils/envioPortalSri');
const corsGeneral = cors({
  origin: (origin, callback) => {
    // Combina FRONTEND_URL y CORS_EXTRA_ORIGINS para facilitar dominios personalizados
    const base   = (process.env.FRONTEND_URL       || 'http://localhost:5174').split(',').map(s => s.trim());
    const extra  = (process.env.CORS_EXTRA_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    // El propio servidor también es un origen válido: sus páginas (p. ej.
    // /api/contacto/responder) envían formularios a sí mismas.
    const propio = [
      process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '',
      (() => { try { return new URL(process.env.API_PUBLIC_URL || 'https://aelaerp-production.up.railway.app/api').origin; } catch { return ''; } })(),
    ].filter(Boolean);
    const allowed = [...new Set([...base, ...extra, ...propio])];
    // En desarrollo permitir cualquier origen localhost/127.0.0.1
    if (!origin || process.env.NODE_ENV !== 'production') return callback(null, true);
    if (allowed.includes(origin)) return callback(null, true);
    return callback(new Error(`CORS: origen no permitido → ${origin}`));
  },
  credentials: true,
  exposedHeaders: ['X-AELA-Acceso', 'X-AELA-Vencimiento'],
  // X-Caja-Id: caja física del navegador (Sucursales fase 2, utils/contextoCaja.js)
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Slug', 'X-Caja-Id'],
});
// Única excepción: las claves de acceso que el usuario envía desde su propia
// sesión en el portal del SRI (Buzón, «Conectar desde portal SRI»). La ruta
// exige el identificador temporal que AELA entregó a ese usuario y no recibe
// cabeceras CORS de respuesta.
app.use((req, res, next) => (esEnvioPortalSri(req) ? next() : corsGeneral(req, res, next)));

// Errores del navegador: antes del límite de 10 MB y del tenant (utils/erroresNavegador.js).
app.use('/api/errores-cliente', require('./routes/erroresNavegador'));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

app.use('/uploads/logos', express.static(path.join(__dirname, 'uploads', 'logos'), { dotfiles: 'deny', index: false }));

const authRoutes = require('./routes/auth');
const usuariosRoutes = require('./routes/usuarios');
const clientesRoutes = require('./routes/clientes');
const proveedoresRoutes = require('./routes/proveedores');
const productosRoutes = require('./routes/productos');
const comprasRoutes = require('./routes/compras');
const facturasRoutes = require('./routes/facturas');
const retencionesRoutes = require('./routes/retenciones');
const liquidacionesRoutes = require('./routes/liquidacionesCompra');
const atsRoutes = require('./routes/ats');
const contabilidadRoutes = require('./routes/contabilidad');
const empresasRoutes = require('./routes/empresas');
const notasVentaRoutes = require('./routes/notasVenta');
const configuracionSistemaRoutes = require('./routes/configuracionSistema');
const cajaRoutes = require('./routes/caja');
const inventarioRoutes = require('./routes/inventario');
const bajasInventarioRoutes = require('./routes/bajasInventario');
const registroRoutes = require('./routes/registro');
const notasDebitoRoutes = require('./routes/notasDebito');
const declaracionesRoutes = require('./routes/declaraciones');
const buzonRoutes = require('./routes/buzon');
const guiasRemisionRoutes = require('./routes/guiasRemision');
const bancosRoutes = require('./routes/bancos');
const comprobantesBancariosRoutes = require('./routes/comprobantes-bancarios');
const cxcRoutes = require('./routes/cxc');
const cxpRoutes = require('./routes/cxp');
const cajaChicaRoutes = require('./routes/cajaChica');
const anticiposRoutes = require('./routes/anticipos');
const transportistasRoutes = require('./routes/transportistas');
const talentoHumanoRoutes = require('./routes/talentoHumano');
const puntosEmisionRoutes = require('./routes/puntosEmision');
const sucursalesRoutes = require('./routes/sucursales');
const cajasRoutes = require('./routes/cajas');
const superAdminRoutes    = require('./routes/superAdmin');
const impresoraRoutes     = require('./routes/impresora');
const utilidadesRoutes    = require('./routes/utilidades');
const proformasRoutes             = require('./routes/proformas');
const vendedorRoutes              = require('./routes/vendedor');
const retencionesRecibidasRoutes  = require('./routes/retenciones-recibidas');
const externalRoutes              = require('./routes/external');
const suscripcionPagoRoutes       = require('./routes/suscripcionPago');
const mesasRoutes                 = require('./routes/mesas');
const equiposRoutes               = require('./routes/equipos');
const servicioTecnicoRoutes       = require('./routes/servicioTecnico');
const menuPublicoRoutes           = require('./routes/menuPublico');
const comprobantesPublicosRoutes  = require('./routes/comprobantesPublicos');
const estadisticasRoutes          = require('./routes/estadisticas');
const activosFijosRoutes          = require('./routes/activosFijos');
const { soloMediumOPro, soloPro } = require('./middleware/edition');
const { contarPendientes } = require('./utils/colaSRI');
const { proteger } = require('./middleware/auth');
const { resolverTenant } = require('./middleware/tenant');
const prismaModule        = require('./config/prisma');

// 1. Resolver tenant → inyecta req.prisma con el cliente de la BD del tenant
app.use(resolverTenant);
app.use(require('./utils/mantenimiento').mantenimiento);

// 2. Si el tenant fue resuelto, activar su cliente como contexto global de prisma
//    para este request. Así todos los módulos que hacen require('./config/prisma')
//    obtienen automáticamente el cliente correcto sin necesidad de usar req.prisma.
app.use((req, _res, next) => {
  if (req.prisma && req.prisma !== prismaModule._globalClient) {
    prismaModule.runWithClient(req.prisma, next);
  } else {
    next();
  }
});

// 3. Caja física del navegador (cabecera X-Caja-Id) para los movimientos de
//    caja diaria de este request — ver utils/contextoCaja.js.
app.use(require('./utils/accesoSuscripcion').vigilarAccesoSuscripcion);
app.use(require('./utils/contextoCaja').middlewareCaja);

// 4. Auditoría: registra cada cambio exitoso de un usuario con sesión
//    (utils/auditoria.js). Va después del tenant para usar su base.
app.use(require('./utils/auditoria').middlewareAuditoria);
// Permisos por acción en modo de prueba: solo registra, no bloquea.
app.use(require('./utils/permisosAccion').middlewarePermisosAccion);

montarApi('/api/registro', registroRoutes);
// Herramientas SRI gratuitas de la página web (sin sesión, con límite por IP).
montarApi('/api/herramientas', require('./routes/herramientasPublicas'));
// Formulario "Solicita tu demo" de la página web (sin sesión, con límite por IP).
montarApi('/api/contacto', require('./routes/contactoPublico'));
montarApi('/api/lector-remoto', require('./routes/lectorRemoto')); // celular como lector de códigos
montarApi('/api/taller-celular', require('./routes/tallerCelular')); // fotos del taller desde el celular
montarApi('/api/consulta-orden', require('./routes/consultaOrden')); // estado público de la orden de servicio (QR)
montarApi('/api/notificaciones', require('./routes/notificaciones')); // campana de avisos del usuario (2026-12-20)
montarApi('/api/mcp', require('./routes/mcp')); // asistentes de IA (MCP, solo lectura)
montarApi('/api/auth', authRoutes);
montarApi('/api/operacion', require('./routes/operacionDiaria'));
montarApi('/api/perfil-proveedor', require('./routes/perfilProveedor'));
montarApi('/api/bancarizacion', require('./routes/bancarizacion'));
montarApi('/api/kardex', require('./routes/kardex'));
montarApi('/api/control-tributario', require('./routes/controlTributario'));
montarApi('/api/usuarios', usuariosRoutes);
montarApi('/api/auditoria', require('./routes/auditoria')); // quién hizo qué y cuándo (auditoria.ver)
montarApi('/api/empresas', empresasRoutes);
montarApi('/api/configuracion-sistema', configuracionSistemaRoutes);
montarApi('/api/clientes', clientesRoutes);
// Compras/proveedores manuales disponibles desde Lite — la importación masiva
// (histórica, Excel, Buzón SRI) sigue gateada por soloMediumOPro dentro de cada router.
montarApi('/api/proveedores', proveedoresRoutes);
montarApi('/api/productos', productosRoutes);
montarApi('/api/conciliaciones', require('./routes/conciliaciones'));
montarApi('/api/listas-precios', require('./routes/listasPrecios'));
montarApi('/api/respaldo', require('./routes/respaldo'));
montarApi('/api/ordenes-compra', require('./routes/ordenesCompra'));
montarApi('/api/compras', comprasRoutes);
montarApi('/api/inventario/bajas', bajasInventarioRoutes);
montarApi('/api/inventario/tomas', require('./routes/tomasInventario'));
montarApi('/api/inventario', inventarioRoutes);
montarApi('/api/impresora', impresoraRoutes);
montarApi('/api/agente-impresion', require('./routes/agenteImpresion')); // impresoras de la red local
montarApi('/api/caja', cajaRoutes);
montarApi('/api/facturas', facturasRoutes);
montarApi('/api/notas-venta', notasVentaRoutes);
montarApi('/api/estadisticas', estadisticasRoutes);
montarApi('/api/mesas', mesasRoutes);
montarApi('/api/equipos', equiposRoutes);                    // Equipos y Servicio Técnico (opcional)
montarApi('/api/servicio-tecnico', servicioTecnicoRoutes);
montarApi('/api/trade-in', require('./routes/equiposTradeIn'));  // Equipos fase 4: trade-in
montarApi('/api/equipos-reportes', require('./routes/equiposReportes'));  // Equipos fase 5: reportes
montarApi('/api/menu-publico', menuPublicoRoutes);
montarApi('/api/comprobantes-publicos', comprobantesPublicosRoutes);
montarApi('/api/retenciones', soloPro, retencionesRoutes);
montarApi('/api/liquidaciones', soloPro, liquidacionesRoutes);
montarApi('/api/liquidaciones-compra', soloPro, liquidacionesRoutes);
montarApi('/api/ats', soloPro, atsRoutes);
montarApi('/api/contabilidad', soloPro, contabilidadRoutes);
montarApi('/api/activos-fijos', soloPro, activosFijosRoutes);
montarApi('/api/notas-debito', notasDebitoRoutes);
montarApi('/api/declaraciones', soloPro, declaracionesRoutes);
montarApi('/api/buzon', soloMediumOPro, buzonRoutes);
montarApi('/api/retenciones-recibidas', soloMediumOPro, retencionesRecibidasRoutes);
montarApi('/api/guias-remision', soloMediumOPro, guiasRemisionRoutes);
montarApi('/api/transportistas', soloMediumOPro, transportistasRoutes);
montarApi('/api/bancos', bancosRoutes);
montarApi('/api/comprobantes-bancarios', comprobantesBancariosRoutes);
montarApi('/api/cxc', cxcRoutes);
montarApi('/api/cxp', cxpRoutes);
montarApi('/api/caja-chica', cajaChicaRoutes);
montarApi('/api/anticipos', anticiposRoutes);
montarApi('/api/talento-humano', soloMediumOPro, talentoHumanoRoutes);
montarApi('/api/puntos-emision', puntosEmisionRoutes);
montarApi('/api/sucursales', sucursalesRoutes);
montarApi('/api/cajas', cajasRoutes);
montarApi('/api/super-admin',   superAdminRoutes);
montarApi('/api/ext/v1',        externalRoutes);        // WebService externo — autenticación por API key
montarApi('/api/suscripcion-pago', suscripcionPagoRoutes); // Pagos de suscripción (PayPhone, transferencia, etc.)
montarApi('/api/utilidades',    utilidadesRoutes);
montarApi('/api/proformas',     proformasRoutes);
montarApi('/api/vendedor',      vendedorRoutes);

app.get('/api/cola-sri/estado', proteger, async (req, res) => {
  try {
    const empresaId = req.empresa?.id || (req.query.empresaId ? parseInt(req.query.empresaId, 10) : undefined);
    const pendientes = await contarPendientes(empresaId);
    res.json({ ok: true, pendientes });
  } catch (err) {
    res.status(500).json({ ok: false, mensaje: err.message });
  }
});

app.get('/', (req, res) => {
  res.json({
    success: true,
    mensaje: '🧾 AELA API — ERP de Comprobantes Fiscales Inteligentes',
    version: '1.0.0',
    ambiente: process.env.NODE_ENV || 'development',
  });
});

app.get('/api/health', (req, res) => {
  res.status(200).json({ ok: true, status: 'healthy', ts: Date.now() });
});

app.use(require('./utils/limitesSubida').erroresSubida);

app.use(require('./utils/respuestasSeguras').manejarErrorInterno);

require('./utils/accesoSuscripcion').registrarConsultasRaiz(app, ['/api/cola-sri/estado', '/api/health']);
module.exports = app;

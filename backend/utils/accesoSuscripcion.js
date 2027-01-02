const { AsyncLocalStorage } = require('async_hooks');
const { fechaSuscripcion } = require('./fechasSuscripcion');
const contexto = new AsyncLocalStorage();
const permisosLectura = require('../data/rutasSoloLectura.json');
const revisadas = new Set(permisosLectura);

function estadoAcceso(tenant, empresa, ahora = new Date()) {
  if (tenant?.estado === 'suspendido') return { modo: 'suspendido', motivo: 'TENANT_SUSPENDIDO', fechaVencimiento: null };
  // Master es la autoridad de la cuenta SaaS; la empresa conserva campos de trial
  // históricos que no deben volver a bloquearla después de renovar en master.
  const entidades = (tenant ? [tenant] : [empresa]).filter(Boolean);
  let vigencia = null;
  for (const entidad of entidades) {
    const valor = entidad.esTrial ? entidad.trialExpiresAt : entidad.fechaVencimiento;
    const fecha = valor ? fechaSuscripcion(valor) : null;
    vigencia = fecha?.toISOString() || null;
    if (entidad.estado === 'vencido' || (fecha && ahora > fecha)) {
      return { modo: 'lectura', motivo: entidad.esTrial ? 'TRIAL_EXPIRADO' : 'PLAN_VENCIDO', fechaVencimiento: fecha?.toISOString() || null };
    }
  }
  return { modo: 'normal', motivo: null, fechaVencimiento: vigencia };
}

function soloLecturaActual() { return contexto.getStore()?.acceso?.modo === 'lectura'; }
function conAcceso(acceso, ejecutar) { return contexto.run({ acceso }, ejecutar); }

function publicarAcceso(req, res, acceso) {
  req.accesoSuscripcion = acceso;
  const actual = contexto.getStore();
  if (actual) actual.acceso = acceso;
  res.set('X-AELA-Acceso', acceso.modo);
  res.set('X-AELA-Vencimiento', acceso.fechaVencimiento || '');
}

function rechazarAcceso(res, acceso) {
  return res.status(402).json({ success: false, codigo: acceso.modo === 'suspendido' ? 'TENANT_SUSPENDIDO' : 'SOLO_LECTURA',
    mensaje: acceso.modo === 'suspendido' ? 'Su cuenta está suspendida. Contacte a soporte.' : 'Su suscripción venció. Puede consultar y descargar sus documentos; renueve para crear o modificar datos.', accesoSuscripcion: acceso });
}

function rutaPermitida(req) {
  if (['/api/clientes/sri/:identificacion', '/api/proveedores/sri/:identificacion'].includes(req.rutaSuscripcion) && req.query?.guardar !== '0') return false;
  return revisadas.has(`${req.method === 'HEAD' ? 'GET' : req.method} ${req.rutaSuscripcion || ''}`);
}

function comprobarAcceso(req, res, empresa = req.empresa) {
  const acceso = estadoAcceso(req.tenant, empresa);
  publicarAcceso(req, res, acceso);
  if (acceso.modo === 'suspendido' || (acceso.modo === 'lectura' && !rutaPermitida(req))) { rechazarAcceso(res, acceso); return false; }
  return true;
}

async function comprobarEmpresaPublica(req, res, db, empresaId) {
  const empresa = await db.empresas.findUnique({ where: { id: empresaId } });
  return comprobarAcceso(req, res, empresa);
}

async function comprobarEnlacePublico(req, res, enlace) {
  try {
  // El token del enlace lleva su propio tenant; nunca se confía en un header del visitante.
  if (enlace.tenantSlug) {
    const { getPrismaMaster } = require('../config/prismaMaster');
    const master = getPrismaMaster();
    const tenant = master && await master.tenants.findUnique({ where: { slug: enlace.tenantSlug } });
    if (!tenant || !['activo', 'vencido', 'suspendido'].includes(tenant.estado)) { res.status(404).json({ success: false, mensaje: 'Enlace no disponible.' }); return false; }
    req.tenant = tenant;
  }
    return await comprobarEmpresaPublica(req, res, enlace.db, enlace.empresaId);
  } catch {
    res.status(503).json({ success: false, mensaje: 'No se pudo comprobar el estado de la cuenta. Intente de nuevo.' });
    return false;
  }
}

// Usa la plantilla de la ruta que Express ejecutará, no un patrón abierto de URL:
// una ruta nueva, incluso GET, no hereda permiso de /:id.
function montarApi(app, prefijo, ...handlers) {
  const router = handlers.find((h) => Array.isArray(h?.stack));
  for (const capa of router?.stack || []) {
    if (capa.route) (capa.route._prefijosSuscripcion ||= new Set()).add(prefijo);
  }
  app.use(prefijo, (req, res, next) => {
    const capa = router?.stack.find((c) => c.route && c.match(req.path) && c.route._handles_method(req.method));
    req.rutaSuscripcion = capa ? prefijo + (capa.route.path === '/' ? '' : capa.route.path) : null;
    contexto.run({ acceso: req.accesoSuscripcion }, () => {
      if (comprobarAcceso(req, res)) next();
    });
  }, ...handlers);
}

function resolverRutaRevisada(stack, ruta, method, prefijo = '') {
  for (const capa of stack || []) {
    if (!capa.route && !capa.handle?.stack) continue;
    if (!capa.match(ruta)) continue;
    if (capa.route && capa.route._handles_method(method)) {
      return { ruta: capa.route._prefijosSuscripcion?.has(prefijo) ? prefijo + (capa.route.path === '/' ? '' : capa.route.path) : null };
    }
    if (capa.handle?.stack) {
      const base = capa.path || '';
      const hallada = resolverRutaRevisada(capa.handle.stack, ruta.slice(base.length) || '/', method, prefijo + base.toLowerCase());
      if (hallada) return hallada;
    }
  }
  return null;
}

// Defensa global: también cubre una ruta o un router futuro montados sin montarApi.
function vigilarAccesoSuscripcion(req, res, next) {
  if (!/^\/api(?:\/|$)/i.test(req.path)) return next();
  req.rutaSuscripcion = resolverRutaRevisada(req.app._router.stack, req.path, req.method)?.ruta || null;
  return contexto.run({ acceso: req.accesoSuscripcion }, () => { if (comprobarAcceso(req, res)) next(); });
}

function registrarConsultasRaiz(app, rutas) {
  for (const capa of app._router.stack) {
    if (capa.route?.methods.get && rutas.includes(capa.route.path)) (capa.route._prefijosSuscripcion ||= new Set()).add('');
  }
}

module.exports = { estadoAcceso, soloLecturaActual, conAcceso, publicarAcceso, rechazarAcceso, rutaPermitida, comprobarAcceso, comprobarEmpresaPublica, comprobarEnlacePublico, montarApi, vigilarAccesoSuscripcion, registrarConsultasRaiz };

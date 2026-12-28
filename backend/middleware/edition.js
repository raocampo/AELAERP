const { responderErrorPublico } = require('../utils/respuestasSeguras');
// Control de capacidades y límites. Los errores de verificación bloquean la operación.
const prisma = require('../config/prisma');
const { normalizarPlan } = require('../utils/planes');
const { limitesPlan } = require('../utils/configuracionSistema');

function obtenerPlan(req) {
  return normalizarPlan(req.empresa?.plan ?? process.env.AELA_EDITION ?? 'lite');
}
function denegarPlan(req, res, mensaje) {
  return res.status(403).json({ success: false, plan: obtenerPlan(req), mensaje });
}
const soloMediumOPro = (req, res, next) => {
  if (!['medium', 'pro'].includes(obtenerPlan(req))) return denegarPlan(req, res, 'Esta funcionalidad requiere un plan Medium o Pro válido.');
  next();
};
const soloPro = (req, res, next) => {
  if (obtenerPlan(req) !== 'pro') return denegarPlan(req, res, 'Esta funcionalidad requiere un plan Pro válido.');
  next();
};
const soloMono = (req, res, next) => {
  const plan = obtenerPlan(req);
  if (!plan || (['multi', 'multiempresa'].includes(process.env.MODO_EMPRESA) && plan !== 'pro')) return denegarPlan(req, res, 'AELA Pro es requerido para el modo multiempresa.');
  next();
};
function contexto(req, res) {
  if (!req.empresa?.id) {
    responderErrorPublico(res, 503, { success: false, codigo: 'PLAN_NO_VERIFICADO', mensaje: 'No se pudo verificar la empresa y su plan. Intente nuevamente.' });
    return null;
  }
  const plan = obtenerPlan(req);
  if (!plan) {
    denegarPlan(req, res, 'El plan configurado no es válido. Contacte a soporte.');
    return null;
  }
  return { empresa: req.empresa, plan, db: req.prisma || prisma };
}
function limiteConfigurado(empresa, campo, plan) {
  const valor = empresa[campo] ?? limitesPlan(plan)[campo];
  if (valor === null) return null;
  const n = Number(valor);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Límite de plan inválido');
  return n;
}
function errorVerificacion(res, error) {
  console.error('Verificación de límite:', error);
  return responderErrorPublico(res, 503, { success: false, codigo: 'PLAN_NO_VERIFICADO', mensaje: 'No se pudo verificar el límite del plan. Intente nuevamente.' });
}

const LIMITE_PRODUCTOS_LITE = 200;
const checkLimiteProductos = async (req, res, next) => {
  try {
    const c = contexto(req, res); if (!c) return;
    if (c.plan !== 'lite') return next();
    const total = await c.db.productos_servicios.count({ where: { empresaId: c.empresa.id } });
    if (total >= LIMITE_PRODUCTOS_LITE) return res.status(403).json({ success: false, plan: c.plan, total, limite: LIMITE_PRODUCTOS_LITE, mensaje: `El plan AELA Lite permite un máximo de ${LIMITE_PRODUCTOS_LITE} productos en el catálogo.` });
    next();
  } catch (error) { return errorVerificacion(res, error); }
};

// Facturas y notas de venta consumen el mismo cupo anual, por cualquiera de las dos rutas.
const checkLimiteFacturas = async (req, res, next) => {
  try {
    const c = contexto(req, res); if (!c) return;
    const limite = limiteConfigurado(c.empresa, 'factAnualesMax', c.plan);
    if (limite === null) return next();
    const anio = new Date().getFullYear();
    const where = { empresaId: c.empresa.id, anulada: false, fechaEmision: { gte: new Date(anio, 0, 1), lt: new Date(anio + 1, 0, 1) } };
    const [facturas, notas] = await Promise.all([c.db.facturas.count({ where }), c.db.notas_venta.count({ where })]);
    const usadas = facturas + notas;
    if (usadas >= limite) return res.status(403).json({ success: false, mensaje: `Límite anual alcanzado: ${limite} comprobantes/año en su plan actual.`, usadas, limite });
    req.facturasUsadas = usadas;
    req.facturasRestantes = limite - usadas;
    next();
  } catch (error) { return errorVerificacion(res, error); }
};
const checkLimiteNotasVenta = checkLimiteFacturas;

const checkLimiteUsuarios = async (req, res, next) => {
  try {
    const c = contexto(req, res); if (!c) return;
    const limite = limiteConfigurado(c.empresa, 'maxUsuarios', c.plan);
    if (limite === null) return next();
    const total = await c.db.usuarios.count({ where: { empresaId: c.empresa.id, activo: true } });
    if (total >= limite) return res.status(403).json({ success: false, mensaje: `Su plan permite máximo ${limite} usuario(s). Actualice su plan para agregar más.`, usuarios: total, limite });
    next();
  } catch (error) { return errorVerificacion(res, error); }
};

module.exports = { obtenerPlan, soloFull: soloMediumOPro, soloMediumOPro, soloPro, soloMono, checkLimiteFacturas, checkLimiteNotasVenta, checkLimiteUsuarios, checkLimiteProductos };

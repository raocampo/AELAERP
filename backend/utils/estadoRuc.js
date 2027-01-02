// Estado del RUC del emisor según la última consulta al SRI que lo informó.
// Sin dato es «no verificado»: nunca se asume activo, y tampoco bloquea.
const prisma = require('../config/prisma');

const MENSAJE_RUC_SUSPENDIDO = 'Su RUC está SUSPENDIDO en el SRI. No puede emitir comprobantes. Puede consultar y descargar.';
const ESTADOS = new Set(['ACTIVO', 'SUSPENDIDO', 'PASIVO']);

function estadoDesdeSri(datos, ruc) {
  if (!datos || String(datos.numeroRuc || '') !== String(ruc)) return null;
  const estado = String(datos.estadoContribuyenteRuc || datos.estadoContribuyente || '').trim().toUpperCase();
  return ESTADOS.has(estado) ? estado : null;
}

/** El estado guardado vale solo para el RUC con el que se consultó. */
function estadoRucDe(config) {
  return config?.estadoRucSri && config.estadoRucDe === config.ruc ? config.estadoRucSri : null;
}

function exigirRucHabilitado(config) {
  if (estadoRucDe(config) === 'SUSPENDIDO') {
    throw Object.assign(new Error(MENSAJE_RUC_SUSPENDIDO), { status: 400, rucSuspendido: true });
  }
}

/** Para las rutas que crean un comprobante. */
async function bloquearRucSuspendido(req, res, next) {
  try {
    const db = req.prisma || prisma;
    // La API externa no carga req.empresa: cada tenant tiene la suya.
    const empresaId = req.empresa?.id ?? (await db.empresas.findFirst())?.id;
    const config = await db.configuracion_sri.findFirst({ where: { empresaId } });
    if (estadoRucDe(config) !== 'SUSPENDIDO') return next();
    return res.status(403).json({ ok: false, success: false, error: MENSAJE_RUC_SUSPENDIDO, mensaje: MENSAJE_RUC_SUSPENDIDO });
  } catch (error) {
    return next(error);
  }
}

module.exports = { MENSAJE_RUC_SUSPENDIDO, estadoDesdeSri, estadoRucDe, exigirRucHabilitado, bloquearRucSuspendido };

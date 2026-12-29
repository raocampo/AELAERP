// Modo mantenimiento. Se activa con variables de entorno y reinicio:
//   MANTENIMIENTO=1
//   MANTENIMIENTO_PERMITIDOS=slug-de-pruebas   (separados por coma; "principal" = sin slug)
//   MANTENIMIENTO_MENSAJE=texto para los usuarios (opcional)
const { responderErrorPublico } = require('./respuestasSeguras');
const MENSAJE = 'Estamos realizando tareas de mantenimiento. Por favor, intente más tarde.';
const LIBRES = ['/api/health', '/api/super-admin', '/api/suscripcion-pago/payphone-callback'];

const enMantenimiento = () => ['1', 'true', 'si'].includes(String(process.env.MANTENIMIENTO || '').trim().toLowerCase());

function mantenimiento(req, res, next) {
  const permitido = () => String(process.env.MANTENIMIENTO_PERMITIDOS || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    .includes(String(req.tenant?.slug || 'principal').toLowerCase());
  const libre = LIBRES.some((ruta) => req.path === ruta || req.path.startsWith(`${ruta}/`));

  if (enMantenimiento() && !libre && !permitido()) {
    res.setHeader('Retry-After', '1800');
    return responderErrorPublico(res, 503, {
      ok: false, success: false, codigo: 'MANTENIMIENTO',
      mensaje: process.env.MANTENIMIENTO_MENSAJE || MENSAJE,
    });
  }
  // La web consulta esta ruta al abrir para mostrar el aviso.
  if (req.path === '/api/estado') return res.json({ ok: true });
  return next();
}

module.exports = { mantenimiento, enMantenimiento };

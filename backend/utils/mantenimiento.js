// Modo mantenimiento. Se activa con variables de entorno y reinicio:
//   MANTENIMIENTO=1
//   MANTENIMIENTO_PERMITIDOS=slug-de-pruebas   (separados por coma; "principal" = sin slug)
//   MANTENIMIENTO_RUCS=ruc1,ruc2             solo esas empresas, aun dentro de un slug permitido
//   MANTENIMIENTO_MENSAJE=texto para los usuarios (opcional)
// Aviso previo, sin bloquear a nadie:
//   AVISO_SISTEMA=texto que se muestra al ingresar (opcional)
const { responderErrorPublico } = require('./respuestasSeguras');
const MENSAJE = 'Estamos realizando tareas de mantenimiento. Por favor, intente más tarde.';
// La API externa sigue recibiendo: quien envía puede no tener forma de reenviar.
const LIBRES = ['/api/ext', '/api/health', '/api/super-admin', '/api/suscripcion-pago/payphone-callback'];

const enMantenimiento = () => ['1', 'true', 'si'].includes(String(process.env.MANTENIMIENTO || '').trim().toLowerCase());

const lista = (nombre) => String(process.env[nombre] || '')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const responderMantenimiento = (res) => responderErrorPublico(res, 503, {
  ok: false, success: false, codigo: 'MANTENIMIENTO',
  mensaje: process.env.MANTENIMIENTO_MENSAJE || MENSAJE,
});

// Una base puede tener varias empresas: tras iniciar sesión se filtra por RUC.
function empresaPermitida(empresa) {
  const rucs = lista('MANTENIMIENTO_RUCS');
  return !enMantenimiento() || rucs.length === 0 || rucs.includes(String(empresa?.ruc || ''));
}

function mantenimiento(req, res, next) {
  const permitido = () => lista('MANTENIMIENTO_PERMITIDOS')
    .includes(String(req.tenant?.slug || 'principal').toLowerCase());
  const libre = LIBRES.some((ruta) => req.path === ruta || req.path.startsWith(`${ruta}/`));

  // El acceso MCP no trae empresa en la petición: se cierra para todos.
  const cerrado = req.path === '/api/mcp' || req.path.startsWith('/api/mcp/');

  if (enMantenimiento() && !libre && (cerrado || !permitido())) {
    res.setHeader('Retry-After', '1800');
    return responderMantenimiento(res);
  }
  // La web consulta esta ruta al abrir para mostrar el aviso.
  if (req.path === '/api/estado') {
    return res.json({ ok: true, aviso: String(process.env.AVISO_SISTEMA || '').trim() || null });
  }
  return next();
}

module.exports = { mantenimiento, enMantenimiento, empresaPermitida, responderMantenimiento };

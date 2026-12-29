const RESPUESTA_PUBLICA = Symbol('respuestaPublica');

// Solo el código del servidor puede marcar una respuesta operativa como pública.
function responderErrorPublico(res, estado, cuerpo) {
  res[RESPUESTA_PUBLICA] = cuerpo;
  return typeof cuerpo === 'string' ? res.status(estado).send(cuerpo) : res.status(estado).json(cuerpo);
}

const MENSAJE_INTERNO = 'No se pudo completar la operación. Intente nuevamente; si persiste, contacte a soporte.';

function respuestasSeguras(req, res, next) {
  const json = res.json;
  const send = res.send;
  let procesando = false;
  function mensaje() { return res.locals.mensajeErrorPublico || MENSAJE_INTERNO; }
  function registrar(cuerpo) {
    const detalle = typeof cuerpo === 'object' ? cuerpo?.error || cuerpo?.mensaje || cuerpo?.message : cuerpo;
    console.error(`[HTTP ${res.statusCode}] ${req.method} ${req.path}:`, detalle || 'Error interno');
  }
  res.json = function (cuerpo) {
    if (res.statusCode < 500 || res.headersSent || procesando) return json.call(this, cuerpo);
    registrar(cuerpo);
    procesando = true;
    try { return json.call(this, Object.hasOwn(res, RESPUESTA_PUBLICA) && res[RESPUESTA_PUBLICA] === cuerpo ? cuerpo : { ok: false, success: false, error: mensaje(), mensaje: mensaje() }); }
    finally { procesando = false; }
  };
  res.send = function (cuerpo) {
    if (res.statusCode < 500 || res.headersSent || procesando) return send.call(this, cuerpo);
    registrar(cuerpo);
    procesando = true;
    try { return send.call(this, Object.hasOwn(res, RESPUESTA_PUBLICA) && res[RESPUESTA_PUBLICA] === cuerpo ? cuerpo : mensaje()); }
    finally { procesando = false; }
  };
  next();
}

function manejarErrorInterno(err, req, res, next) {
  console.error('Error no manejado:', err);
  if (res.headersSent) return next(err);
  const estado = Number(err.status);
  if (estado >= 400 && estado < 500) {
    return res.status(estado).json({ success: false, mensaje: err.type === 'entity.parse.failed' ? 'El cuerpo JSON no es válido.' : 'La solicitud no es válida.' });
  }
  return res.status(500).json({ success: false, mensaje: MENSAJE_INTERNO });
}

module.exports = { responderErrorPublico, respuestasSeguras, manejarErrorInterno, MENSAJE_INTERNO };

const crypto = require('node:crypto');

function claveIgual(recibida, esperada) {
  if (typeof recibida !== 'string' || typeof esperada !== 'string' || !recibida || !esperada) return false;
  const digest = valor => crypto.createHash('sha256').update(valor).digest();
  return crypto.timingSafeEqual(digest(recibida), digest(esperada));
}

// Límites en memoria por proceso: intentos por IP y por cuenta, sin guardar claves.
// Las respuestas exitosas liberan el intento para no limitar el uso habitual del panel.
function crearLimiteIntentos({ maxIp = 40, maxUsuario = 10, ventanaMs = 15 * 60 * 1000, usuario = req => req.body?.login || req.body?.email || '', ahora = Date.now } = {}) {
  const registros = new Map();
  const maxRegistros = 10000;
  return (req, res, next) => {
    const fecha = ahora();
    for (const [clave, valor] of registros) if (valor.hasta <= fecha) registros.delete(clave);
    const ip = String(req.ip || req.socket?.remoteAddress || 'sin-ip');
    const cuenta = String(usuario(req) || '').trim().toLowerCase().slice(0, 300);
    const tenant = String(req.tenant?.slug || 'principal');
    const claves = [[`ip:${ip}`, maxIp]];
    if (cuenta) claves.push([`cuenta:${tenant}:${cuenta}`, maxUsuario]);
    const bloqueado = claves.map(([clave, max]) => ({ valor: registros.get(clave), max })).find(({valor,max}) => valor && valor.intentos >= max);
    if (bloqueado || registros.size + claves.filter(([clave]) => !registros.has(clave)).length > maxRegistros) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(((bloqueado?.valor.hasta || fecha + ventanaMs) - fecha) / 1000))));
      return res.status(429).json({ success: false, mensaje: 'Demasiados intentos. Espere unos minutos e intente nuevamente.' });
    }
    const usados = claves.map(([clave]) => {
      const valor = registros.get(clave) || { intentos: 0, hasta: fecha + ventanaMs };
      valor.intentos++;
      registros.set(clave, valor);
      return valor;
    });
    res.once('finish', () => {
      if (res.statusCode < 400) usados.forEach(valor => { valor.intentos = Math.max(0, valor.intentos - 1); });
    });
    next();
  };
}

const limiteLogin = crearLimiteIntentos();
const limiteSuperAdmin = crearLimiteIntentos({ usuario: req => `administracion:${req.ip || req.socket?.remoteAddress}` });
module.exports = { claveIgual, crearLimiteIntentos, limiteLogin, limiteSuperAdmin };

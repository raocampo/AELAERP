// POST /api/errores-cliente — ver utils/erroresNavegador.js. Sin sesión, con
// cuerpo pequeño y límite por IP. La lectura es GET /api/super-admin/errores.
const express = require('express');
const errores = require('../utils/erroresNavegador');

const VENTANA_MS = 10 * 60 * 1000;
const MAX_POR_IP = 30;
const porIp = new Map();

function limite(req, res, next) {
  const ahora = Date.now();
  if (porIp.size > 5000) porIp.clear();
  let dato = porIp.get(req.ip);
  if (!dato || ahora > dato.hasta) porIp.set(req.ip, (dato = { n: 0, hasta: ahora + VENTANA_MS }));
  if (++dato.n > MAX_POR_IP) return res.status(429).end();
  next();
}

const router = express.Router();
router.post('/', limite, express.json({ limit: '8kb' }), (req, res) => {
  errores.registrar(req.body || {}, { tenant: req.get('x-tenant-slug') });
  res.status(204).end();
});
router._reiniciarLimite = () => porIp.clear();

module.exports = router;

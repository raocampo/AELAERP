const express = require('express');
const multer = require('multer');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { soloMediumOPro } = require('../middleware/edition');
const conContextoSubida = require('../utils/subidaConContexto');
const { LIMITES_IMPORTACION } = require('../utils/limitesSubida');
const c = require('../utils/conciliacion');
const { diaCalendarioEC } = require('../utils/fechas');

const router = express.Router();
router.use(proteger, soloMediumOPro, requiereModulo('bancosHabilitado'));
const ver = autorizarPermiso('bancos.ver');
const gestionar = autorizarPermiso('bancos.gestionar');
const upload = multer({ storage: multer.memoryStorage(), limits: LIMITES_IMPORTACION });
const db = (req) => req.prisma || prisma;

const conCuenta = (fn) => async (req, res) => {
  try {
    const id = /^[1-9]\d{0,8}$/.test(req.params.bancoId) ? Number(req.params.bancoId) : -1;
    const cuenta = await db(req).bancos.findFirst({ where: { id, empresaId: req.empresa.id } });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada.' });
    await fn(req, res, cuenta);
  } catch (error) {
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ success: false, mensaje: error.message });
    console.error('Conciliación bancaria:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo completar la conciliación.' });
  }
};
const corte = (v) => c.fechaExtracto(v) || diaCalendarioEC();

router.get('/:bancoId', ver, conCuenta(async (req, res, cuenta) => {
  const hasta = corte(req.query.hasta);
  const [estado, cierres] = await Promise.all([
    c.estado(db(req), cuenta, hasta),
    db(req).conciliaciones_bancarias.findMany({ where: { bancoId: cuenta.id, empresaId: req.empresa.id }, orderBy: { id: 'desc' }, take: 36 }),
  ]);
  res.json({ success: true, data: { ...estado, hasta, cierres } });
}));

// Lee el extracto y propone coincidencias. No guarda nada.
router.post('/:bancoId/extracto', gestionar, conContextoSubida(upload.single('archivo')), conCuenta(async (req, res, cuenta) => {
  if (!req.file) throw new c.ErrorConciliacion('Seleccione el archivo del extracto');
  const lineas = c.leerExtracto(req.file.buffer);
  const { movimientos } = await c.estado(db(req), cuenta, corte(req.body?.hasta));
  res.json({ success: true, data: { lineas, propuestas: c.proponer(lineas, movimientos.filter((m) => !m.conciliado)) } });
}));

router.post('/:bancoId/cerrar', gestionar, conCuenta(async (req, res, cuenta) => {
  const data = await c.cerrar({ db: db(req), cuenta, usuarioId: req.usuario.id, hasta: req.body?.hasta, saldoExtracto: req.body?.saldoExtracto });
  res.status(201).json({ success: true, data });
}));

router.post('/:bancoId/reabrir', gestionar, conCuenta(async (req, res, cuenta) => {
  res.json({ success: true, data: await c.reabrir({ db: db(req), cuenta }) });
}));

module.exports = router;

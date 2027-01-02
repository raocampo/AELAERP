const express = require('express');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { exigirOperacionDiaria } = require('../utils/operacionDiaria');
const { cuentasSugeridas } = require('../utils/bajasInventario');
const { obtenerConfiguracionSistemaOperativa } = require('../utils/configuracionSistema');
const tf = require('../utils/tomaFisica');

const router = express.Router();
router.use(proteger, exigirOperacionDiaria, requiereModulo('inventarioHabilitado'));
const ver = autorizarPermiso('inventario.ver');
const gestionar = autorizarPermiso('inventario.gestionar');
const id = (v) => (/^[1-9]\d{0,8}$/.test(String(v)) ? Number(v) : -1);
const contexto = (req) => ({ db: req.prisma || prisma, empresaId: req.empresa.id, usuarioId: req.usuario.id });
const manejar = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    // Los mensajes propios y los de stock o período cerrado son para el usuario.
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ success: false, mensaje: error.message });
    if (error.constructor === Error && !error.code) return res.status(400).json({ success: false, mensaje: error.message });
    console.error('Toma física:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo completar la operación de la toma física.' });
  }
};

router.get('/', ver, manejar(async (req, res) => {
  const { db, empresaId } = contexto(req);
  const data = await db.tomas_inventario.findMany({
    where: { empresaId }, orderBy: { id: 'desc' }, take: 100,
    include: { sucursal: { select: { nombre: true } }, _count: { select: { items: true } } },
  });
  // Las sucursales van aquí porque quien cuenta no siempre puede administrarlas.
  const config = await obtenerConfiguracionSistemaOperativa(empresaId, db);
  const sucursales = config?.sucursalesHabilitado
    ? await db.sucursales.findMany({ where: { empresaId, activo: true }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } })
    : [];
  res.json({ success: true, data, sucursales });
}));

router.post('/', gestionar, manejar(async (req, res) => {
  const toma = await tf.crearToma({ ...contexto(req), sucursalId: req.body?.sucursalId, observacion: req.body?.observacion });
  res.status(201).json({ success: true, data: toma });
}));

// Mientras está abierta, las existencias solo se envían para la revisión.
router.get('/:id', ver, manejar(async (req, res) => {
  const { db, empresaId } = contexto(req);
  const toma = await db.tomas_inventario.findFirst({
    where: { id: id(req.params.id), empresaId },
    include: { sucursal: { select: { nombre: true } }, items: { orderBy: { nombre: 'asc' } } },
  });
  if (!toma) return res.status(404).json({ success: false, mensaje: 'Toma no encontrada.' });
  const revision = toma.estado !== 'ABIERTA' || req.query.revision === '1';
  const items = toma.items.map((i) => ({
    id: i.id, codigo: i.codigo, codigoAuxiliar: i.codigoAuxiliar, nombre: i.nombre,
    contado: i.contado === null ? null : Number(i.contado),
    ...(revision ? { stockFoto: Number(i.stockFoto), esperado: i.esperado === null ? null : Number(i.esperado), diferencia: tf.diferencia(i), costoUnitario: Number(i.costoUnitario) } : {}),
  }));
  res.json({ success: true, data: { ...toma, items, ...(revision ? { valores: tf.valorizar(toma.items) } : {}) } });
}));

router.get('/:id/cuentas', gestionar, manejar(async (req, res) => {
  const { db, empresaId } = contexto(req);
  const [sugeridas, cuentas] = await Promise.all([
    cuentasSugeridas({ db, empresaId }),
    db.plan_cuentas.findMany({ where: { empresaId, activo: true, aceptaMovimiento: true }, select: { id: true, codigo: true, nombre: true }, orderBy: { codigo: 'asc' } }),
  ]);
  res.json({ success: true, data: { sugeridas, cuentas } });
}));

router.put('/:id/conteo', gestionar, manejar(async (req, res) => {
  const { itemId, codigo, contado, sumar } = req.body || {};
  const item = await tf.contar({ ...contexto(req), tomaId: id(req.params.id), itemId: itemId ? id(itemId) : null, codigo, contado: contado ?? null, sumar });
  res.json({ success: true, data: { id: item.id, codigo: item.codigo, nombre: item.nombre, contado: item.contado === null ? null : Number(item.contado) } });
}));

router.post('/:id/aplicar', gestionar, manejar(async (req, res) => {
  res.json({ success: true, data: await tf.aplicarToma({ ...contexto(req), tomaId: id(req.params.id), cuentas: req.body || {} }) });
}));

router.post('/:id/anular', gestionar, manejar(async (req, res) => {
  await tf.anularToma({ ...contexto(req), tomaId: id(req.params.id) });
  res.json({ success: true });
}));

module.exports = router;

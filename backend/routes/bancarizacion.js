const express = require('express'), prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { exigirOperacionDiaria } = require('../utils/operacionDiaria');
const { normalizarUmbral, avisoBancarizacion } = require('../utils/bancarizacion');
const router = express.Router(); router.use(proteger, exigirOperacionDiaria);
router.get('/', autorizarPermiso('sistema.configurar'), async (req, res) => {
  try { const c = await (req.prisma || prisma).configuracion_sistema.findUnique({ where: { empresaId: req.empresa.id }, select: { umbralBancarizacion: true } }); res.json({ success: true, data: { umbral: c?.umbralBancarizacion == null ? null : Number(c.umbralBancarizacion) } }); }
  catch (error) { console.error('Bancarización:', error); res.status(500).json({ success: false, mensaje: 'No se pudo consultar el umbral.' }); }
});
router.put('/', autorizarPermiso('sistema.configurar'), async (req, res) => {
  let umbral; try { umbral = normalizarUmbral(req.body?.umbral); } catch (error) { return res.status(400).json({ success: false, mensaje: error.message }); }
  try {
    const db = req.prisma || prisma; await require('../utils/configuracionSistema').asegurarConfiguracionSistemaEmpresa(req.empresa, db);
    await db.configuracion_sistema.update({ where: { empresaId: req.empresa.id }, data: { umbralBancarizacion: umbral } });
    res.json({ success: true, data: { umbral } });
  } catch (error) { console.error('Guardar umbral:', error); res.status(500).json({ success: false, mensaje: 'No se pudo guardar el umbral.' }); }
});
router.post('/consulta', autorizarPermiso(['compras.gestionar', 'facturacion.emitir']), async (req, res) => {
  try {
    const c = await (req.prisma || prisma).configuracion_sistema.findUnique({ where: { empresaId: req.empresa.id }, select: { umbralBancarizacion: true } });
    let aviso; try { aviso = avisoBancarizacion(c?.umbralBancarizacion == null ? null : Number(c.umbralBancarizacion), req.body?.monto); } catch (error) { return res.status(400).json({ success: false, mensaje: error.message }); }
    res.json({ success: true, data: aviso });
  } catch (error) { console.error('Consulta bancarización:', error); res.status(500).json({ success: false, mensaje: 'No se pudo consultar el aviso.' }); }
});
module.exports = router;

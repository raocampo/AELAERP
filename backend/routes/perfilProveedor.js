const express = require('express'), prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { exigirOperacionDiaria } = require('../utils/operacionDiaria');
const { normalizarPerfil, avisoIdentificacion } = require('../utils/perfilProveedor');
const router = express.Router();
router.use(proteger, exigirOperacionDiaria, requiereModulo('comprasHabilitadas'), autorizarPermiso('compras.gestionar'));
router.get('/:id', async (req, res) => {
  if (!Number.isSafeInteger(Number(req.params.id)) || Number(req.params.id) < 1 || Number(req.params.id) > 2147483647) return res.status(400).json({ success: false, mensaje: 'Proveedor no válido.' });
  try {
    const p = await (req.prisma || prisma).proveedores.findFirst({ where: { id: Number(req.params.id) || -1, empresaId: req.empresa.id }, select: { id: true, perfilTributario: true, tipoIdentificacion: true, identificacion: true } });
    if (!p) return res.status(404).json({ success: false, mensaje: 'Proveedor no encontrado.' });
    res.json({ success: true, data: { ...p, advertencia: avisoIdentificacion(p.tipoIdentificacion, p.identificacion) } });
  } catch (error) { console.error('Ficha del proveedor:', error); res.status(500).json({ success: false, mensaje: 'No se pudo consultar la ficha.' }); }
});
router.put('/:id', async (req, res) => {
  if (!Number.isSafeInteger(Number(req.params.id)) || Number(req.params.id) < 1 || Number(req.params.id) > 2147483647) return res.status(400).json({ success: false, mensaje: 'Proveedor no válido.' });
  try {
    let perfil; try { perfil = normalizarPerfil(req.body); } catch (error) { return res.status(400).json({ success: false, mensaje: error.message }); }
    const r = await (req.prisma || prisma).proveedores.updateMany({ where: { id: Number(req.params.id) || -1, empresaId: req.empresa.id }, data: { perfilTributario: perfil } });
    if (!r.count) return res.status(404).json({ success: false, mensaje: 'Proveedor no encontrado.' });
    res.json({ success: true, data: perfil });
  } catch (error) { console.error('Guardar ficha del proveedor:', error); res.status(500).json({ success: false, mensaje: 'No se pudo guardar la ficha.' }); }
});
module.exports = router;

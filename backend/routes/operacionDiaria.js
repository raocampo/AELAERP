const express = require('express');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { exigirOperacionDiaria } = require('../utils/operacionDiaria');
const router = express.Router();
router.use(proteger, exigirOperacionDiaria);
router.get('/stock-minimo', autorizarPermiso('inventario.ver'), requiereModulo('inventarioHabilitado'), async (req, res) => {
  try {
    const resultado = await require('../utils/stockMinimo').consultarStock(req.prisma || prisma, req.empresa.id);
    if (req.query.formato === 'xlsx') {
      const ExcelJS = require('exceljs');
      const libro = new ExcelJS.Workbook(); const hoja = libro.addWorksheet('Stock mínimo');
      hoja.columns = [{ header: 'Código', key: 'codigo', width: 20 }, { header: 'Producto', key: 'nombre', width: 55 }, { header: 'Existencias', key: 'stock', width: 18 }, { header: 'Mínimo', key: 'minimo', width: 18 }, { header: 'Negativo', key: 'negativo', width: 15 }];
      hoja.addRows(resultado.filas);
      res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('stock-minimo.xlsx');
      await libro.xlsx.write(res); return res.end();
    }
    res.json({ success: true, data: resultado });
  } catch (error) { console.error('Stock mínimo:', error); res.status(500).json({ success: false, mensaje: 'No se pudo consultar el stock mínimo.' }); }
});
router.get('/primeros-pasos', autorizarPermiso('sistema.configurar'), async (req, res) => {
  try { res.json({ success: true, data: await require('../utils/primerosPasos').consultarPrimerosPasos(req.prisma || prisma, req.empresa) }); }
  catch (error) { console.error('Primeros pasos:', error); res.status(500).json({ success: false, mensaje: 'No se pudo consultar la configuración inicial.' }); }
});
module.exports = router;

const express = require('express'), prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { exigirOperacionDiaria, rangoCivil } = require('../utils/operacionDiaria');
const router = express.Router();
router.get('/', proteger, exigirOperacionDiaria, autorizarPermiso('tributario.reportes'), requiereModulo('tributarioHabilitado'), async (req, res) => {
  try {
    try { rangoCivil(req.query, { mesActual: true }); } catch (error) { return res.status(400).json({ success: false, mensaje: error.message }); }
    const resultado = await require('../utils/controlTributario').consultarControl(req.prisma || prisma, req.empresa.id, req.query);
    if (req.query.formato === 'xlsx') {
      const ExcelJS = require('exceljs'), libro = new ExcelJS.Workbook(); const hoja = libro.addWorksheet('Control tributario');
      hoja.columns = ['categoria', 'codigo', 'tipo', 'numero', 'fecha', 'detalle', 'accion'].map(key => ({ header: key, key, width: ['detalle', 'accion'].includes(key) ? 65 : 23 }));
      hoja.addRows(resultado.hallazgos); res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('control-tributario.xlsx'); await libro.xlsx.write(res); return res.end();
    }
    res.json({ success: true, data: resultado });
  } catch (error) { console.error('Control tributario:', error); res.status(500).json({ success: false, mensaje: 'No se pudo realizar el control tributario.' }); }
});
module.exports = router;

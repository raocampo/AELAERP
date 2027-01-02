// GET /api/respaldo — ZIP con los datos de la empresa activa. Solo administrador.
const express = require('express');
const prisma = require('../config/prisma');
const { proteger, soloAdmin } = require('../middleware/auth');
const { soloMediumOPro } = require('../middleware/edition');
const { registrarAuditoria } = require('../utils/auditoria');
const { crearRespaldo } = require('../utils/respaldoEmpresa');
const { diaCalendarioEC } = require('../utils/fechas');

const router = express.Router();
const enCurso = new Set();

router.get('/', proteger, soloAdmin, soloMediumOPro, async (req, res) => {
  const clave = `${req.tenant?.slug || ''}:${req.empresa.id}`;
  if (enCurso.has(clave)) return res.status(409).json({ success: false, mensaje: 'Ya se está preparando un respaldo de esta empresa.' });
  enCurso.add(clave);
  try {
    const zip = await crearRespaldo(req.prisma || prisma, req.empresa.id);
    await registrarAuditoria({ req, usuarioId: req.usuario.id, empresaId: req.empresa.id, accion: 'EXPORTAR', tabla: 'respaldo' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="respaldo-${diaCalendarioEC()}.zip"`);
    res.send(zip);
  } catch (error) {
    console.error('GET /respaldo:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo generar el respaldo' });
  } finally {
    enCurso.delete(clave);
  }
});

module.exports = router;

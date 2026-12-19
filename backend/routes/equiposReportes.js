// ====================================
// routes/equiposReportes.js — AELA
// Reportes del módulo Equipos y Servicio Técnico (fase 5).
// /api/equipos-reportes
//   GET /                          lista de reportes disponibles
//   GET /:clave?desde&hasta        datos (JSON)
//   GET /:clave/xlsx?desde&hasta   Excel
//   GET /:clave/pdf?desde&hasta    PDF
// ====================================
const express = require('express');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const rep = require('../utils/equiposReportes');
const { pdfBase } = require('../utils/pdfActivosFijos');

const router = express.Router();
router.use(proteger);
router.use(requiereModulo('equiposHabilitado'));

const P_VER = ['equipos.ver', 'equipos.gestionar', 'equipos.administrar', 'servicio.entregar'];

function responderError(res, error, contexto) {
  if (error?.status) return res.status(error.status).json({ success: false, mensaje: error.message });
  console.error(contexto, error);
  return res.status(500).json({ success: false, mensaje: 'No se pudo generar el reporte' });
}

async function generar(req) {
  const db = req.prisma || prisma;
  return rep.generarReporte(db, req.empresa.id, req.params.clave, {
    desde: req.query.desde,
    hasta: req.query.hasta,
    opciones: { diasAbandono: req.configuracionSistema?.equiposOpciones?.diasAbandono || 90 },
  });
}

function textoPeriodo(r) {
  if (!r.periodo) return `Al ${rep.formatearCelda(new Date(), 'fecha')}`;
  return `Del ${rep.formatearCelda(r.periodo.desde, 'fecha')} al ${rep.formatearCelda(r.periodo.hasta, 'fecha')}`;
}

router.get('/', autorizarPermiso(P_VER), (req, res) => {
  res.json({
    success: true,
    data: Object.entries(rep.REPORTES).map(([clave, titulo]) => ({ clave, titulo, conPeriodo: rep.CON_PERIODO.has(clave) })),
  });
});

router.get('/:clave', autorizarPermiso(P_VER), async (req, res) => {
  try {
    res.json({ success: true, data: await generar(req) });
  } catch (error) {
    responderError(res, error, 'GET /equipos-reportes/:clave:');
  }
});

router.get('/:clave/xlsx', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const r = await generar(req);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(r.titulo.slice(0, 31).replace(/[\\/?*[\]:]/g, ''));
    ws.addRow([r.titulo]).font = { bold: true, size: 13 };
    ws.addRow([`${req.empresa?.razonSocial || ''} · ${textoPeriodo(r)}`]);
    ws.addRow([]);
    const enc = ws.addRow(r.columnas.map((c) => c.titulo));
    enc.font = { bold: true };
    enc.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDE9FE' } }; });
    for (const f of r.filas) {
      ws.addRow(r.columnas.map((c) => {
        const v = f[c.clave];
        if (v === null || v === undefined) return null;
        if (c.tipo === 'fecha') return new Date(v);
        if (['dinero', 'entero', 'porcentaje'].includes(c.tipo)) return Number(v);
        return String(v);
      }));
    }
    r.columnas.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = Math.max(10, Math.round(c.ancho * 1.4));
      if (c.tipo === 'dinero') col.numFmt = '#,##0.00';
      if (c.tipo === 'fecha') col.numFmt = 'dd/mm/yyyy';
    });
    if (r.resumen?.length) {
      ws.addRow([]);
      ws.addRow(['Resumen']).font = { bold: true };
      for (const [k, v] of r.resumen) ws.addRow([k, v]);
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="equipos-${r.clave}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    responderError(res, error, 'GET /equipos-reportes/:clave/xlsx:');
  }
});

router.get('/:clave/pdf', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const r = await generar(req);
    const db = req.prisma || prisma;
    const cfg = await db.configuracion_sri.findFirst({
      where: { empresaId: req.empresa.id }, select: { razonSocial: true, ruc: true, dirMatriz: true, logoUrl: true },
    });
    const empresa = {
      razonSocial: cfg?.razonSocial || req.empresa?.razonSocial,
      ruc: cfg?.ruc || req.empresa?.ruc,
      direccion: cfg?.dirMatriz || req.empresa?.direccion,
      logoUrl: cfg?.logoUrl,
    };
    const { nuevoDocumento, encabezado, pieDePagina, tituloSeccion, datosEnColumnas, tabla } = pdfBase;
    const horizontal = r.columnas.length > 7;
    const doc = nuevoDocumento(res, `equipos-${r.clave}.pdf`, horizontal ? { layout: 'landscape' } : {});
    encabezado(doc, empresa, r.titulo.toUpperCase(), textoPeriodo(r));
    if (r.resumen?.length) {
      tituloSeccion(doc, 'Resumen');
      datosEnColumnas(doc, r.resumen);
    }
    tituloSeccion(doc, 'Detalle');
    tabla(
      doc,
      r.columnas.map((c) => ({ titulo: c.titulo, ancho: c.ancho, alinear: ['dinero', 'entero', 'porcentaje'].includes(c.tipo) ? 'right' : 'left' })),
      r.filas.map((f) => r.columnas.map((c) => rep.formatearCelda(f[c.clave], c.tipo))),
    );
    pieDePagina(doc, r.titulo);
    doc.end();
  } catch (error) {
    if (res.headersSent) { console.error('GET /equipos-reportes/:clave/pdf:', error); return res.end(); }
    responderError(res, error, 'GET /equipos-reportes/:clave/pdf:');
  }
});

module.exports = router;

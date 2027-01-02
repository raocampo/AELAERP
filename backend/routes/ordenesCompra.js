const express = require('express');
const PDFDocument = require('pdfkit');
const fs = require('fs');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { soloMediumOPro } = require('../middleware/edition');
const { requiereModulo } = require('../middleware/modulos');
const { registrarFuentesPdf } = require('../utils/pdfFonts');
const { conPdfTemporal, enviarArchivoPdf } = require('../utils/archivoTemporal');
const { diaCalendarioEC } = require('../utils/fechas');
const oc = require('../utils/ordenesCompra');

const router = express.Router();
router.use(proteger, soloMediumOPro, requiereModulo('comprasHabilitadas'), autorizarPermiso('compras.gestionar'));
const id = (v) => (/^[1-9]\d{0,8}$/.test(String(v)) ? Number(v) : -1);
const contexto = (req) => ({ db: req.prisma || prisma, empresaId: req.empresa.id, usuarioId: req.usuario.id, id: id(req.params.id), cuerpo: req.body || {}, hoy: diaCalendarioEC() });
const manejar = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    if (error instanceof oc.ErrorOrden) return res.status(error.status).json({ success: false, mensaje: error.message });
    console.error('Órdenes de compra:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo completar la operación con la orden de compra.' });
  }
};

router.get('/', manejar(async (req, res) => {
  const { db, empresaId } = contexto(req);
  const data = await db.ordenes_compra.findMany({
    where: { empresaId }, orderBy: { id: 'desc' }, take: 200,
    include: { proveedor: { select: { razonSocial: true, identificacion: true } }, compra: { select: { numeroFactura: true, importeTotal: true } } },
  });
  res.json({ success: true, data });
}));
router.post('/', manejar(async (req, res) => res.status(201).json({ success: true, data: await oc.crear(contexto(req)) })));
router.put('/:id', manejar(async (req, res) => res.json({ success: true, data: await oc.actualizar(contexto(req)) })));
router.post('/:id/aprobar', manejar(async (req, res) => res.json({ success: true, data: await oc.aprobar(contexto(req)) })));
router.post('/:id/anular', manejar(async (req, res) => res.json({ success: true, data: await oc.anular(contexto(req)) })));
router.get('/:id/facturas', manejar(async (req, res) => res.json({ success: true, data: await oc.facturasDisponibles(contexto(req)) })));
router.post('/:id/recibir', manejar(async (req, res) => res.json({ success: true, data: await oc.recibir({ ...contexto(req), compraId: req.body?.compraId }) })));

router.get('/:id/pdf', manejar(async (req, res) => {
  const { db, empresaId } = contexto(req);
  const orden = await oc.buscar(db, empresaId, id(req.params.id));
  const dia = (f) => (f ? f.toISOString().slice(0, 10).split('-').reverse().join('/') : '');
  await conPdfTemporal(async (archivo) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    registrarFuentesPdf(doc);
    const salida = fs.createWriteStream(archivo);
    const fin = new Promise((resolve, reject) => { salida.on('finish', resolve); salida.on('error', reject); });
    doc.pipe(salida);
    doc.font('Helvetica-Bold').fontSize(13).text(req.empresa.razonSocial).font('Helvetica').fontSize(9).text(`RUC ${req.empresa.ruc}`);
    doc.moveDown().font('Helvetica-Bold').fontSize(15).text(`Orden de compra ${orden.numero}${orden.estado === 'ANULADA' ? ' - ANULADA' : orden.estado === 'BORRADOR' ? ' - BORRADOR' : ''}`);
    doc.font('Helvetica').fontSize(10).text(`Fecha: ${dia(orden.fecha)}${orden.fechaEntrega ? `    Entrega: ${dia(orden.fechaEntrega)}` : ''}`)
      .text(`Proveedor: ${orden.proveedor.razonSocial} (${orden.proveedor.identificacion})`);
    doc.moveDown();
    const fila = (celdas, negrita) => {
      doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      const alto = doc.heightOfString(celdas[1], { width: 270 }) + 6;
      if (doc.y + alto > 780) doc.addPage();
      const y = doc.y;
      [[40, 60], [105, 270], [380, 45, 'right'], [430, 60, 'right'], [495, 60, 'right']].forEach(([x, width, align], n) => doc.text(celdas[n], x, y, { width, align }));
      doc.y = y + alto;
    };
    fila(['Código', 'Descripción', 'Cant.', 'Precio', 'Subtotal'], true);
    for (const i of orden.items) fila([i.codigo || '', i.descripcion, String(i.cantidad), i.precio.toFixed(2), (i.cantidad * i.precio).toFixed(2)]);
    doc.moveDown().font('Helvetica-Bold').fontSize(11).text(`Total referencial: $${Number(orden.total).toFixed(2)}`, 40, doc.y, { width: 515, align: 'right' });
    doc.font('Helvetica').fontSize(8).text('Precios referenciales, sin impuestos. Este documento no es un comprobante de venta.', { align: 'right' });
    if (orden.observaciones) doc.moveDown().fontSize(9).text(`Observaciones: ${orden.observaciones}`, 40, doc.y, { width: 515 });
    doc.end();
    await fin;
    await enviarArchivoPdf(res, archivo);
  });
}));

module.exports = router;

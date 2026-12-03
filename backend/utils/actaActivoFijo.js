// ====================================
// Acta de entrega-recepción de activos fijos (PDF)
// backend/utils/actaActivoFijo.js
//
// Documento interno de custodia: quién entrega, quién recibe, el bien con
// sus datos de identificación y el estado contable a la fecha. Se genera
// para un traslado (movimiento) o para la asignación vigente del activo.
// ====================================

const PDFDocument = require('pdfkit');
const { registrarFuentesPdf } = require('./pdfFonts');

const NEGRO = '#111827';
const GRIS = '#4B5563';
const LINEA = '#D1D5DB';

const money = (v) => `$${Number(v || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fecha = (d) => (d ? new Date(d).toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }) : '');

/**
 * @param {object} opts
 * @param {object} opts.empresa     { razonSocial, ruc, direccion }
 * @param {object} opts.activo      activo serializado (con categoria, valorLibros, depreciacionAcumulada)
 * @param {object|null} opts.movimiento  traslado; null = acta de la asignación vigente
 * @param {import('express').Response} res
 */
function enviarActaEntregaPdf({ empresa, activo, movimiento }, res) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  registrarFuentesPdf(doc);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Acta-${activo.codigo}${movimiento ? `-${movimiento.id}` : ''}.pdf"`);
  doc.pipe(res);

  const W = doc.page.width - 100;
  const entrega = movimiento ? (movimiento.responsableAnterior || 'Custodio anterior') : (empresa.razonSocial || 'La empresa');
  const recibe = movimiento ? (movimiento.responsableNuevo || movimiento.responsableAnterior || '—') : (activo.responsable || '—');
  const fechaActa = movimiento ? movimiento.fecha : new Date();

  doc.font('Helvetica-Bold').fontSize(14).fillColor(NEGRO).text(empresa.razonSocial || '', { align: 'center' });
  doc.font('Helvetica').fontSize(9).fillColor(GRIS)
    .text([empresa.ruc ? `RUC ${empresa.ruc}` : '', empresa.direccion || ''].filter(Boolean).join(' · '), { align: 'center' });
  doc.moveDown(1.2);
  doc.font('Helvetica-Bold').fontSize(13).fillColor(NEGRO).text('ACTA DE ENTREGA-RECEPCIÓN DE ACTIVO FIJO', { align: 'center' });
  doc.font('Helvetica').fontSize(9).fillColor(GRIS)
    .text(`${activo.codigo}${movimiento ? ` · Traslado N° ${movimiento.id}` : ' · Asignación vigente'} · Fecha: ${fecha(fechaActa)}`, { align: 'center' });
  doc.moveDown(1.2);

  doc.font('Helvetica').fontSize(10).fillColor(NEGRO).text(
    `En la fecha indicada, ${entrega} entrega y ${recibe} recibe a entera satisfacción el bien que se detalla a `
    + 'continuación, comprometiéndose el receptor a su custodia, buen uso y conservación, y a informar oportunamente '
    + 'cualquier daño, pérdida o traslado.',
    { align: 'justify' },
  );
  doc.moveDown(1);

  const fila = (etiqueta, valor) => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(GRIS).text(etiqueta, 50, y, { width: 150 });
    doc.font('Helvetica').fontSize(9.5).fillColor(NEGRO).text(valor || '—', 205, y, { width: W - 155 });
    doc.moveDown(0.35);
    doc.moveTo(50, doc.y).lineTo(50 + W, doc.y).strokeColor(LINEA).lineWidth(0.5).stroke();
    doc.moveDown(0.35);
  };

  doc.font('Helvetica-Bold').fontSize(11).fillColor(NEGRO).text('Datos del bien');
  doc.moveDown(0.4);
  fila('Código', activo.codigo);
  fila('Descripción', activo.nombre + (activo.descripcion ? ` — ${activo.descripcion}` : ''));
  fila('Categoría', activo.categoria?.nombre);
  fila('Marca / modelo', [activo.marca, activo.modelo].filter(Boolean).join(' / '));
  fila('Serie', activo.serie);
  fila('Fecha de adquisición', fecha(activo.fechaAdquisicion));
  fila('Costo', money(activo.costoTotal ?? activo.costoAdquisicion));
  fila('Valor en libros', money(activo.valorLibros));
  doc.moveDown(0.6);

  doc.font('Helvetica-Bold').fontSize(11).fillColor(NEGRO).text(movimiento ? 'Traslado' : 'Custodia');
  doc.moveDown(0.4);
  if (movimiento) {
    fila('Ubicación anterior', movimiento.ubicacionAnterior);
    fila('Ubicación nueva', movimiento.ubicacionNueva);
    fila('Entrega', movimiento.responsableAnterior);
    fila('Recibe', movimiento.responsableNuevo);
    fila('Motivo', movimiento.motivo);
  } else {
    fila('Ubicación', activo.ubicacion);
    fila('Responsable', activo.responsable);
  }

  doc.moveDown(4);
  const yFirma = doc.y;
  const anchoFirma = (W - 60) / 2;
  [[entrega, 'ENTREGA'], [recibe, 'RECIBE']].forEach(([nombre, rol], i) => {
    const x = 50 + i * (anchoFirma + 60);
    doc.moveTo(x, yFirma).lineTo(x + anchoFirma, yFirma).strokeColor(NEGRO).lineWidth(0.8).stroke();
    doc.font('Helvetica-Bold').fontSize(9).fillColor(NEGRO).text(rol, x, yFirma + 6, { width: anchoFirma, align: 'center' });
    doc.font('Helvetica').fontSize(9).fillColor(GRIS).text(nombre, x, yFirma + 19, { width: anchoFirma, align: 'center' });
    doc.text('C.I.: ____________________', x, yFirma + 33, { width: anchoFirma, align: 'center' });
  });

  doc.end();
}

module.exports = { enviarActaEntregaPdf };

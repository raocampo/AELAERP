/**
 * Acta de baja de inventario (destrucción o donación) en PDF, con los
 * comparecientes que exige el art. 28 num. 8 RLRTI: representante legal,
 * bodeguero y contador (y el representante de la entidad beneficiaria en la
 * donación). El acta es el respaldo interno; la deducibilidad requiere además
 * la declaración juramentada ante notario o juez.
 */
const { pdfBase } = require('./pdfActivosFijos');
const { CAUSAS, faltantesJustificacion } = require('./bajasInventario');

const {
  nuevoDocumento, encabezado, pieDePagina, tituloSeccion, datosEnColumnas, tabla, asegurarEspacio, money, fecha, NEGRO, GRIS,
} = pdfBase;

const cant = (v) => Number(v || 0).toLocaleString('es-EC', { maximumFractionDigits: 3 });

function enviarActaBajaInventarioPdf({ empresa, baja }, res) {
  const doc = nuevoDocumento(res, `Acta-baja-inventario-${baja.numero}.pdf`);
  const donacion = baja.destino === 'DONACION';
  encabezado(doc, empresa, donacion ? 'ACTA DE BAJA DE INVENTARIO POR DONACIÓN' : 'ACTA DE BAJA DE INVENTARIO POR DESTRUCCIÓN',
    `${baja.numero} · Fecha: ${fecha(baja.fecha)}${baja.estado === 'ANULADA' ? ' · ANULADA' : ''}`);
  const W = doc.page.width - 80;

  doc.font('Helvetica').fontSize(9.5).fillColor(NEGRO).text(
    `En la fecha indicada, ${empresa.razonSocial || 'la empresa'}${empresa.ruc ? `, con RUC ${empresa.ruc},` : ''} da de baja de su inventario los bienes `
    + `detallados a continuación por ${CAUSAS[baja.causa]?.toLowerCase() || 'la causa indicada'}, para su `
    + `${donacion ? `donación a ${baja.beneficiarioNombre || '__________________'}${baja.beneficiarioRuc ? ` (RUC ${baja.beneficiarioRuc})` : ''}` : 'destrucción'}. `
    + `El costo total de los bienes es de ${money(baja.total)}${baja.asientoNumero ? ` y su registro contable consta en el asiento ${baja.asientoNumero}` : ''}.`,
    40, doc.y + 4, { width: W, align: 'justify' },
  );

  tituloSeccion(doc, 'Motivo y circunstancias');
  doc.font('Helvetica').fontSize(9).fillColor(NEGRO).text(baja.descripcion || '—', 40, doc.y, { width: W, align: 'justify' });

  tituloSeccion(doc, 'Bienes dados de baja');
  tabla(doc, [
    { titulo: 'Código', ancho: 14 }, { titulo: 'Descripción', ancho: 42 }, { titulo: 'Cantidad', ancho: 12, alinear: 'right' },
    { titulo: 'Costo unitario', ancho: 15, alinear: 'right' }, { titulo: 'Total', ancho: 15, alinear: 'right' },
  ], [
    ...baja.items.map((i) => [
      i.codigo,
      i.nombre + (i.observacion ? ` — ${i.observacion}` : '')
        + (Array.isArray(i.series) && i.series.length ? `\nIMEI / serie: ${i.series.map((s) => s.identificador).join(', ')}` : ''),
      cant(i.cantidad), money(i.costoUnitario), money(i.total),
    ]),
    ['', 'TOTAL', '', '', money(baja.total)],
  ]);

  if (donacion) {
    tituloSeccion(doc, 'Entidad beneficiaria');
    datosEnColumnas(doc, [
      ['Razón social', baja.beneficiarioNombre], ['RUC', baja.beneficiarioRuc],
      ['Representante', baja.beneficiarioRepresentante],
    ]);
  }

  tituloSeccion(doc, 'Declaración juramentada');
  const faltan = faltantesJustificacion(baja);
  datosEnColumnas(doc, [
    ['Fecha', baja.declaracionFecha ? fecha(baja.declaracionFecha) : 'Pendiente'], ['Notaría / juzgado', baja.declaracionNotaria || 'Pendiente'],
    ['N° / referencia', baja.declaracionNumero], ['Estado tributario', faltan.length ? 'Pendiente de justificar (no deducible aún)' : 'Justificada'],
  ]);
  doc.font('Helvetica').fontSize(7.5).fillColor(GRIS).text(
    'Art. 28 num. 8 del Reglamento a la LRTI y Circular NAC-DGECCGC26-00000006: la pérdida es deducible cuando se justifica con una declaración '
    + 'juramentada ante notario o juez del representante legal, el bodeguero y el contador, en la que conste la destrucción o la donación '
    + '(a una entidad pública o institución privada sin fines de lucro). Conserve esta acta, la declaración y sus anexos: el SRI puede solicitarlos.',
    40, doc.y + 2, { width: W, align: 'justify' },
  );

  // Firmas: representante legal, bodeguero, contador (+ beneficiario en donación)
  const firmas = [
    ['REPRESENTANTE LEGAL', baja.representanteLegal], ['BODEGUERO(A)', baja.bodeguero], ['CONTADOR(A)', baja.contador],
    ...(donacion ? [['ENTIDAD BENEFICIARIA', baja.beneficiarioRepresentante]] : []),
  ];
  asegurarEspacio(doc, 110);
  doc.y += 50;
  const porFila = firmas.length === 4 ? 2 : 3;
  const ancho = (W - (porFila - 1) * 24) / porFila;
  for (let i = 0; i < firmas.length; i += porFila) {
    asegurarEspacio(doc, 60);
    const y = doc.y;
    firmas.slice(i, i + porFila).forEach(([rol, nombre], j) => {
      const x = 40 + j * (ancho + 24);
      doc.moveTo(x, y).lineTo(x + ancho, y).strokeColor(NEGRO).lineWidth(0.8).stroke();
      doc.font('Helvetica-Bold').fontSize(8).fillColor(NEGRO).text(rol, x, y + 5, { width: ancho, align: 'center' });
      doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(nombre || '', x, y + 16, { width: ancho, align: 'center' });
      doc.text('C.I.: ________________', x, y + 28, { width: ancho, align: 'center' });
    });
    doc.y = y + 60;
  }
  pieDePagina(doc, `Acta de baja de inventario ${baja.numero}`);
  doc.end();
}

module.exports = { enviarActaBajaInventarioPdf };

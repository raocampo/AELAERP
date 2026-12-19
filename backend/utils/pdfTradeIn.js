/**
 * Acta de trade-in (módulo Equipos, fase 4): equipo usado recibido como parte
 * de pago. Recoge la identificación de quien lo entrega, el equipo con su
 * IMEI/serie, la revisión, la consulta en la lista de equipos bloqueados, el
 * valor acordado y la declaración de procedencia lícita, con las firmas.
 */
const { pdfBase } = require('./pdfActivosFijos');
const { REVISION_TRADEIN } = require('./equiposTradeIn');

const {
  nuevoDocumento, encabezado, pieDePagina, tituloSeccion, datosEnColumnas, tabla, asegurarEspacio, money, fecha, NEGRO, GRIS,
} = pdfBase;

const RESPUESTA = { OK: 'Bien', FALLA: 'Con falla', NA: 'No aplica' };

function enviarActaTradeInPdf({ empresa, tradeIn, cliente, equipo, producto, liquidacion }, res) {
  const doc = nuevoDocumento(res, `Acta-trade-in-${tradeIn.numero}.pdf`);
  encabezado(doc, empresa, 'ACTA DE RECEPCIÓN DE EQUIPO USADO (TRADE-IN)',
    `N.° ${tradeIn.numero} · Fecha: ${fecha(tradeIn.fecha)}${tradeIn.estado === 'ANULADO' ? ' · ANULADO' : ''}`);
  const W = doc.page.width - 80;

  doc.font('Helvetica').fontSize(9.5).fillColor(NEGRO).text(
    `En la fecha indicada, ${cliente?.razonSocial || '__________________'}, con identificación ${cliente?.identificacion || '__________'}, `
    + `entrega a ${empresa.razonSocial || 'la empresa'}${empresa.ruc ? ` (RUC ${empresa.ruc})` : ''} el equipo usado que se describe, `
    + `por el valor acordado de ${money(tradeIn.valorAcordado)}, que se aplica como parte de pago en su compra.`,
    40, doc.y + 4, { width: W, align: 'justify' },
  );

  tituloSeccion(doc, 'Quien entrega el equipo');
  datosEnColumnas(doc, [
    ['Nombre / razón social', cliente?.razonSocial], ['Identificación', cliente?.identificacion],
    ['Teléfono', cliente?.telefono], ['Correo', cliente?.email],
    ['Dirección', cliente?.direccion],
  ]);

  tituloSeccion(doc, 'Equipo recibido');
  const ids = Object.entries(equipo?.identificadores || {}).map(([k, v]) => [k.toUpperCase(), v]);
  const attrs = Object.entries(equipo?.atributos || {}).map(([k, v]) => [k.charAt(0).toUpperCase() + k.slice(1), v]);
  datosEnColumnas(doc, [
    ['Marca', equipo?.marca], ['Modelo', equipo?.modelo],
    ...ids, ...attrs,
    ['Ingresa como', producto ? `${producto.codigoPrincipal} — ${producto.nombre}` : null],
    ['Condición', `Usado${equipo?.grado ? ` · grado ${equipo.grado}` : ''}`],
    ['Destino', tradeIn.destino === 'REACONDICIONAMIENTO' ? 'Reacondicionamiento' : 'Stock para la venta'],
    ['Valor acordado', money(tradeIn.valorAcordado)],
  ]);

  tituloSeccion(doc, 'Revisión del equipo');
  const revision = tradeIn.revision || {};
  tabla(doc, [{ titulo: 'Punto revisado', ancho: 70 }, { titulo: 'Resultado', ancho: 30 }],
    REVISION_TRADEIN.map((r) => [r.etiqueta, RESPUESTA[revision[r.clave]] || '—']));
  if (tradeIn.observaciones) {
    doc.font('Helvetica').fontSize(8.5).fillColor(NEGRO).text(`Observaciones: ${tradeIn.observaciones}`, 40, doc.y + 2, { width: W, align: 'justify' });
  }

  tituloSeccion(doc, 'Verificación de procedencia');
  const v = tradeIn.verificacion || {};
  datosEnColumnas(doc, [
    ['Consulta de IMEI bloqueado', v.resultado === 'LIMPIO' ? 'No reportado' : v.resultado === 'NO_APLICA' ? 'No aplica (sin IMEI)' : '—'],
    ['Fuente consultada', v.fuente], ['Referencia', v.referencia], ['Fecha de consulta', v.fecha ? fecha(v.fecha) : null],
  ]);

  if (liquidacion) {
    tituloSeccion(doc, 'Respaldo tributario');
    datosEnColumnas(doc, [
      ['Liquidación de compra', liquidacion.numeroLiquidacion], ['Estado SRI', liquidacion.anulada ? 'ANULADA' : liquidacion.estadoSri],
    ]);
  }

  tituloSeccion(doc, 'Declaración de procedencia lícita');
  const d = tradeIn.declaracion || {};
  doc.font('Helvetica').fontSize(9).fillColor(NEGRO).text(d.texto || '', 40, doc.y + 2, { width: W, align: 'justify' });
  doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(
    `Declarante: ${d.nombre || cliente?.razonSocial || ''} · C.I./RUC: ${d.identificacion || cliente?.identificacion || ''}`,
    40, doc.y + 4, { width: W },
  );

  asegurarEspacio(doc, 110);
  doc.y += 50;
  const ancho = (W - 40) / 2;
  const y = doc.y;
  [['ENTREGA EL EQUIPO', d.nombre || cliente?.razonSocial], ['RECIBE POR LA EMPRESA', empresa.razonSocial]].forEach(([rol, nombre], j) => {
    const x = 40 + j * (ancho + 40);
    doc.moveTo(x, y).lineTo(x + ancho, y).strokeColor(NEGRO).lineWidth(0.8).stroke();
    doc.font('Helvetica-Bold').fontSize(8).fillColor(NEGRO).text(rol, x, y + 5, { width: ancho, align: 'center' });
    doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(nombre || '', x, y + 16, { width: ancho, align: 'center' });
    doc.text('C.I.: ________________', x, y + 28, { width: ancho, align: 'center' });
  });
  doc.y = y + 60;
  pieDePagina(doc, `Acta de trade-in N.° ${tradeIn.numero}`);
  doc.end();
}

module.exports = { enviarActaTradeInPdf };

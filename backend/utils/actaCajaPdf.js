// Acta del arqueo de un cierre de caja.
const PDFDocument = require('pdfkit');
const { registrarFuentesPdf } = require('./pdfFonts');
const { dibujarEncabezadoReporte } = require('./pdfEncabezado');
const { denominaciones } = require('./arqueoCaja');

const dinero = (n) => `$${Number(n || 0).toFixed(2)}`;
const dia = (f) => new Date(f).toISOString().slice(0, 10).split('-').reverse().join('/');

function generarActaCaja({ config, caja, responsable, cierra, faltante }) {
  return new Promise((resolve, reject) => {
    const doc = registrarFuentesPdf(new PDFDocument({ size: 'A4', margin: 48 }));
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    dibujarEncabezadoReporte(doc, config, 'Acta de arqueo de caja');
    const x = doc.page.margins.left;
    const ancho = doc.page.width - x - doc.page.margins.right;
    const fila = (celdas, negrita = false) => {
      const y = doc.y;
      doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor('#000000');
      celdas.forEach(([texto, desde, w, align]) => doc.text(texto, x + desde, y, { width: w, align: align || 'left' }));
      doc.y = y + 16;
    };
    const dato = (nombre, valor) => fila([[nombre, 0, 150], [String(valor), 150, ancho - 150]]);

    doc.moveDown(0.8);
    dato('Caja', caja.nombreCaja);
    dato('Fecha de operación', dia(caja.fechaOperacion));
    dato('Responsable de la caja', responsable || 'Sin usuario');
    dato('Cerrada por', cierra || 'Sin usuario');
    if (caja.closedAt) dato('Fecha de cierre', new Date(caja.closedAt).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }));

    const conteo = caja.arqueoCierre?.original;
    if (conteo) {
      doc.moveDown(0.6);
      fila([['Denominación', 0, 150], ['Cantidad', 150, 90, 'right'], ['Subtotal', 260, 100, 'right']], true);
      for (const d of denominaciones) {
        const n = conteo.cantidades[d.clave] || 0;
        if (n) fila([[`${d.grupo === 'Billetes' ? 'Billete' : 'Moneda'} de ${dinero(d.centavos / 100)}`, 0, 150], [String(n), 150, 90, 'right'], [dinero(n * d.centavos / 100), 260, 100, 'right']]);
      }
    }
    const diferencia = Number(caja.diferenciaCierre || 0);
    doc.moveDown(0.6);
    const total = (nombre, valor) => fila([[nombre, 0, 240], [dinero(valor), 260, 100, 'right']], true);
    total('Efectivo esperado', Number(caja.montoCierreReal || 0) - diferencia);
    total('Efectivo contado', caja.montoCierreReal);
    total(diferencia < 0 ? 'Faltante' : diferencia > 0 ? 'Sobrante' : 'Diferencia', Math.abs(diferencia));
    if (faltante) dato('Saldo por pagar', dinero(faltante.saldo));
    if (caja.observacionesCierre) {
      doc.moveDown(0.6);
      doc.font('Helvetica').fontSize(10).text(`Observación: ${caja.observacionesCierre}`, x, doc.y, { width: ancho });
    }

    doc.moveDown(5);
    const y = doc.y;
    [['Firma del responsable', 0], ['Firma de quien recibe', ancho - 200]].forEach(([texto, desde]) => {
      doc.moveTo(x + desde, y).lineTo(x + desde + 200, y).strokeColor('#000000').stroke();
      doc.font('Helvetica').fontSize(9).text(texto, x + desde, y + 6, { width: 200, align: 'center' });
    });
    doc.end();
  });
}

module.exports = { generarActaCaja };

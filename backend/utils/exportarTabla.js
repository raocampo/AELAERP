async function tablaExcel({ titulo, subtitulo = '', columnas, filas, avisos = [] }) {
  const ExcelJS = require('exceljs'), libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet(titulo.slice(0, 31));
  hoja.columns = columnas.map(c => ({ header: c.titulo, key: c.campo, width: c.ancho || 20 }));
  hoja.addRows(filas.map(f => Object.fromEntries(columnas.map(c => [c.campo, f[c.campo] ?? '—']))));
  hoja.getRow(1).font = { bold: true }; hoja.views = [{ state: 'frozen', ySplit: 1 }];
  const contexto = libro.addWorksheet('Contexto'); contexto.getColumn(1).width = 110;
  for (const linea of [titulo, subtitulo, ...avisos].filter(Boolean)) contexto.addRow([linea]);
  return Buffer.from(await libro.xlsx.writeBuffer());
}
function tablaPdf({ titulo, subtitulo = '', columnas, filas, avisos = [] }) {
  const PDFDocument = require('pdfkit');
  const { registrarFuentesPdf } = require('./pdfFonts');
  return new Promise((resolve, reject) => {
    const doc = registrarFuentesPdf(new PDFDocument({ size: 'A4', layout: columnas.length > 6 ? 'landscape' : 'portrait', margin: 32 }));
    const trozos = []; doc.on('data', b => trozos.push(b)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(trozos)));
    const ancho = doc.page.width - 64, peso = columnas.reduce((s, c) => s + (c.ancho || 20), 0);
    const anchos = columnas.map(c => ancho * (c.ancho || 20) / peso);
    let y;
    function cabecera() {
      doc.font('Helvetica-Bold').fontSize(14).text(titulo, 32, 28, { width: ancho });
      doc.font('Helvetica').fontSize(9).text(subtitulo, { width: ancho }); y = doc.y + 12;
      let x = 32; doc.font('Helvetica-Bold').fontSize(7);
      columnas.forEach((c, i) => { doc.text(c.titulo, x + 3, y, { width: anchos[i] - 6 }); x += anchos[i]; }); y += 28;
    }
    cabecera(); doc.font('Helvetica').fontSize(7);
    for (const f of filas) {
      const textos = columnas.map(c => String(f[c.campo] ?? '—'));
      const alto = Math.max(18, ...textos.map((t, i) => doc.heightOfString(t, { width: anchos[i] - 6 }) + 8));
      if (y + alto > doc.page.height - 36) { doc.addPage(); cabecera(); doc.font('Helvetica').fontSize(7); }
      let x = 32;
      textos.forEach((t, i) => { doc.text(t, x + 3, y + 3, { width: anchos[i] - 6 }); x += anchos[i]; });
      y += alto; doc.moveTo(32, y).lineTo(32 + ancho, y).lineWidth(0.3).stroke('#dce4ee');
    }
    for (const aviso of avisos) { if (y > doc.page.height - 80) { doc.addPage(); y = 32; } doc.fontSize(8).text(aviso, 32, y + 8, { width: ancho }); y = doc.y; }
    doc.end();
  });
}
module.exports = { tablaExcel, tablaPdf };

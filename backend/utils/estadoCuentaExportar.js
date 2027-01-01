const { Prisma } = require('@prisma/client');
const { fechaHoyEC, formatFechaHora, finDiaEC, diaCalendarioEC } = require('./fechas');
const { fechaCivil } = require('./operacionDiaria');
const { tablaPdf } = require('./exportarTabla');
const columnas = [['fecha','Fecha',16],['numero','Documento',29],['total','Total USD',17],['abonado','Abonado USD',17],['notaCredito','NC USD',14],['saldo','Saldo USD',17]].map(([campo,titulo,ancho]) => ({ campo,titulo,ancho }));
function normalizarEstadoCuenta({ tipo, datos, corte = fechaHoyEC(), soloConSaldo = false }) {
  if (!['cliente','proveedor'].includes(tipo) || !datos || typeof soloConSaldo !== 'boolean') throw new Error('Reporte de estado de cuenta no válido.');
  fechaCivil(corte); const limite = finDiaEC(corte);
  const documentos = tipo === 'cliente' ? datos.facturas : datos.compras, movimientos = tipo === 'cliente' ? datos.cobros : datos.pagos;
  if (!Array.isArray(documentos) || !Array.isArray(movimientos)) throw new Error('Faltan documentos o abonos de la consulta original.');
  const moneda = valor => {
    if (valor == null || !new Prisma.Decimal(valor).isFinite()) throw new Error('Falta un importe verificado de la consulta original.');
    return new Prisma.Decimal(valor).toFixed(2);
  };
  const fecha = valor => {
    if (!valor || !Number.isFinite(new Date(valor).getTime()) || new Date(valor) >= limite) throw new Error('La consulta contiene movimientos posteriores al corte; revise el filtro en el servidor.');
    const iso = new Date(valor).toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0,10) : diaCalendarioEC(new Date(valor));
  };
  const filas = documentos.map(d => ({ numero: d.numeroFactura, fecha: fecha(d.fechaEmision), total: moneda(d.importeTotal), abonado: moneda(tipo === 'cliente' ? d.cobrado : d.pagado), notaCredito: moneda(d.notaCredito), saldo: moneda(d.saldoPendiente) })).filter(d => !soloConSaldo || !new Prisma.Decimal(d.saldo).isZero());
  const abonos = movimientos.map(m => ({ numero: m.numero, fecha: fecha(m.fecha), monto: moneda(m.monto), metodo: m.metodoPago || '' }));
  return { filas, abonos, saldoTotal: filas.reduce((s, d) => s.plus(d.saldo), new Prisma.Decimal(0)).toFixed(2), corte };
}
async function exportarEstadoCuentaPdf(opciones) {
  const reporte = normalizarEstadoCuenta(opciones);
  return tablaPdf({ titulo: 'Estado de cuenta', subtitulo: `${opciones.empresa.razonSocial}\n${opciones.tercero.razonSocial} · ${opciones.tercero.identificacion || ''}\nCorte: ${reporte.corte} · Generado: ${formatFechaHora()}`, columnas,
    filas: [...reporte.filas, { numero: 'SALDO TOTAL', saldo: reporte.saldoTotal }, ...(reporte.abonos.length ? [{ numero: 'ABONOS INFORMATIVOS' }] : []), ...reporte.abonos.map(a => ({ numero: a.numero, fecha: a.fecha, abonado: a.monto }))],
    avisos: ['Los abonos ya están considerados en los saldos de la consulta original; no se restan nuevamente.'] });
}
async function exportarEstadoCuentaExcel(opciones) {
  const reporte = normalizarEstadoCuenta(opciones), ExcelJS = require('exceljs'), libro = new ExcelJS.Workbook();
  const documentos = libro.addWorksheet('Documentos'); documentos.columns = columnas.map(c => ({ header: c.titulo, key: c.campo, width: c.ancho })); documentos.addRows([...reporte.filas, { numero: 'SALDO TOTAL', saldo: reporte.saldoTotal }]);
  const abonos = libro.addWorksheet('Abonos'); abonos.columns = ['numero','fecha','monto','metodo'].map(key => ({ header: key, key, width: 25 })); abonos.addRows(reporte.abonos);
  const contexto = libro.addWorksheet('Contexto'); contexto.getColumn(1).width = 100;
  for (const linea of [opciones.empresa.razonSocial, opciones.tercero.razonSocial, `Corte: ${reporte.corte}`, 'Importes provenientes de la consulta original; los abonos no se descuentan dos veces.']) contexto.addRow([linea]);
  return Buffer.from(await libro.xlsx.writeBuffer());
}
async function prepararCorreoEstadoCuenta(opciones) {
  if (opciones.tipo !== 'cliente' || opciones.confirmado !== true) throw new Error('El envío al cliente requiere confirmación explícita.');
  const email = String(opciones.destinatario || '').trim();
  if (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) throw new Error('Destinatario no válido.');
  return { to: email, subject: 'Estado de cuenta', text: `Adjuntamos el estado de cuenta solicitado de ${opciones.empresa.razonSocial}.`, attachments: [{ filename: 'estado-cuenta.pdf', content: await exportarEstadoCuentaPdf(opciones), contentType: 'application/pdf' }] };
}
module.exports = { normalizarEstadoCuenta, exportarEstadoCuentaPdf, exportarEstadoCuentaExcel, prepararCorreoEstadoCuenta };

const test = require('node:test'), assert = require('node:assert/strict');
const { normalizarEstadoCuenta, exportarEstadoCuentaPdf, exportarEstadoCuentaExcel, prepararCorreoEstadoCuenta } = require('../utils/estadoCuentaExportar');
const opciones = { tipo: 'cliente', empresa: { razonSocial: 'Empresa ficticia' }, tercero: { razonSocial: 'Cliente ficticio', identificacion: 'FICTICIO' }, corte: '2027-01-01', datos: {
  facturas: [{ numeroFactura:'001-001-000000001',fechaEmision:'2026-12-01Z',importeTotal:100,cobrado:20,notaCredito:10,saldoPendiente:70 }, { numeroFactura:'001-001-000000002',fechaEmision:'2026-12-02Z',importeTotal:50,cobrado:50,notaCredito:0,saldoPendiente:0 }],
  cobros: [{ numero:'COBRO1',fecha:'2026-12-10Z',monto:20 }, { numero:'COBRO2',fecha:'2026-12-11Z',monto:50 }],
} };
test('exportar conserva saldo de la consulta original y no vuelve a descontar abonos', () => {
  assert.equal(normalizarEstadoCuenta(opciones).saldoTotal,'70.00'); assert.equal(normalizarEstadoCuenta({ ...opciones,soloConSaldo:true }).filas.length,1);
  assert.throws(()=>normalizarEstadoCuenta({ ...opciones,corte:'2026-12-05' }));
});
test('PDF y Excel conservan el saldo y los abonos en su propia sección', async () => {
  assert.equal((await exportarEstadoCuentaPdf(opciones)).subarray(0,5).toString(),'%PDF-');
  const ExcelJS=require('exceljs'),libro=new ExcelJS.Workbook(); await libro.xlsx.load(await exportarEstadoCuentaExcel(opciones));
  assert.equal(libro.getWorksheet('Documentos').getCell('F4').value,'70.00'); assert.equal(libro.getWorksheet('Abonos').rowCount,3);
});
test('correo solo se prepara tras confirmar y para un cliente; nunca se envía aquí', async () => {
  await assert.rejects(prepararCorreoEstadoCuenta({ ...opciones,destinatario:'ficticio@example.invalid' }));
  await assert.rejects(prepararCorreoEstadoCuenta({ ...opciones,tipo:'proveedor',confirmado:true,destinatario:'ficticio@example.invalid' }));
  const mensaje=await prepararCorreoEstadoCuenta({ ...opciones,confirmado:true,destinatario:'ficticio@example.invalid' }); assert.equal(mensaje.attachments.length,1);
});
test('la hora de un abono conserva su día de Ecuador sin desplazar fechas civiles', () => {
  const reporte = normalizarEstadoCuenta({ ...opciones, datos: { ...opciones.datos, cobros: [{ numero: 'CI', fecha: '2027-01-02T03:00:00Z', monto: 20 }] } });
  assert.equal(reporte.abonos[0].fecha, '2027-01-01'); assert.equal(reporte.filas[0].fecha, '2026-12-01');
});

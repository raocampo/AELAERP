const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { importe, fechaExtracto, leerExtracto, proponer } = require('../utils/conciliacion');

test('importes y fechas como los escriben los bancos', () => {
  assert.deepEqual(['1,234.56', '1.234,56', '$ 50', '(12.30)', '15,5', '1,000', 'abc'].map(importe), [1234.56, 1234.56, 50, -12.3, 15.5, 1000, null]);
  assert.equal(fechaExtracto('05/01/2027'), '2027-01-05');
  assert.equal(fechaExtracto('2027-01-05 10:00'), '2027-01-05');
  assert.equal(fechaExtracto('31/02/2027'), null);
});

test('lee CSV con títulos previos, débito y crédito', () => {
  const csv = 'Banco de prueba\nCuenta;123\nFecha;Descripción;Documento;Débito;Crédito;Saldo\n05/01/2027;Depósito;00123;;100,00;100\n06/01/2027;Comisión;;0,50;;99,50\nTotal;;;0,50;100,00;\n';
  assert.deepEqual(leerExtracto(Buffer.from(csv, 'latin1')), [
    { fecha: '2027-01-05', concepto: 'Depósito', referencia: '00123', monto: 100 },
    { fecha: '2027-01-06', concepto: 'Comisión', referencia: '', monto: -0.5 },
  ]);
});

test('lee Excel con una sola columna de valor y su signo', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Fecha', 'Concepto', 'Tipo', 'Valor'], [new Date(2027, 0, 5), 'Pago', 'D', 25], ['07/01/2027', 'Cobro', 'C', 40]]), 'x');
  assert.deepEqual(leerExtracto(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })).map((l) => [l.fecha, l.monto]), [['2027-01-05', -25], ['2027-01-07', 40]]);
  assert.throws(() => leerExtracto(Buffer.from('a,b\n1,2\n')), /columnas/);
});

test('propone una sola vez cada movimiento; la referencia gana a la cercanía', () => {
  const m = (id, dia, debe, haber, referencia) => ({ id, fecha: new Date(`${dia}T00:00:00Z`), debe, haber, referencia });
  const movimientos = [m(1, '2027-01-05', 100, 0, null), m(2, '2026-12-20', 100, 0, '123'), m(3, '2027-01-05', 0, 25, null)];
  const lineas = [{ fecha: '2027-01-05', monto: 100, referencia: '00123' }, { fecha: '2027-01-06', monto: 100, referencia: '' }, { fecha: '2027-01-05', monto: 25, referencia: '' }];
  assert.deepEqual(proponer(lineas, movimientos).map((p) => [p.linea, p.movimientoId]), [[0, 2], [1, 1]]);
});

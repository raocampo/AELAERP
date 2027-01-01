const test = require('node:test'), assert = require('node:assert/strict');
const { analizarDocumentos, superaTolerancia } = require('../utils/controlTributario');
const ahora = new Date('2027-01-01T18:00:00Z');
const factura = (id, mas = {}) => ({ id, secuencial: String(id).padStart(9, '0'), numeroFactura: `001-001-${String(id).padStart(9, '0')}`, establecimiento: '001', puntoEmision: '001', fechaEmision: new Date('2027-01-01Z'), createdAt: new Date('2027-01-01T04:00Z'), estadoSri: 'AUTORIZADO', importeTotal: 100, totalIva: 0, detalles: [], pagos: [{ total: 100 }], totales: { importeTotal: 100, totalIva: 0 }, ...mas });
const analizar = lista => analizarDocumentos({ facturas: lista }, { ahora, generarTotales: (_tipo, doc) => doc.totales });
test('incluye anulados en numeración, excluye históricos y no inventa números anteriores', () => {
  const hallazgos = analizar([factura(5), factura(6, { anulada: true }), factura(8), factura(9, { estadoSri: 'HISTORICO' })]);
  assert.equal(hallazgos.length, 1); assert.equal(hallazgos[0].codigo, 'SECUENCIA'); assert.match(hallazgos[0].detalle, /7 a 7/);
});
test('muestra pendientes recientes, atascados de 12h y rechazo para contador', () => {
  const lista = analizar([factura(1, { estadoSri: 'PENDIENTE_FIRMA', createdAt: new Date('2027-01-01T17:00Z') }), factura(2, { estadoSri: 'ERROR' }), factura(3, { estadoSri: 'RECHAZADO' })]);
  assert.deepEqual(lista.map(h => h.codigo), ['PENDIENTE', 'ATASCADO', 'RECHAZADO']);
  assert.equal(lista[2].categoria, 'CONTADOR');
});
test('un pendiente anterior al período no introduce huecos de otras fechas', () => {
  const lista = analizar([factura(1, { estadoSri: 'ERROR', _fueraDePeriodo: true }), factura(50)]);
  assert.equal(lista.filter(h => h.codigo === 'SECUENCIA').length, 0);
  assert.ok(lista.some(h => h.codigo === 'ATASCADO'));
});
test('aplica tolerancia monetaria de dos centavos y separa IVA de totales', () => {
  assert.equal(superaTolerancia(10, 10.02), false); assert.equal(superaTolerancia(10, 10.03), true);
  const hallazgos = analizar([factura(1, { totalIva: 3, importeTotal: 110 })]);
  assert.deepEqual(hallazgos.map(h => h.codigo), ['TOTALES', 'IVA', 'PAGOS']);
});
test('reutiliza el cálculo de emisión con descuento, propina e IVA turístico', () => {
  const f = factura(1, { claveAcceso: '1'.repeat(49), tipoIdentificacionComprador: '05', identificacionComprador: '1100000001', razonSocialComprador: 'Cliente ficticio', propina: 2, totalDescuento: 20, subtotal8: 180, totalIva: 14.4, importeTotal: 196.4, detalles: [{ codigoPrincipal: 'TEST', descripcion: 'Servicio ficticio', cantidad: 2, precioUnitario: 100, descuento: 20, ivaPorcentaje: 8 }], pagos: [{ formaPago: '01', total: 196.4 }] });
  const config = { ruc: '1790000000001', razonSocial: 'Empresa ficticia', dirMatriz: 'Dirección ficticia', ambiente: 1, establecimiento: '001', puntoEmision: '001' };
  f.fechaEmision = new Date(`${require('../data/ivaTuristico.json').periodos[0].desde}T00:00:00Z`);
  assert.deepEqual(analizarDocumentos({ facturas: [f] }, { ahora, config }), []);
});

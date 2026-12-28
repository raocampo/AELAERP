const test = require('node:test');
const assert = require('node:assert/strict');
const { casillerosF104 } = require('../routes/declaraciones');

// Las compras clasificadas como Activo Fijo van a los casilleros 501/511/521
// y se restan de 500/510/520, sin cambiar el total de adquisiciones.
const f104 = (activosFijos) => ({
  ventas: { subtotalNeto0: 0, subtotalNeto5: 0, subtotalNeto12: 0, subtotalNeto15: 1000, subtotalNoObjeto: 0, ivaGenerado: 150 },
  compras: {
    subtotal0: 50, subtotal5: 0, subtotal12: 0, subtotal15: 3000, subtotalNoObjeto: 0, subtotalExento: 0,
    ivaCreditoFiscal: 450,
    activosFijos,
    liquidaciones: { subtotal0: 0, subtotal5: 0, subtotal12: 0, subtotal15: 0 },
  },
  resultado: {},
  retencionesEmitidas: {},
  retenciones: {},
});

const fila = (cas, codigo) => cas.compras.find((f) => f.cas === codigo);

test('F104: separa las compras de activos fijos en 501/511/521', () => {
  const cas = casillerosF104(f104({ subtotal12: 0, subtotal15: 1200 }));
  assert.deepEqual([fila(cas, '501/511/521').base, fila(cas, '501/511/521').iva], [1200, 180]);
  assert.deepEqual([fila(cas, '500/510/520').base, fila(cas, '500/510/520').iva], [1800, 270]);
  assert.equal(fila(cas, '509/519/529').base, 3050);
});

test('F104: sin compras de activos fijos el casillero 501 queda en cero', () => {
  const cas = casillerosF104(f104(undefined));
  assert.equal(fila(cas, '501/511/521').base, 0);
  assert.equal(fila(cas, '500/510/520').base, 3000);
});

const ventas = (cas, codigo) => cas.ventas.find((f) => f.cas === codigo);

test('F104: separa las ventas de activos fijos en 402/412/422 y 404/406 sin cambiar el total 409', () => {
  const datos = f104(undefined);
  datos.ventas = { subtotalNeto0: 300, subtotalNeto5: 0, subtotalNeto12: 0, subtotalNeto15: 1000, subtotalNoObjeto: 0, ivaGenerado: 150,
    activosFijos: { subtotal0: 100, subtotal12: 0, subtotal15: 400 } };
  const cas = casillerosF104(datos);
  assert.deepEqual([ventas(cas, '401/411/421').base, ventas(cas, '401/411/421').iva], [600, 90]);
  assert.deepEqual([ventas(cas, '402/412/422').base, ventas(cas, '402/412/422').iva], [400, 60]);
  assert.equal(ventas(cas, '403/405/413/415').base, 200);
  assert.equal(ventas(cas, '404/406/414/416').base, 100);
  assert.equal(ventas(cas, '409/419/429').base, 1300);
});

test('F104: sin ventas de activos fijos 402 queda en cero y 401 completo', () => {
  const cas = casillerosF104(f104(undefined));
  assert.equal(ventas(cas, '402/412/422').base, 0);
  assert.equal(ventas(cas, '401/411/421').base, 1000);
});

const { basesNotaCreditoPorTarifa } = require('../routes/declaraciones');

test('nota de crédito: base por tarifa según sus líneas, ajustada al total', () => {
  const b = basesNotaCreditoPorTarifa({
    totalSinImpuestos: 130,
    detalles: [
      { cantidad: 2, precioUnitario: 50, ivaPorcentaje: 15 },
      { cantidad: 1, precioUnitario: 30, ivaPorcentaje: 0 },
    ],
  });
  assert.deepEqual(b, { 0: 30, 5: 0, 8: 0, 12: 0, 15: 100 });
  assert.equal(basesNotaCreditoPorTarifa({ totalSinImpuestos: 10, detalles: [] }), null);
});

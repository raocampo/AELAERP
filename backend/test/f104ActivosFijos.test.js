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

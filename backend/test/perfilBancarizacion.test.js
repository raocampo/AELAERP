const test = require('node:test'), assert = require('node:assert/strict');
const { normalizarPerfil, avisoIdentificacion } = require('../utils/perfilProveedor');
const { normalizarUmbral, avisoBancarizacion } = require('../utils/bancarizacion');
const { sugerirDestino, validarDestino } = require('../utils/destinoCompra');
test('ficha sin tasas supuestas, régimen pendiente y RUC dudoso solo como advertencia', () => {
  assert.deepEqual(normalizarPerfil({}), { regimen: '', agenteRetencion: 'POR_CONFIRMAR', conceptoHabitual: '', creditoDias: null });
  assert.throws(() => normalizarPerfil({ creditoDias: 1.5 })); assert.throws(() => normalizarPerfil({ porcentaje: 1 }));
  assert.ok(avisoIdentificacion('04', '1790000000001')); assert.equal(avisoIdentificacion('06', 'FICTICIO'), null);
});
test('bancarización nace sin umbral y rechaza cifras inválidas', () => {
  assert.equal(normalizarUmbral(null), null); assert.equal(avisoBancarizacion(null, 99999).advertencia, null);
  for (const n of [0, -1, 1.234, true, {}, 'texto']) assert.throws(() => normalizarUmbral(n));
  assert.equal(avisoBancarizacion(123.45, 123.45).superaUmbral, true); assert.equal(avisoBancarizacion(123.45, 123.44).superaUmbral, false);
});
test('destinos son sugerencias y necesitan confirmación explícita', () => {
  assert.equal(sugerirDestino({ inventariable: true }), 'INVENTARIO'); assert.equal(sugerirDestino({}), 'GASTO');
  assert.throws(() => validarDestino({ destinoCompra: 'GASTO', noDeducible: false }));
  assert.equal(validarDestino({ destinoCompra: 'ACTIVO_FIJO', destinoConfirmado: true, noDeducible: true }).noDeducible, true);
});

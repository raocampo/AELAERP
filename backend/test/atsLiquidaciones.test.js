const test = require('node:test');
const assert = require('node:assert/strict');
const { retencionesCompraAts, limpiarDenominacionAts } = require('../routes/ats');

// Retenciones emitidas sobre una compra o liquidación de compra: el mismo
// cálculo alimenta los dos tipos de <detalleCompras> del ATS.
test('retencionesCompraAts arma detalleAir, retención de IVA por casillero y datos de la retención', () => {
  const r = retencionesCompraAts([{
    estadoSri: 'AUTORIZADO',
    numeroRetencion: '001-002-000000045',
    numeroAutorizacion: '1'.repeat(49),
    fechaEmision: new Date('2026-11-12T00:00:00Z'),
    impuestos: [
      { codigo: '1', codigoPorcentaje: '312', baseImponible: 800, porcentajeRetener: 1, valorRetenido: 8 },
      { codigo: '2', codigoPorcentaje: '1', baseImponible: 120, porcentajeRetener: 30, valorRetenido: 36 },
      { codigo: '2', codigoPorcentaje: '3', baseImponible: 15, porcentajeRetener: 100, valorRetenido: 15 },
    ],
  }]);
  assert.match(r.airXML, /<codRetAir>312<\/codRetAir>[\s\S]*<valRetAir>8\.00<\/valRetAir>/);
  assert.equal(r.retIva.valorRetBienes, 36);
  assert.equal(r.retIva.valorRetServicios, 15);
  assert.match(r.retencionXML, /<estabRetencion1>001<\/estabRetencion1>[\s\S]*<ptoEmiRetencion1>002<\/ptoEmiRetencion1>[\s\S]*<secRetencion1>000000045<\/secRetencion1>/);
});

test('retencionesCompraAts sin retenciones no agrega datos de retención', () => {
  const r = retencionesCompraAts([]);
  assert.equal(r.airXML, '');
  assert.equal(r.retencionXML, '');
  assert.equal(r.retIva.valorRetBienes, 0);
});

test('la razón social del informante queda dentro del patrón del XSD (sin puntos ni tildes)', () => {
  assert.equal(limpiarDenominacionAts('COMERCIAL PÉREZ & HIJOS CÍA. LTDA.'), 'COMERCIAL PEREZ HIJOS CIA LTDA');
  assert.equal(limpiarDenominacionAts('ATS PRUEBA S.A.'), 'ATS PRUEBA S A');
  assert.match(limpiarDenominacionAts('Ñandú S.A.'), /^[a-zA-Z0-9][a-zA-Z0-9\s]+$/);
});

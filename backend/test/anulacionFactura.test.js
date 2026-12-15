const test = require('node:test');
const assert = require('node:assert/strict');
const { requiereNCAutomaticaPorVentana, fechaLimiteAnulacionSri } = require('../utils/anulacionFactura');

// Instante en hora de Ecuador (UTC-5).
const ec = (y, m, d, h = 12, min = 0) => new Date(Date.UTC(y, m - 1, d, h + 5, min));

test('dentro del plazo (mismo mes) se puede anular en el SRI', () => {
  assert.equal(requiereNCAutomaticaPorVentana('2026-08-15', ec(2026, 8, 20)), false);
});

test('el día 7 del mes siguiente todavía está dentro del plazo (Res. NAC-DGERCGC25-00000017)', () => {
  assert.equal(requiereNCAutomaticaPorVentana('2026-08-15', ec(2026, 9, 7, 23, 59)), false);
  assert.equal(fechaLimiteAnulacionSri('2026-08-15').fecha, '2026-09-07');
});

test('desde el día 8 solo queda la nota de crédito', () => {
  assert.equal(requiereNCAutomaticaPorVentana('2026-08-15', ec(2026, 9, 8, 0, 0)), true);
});

test('si el día 7 cae en fin de semana, el plazo pasa al lunes', () => {
  // 7-nov-2026 es sábado → lunes 9-nov
  assert.equal(fechaLimiteAnulacionSri('2026-10-20').fecha, '2026-11-09');
  assert.equal(requiereNCAutomaticaPorVentana('2026-10-20', ec(2026, 11, 9, 18)), false);
  assert.equal(requiereNCAutomaticaPorVentana('2026-10-20', ec(2026, 11, 10, 0, 1)), true);
});

test('respeta el cruce de año (diciembre -> enero)', () => {
  assert.equal(requiereNCAutomaticaPorVentana('2026-12-20', ec(2027, 1, 7, 10)), false);
  assert.equal(requiereNCAutomaticaPorVentana('2026-12-20', ec(2027, 1, 8, 10)), true);
});

test('una fecha guardada como instante se lee en hora de Ecuador', () => {
  // 31-oct-2026 22:00 en Ecuador = 1-nov 03:00 UTC: sigue siendo emisión de octubre
  assert.equal(fechaLimiteAnulacionSri(new Date(Date.UTC(2026, 10, 1, 3))).fecha, '2026-11-09');
});

test('fecha de emisión inválida fuerza la nota de crédito por seguridad', () => {
  assert.equal(requiereNCAutomaticaPorVentana('no-es-fecha'), true);
});

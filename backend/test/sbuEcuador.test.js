const test = require('node:test');
const assert = require('node:assert/strict');
const { sbuVigente } = require('../utils/sbuEcuador');

test('SBU oficial por año: 2024 $460, 2025 $470, 2026 $482, 2027 $500', () => {
  assert.equal(sbuVigente(2024), 460);
  assert.equal(sbuVigente(2025), 470);
  assert.equal(sbuVigente(2026), 482);
  assert.equal(sbuVigente(2027), 500);
});

test('el valor configurado no cambia un año que ya tiene SBU oficial', () => {
  assert.equal(sbuVigente(2026, 480), 482);
  assert.equal(sbuVigente(2027, 495), 500);
  assert.equal(sbuVigente(2025, 999), 470);
});

test('años posteriores a la tabla usan el valor configurado o el último conocido', () => {
  assert.equal(sbuVigente(2028, 520), 520);
  assert.equal(sbuVigente(2028, null), 500);
  assert.equal(sbuVigente(2028, 0), 500);
});

test('años anteriores a la tabla usan el primero conocido', () => {
  assert.equal(sbuVigente(2020), 450);
});

const { tablaRentaPorAnio, aplicarTablaProgresivaRenta } = require('../utils/tablaRentaPN');

test('tabla de IR por año: 2026 oficial; un año sin tabla usa la última y lo indica', () => {
  assert.deepEqual([tablaRentaPorAnio(2026).anio, tablaRentaPorAnio(2026).oficial], [2026, true]);
  assert.deepEqual([tablaRentaPorAnio(2027).anio, tablaRentaPorAnio(2027).oficial], [2026, false]);
  assert.equal(tablaRentaPorAnio(2020).oficial, false);
  assert.equal(aplicarTablaProgresivaRenta(20000, 2026), aplicarTablaProgresivaRenta(20000));
  assert.equal(aplicarTablaProgresivaRenta(12208, 2026), 0);
});

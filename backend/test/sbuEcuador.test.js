const test = require('node:test');
const assert = require('node:assert/strict');
const { sbuVigente } = require('../utils/sbuEcuador');

test('SBU oficial por año: 2024 $460, 2025 $470, 2026 $482', () => {
  assert.equal(sbuVigente(2024), 460);
  assert.equal(sbuVigente(2025), 470);
  assert.equal(sbuVigente(2026), 482);
});

test('el valor configurado no cambia un año que ya tiene SBU oficial', () => {
  assert.equal(sbuVigente(2026, 480), 482);
  assert.equal(sbuVigente(2025, 999), 470);
});

test('años posteriores a la tabla usan el valor configurado o el último conocido', () => {
  assert.equal(sbuVigente(2027, 495), 495);
  assert.equal(sbuVigente(2027, null), 482);
  assert.equal(sbuVigente(2027, 0), 482);
});

test('años anteriores a la tabla usan el primero conocido', () => {
  assert.equal(sbuVigente(2020), 450);
});

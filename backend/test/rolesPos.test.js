// Quién puede usar el POS (24-dic-2026): además de los roles de venta,
// contador y asistente de contabilidad. El POS también emite notas de venta,
// así que esos roles necesitan ambos permisos para poder cobrar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { tienePermiso } = require('../utils/roles');

const CON_POS = ['admin', 'supervisor', 'contador', 'asistente_contabilidad', 'facturador', 'secretaria', 'operador', 'cajero'];
const SIN_POS = ['mesero', 'cocina', 'vendedor', 'tecnico'];

test('roles que ven y usan el POS (incluidas las notas de venta)', () => {
  for (const rol of CON_POS) {
    assert.equal(tienePermiso(rol, 'pos.usar'), true, rol);
    assert.equal(tienePermiso(rol, 'notasVenta.gestionar'), true, rol);
  }
});

test('roles sin POS', () => {
  for (const rol of SIN_POS) assert.equal(tienePermiso(rol, 'pos.usar'), false, rol);
  assert.equal(tienePermiso('mesero', 'pos.usar', ['pos.usar']), true, 'permiso extra');
});

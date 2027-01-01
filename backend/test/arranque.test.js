const test = require('node:test');
const assert = require('node:assert/strict');
const { decidirArranque, resumirFallos } = require('../utils/arranque');

const ajuste = { base: 'tenant:demo', errores: 2, detalle: ['columna repetida'] };

test('sin fallos arranca sin avisos', () => {
  assert.deepEqual(decidirArranque({}), { arrancar: true, avisar: false });
});

test('una migración fallida detiene el arranque, salvo urgencia declarada', () => {
  const fallos = { migracion: ['base principal'] };
  assert.equal(decidirArranque(fallos).arrancar, false);
  assert.deepEqual(decidirArranque(fallos, { ARRANQUE_TOLERAR_ERRORES: 'on' }), { arrancar: true, avisar: true });
});

test('un ajuste fallido avisa; en modo estricto detiene', () => {
  const fallos = { ajustes: [ajuste] };
  assert.deepEqual(decidirArranque(fallos), { arrancar: true, avisar: true });
  assert.equal(decidirArranque(fallos, { ARRANQUE_ESTRICTO: 'on' }).arrancar, false);
  assert.match(resumirFallos(fallos), /tenant:demo: 2 error\(es\)\. columna repetida/);
});

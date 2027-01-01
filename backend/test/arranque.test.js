const test = require('node:test');
const assert = require('node:assert/strict');
const { decidirArranque, resumirFallos } = require('../utils/arranque');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ajuste = { base: 'tenant:demo', errores: 2, detalle: ['columna repetida'] };

test('sin fallos arranca sin avisos', () => {
  assert.deepEqual(decidirArranque({}), { arrancar: true, avisar: false });
});

test('un fallo real de conexión no levanta el servidor ni aplica ajustes', () => {
  const resultado = spawnSync(process.execPath, ['scripts/arranque.js'], {
    cwd: path.join(__dirname, '..'), timeout: 30000, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/aela_test_arranque?connect_timeout=1', DATABASE_MASTER_URL: '', ARRANQUE_TOLERAR_ERRORES: '', ALERTAS_ERRORES: 'off' },
  });
  assert.equal(resultado.status, 1, resultado.stderr);
  assert.match(resultado.stderr, /DETENIDO/);
  assert.doesNotMatch(resultado.stdout, /Iniciando servidor|Ajustes de esquema/);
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

const test = require('node:test');
const assert = require('node:assert/strict');
const { validarPagosConBanco } = require('../utils/pagosVenta');
const { ROLES_PLAN_BASICO, esRolValido } = require('../utils/roles');

const transferencia = [{ formaPago: 'Transferencia', total: 5 }];

test('Lite básico solo admite efectivo u otros con sistema financiero', () => {
  const lite = { plan: 'lite' };
  assert.doesNotThrow(() => validarPagosConBanco([{ formaPago: 'Efectivo' }, { uid: '20', formaPago: '20' }], lite));
  assert.doesNotThrow(() => validarPagosConBanco([{ formaPago: 'Otros con utilización del sistema financiero' }], lite));
  // Transferencia y cheque viajan con código SRI 20: se distinguen por uid.
  for (const pago of [transferencia[0], { uid: 'TRF', formaPago: '20' }, { uid: 'CHQ', formaPago: '20' }, { formaPago: '19' }, { uid: 'CRE', formaPago: '20' }, { formaPago: '18' }]) {
    assert.throws(() => validarPagosConBanco([pago], lite), /solo permite cobrar/);
  }
  assert.throws(() => validarPagosConBanco(transferencia, { plan: 'medium' }), /cuenta bancaria/);
  assert.throws(() => validarPagosConBanco(transferencia, { plan: 'lite', modulosContratados: ['bancosHabilitado'] }), /cuenta bancaria/);
  assert.throws(() => validarPagosConBanco(transferencia), /cuenta bancaria/);
});

test('los roles del plan Lite existen', () => {
  assert.deepEqual(ROLES_PLAN_BASICO, ['admin', 'secretaria', 'operador', 'cajero']);
  assert.equal(ROLES_PLAN_BASICO.every((rol) => esRolValido(rol)), true);
});

test('Lite permite 3 usuarios y rechaza los módulos que no ofrece', () => {
  const { limitesPlan } = require('../utils/configuracionSistema');
  const { noEnPlanBasico } = require('../middleware/edition');
  assert.equal(limitesPlan('lite').maxUsuarios, 3);
  const probar = (empresa) => {
    let estado = 200;
    const res = { status(s) { estado = s; return this; }, json() { return this; } };
    noEnPlanBasico({ empresa }, res, () => {});
    return estado;
  };
  assert.equal(probar({ plan: 'lite' }), 403);
  assert.equal(probar({ plan: 'medium' }), 200);
  assert.equal(probar({ plan: 'lite', modulosContratados: ['bancosHabilitado'] }), 200);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { planRespaldo, sinSecretos } = require('../utils/respaldoEmpresa');

test('incluye las tablas de la empresa y sus hijas, y nada colgado solo de usuarios', () => {
  const col = (tabla, ...cs) => cs.map((columna) => ({ tabla, columna }));
  const { plan, omitidas } = planRespaldo(
    [...col('empresas', 'id'), ...col('facturas', 'id', 'empresaId'), ...col('lineas', 'facturaId'), ...col('sesiones', 'usuarioId'), ...col('usuarios', 'id', 'empresaId'), ...col('tenants', 'id')],
    [{ tabla: 'lineas', columna: 'facturaId', padre: 'facturas', columnaPadre: 'id' }, { tabla: 'sesiones', columna: 'usuarioId', padre: 'usuarios', columnaPadre: 'id' }],
  );
  assert.deepEqual([...plan.keys()].sort(), ['empresas', 'facturas', 'lineas', 'usuarios']);
  assert.equal(plan.get('lineas'), '"facturaId" IN (SELECT "id" FROM "facturas" WHERE "empresaId" = $1)');
  assert.deepEqual(omitidas, ['sesiones', 'tenants']);
});

test('quita contraseñas y firma, conserva el XML firmado y la clave de acceso', () => {
  const r = sinSecretos([{ password: 'x', claveCertificado: 'x', certificadoP12Data: 'x', firmaUrl: 'x', smtpPass: 'x', xmlFirmado: '<a/>', claveAcceso: '123', datos: { token: 'x' } }])[0];
  assert.deepEqual([r.password, r.claveCertificado, r.certificadoP12Data, r.firmaUrl, r.smtpPass, r.datos.token], Array(6).fill('(no incluido)'));
  assert.deepEqual([r.xmlFirmado, r.claveAcceso], ['<a/>', '123']);
});

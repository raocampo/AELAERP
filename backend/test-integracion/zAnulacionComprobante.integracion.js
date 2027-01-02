const test = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const prisma = require('../config/prisma'), app = require('../app');
const { listarAnuladosSinContrapartida } = require('../scripts/listarAnuladosSinContrapartida');

test('anular un comprobante bancario devuelve el saldo una sola vez', async t => {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/aela_test_/);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000008210', razonSocial: 'ANULACION BANCO CI', plan: 'pro' } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Banco CI', username: 'anula_banco_ci', email: 'anulabanco@example.invalid', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', bancosHabilitado: true } });
  const banco = await prisma.bancos.create({ data: { empresaId: empresa.id, nombre: 'Cuenta ficticia', banco: 'Prueba', tipoCuenta: 'CORRIENTE', numeroCuenta: '0', saldoInicial: 1000 } });
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, tenantSlug: null }, process.env.JWT_SECRET);
  const call = async (method, url, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const saldo = async () => (await call('GET', `/bancos/${banco.id}/saldo`)).data.saldoActual;

  const creado = await call('POST', '/comprobantes-bancarios', { tipo: 'PAGO', fecha: '2027-01-01', cuentaBancariaId: banco.id, cuentas: [{ valor: 200 }], pagos: [{ tipoPago: 'TRANSFERENCIA', valor: 200 }] });
  assert.equal(creado.status, 201);
  assert.equal(await saldo(), 800);

  const [a, b] = await Promise.all([0, 1].map(() => call('POST', `/comprobantes-bancarios/${creado.data.id}/anular`)));
  assert.deepEqual([a.status, b.status].sort(), [200, 400]);
  assert.equal(await saldo(), 1000);

  const movimientos = await prisma.movimientos_bancarios.findMany({ where: { bancoId: banco.id }, orderBy: { id: 'asc' } });
  assert.equal(movimientos.length, 2);
  assert.equal(Number(movimientos[0].haber), 200);
  assert.equal(Number(movimientos[1].debe), 200);
  assert.match(movimientos[1].concepto, /^\[ANULACIÓN\]/);
  assert.equal((await call('DELETE', `/bancos/movimientos/${movimientos[1].id}`)).status, 400);
  assert.equal((await listarAnuladosSinContrapartida(prisma)).filter(f => f.empresaId === empresa.id).length, 0);

  // Uno anulado como antes (sin contrapartida) aparece en la lista.
  await prisma.movimientos_bancarios.delete({ where: { id: movimientos[1].id } });
  const lista = (await listarAnuladosSinContrapartida(prisma)).filter(f => f.empresaId === empresa.id);
  assert.equal(lista.length, 1);
  assert.equal(Number(lista[0].faltaEnSaldo), 200);
});

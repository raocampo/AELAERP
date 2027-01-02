const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('nota de venta: el anticipo baja su saldo, no entra a caja y vuelve al anular', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000004610', razonSocial: 'NOTA CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', contabilidadHabilitada: true, facturacionHabilitada: true, cajaDiariaHabilitada: true } });
  await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc: empresa.ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Loja', establecimiento: '098', puntoEmision: '001', activo: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Nota CI', username: 'nota_ci', email: 'nota@ci.local', password: 'sin-uso', rol: 'admin' } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (ruta, method, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo), signal: AbortSignal.timeout(20000) });
    return { status: r.status, ...(await r.json()) };
  };

  const cliente = await prisma.clientes.create({ data: { empresaId: empresa.id, tipoIdentificacion: '05', identificacion: '1100000023', razonSocial: 'CLIENTE NOTA CI' } });
  const anticipo = await prisma.anticipos_cliente.create({ data: { empresaId: empresa.id, clienteId: cliente.id, nombreCliente: cliente.razonSocial, numero: 'ANT-CLI-NOTA', monto: 30, saldoPendiente: 30 } });
  const saldo = async () => Number((await prisma.anticipos_cliente.findUnique({ where: { id: anticipo.id } })).saldoPendiente);
  const nota = (monto, extra = {}) => ({
    tipoIdentificacion: '05', identificacion: cliente.identificacion, razonSocial: cliente.razonSocial,
    detalles: [{ descripcion: 'Servicio', cantidad: 1, precioUnitario: 50 }], formaPago: 'Mixto',
    pagos: [{ formaPago: 'Anticipo', total: monto, anticipoId: anticipo.id }, { formaPago: 'Efectivo', total: 50 - monto }], ...extra,
  });

  assert.equal((await pedir('/notas-venta', 'POST', nota(40))).status, 409);
  assert.equal((await pedir('/notas-venta', 'POST', nota(20, { identificacion: '1100000031' }))).status, 409);
  assert.equal((await pedir('/notas-venta', 'POST', nota(20, { pagos: undefined, formaPago: 'Anticipo' }))).status, 400);
  assert.equal(await saldo(), 30);

  const creada = await pedir('/notas-venta', 'POST', nota(20));
  assert.equal(creada.status, 201, creada.mensaje);
  assert.equal(await saldo(), 10);
  const movimientos = await prisma.caja_movimientos.findMany({ where: { empresaId: empresa.id } });
  assert.deepEqual(movimientos.map((m) => Number(m.monto)), [30]);
  const asiento = await prisma.asientos_contables.findFirst({ where: { empresaId: empresa.id, tipo: 'NOTA_VENTA' }, include: { detalles: { include: { cuenta: true } } } });
  assert.equal(Number(asiento.detalles.find((d) => d.cuenta.codigo === '2.1.05.001').debe), 20);

  const editada = await pedir(`/notas-venta/${creada.data.id}`, 'PUT', nota(25));
  assert.equal(editada.status, 200, editada.mensaje);
  assert.equal(await saldo(), 5);

  // Dos anulaciones a la vez: solo una devuelve saldo, caja e inventario.
  const dos = await Promise.all([0, 1].map(() => pedir(`/notas-venta/${creada.data.id}/anular`, 'PUT', {})));
  assert.deepEqual(dos.map((r) => r.status).sort(), [200, 400]);
  assert.equal(await saldo(), 30);
  assert.equal((await pedir(`/notas-venta/${creada.data.id}/anular`, 'PUT', {})).status, 400);
  assert.equal(await saldo(), 30);
});

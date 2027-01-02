const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('asiento de la nota de venta: cada cobro a su cuenta y una edición fallida lo conserva', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000004628', razonSocial: 'ASIENTO NOTA CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', contabilidadHabilitada: true, facturacionHabilitada: true, cajaDiariaHabilitada: true, inventarioHabilitado: true } });
  await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc: empresa.ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Loja', establecimiento: '095', puntoEmision: '001', activo: true } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Asiento CI', username: 'asiento_ci', email: 'asiento@ci.local', password: 'sin-uso', rol: 'admin' } });
  const banco = await prisma.bancos.create({ data: { empresaId: empresa.id, nombre: 'Cuenta CI', banco: 'Banco CI', numeroCuenta: '1', tipoCuenta: 'AHORROS' } });
  await prisma.productos_servicios.create({ data: { empresaId: empresa.id, codigoPrincipal: 'AS-1', nombre: 'Con stock', precioUnitario: 10, inventariable: true, stockActual: 5 } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (ruta, method, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo || {}), signal: AbortSignal.timeout(20000) });
    return { status: r.status, ...(await r.json()) };
  };
  const nota = (cantidad, pagos) => ({
    tipoIdentificacion: '07', identificacion: '9999999999999', razonSocial: 'CONSUMIDOR FINAL',
    detalles: [{ codigoPrincipal: 'AS-1', descripcion: 'Con stock', cantidad, precioUnitario: 10 }],
    formaPago: pagos.length > 1 ? 'Mixto' : pagos[0].formaPago, pagos,
    ...(pagos.length === 1 ? { bancoId: pagos[0].bancoId } : {}),
  });
  const debitos = async () => {
    const asiento = await prisma.asientos_contables.findFirst({ where: { empresaId: empresa.id, tipo: 'NOTA_VENTA' }, include: { detalles: { include: { cuenta: true } } } });
    return asiento && asiento.detalles.filter((d) => Number(d.debe) > 0).map((d) => [d.cuenta.codigo, Number(d.debe)]);
  };

  const creada = await pedir('/notas-venta', 'POST', nota(3, [{ formaPago: 'Efectivo', total: 10 }, { formaPago: 'Transferencia', total: 20, bancoId: banco.id }]));
  assert.equal(creada.status, 201, creada.mensaje);
  const esperado = await debitos();
  assert.deepEqual(esperado.map(([c, v]) => [c.slice(0, 6), v]), [['1.1.01', 10], ['1.1.02', 20]]);

  // Sin stock suficiente la edición se rechaza y el asiento sigue igual.
  const fallida = await pedir(`/notas-venta/${creada.data.id}`, 'PUT', nota(50, [{ formaPago: 'Efectivo', total: 500 }]));
  assert.equal(fallida.status, 400, fallida.mensaje);
  assert.deepEqual(await debitos(), esperado);

  const editada = await pedir(`/notas-venta/${creada.data.id}`, 'PUT', nota(1, [{ formaPago: 'Transferencia', total: 10, bancoId: banco.id }]));
  assert.equal(editada.status, 200, editada.mensaje);
  assert.deepEqual((await debitos()).map(([c, v]) => [c.slice(0, 6), v]), [['1.1.02', 10]]);
});

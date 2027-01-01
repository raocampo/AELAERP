const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('historial de compras del proveedor consulta el modelo real y conserva el alcance por empresa', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresas = await Promise.all([1, 2].map(n => prisma.empresas.create({ data: { ruc: `179000000096${n}`, razonSocial: `PROVEEDORES CI ${n}`, plan: 'pro' } })));
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresas[0].id, nombre: 'Proveedor CI', username: 'proveedor_historial_ci', email: 'proveedor_historial@ci.local', password: 'sin-uso', rol: 'admin' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresas[0].id, tipoSistema: 'pro', comprasHabilitadas: true } });
  const proveedores = await Promise.all([0, 1, 2, 3].map((n) => prisma.proveedores.create({ data: { empresaId: empresas[n === 3 ? 1 : 0].id, tipoIdentificacion: '04', identificacion: `179000000097${n}`, razonSocial: `PROVEEDOR CI ${n}` } })));
  const datosCompra = (proveedor, i, monto, anulada = false) => ({
    empresaId: proveedor.empresaId, proveedorId: proveedor.id,
    tipoIdentificacionProveedor: proveedor.tipoIdentificacion, identificacionProveedor: proveedor.identificacion,
    razonSocialProveedor: proveedor.razonSocial, numeroFactura: `096-001-${String(i + 1).padStart(9, '0')}`,
    fechaEmision: new Date(Date.UTC(2026, 11, i + 1)), importeTotal: monto, subtotal0: monto,
    detalles: [], pagos: [], anulada,
  });
  const compras = [];
  for (let i = 0; i < 25; i++) compras.push(await prisma.facturas_compra.create({ data: datosCompra(proveedores[0], i, 10, i >= 23) }));
  await prisma.facturas_compra.create({ data: datosCompra(proveedores[1], 26, 1000) });
  await prisma.facturas_compra.create({ data: datosCompra(proveedores[3], 27, 2000) });
  const token = jwt.sign({ id: usuario.id, empresaId: empresas[0].id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await prisma.$disconnect(); });
  const pedir = async (id, autorizado = true) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/proveedores/${id}/compras`, { headers: autorizado ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(10000) });
    return { status: r.status, body: await r.json() };
  };

  const r = await pedir(proveedores[0].id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.success, true);
  assert.equal(r.body.data.length, 20);
  assert.deepEqual(r.body.data.map(c => c.id), compras.slice(-20).reverse().map(c => c.id));
  for (const c of r.body.data) {
    const original = compras.find(f => f.id === c.id);
    assert.equal(c.numero, original.numeroFactura, 'conserva el campo que consume el historial web');
    assert.equal(c.numeroFactura, original.numeroFactura);
    assert.equal(c.anulada, original.anulada);
  }
  assert.equal(r.body.totalCompras, 23, 'el resumen incluye todas las compras vigentes, no solo las últimas veinte');
  assert.equal(r.body.montoTotal, 230);
  assert.ok(r.body.data.some(c => c.anulada), 'las anuladas siguen visibles en el historial');
  const vacio = await pedir(proveedores[2].id);
  assert.equal(vacio.status, 200); assert.deepEqual(vacio.body.data, []);
  assert.equal(vacio.body.totalCompras, 0); assert.equal(vacio.body.montoTotal, 0);
  assert.equal((await pedir(proveedores[3].id)).status, 404, 'no revela compras de otra empresa');
  assert.equal((await pedir(2147483647)).status, 404);
  assert.equal((await pedir(proveedores[0].id, false)).status, 401);
});

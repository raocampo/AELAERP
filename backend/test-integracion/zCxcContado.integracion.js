// Ventas pagadas al emitirse frente a Cuentas por Cobrar, contra PostgreSQL real.
// Mismas condiciones que flujos.integracion.js: BD desechable.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const { fechaHoyEC } = require('../utils/fechas');
const { crearAsientoFacturaAutorizada } = require('../utils/contabilidad');

const PORT = Number(process.env.INTEGRACION_PORT_CXC || 5697);
const API = `http://127.0.0.1:${PORT}/api`;
let servidor;
let log = '';
let T;
const ctx = {};

async function call(metodo, url, body) {
  const r = await fetch(API + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${T}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { s: r.status, j: await r.json().catch(() => null) };
}

test.before(async () => {
  const nombre = new URL(process.env.DATABASE_URL || '').pathname;
  assert.match(nombre, /(^|_)(ci|test|integracion)(_|$)/i, 'Solo usar una BD de pruebas');
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000025', razonSocial: 'CXC PRUEBA CI', plan: 'pro' } });
  await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc: empresa.ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Loja', ambiente: 1, establecimiento: '001', puntoEmision: '001' } });
  const admin = await prisma.usuarios.create({ data: { nombre: 'Admin CxC', username: 'admin_cxc', email: 'cxc@ci.local', password: 'x', rol: 'admin', empresaId: empresa.id } });
  const flags = { bancosHabilitado: true, contabilidadHabilitada: true, facturacionHabilitada: true };
  await prisma.configuracion_sistema.upsert({ where: { empresaId: empresa.id }, create: { empresaId: empresa.id, tipoSistema: 'pro', ...flags }, update: flags });
  ctx.empresaId = empresa.id;
  ctx.cliente = await prisma.clientes.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: '1103568240001', razonSocial: 'CLIENTE CXC' } });
  ctx.banco = await prisma.bancos.create({ data: { empresaId: empresa.id, nombre: 'Cuenta CxC', banco: 'Banco CI', numeroCuenta: '999' } });
  T = jwt.sign({ id: admin.id, email: admin.email, rol: admin.rol, empresaId: empresa.id, tenantSlug: null }, process.env.JWT_SECRET, { expiresIn: '1h' });

  servidor = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATABASE_MASTER_URL: '', AELA_EDITION: 'pro' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servidor.stdout.on('data', (d) => { log += d; });
  servidor.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${API}/health`); if (r.ok) break; } catch { /* aún no */ }
    await new Promise((r) => setTimeout(r, 500));
  }
});

test.after(async () => {
  servidor?.kill();
  await prisma.$disconnect();
});

test.afterEach((t) => {
  if (t.passed === false) console.log(log.split('\n').filter((l) => /rror/.test(l)).slice(-20).join('\n'));
});

// Emite por HTTP (salvo los casos que no nacen así) y deja la factura autorizada.
async function emitir(pagos) {
  const r = await call('POST', '/facturas', {
    clienteId: ctx.cliente.id,
    tipoIdentificacionComprador: '04', identificacionComprador: ctx.cliente.identificacion, razonSocialComprador: ctx.cliente.razonSocial,
    fechaEmision: fechaHoyEC(),
    detalles: [{ codigoPrincipal: 'A', descripcion: 'Producto', cantidad: 1, precioUnitario: 100, ivaPorcentaje: 15 }],
    pagos,
  });
  assert.ok(r.s < 300, JSON.stringify(r.j));
  const factura = await prisma.facturas.findFirst({ where: { empresaId: ctx.empresaId }, orderBy: { id: 'desc' } });
  return prisma.facturas.update({ where: { id: factura.id }, data: { estadoSri: 'AUTORIZADO' } });
}

async function debeDelAsiento(facturaId) {
  await prisma.asientos_contables.deleteMany({ where: { facturaId, tipo: 'FACTURA' } }).catch(() => {});
  const { asiento } = await crearAsientoFacturaAutorizada({ facturaId, usuarioId: null });
  const lineas = await prisma.asientos_contables_detalle.findMany({ where: { asientoId: asiento.id, debe: { gt: 0 } }, include: { cuenta: true } });
  return Object.fromEntries(lineas.map((l) => [l.cuenta.codigo, Number(l.debe)]));
}

const idsDe = (r) => r.j.data.map((f) => f.id).sort((a, b) => a - b);

test('solo queda por cobrar lo que no se pagó al emitir', async () => {
  const efectivo = await emitir([{ uid: '01', formaPago: '01', total: 115, plazo: 0 }]);
  const transferencia = await emitir([{ uid: 'TRF', formaPago: '20', total: 115, plazo: 0, bancoId: ctx.banco.id }]);
  const credito = await emitir([{ uid: 'CRE', formaPago: '20', total: 115, plazo: 30, unidadTiempo: 'dias' }]);
  // Forma antigua de vender a crédito: «otros» con plazo.
  const conPlazo = await emitir([{ formaPago: '20', total: 115, plazo: 15, unidadTiempo: 'dias' }]);
  // API externa (AVALAB): sin forma de pago, los cobros llegan aparte.
  const externa = await emitir([{ uid: '01', formaPago: '01', total: 115 }]);
  await prisma.facturas.update({ where: { id: externa.id }, data: { pagos: [], origenRegistro: 'WEBSERVICE' } });
  Object.assign(ctx, { efectivo, transferencia, credito, conPlazo, externa });

  const pendientes = [credito.id, conPlazo.id, externa.id];
  let r = await call('GET', '/cxc/vigentes');
  assert.deepEqual(idsDe(r), pendientes);

  r = await call('GET', '/cxc/reporte/antiguedad');
  assert.equal(r.j.data.totalGeneral, 345);
  r = await call('GET', '/cxc/reporte/estado-cuenta');
  assert.equal(r.j.data[0].saldoTotal, 345);
  r = await call('GET', `/cxc/reporte/estado-cuenta?clienteId=${ctx.cliente.id}`);
  assert.deepEqual(idsDe({ j: { data: r.j.data.facturas } }), pendientes);
});

test('una venta pagada al emitir no admite cobro; una a crédito sí', async () => {
  let r = await call('POST', '/cxc/cobros', { facturaId: ctx.efectivo.id, monto: 115, metodoPago: 'efectivo' });
  assert.equal(r.s, 409, JSON.stringify(r.j));
  r = await call('POST', '/cxc/cobros', { facturaId: ctx.credito.id, monto: 15, metodoPago: 'efectivo' });
  assert.equal(r.s, 201, JSON.stringify(r.j));
});

test('una factura de contado con abonos ya registrados sigue en Cuentas por Cobrar', async () => {
  await prisma.cobros_cliente.create({ data: { empresaId: ctx.empresaId, facturaId: ctx.efectivo.id, clienteId: ctx.cliente.id, numero: 'REC-ANTIGUO', monto: 40, metodoPago: 'efectivo' } });
  const r = await call('GET', '/cxc/vigentes');
  const fila = r.j.data.find((f) => f.id === ctx.efectivo.id);
  assert.equal(fila?.saldoPendiente, 75);
  await prisma.cobros_cliente.deleteMany({ where: { numero: 'REC-ANTIGUO' } });
});

test('el asiento de una venta pagada va a Caja o Bancos, el de crédito a CxC', async () => {
  assert.deepEqual(await debeDelAsiento(ctx.efectivo.id), { '1.1.01.001': 115 });
  assert.deepEqual(await debeDelAsiento(ctx.transferencia.id), { '1.1.02.001': 115 });
  assert.deepEqual(await debeDelAsiento(ctx.credito.id), { '1.1.03.001': 115 });
  assert.deepEqual(await debeDelAsiento(ctx.externa.id), { '1.1.03.001': 115 });
});

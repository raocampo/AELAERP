// Venta a crédito y control de cheques contra PostgreSQL real, por HTTP.
// Mismas condiciones que flujos.integracion.js: BD desechable.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const { fechaHoyEC } = require('../utils/fechas');

const PORT = Number(process.env.INTEGRACION_PORT_CHEQUES || 5691);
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
  const tipo = r.headers.get('content-type') || '';
  return { s: r.status, j: tipo.includes('json') ? await r.json() : null, tipo };
}

test.before(async () => {
  const nombre = new URL(process.env.DATABASE_URL || '').pathname;
  assert.match(nombre, /(^|_)(ci|test|integracion)(_|$)/i, 'Solo usar una BD de pruebas');
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000009', razonSocial: 'CHEQUES PRUEBA CI', plan: 'pro' } });
  await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc: empresa.ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Loja', ambiente: 1, establecimiento: '001', puntoEmision: '001' } });
  const admin = await prisma.usuarios.create({ data: { nombre: 'Admin cheques', username: 'admin_chq', email: 'chq@ci.local', password: 'x', rol: 'admin', empresaId: empresa.id } });
  const flags = { bancosHabilitado: true, contabilidadHabilitada: true, comprasHabilitadas: true, facturacionHabilitada: true };
  await prisma.configuracion_sistema.upsert({ where: { empresaId: empresa.id }, create: { empresaId: empresa.id, tipoSistema: 'pro', ...flags }, update: flags });
  ctx.empresaId = empresa.id;
  ctx.proveedor = await prisma.proveedores.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: '1791111111001', razonSocial: 'PROVEEDOR CI' } });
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

const venta = (extra) => ({
  tipoIdentificacionComprador: '04', identificacionComprador: '1103568240001', razonSocialComprador: 'CLIENTE A CRÉDITO',
  fechaEmision: fechaHoyEC(),
  detalles: [{ codigoPrincipal: 'A', descripcion: 'Producto', cantidad: 1, precioUnitario: 100, ivaPorcentaje: 15 }],
  pagos: [{ uid: 'CRE', formaPago: '20', total: 115, plazo: 30, unidadTiempo: 'dias' }],
  condicionesCredito: 'Pago total al vencimiento.',
  ...extra,
});

test('venta a crédito: se guarda con vencimiento y aparece en Cuentas por Cobrar', async () => {
  let r = await call('POST', '/facturas', venta({ tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999' }));
  assert.equal(r.s, 400, JSON.stringify(r.j));
  r = await call('POST', '/facturas', venta());
  assert.ok(r.s < 300, JSON.stringify(r.j));
  const factura = await prisma.facturas.findFirst({ where: { empresaId: ctx.empresaId } });
  assert.equal(factura.infoAdicional.length, 3);
  assert.match(factura.xmlGenerado, /Condiciones de crédito/);
  await prisma.facturas.update({ where: { id: factura.id }, data: { estadoSri: 'AUTORIZADO' } });
  r = await call('GET', '/cxc/vigentes');
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(r.j.data[0].credito.plazo, 30);
  assert.equal(r.j.data[0].saldoPendiente, 115);
});

const saldo = async () => (await call('GET', `/bancos/${ctx.bancoId}/saldo`)).j.data.saldoActual;
const chequeNum = (numero) => prisma.cheques.findFirst({ where: { bancoId: ctx.bancoId, numero } });

test('cheque emitido en Bancos: anularlo devuelve el saldo y no se anula dos veces', async () => {
  let r = await call('POST', '/bancos', { nombre: 'Cuenta CI', banco: 'Banco CI', tipoCuenta: 'CORRIENTE', numeroCuenta: '123', saldoInicial: 1000 });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  ctx.bancoId = r.j.data.id;
  r = await call('POST', `/bancos/${ctx.bancoId}/cheques`, { numero: '000101', beneficiario: 'ALGUIEN', monto: 100, fechaVencimiento: '2030-01-01' });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const id = r.j.data.id;
  assert.equal(await saldo(), 900);
  r = await call('GET', `/bancos/cheques/control?bancoId=${ctx.bancoId}&estado=POSFECHADO`);
  assert.equal(r.j.data.length, 1, JSON.stringify(r.j));
  r = await call('PATCH', `/bancos/cheques/${id}/estado`, { estado: 'ANULADO' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(await saldo(), 1000);
  r = await call('PATCH', `/bancos/cheques/${id}/estado`, { estado: 'ANULADO' });
  assert.equal(r.s, 409);
  r = await call('POST', `/bancos/${ctx.bancoId}/cheques/anulado`, { numero: '000103' });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  r = await call('GET', `/bancos/cheques/control?bancoId=${ctx.bancoId}`);
  assert.deepEqual(r.j.faltantes, ['000102']);
  r = await call('GET', '/bancos/cheques/control/excel');
  assert.match(r.tipo, /spreadsheetml/);
});

test('pago a proveedor con cheque: queda en el control y sigue la suerte del pago', async () => {
  const compra = await prisma.facturas_compra.create({ data: {
    empresaId: ctx.empresaId, proveedorId: ctx.proveedor.id, tipoIdentificacionProveedor: '04', identificacionProveedor: ctx.proveedor.identificacion,
    razonSocialProveedor: ctx.proveedor.razonSocial, numeroFactura: '001-001-000000001', fechaEmision: new Date(), importeTotal: 80, detalles: [], pagos: [],
  } });
  const pagar = (monto) => call('POST', '/cxp/pagos', { compraId: compra.id, monto, metodoPago: 'cheque', bancoId: ctx.bancoId, referencia: '000104', fecha: fechaHoyEC() });
  let r = await pagar(30);
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const primero = r.j.data;
  r = await pagar(50);
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const segundo = r.j.data;
  let cheque = await chequeNum('000104');
  assert.equal(Number(cheque.monto), 80);
  assert.equal(await saldo(), 920);
  r = await call('PATCH', `/bancos/cheques/${cheque.id}/estado`, { estado: 'ANULADO' });
  assert.equal(r.s, 409);
  for (const pago of [primero, segundo]) {
    r = await call('PATCH', `/cxp/pagos/${pago.id}/anular`, { motivo: 'prueba' });
    assert.equal(r.s, 200, JSON.stringify(r.j));
  }
  cheque = await chequeNum('000104');
  assert.equal(cheque.estado, 'ANULADO');
  assert.equal(await saldo(), 1000);
});

test('comprobante de egreso con cheque: registra, corrige el número y anula', async () => {
  const cuerpo = (numero) => ({
    tipo: 'PAGO', fecha: fechaHoyEC(), notas: 'Arriendo', cuentaBancariaId: ctx.bancoId,
    cuentas: [{ valor: 40 }], pagos: [{ tipoPago: 'CHEQUE', valor: 40, referencia: numero }], motivoEdicion: 'número mal digitado',
  });
  let r = await call('POST', '/comprobantes-bancarios', cuerpo('000150'));
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const { id } = r.j.data;
  assert.equal((await chequeNum('000150')).estado, 'PENDIENTE');
  r = await call('PUT', `/comprobantes-bancarios/${id}`, cuerpo('000105'));
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(await chequeNum('000150'), null);
  const cheque = await chequeNum('000105');
  r = await call('PATCH', `/bancos/cheques/${cheque.id}/estado`, { estado: 'ANULADO' });
  assert.equal(r.s, 409);
  r = await call('POST', `/comprobantes-bancarios/${id}/anular`);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal((await chequeNum('000105')).estado, 'ANULADO');
});

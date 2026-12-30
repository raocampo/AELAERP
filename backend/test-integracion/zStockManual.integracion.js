// Producto escrito a mano en una venta: se crea y bodega lo ingresa después.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const { fechaHoyEC } = require('../utils/fechas');

const PORT = Number(process.env.INTEGRACION_PORT_STOCK || 5689);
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
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000017', razonSocial: 'STOCK PRUEBA CI', plan: 'pro' } });
  await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc: empresa.ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Loja', ambiente: 1, establecimiento: '001', puntoEmision: '001' } });
  const admin = await prisma.usuarios.create({ data: { nombre: 'Admin cheques', username: 'admin_stk', email: 'stk@ci.local', password: 'x', rol: 'admin', empresaId: empresa.id } });
  const flags = { bancosHabilitado: true, contabilidadHabilitada: true, comprasHabilitadas: true, facturacionHabilitada: true, inventarioHabilitado: true, permitirStockNegativo: false };
  await prisma.configuracion_sistema.upsert({ where: { empresaId: empresa.id }, create: { empresaId: empresa.id, tipoSistema: 'pro', ...flags }, update: flags });
  ctx.empresaId = empresa.id;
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

const nota = (cantidad, extra) => call('POST', '/notas-venta', {
  tipoIdentificacion: '07', identificacion: '9999999999999', razonSocial: 'CONSUMIDOR FINAL', formaPago: 'Efectivo',
  detalles: [{ codigoPrincipal: 'MANUAL-1', descripcion: 'Producto sin ingresar', cantidad, precioUnitario: 2, ...extra }],
});
const producto = () => prisma.productos_servicios.findFirst({ where: { empresaId: ctx.empresaId, codigoPrincipal: 'MANUAL-1' } });
const mover = (p, tipo, cantidad) => call('POST', '/inventario/movimientos', { productoId: p.id, tipo, cantidad });

test('la línea manual crea el producto y lo vendido queda pendiente de ingreso', async () => {
  let r = await nota(3, { crearEnCatalogo: true });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  assert.equal(Number((await producto()).stockActual), -3);
  // Se puede volver a vender mientras bodega no lo ingrese.
  r = await nota(1);
  assert.equal(r.s, 201, JSON.stringify(r.j));
  assert.equal(Number((await producto()).stockActual), -4);
});

test('bodega ingresa y el saldo descuenta lo vendido; después ya no se vende sin stock', async () => {
  const p = await producto();
  let r = await mover(p, 'ENTRADA', 1);
  assert.equal(r.s, 201, JSON.stringify(r.j));
  assert.equal(Number((await producto()).stockActual), -3);
  r = await mover(p, 'ENTRADA', 10);
  assert.equal(r.s, 201, JSON.stringify(r.j));
  assert.equal(Number((await producto()).stockActual), 7);
  r = await nota(8);
  assert.equal(r.s, 400, JSON.stringify(r.j));
  assert.match(r.j.mensaje, /Stock insuficiente/);
  r = await mover(p, 'SALIDA', 20);
  assert.equal(r.s, 400, JSON.stringify(r.j));
});

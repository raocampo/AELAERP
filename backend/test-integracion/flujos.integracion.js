// ====================================
// Pruebas de integración contra PostgreSQL REAL (2026-12-20).
// Las pruebas de test/ simulan Prisma; dos errores de producción (campo
// `createdAt` inexistente en equipos_eventos) pasaron 417 pruebas así. Aquí
// se levanta el servidor de verdad sobre una base vacía con todas las
// migraciones y se recorren los flujos por HTTP.
//
// Uso (CI o local, con una BD de pruebas DESECHABLE):
//   DATABASE_URL=postgresql://…/aela_ci  npx prisma migrate deploy
//   DATABASE_URL=…  node scripts/applySchemaFixes.js
//   DATABASE_URL=…  JWT_SECRET=x  node --test test-integracion/
// Se niega a correr si la BD no está vacía de empresas (no toca datos reales).
// ====================================
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');

const PORT = Number(process.env.INTEGRACION_PORT || 5690);
const API = `http://127.0.0.1:${PORT}/api`;
let servidor;
let log = '';
let T; // token admin
let TB; // token bodega/técnico
let ctx = {};

async function call(token, metodo, url, body, extra = {}) {
  const r = await fetch(API + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try { j = await r.json(); } catch { /* sin cuerpo */ }
  return { s: r.status, j };
}

test.before(async () => {
  if (!process.env.JWT_SECRET) throw new Error('Falta JWT_SECRET');
  const existentes = await prisma.empresas.count();
  if (existentes > 0 && process.env.INTEGRACION_FORZAR !== '1') {
    throw new Error(`La BD ya tiene ${existentes} empresa(s): use una BD de pruebas vacía`);
  }
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000001', razonSocial: 'EMPRESA DE PRUEBAS CI', nombreComercial: 'Taller CI' } });
  await prisma.configuracion_sri.create({
    data: { empresaId: empresa.id, ruc: '1790000000001', razonSocial: 'EMPRESA DE PRUEBAS CI', dirMatriz: 'Quito', ambiente: 1, establecimiento: '001', puntoEmision: '001' },
  });
  const admin = await prisma.usuarios.create({ data: { nombre: 'Admin CI', username: 'admin_ci', email: 'admin@ci.local', password: 'x', rol: 'admin', empresaId: empresa.id } });
  const bodega = await prisma.usuarios.create({ data: { nombre: 'Bodega CI', username: 'bodega_ci', email: 'bodega@ci.local', password: 'x', rol: 'supervisor', empresaId: empresa.id } });
  const cliente = await prisma.clientes.create({ data: { empresaId: empresa.id, tipoIdentificacion: '04', identificacion: '1791234567001', razonSocial: 'CLIENTE CI S.A.' } });
  const memoria = await prisma.productos_servicios.create({
    data: { empresaId: empresa.id, codigoPrincipal: 'MEM8', nombre: 'Memoria RAM 8GB', precioUnitario: 40, inventariable: true, stockActual: 2, costoUnitario: 25, activo: true, tarifaIva: 15 },
  });
  const firmar = (u) => jwt.sign({ id: u.id, email: u.email, rol: u.rol, empresaId: empresa.id, tenantSlug: null }, process.env.JWT_SECRET, { expiresIn: '1h' });
  T = firmar(admin);
  TB = firmar(bodega);
  ctx = { empresa, admin, bodega, cliente, memoria };

  servidor = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATABASE_MASTER_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servidor.stdout.on('data', (d) => { log += d; });
  servidor.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${API}/health`); if (r.ok) break; } catch { /* aún no */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  // El módulo Equipos se activa por la API real (con su validación).
  const cfg = await prisma.configuracion_sistema.findFirst({ where: { empresaId: empresa.id } });
  if (cfg) await prisma.configuracion_sistema.update({ where: { id: cfg.id }, data: { equiposHabilitado: true } });
  else await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, equiposHabilitado: true } });
});

test.after(async () => {
  servidor?.kill();
  await prisma.$disconnect();
});

test.afterEach((t) => {
  if (t.passed === false) console.log(log.split('\n').filter((l) => /rror/.test(l)).slice(-20).join('\n'));
});

test('orden de servicio con ítems cotizados, avisos a bodega y página pública', async () => {
  const { cliente, memoria, bodega } = ctx;
  const items = [
    { tipo: 'MANO_OBRA', descripcion: 'Cambio de memoria', cantidad: 1, precioUnitario: 20, ivaPorcentaje: 15 },
    { tipo: 'REPUESTO', descripcion: memoria.nombre, codigoPrincipal: 'MEM8', productoId: memoria.id, cantidad: 1, precioUnitario: 40, ivaPorcentaje: 15 },
    { tipo: 'REPUESTO', descripcion: 'Pantalla 6.5', cantidad: 1, precioUnitario: 60, ivaPorcentaje: 15, porCotizar: true },
  ];
  let r = await call(T, 'POST', '/servicio-tecnico/ordenes', {
    clienteId: cliente.id, fallaReportada: 'No enciende', tecnicoId: bodega.id,
    equipo: { marca: 'Samsung', modelo: 'A54', identificadores: { serie: 'CI-0001' } }, items, valorAceptado: true,
    anticipo: { monto: 20, metodoPago: 'efectivo' },
  });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const orden = r.j.data;
  ctx.orden = orden;
  assert.equal(Number(orden.presupuesto), 138);

  r = await call(TB, 'GET', '/notificaciones');
  assert.deepEqual(r.j.data.lista.map((n) => n.tipo).sort(), ['ORDEN_ASIGNADA', 'REPUESTO_ENTREGAR', 'REPUESTO_PEDIR']);

  r = await call(T, 'GET', `/servicio-tecnico/ordenes/${orden.id}`);
  assert.equal(r.s, 200);
  assert.equal(r.j.data.anticipos.saldo, 20);

  r = await call(TB, 'GET', '/servicio-tecnico/repuestos-pendientes');
  assert.equal(r.j.data.length, 2);

  // Página pública (el 500 de producción del 20-dic).
  await call(T, 'POST', `/servicio-tecnico/ordenes/${orden.id}/estado`, { estado: 'EN_DIAGNOSTICO' });
  await call(T, 'POST', `/servicio-tecnico/ordenes/${orden.id}/estado`, { estado: 'ESPERA_APROBACION' });
  const pub = await call(null, 'GET', `/consulta-orden/${orden.codigoConsulta}`);
  assert.equal(pub.s, 200, JSON.stringify(pub.j));
  assert.equal(pub.j.data.orden.presupuestoDetalle.total, 138);
  assert.ok(pub.j.data.pasos.length > 0);
});

test('presupuesto: no se envía vacío; el cliente lo aprueba o rechaza desde el enlace', async () => {
  const { cliente, bodega } = ctx;
  // Orden sin ítems ni valor: no puede pasar a "espera aprobación".
  let r = await call(T, 'POST', '/servicio-tecnico/ordenes', {
    clienteId: cliente.id, fallaReportada: 'Pantalla', tecnicoId: bodega.id,
    equipo: { marca: 'Lenovo', modelo: 'IdeaPad 3', identificadores: { serie: 'CI-0002' } },
  });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const vacia = r.j.data;
  await call(T, 'POST', `/servicio-tecnico/ordenes/${vacia.id}/estado`, { estado: 'EN_DIAGNOSTICO' });
  r = await call(T, 'POST', `/servicio-tecnico/ordenes/${vacia.id}/estado`, { estado: 'ESPERA_APROBACION' });
  assert.equal(r.s, 400);
  assert.match(r.j.mensaje, /Agregue el servicio/);

  // Con ítems sí; el cliente rechaza con comentario.
  r = await call(T, 'PUT', `/servicio-tecnico/ordenes/${vacia.id}`, { items: [{ tipo: 'MANO_OBRA', descripcion: 'Revisión', cantidad: 1, precioUnitario: 15, ivaPorcentaje: 15 }] });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  r = await call(T, 'POST', `/servicio-tecnico/ordenes/${vacia.id}/estado`, { estado: 'ESPERA_APROBACION' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  r = await call(null, 'POST', `/consulta-orden/${vacia.codigoConsulta}/respuesta`, { aprobado: false, comentario: 'Muy caro' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  let o = await prisma.ordenes_servicio.findUnique({ where: { id: vacia.id } });
  assert.equal(o.estado, 'NO_REPARADO');
  assert.equal(o.aprobado, false);

  // La orden del primer test (en espera de aprobación) se aprueba desde el enlace.
  const pub = await call(null, 'GET', `/consulta-orden/${ctx.orden.codigoConsulta}`);
  assert.equal(pub.j.data.orden.presupuestoDetalle.puedeResponder, true);
  r = await call(null, 'POST', `/consulta-orden/${ctx.orden.codigoConsulta}/respuesta`, { aprobado: true });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  o = await prisma.ordenes_servicio.findUnique({ where: { id: ctx.orden.id } });
  assert.equal(o.estado, 'EN_REPARACION');
  assert.match(o.aprobadoPor, /desde el enlace/);
  r = await call(null, 'POST', `/consulta-orden/${ctx.orden.codigoConsulta}/respuesta`, { aprobado: false });
  assert.equal(r.s, 409, 'no se responde dos veces');
  r = await call(TB, 'GET', '/notificaciones');
  assert.ok(r.j.data.lista.some((n) => n.tipo === 'PRESUPUESTO_APROBADO'), 'el técnico recibe el aviso');
  const pub2 = await call(null, 'GET', `/consulta-orden/${ctx.orden.codigoConsulta}`);
  assert.equal(pub2.j.data.orden.presupuestoDetalle.respuesta.aprobado, true);
  assert.equal(pub2.j.data.orden.presupuestoDetalle.puedeResponder, false);
});

test('avisos al cliente: la página da la clave push y guarda el celular; el cambio de estado no se traba', async () => {
  const { cliente, bodega } = ctx;
  let r = await call(T, 'POST', '/servicio-tecnico/ordenes', {
    clienteId: cliente.id, fallaReportada: 'Batería', tecnicoId: bodega.id,
    equipo: { marca: 'Xiaomi', modelo: 'Note 12', identificadores: { serie: 'CI-0003' } },
    items: [{ tipo: 'MANO_OBRA', descripcion: 'Cambio de batería', cantidad: 1, precioUnitario: 25, ivaPorcentaje: 15 }],
  });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const orden = r.j.data;
  const pub = await call(null, 'GET', `/consulta-orden/${orden.codigoConsulta}`);
  assert.equal(pub.s, 200);
  assert.ok(pub.j.data.avisos?.publicKey, 'la página recibe la clave pública');

  const crypto = require('crypto');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  // Endpoint local inalcanzable: el envío falla sin salir a internet.
  const sub = { endpoint: 'https://127.0.0.1:9/push/ci', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  r = await call(null, 'POST', `/consulta-orden/${orden.codigoConsulta}/avisos`, { subscription: sub, url: `/estado-orden/${orden.codigoConsulta}` });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  r = await call(null, 'POST', `/consulta-orden/${orden.codigoConsulta}/avisos`, { subscription: { endpoint: 'http://x' } });
  assert.equal(r.s, 400);
  assert.equal(await prisma.ordenes_avisos_suscripciones.count({ where: { ordenId: orden.id } }), 1);

  // Pasar a LISTO responde enseguida aunque el envío falle (va en segundo plano).
  await call(T, 'POST', `/servicio-tecnico/ordenes/${orden.id}/estado`, { estado: 'EN_REPARACION' });
  const t0 = Date.now();
  r = await call(T, 'POST', `/servicio-tecnico/ordenes/${orden.id}/estado`, { estado: 'LISTO' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.ok(Date.now() - t0 < 3000);
  await new Promise((res) => setTimeout(res, 1500));
  const s = await prisma.ordenes_avisos_suscripciones.findFirst({ where: { ordenId: orden.id } });
  assert.ok(!s || s.fallos >= 1, 'el intento de envío quedó registrado');

  r = await call(null, 'DELETE', `/consulta-orden/${orden.codigoConsulta}/avisos`, { endpoint: sub.endpoint });
  assert.equal(r.s, 200);
});

test('reportes de Equipos corren contra la BD', async () => {
  const r0 = await call(T, 'GET', '/equipos-reportes');
  assert.equal(r0.s, 200);
  for (const { clave } of r0.j.data) {
    const r = await call(T, 'GET', `/equipos-reportes/${clave}?desde=2026-01-01&hasta=2030-12-31`);
    assert.equal(r.s, 200, `${clave}: ${JSON.stringify(r.j).slice(0, 200)}`);
  }
});

test('factura que aplica el anticipo de la orden; anular devuelve el saldo', async () => {
  const { cliente } = ctx;
  let r = await call(T, 'GET', `/trade-in/pendientes?identificacion=${cliente.identificacion}`);
  const ant = r.j.data.find((x) => x.tipo === 'ANTICIPO');
  assert.ok(ant, 'el anticipo aparece como saldo a favor');
  r = await call(T, 'POST', '/facturas', {
    tipoIdentificacionComprador: '04', identificacionComprador: cliente.identificacion, razonSocialComprador: cliente.razonSocial, clienteId: cliente.id,
    detalles: [{ codigoPrincipal: 'SERV', descripcion: 'Servicio técnico', cantidad: 1, precioUnitario: 10, descuento: 0, ivaPorcentaje: 15 }],
    pagos: [{ formaPago: '15', uid: 'TI', anticipoId: ant.anticipoId, total: 11.5, plazo: 0, unidadTiempo: 'dias' }],
  });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const facturaId = r.j.data.id;
  let a = await prisma.anticipos_cliente.findUnique({ where: { id: ant.anticipoId } });
  assert.equal(Number(a.saldoPendiente), 8.5);
  r = await call(T, 'POST', `/facturas/${facturaId}/anular`, { motivo: 'Prueba CI' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  a = await prisma.anticipos_cliente.findUnique({ where: { id: ant.anticipoId } });
  assert.equal(Number(a.saldoPendiente), 20);
});

test('anticipo por transferencia: cuenta del banco, Libro de Bancos y reverso al devolverlo', async () => {
  const { empresa, cliente } = ctx;
  const cuenta = await prisma.plan_cuentas.create({
    data: { empresaId: empresa.id, codigo: '1.1.02.005', nombre: 'Banco Pichincha CI', tipo: 'ACTIVO', naturaleza: 'DEBITO', nivel: 4 },
  }).catch(async () => prisma.plan_cuentas.findFirst({ where: { empresaId: empresa.id, codigo: '1.1.02.005' } }));
  const banco = await prisma.bancos.create({ data: { empresaId: empresa.id, nombre: 'Pichincha CI', banco: 'Pichincha', numeroCuenta: '2200000001', cuentaContableId: cuenta.id } });
  let r = await call(T, 'POST', '/anticipos/clientes', { clienteId: cliente.id, nombreCliente: cliente.razonSocial, monto: 40, metodoPago: 'transferencia', referencia: 'TRF-1', bancoId: banco.id });
  assert.equal(r.s, 201, JSON.stringify(r.j));
  const a = await prisma.anticipos_cliente.findUnique({ where: { id: r.j.data.id } });
  assert.equal(a.bancoId, banco.id);
  assert.ok(a.movimientoBancarioId, 'deja movimiento en el Libro de Bancos');
  const mov = await prisma.movimientos_bancarios.findUnique({ where: { id: a.movimientoBancarioId } });
  assert.equal(Number(mov.debe), 40);
  const asiento = await prisma.asientos_contables.findUnique({ where: { id: a.asientoId }, include: { detalles: true } });
  assert.ok(asiento.detalles.some((d) => d.cuentaId === cuenta.id && Number(d.debe) === 40), 'debita la cuenta contable del banco');

  r = await call(T, 'PATCH', `/anticipos/clientes/${a.id}/anular`, { motivo: 'Devolución CI' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const reverso = await prisma.movimientos_bancarios.findFirst({ where: { bancoId: banco.id, referencia: `ANT-ANUL-${a.id}` } });
  assert.ok(reverso && Number(reverso.haber) === 40, 'la devolución sale del banco');
});

test('sucursales fase 2: una caja diaria por caja física (cabecera X-Caja-Id), tablero y cierre de otra caja', async () => {
  const cfg = await prisma.configuracion_sistema.findFirst({ where: { empresaId: ctx.empresa.id } });
  await prisma.configuracion_sistema.update({ where: { id: cfg.id }, data: { cajaDiariaHabilitada: true, sucursalesHabilitado: true } });
  try {
    const puntos = await call(T, 'GET', '/puntos-emision/activos');
    assert.equal(puntos.s, 200, JSON.stringify(puntos.j));
    const activas = await call(T, 'GET', '/cajas/activas');
    const caja1 = activas.j.data[0];
    const nueva = await call(T, 'POST', '/cajas', { puntoEmisionId: caja1.puntoEmisionId, nombre: 'Caja 2' });
    assert.equal(nueva.s, 201, JSON.stringify(nueva.j));
    const caja2 = nueva.j.data;
    const en = (c) => ({ 'X-Caja-Id': String(c.id) });

    assert.equal((await call(T, 'POST', '/caja/apertura', { montoApertura: 10 }, en(caja1))).s, 201);
    assert.equal((await call(T, 'POST', '/caja/apertura', { montoApertura: 20 }, en(caja2))).s, 201);
    // La apertura de la caja 2 no pisa la de la caja 1. Repetida: 409 (la cola
    // sin conexión la da por hecha).
    assert.equal((await call(T, 'POST', '/caja/apertura', { montoApertura: 5 }, en(caja1))).s, 409);
    // Movimiento registrado sin conexión y reenviado dos veces: se guarda una sola vez.
    const mov = { tipo: 'INGRESO', monto: 5, idempotencyKey: 'offline-mov-1' };
    assert.equal((await call(T, 'POST', '/caja/movimientos', mov, en(caja2))).s, 201);
    const repetido = await call(T, 'POST', '/caja/movimientos', mov, en(caja2));
    assert.equal(repetido.s, 200, JSON.stringify(repetido.j));
    assert.equal(repetido.j.data.yaExistia, true);
    assert.equal(await prisma.caja_movimientos.count({ where: { metadata: { path: ['idempotencyKey'], equals: 'offline-mov-1' } } }), 1);

    const r2 = await call(T, 'GET', '/caja/resumen', null, en(caja2));
    assert.equal(r2.j.data.caja.cajaFisicaId, caja2.id);
    assert.equal(r2.j.data.resumen.totalEsperado, null); // conteo a ciegas

    const t = await call(T, 'GET', '/caja/tablero');
    assert.equal(t.s, 200);
    const porId = Object.fromEntries(t.j.data.cajas.map((c) => [c.cajaFisicaId, c]));
    assert.equal(porId[caja1.id].resumen.totalEsperado, null);
    assert.equal(porId[caja2.id].resumen.ingresosManuales, 5);
    assert.equal(porId[caja1.id].estado, 'ABIERTA');
    assert.equal(porId[caja2.id].estado, 'ABIERTA');
    // La caja general de la mañana (ventas antes de activar el módulo) también sale.
    const general = t.j.data.cajas.find((c) => c.cajaFisicaId === null);
    assert.ok(general, 'falta la caja general del día');
    assert.equal(t.j.data.totales.abiertas, 3);

    // Desde el navegador de la caja 2 se cierra la caja 1 (tablero).
    const cierre = await call(T, 'POST', '/caja/cierre', { cajaFisicaId: caja1.id, arqueo: { billete10: 1 } }, en(caja2));
    assert.equal(cierre.s, 200, JSON.stringify(cierre.j));
    const t2 = await call(T, 'GET', '/caja/tablero');
    const est = Object.fromEntries(t2.j.data.cajas.map((c) => [c.cajaFisicaId, c.estado]));
    assert.deepEqual([est[caja1.id], est[caja2.id]], ['CERRADA', 'ABIERTA']);
    // Y la caja general se cierra por su id, aunque el módulo ya esté activo.
    const movs = await prisma.caja_movimientos.findMany({ where: { cajaId: general.id } });
    const filaGeneral = await prisma.cajas_diarias.findUnique({ where: { id: general.id } });
    const { totalEsperado } = require('../utils/caja').calcularResumenDesdeMovimientos(filaGeneral, movs);
    const cg = await call(T, 'POST', '/caja/cierre', { cajaDiariaId: general.id, arqueo: { moneda1centavo: Math.round(totalEsperado * 100) } });
    assert.equal(cg.s, 200, JSON.stringify(cg.j));
    assert.equal(cg.j.data.caja.cajaFisicaId, null);
    assert.equal(cg.j.data.caja.estado, 'CERRADA');
    assert.equal(Number(cg.j.data.caja.diferenciaCierre), 0);

    // Índice único parcial: no puede haber dos cajas diarias de la misma caja física y fecha.
    const fila = await prisma.cajas_diarias.findFirst({ where: { cajaFisicaId: caja2.id } });
    await assert.rejects(
      prisma.cajas_diarias.create({ data: { empresaId: ctx.empresa.id, fechaOperacion: fila.fechaOperacion, cajaFisicaId: caja2.id } }),
      (e) => e.code === 'P2002',
    );
  } finally {
    await prisma.configuracion_sistema.update({ where: { id: cfg.id }, data: { sucursalesHabilitado: false } });
  }
});

test('sucursales fase 3: stock por sucursal, venta en la caja de la sucursal, anulación y transferencia', async () => {
  const cfg = await prisma.configuracion_sistema.findFirst({ where: { empresaId: ctx.empresa.id } });
  await prisma.configuracion_sistema.update({
    where: { id: cfg.id },
    data: { inventarioHabilitado: true, sucursalesHabilitado: true, cajaDiariaHabilitada: true, permitirStockNegativo: false },
  });
  try {
    const { cliente } = ctx;
    const prod = await prisma.productos_servicios.create({
      data: { empresaId: ctx.empresa.id, codigoPrincipal: 'TOR10', nombre: 'Tornillo', precioUnitario: 5, inventariable: true, stockActual: 10, costoUnitario: 2, activo: true, tarifaIva: 15 },
    });
    // Caja de la Matriz y una sucursal nueva con su punto de venta y caja.
    const activas = await call(T, 'GET', '/cajas/activas');
    const cajaMatriz = activas.j.data[0];
    const suc = await call(T, 'POST', '/sucursales', { nombre: 'Sucursal Sur', establecimiento: '002' });
    assert.equal(suc.s, 201, JSON.stringify(suc.j));
    const sur = suc.j.data;
    const pto = await call(T, 'POST', '/puntos-emision', { sucursalId: sur.id, puntoEmision: '001' });
    assert.ok([200, 201].includes(pto.s), JSON.stringify(pto.j));
    const ptoId = pto.j.data?.id ?? pto.j.punto?.id;
    const caja = await call(T, 'POST', '/cajas', { puntoEmisionId: ptoId, nombre: 'Caja Sur' });
    assert.equal(caja.s, 201, JSON.stringify(caja.j));
    const cajaSur = caja.j.data;
    const en = (c) => ({ 'X-Caja-Id': String(c.id) });
    const stock = async () => {
      const r = await call(T, 'GET', '/inventario/stock-sucursales?busqueda=TOR10');
      assert.equal(r.s, 200, JSON.stringify(r.j));
      const it = r.j.data.items[0];
      const matriz = r.j.data.sucursales.find((s) => s.esMatriz);
      return { total: it.stockActual, matriz: it.porSucursal[matriz.id], sur: it.porSucursal[sur.id] ?? 0, matrizId: matriz.id };
    };

    let s = await stock();
    assert.deepEqual([s.total, s.matriz, s.sur], [10, 10, 0], 'el stock que existía queda en la Matriz');

    // Transferencia Matriz → Sur.
    let r = await call(T, 'POST', '/inventario/transferencias', { productoId: prod.id, desdeSucursalId: s.matrizId, haciaSucursalId: sur.id, cantidad: 4 });
    assert.equal(r.s, 201, JSON.stringify(r.j));
    s = await stock();
    assert.deepEqual([s.total, s.matriz, s.sur], [10, 6, 4]);
    r = await call(T, 'POST', '/inventario/transferencias', { productoId: prod.id, desdeSucursalId: sur.id, haciaSucursalId: s.matrizId, cantidad: 5 });
    assert.equal(r.s, 400, 'no se transfiere más de lo que hay en la sucursal');
    assert.match(r.j.mensaje, /Sucursal Sur/);

    // Venta en la caja de la Sucursal Sur: descuenta de Sur.
    const factura = (cantidad) => ({
      tipoIdentificacionComprador: '04', identificacionComprador: cliente.identificacion, razonSocialComprador: cliente.razonSocial, clienteId: cliente.id,
      detalles: [{ codigoPrincipal: 'TOR10', descripcion: 'Tornillo', cantidad, precioUnitario: 5, descuento: 0, ivaPorcentaje: 15 }],
      pagos: [{ formaPago: '01', total: Number((cantidad * 5 * 1.15).toFixed(2)), plazo: 0, unidadTiempo: 'dias' }],
    });
    r = await call(T, 'POST', '/facturas', factura(3), en(cajaSur));
    assert.equal(r.s, 201, JSON.stringify(r.j));
    const facturaId = r.j.data.id;
    s = await stock();
    assert.deepEqual([s.total, s.matriz, s.sur], [7, 6, 1]);
    const mov = await prisma.movimientos_inventario.findFirst({ where: { productoId: prod.id, tipo: 'VENTA_FACTURA' } });
    assert.equal(mov.sucursalId, sur.id);

    // En Sur queda 1: vender 2 ahí no se puede, aunque la empresa tenga 7.
    r = await call(T, 'POST', '/facturas', factura(2), en(cajaSur));
    assert.ok(r.s >= 400, 'sin stock en la sucursal');
    s = await stock();
    assert.deepEqual([s.total, s.matriz, s.sur], [7, 6, 1], 'el intento fallido no movió nada');

    // Se anula desde la caja de la Matriz: el stock vuelve a Sur (donde se vendió).
    r = await call(T, 'POST', `/facturas/${facturaId}/anular`, { motivo: 'Prueba CI sucursales' }, en(cajaMatriz));
    assert.equal(r.s, 200, JSON.stringify(r.j));
    s = await stock();
    assert.deepEqual([s.total, s.matriz, s.sur], [10, 6, 4]);

    // Ajuste manual en una sucursal elegida.
    r = await call(T, 'POST', '/inventario/movimientos', { productoId: prod.id, tipo: 'AJUSTE_NEGATIVO', cantidad: 1, sucursalId: sur.id });
    assert.equal(r.s, 201, JSON.stringify(r.j));
    s = await stock();
    assert.deepEqual([s.total, s.matriz, s.sur], [9, 6, 3]);

    const movs = await call(T, 'GET', `/inventario/movimientos?productoId=${prod.id}&sucursalId=${sur.id}`);
    assert.equal(movs.s, 200);
    assert.ok(movs.j.data.every((m) => m.sucursal?.id === sur.id));
    assert.equal(movs.j.data.length, 4); // entrada por transferencia, venta, anulación, ajuste

    // Fase 4: reporte por sucursal (corre contra la BD real) con el valor del inventario.
    const rep = await call(T, 'GET', '/estadisticas/ventas-por-sucursal?desde=2000-01-01&hasta=2100-12-31');
    assert.equal(rep.s, 200, JSON.stringify(rep.j));
    assert.ok(Array.isArray(rep.j.data.sucursales));
    const invSur = rep.j.data.inventario.find((x) => x.sucursalId === sur.id);
    assert.deepEqual([invSur.unidades, invSur.valor], [3, 6]); // 3 tornillos a $2
    assert.equal((await call(T, 'GET', '/estadisticas/ventas-por-sucursal?desde=2026-02-01&hasta=2026-01-01')).s, 400);
  } finally {
    await prisma.configuracion_sistema.update({ where: { id: cfg.id }, data: { sucursalesHabilitado: false } });
  }
});

test('todos los asientos generados cuadran', async () => {
  const asientos = await prisma.asientos_contables.findMany({ where: { empresaId: ctx.empresa.id }, include: { detalles: true } });
  assert.ok(asientos.length > 0);
  for (const as of asientos) {
    const d = as.detalles.reduce((s, x) => s + Number(x.debe), 0);
    const h = as.detalles.reduce((s, x) => s + Number(x.haber), 0);
    assert.ok(Math.abs(d - h) < 0.005, `asiento ${as.tipo} ${as.referencia}: debe ${d} ≠ haber ${h}`);
  }
});

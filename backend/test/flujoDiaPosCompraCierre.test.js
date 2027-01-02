// Prueba de integración de un día de trabajo (2026-12-21):
//   apertura de caja → ventas en el POS (efectivo, transferencia, paquete) →
//   compra a proveedor pagada en efectivo → movimientos manuales → anulación →
//   cierre con conteo real.
//
// Usa las piezas REALES que usa el sistema: la ruta HTTP /api/caja
// (routes/caja.js), utils/caja.js, utils/inventario.js, utils/formasPago.js,
// utils/pagosVenta.js y utils/contabilidad.js (movimiento bancario). La venta y
// la compra encadenan los mismos pasos, en el mismo orden, que POST /facturas
// (routes/facturas.js) y POST /compras (routes/compras.js) después de validar
// y guardar el documento. Solo la base de datos es simulada (en memoria) y la
// sesión: no se conecta a ninguna base real ni al SRI.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');

// ── Base de datos en memoria ─────────────────────────────────────────────
function coincide(fila, where = {}) {
  return Object.entries(where).every(([k, cond]) => {
    const v = fila[k];
    if (cond === undefined) return true;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('in' in cond) return cond.in.includes(v);
      if ('startsWith' in cond) return String(v || '').startsWith(cond.startsWith);
      if ('gte' in cond || 'lte' in cond) {
        const t = new Date(v).getTime();
        return (!cond.gte || t >= new Date(cond.gte).getTime()) && (!cond.lte || t <= new Date(cond.lte).getTime());
      }
      if ('path' in cond) return v?.[cond.path[0]] === cond.equals;
      return false;
    }
    return v === cond;
  });
}

function tabla(filas = []) {
  let id = filas.reduce((m, f) => Math.max(m, f.id || 0), 0);
  return {
    filas,
    findFirst: async ({ where } = {}) => filas.find((f) => coincide(f, where)) || null,
    findUnique: async ({ where } = {}) => filas.find((f) => coincide(f, where)) || null,
    findMany: async ({ where } = {}) => filas.filter((f) => coincide(f, where)),
    count: async ({ where } = {}) => filas.filter((f) => coincide(f, where)).length,
    create: async ({ data }) => {
      if (filas === db?.cajas_diarias?.filas && filas.some((f) => f.empresaId === data.empresaId
        && f.fechaOperacion.getTime() === data.fechaOperacion.getTime() && f.cajaFisicaId === data.cajaFisicaId)) {
        const e = new Error('Unique constraint failed'); e.code = 'P2002'; throw e;
      }
      const fila = { id: ++id, createdAt: new Date(Date.now() + id), estado: 'ABIERTA', ...data };
      filas.push(fila);
      return fila;
    },
    update: async ({ where, data }) => {
      const fila = filas.find((f) => coincide(f, where));
      if (!fila) throw new Error('Registro no encontrado');
      Object.assign(fila, data);
      return fila;
    },
  };
}

const config = {
  empresaId: 1, cajaDiariaHabilitada: true, inventarioHabilitado: true, permitirStockNegativo: false,
  sucursalesHabilitado: false, cajaNombre: 'Caja General',
};

let db;
function nuevaDb() {
  db = {
    empresas: tabla([{ id: 1, plan: 'pro' }]),
    configuracion_sistema: tabla([config]),
    productos_servicios: tabla([
      { id: 1, empresaId: 1, codigoPrincipal: 'COLA', nombre: 'Cola 500 ml', inventariable: true, stockActual: 10, costoUnitario: 0.5, unidadesPorPaquete: 1 },
      { id: 2, empresaId: 1, codigoPrincipal: 'AGUA', nombre: 'Agua 600 ml', inventariable: true, stockActual: 24, costoUnitario: 0.25, unidadesPorPaquete: 6 },
      { id: 3, empresaId: 1, codigoPrincipal: 'SERV', nombre: 'Servicio de entrega', inventariable: false, stockActual: 0, costoUnitario: 0 },
    ]),
    movimientos_inventario: tabla(),
    cajas: tabla(),
    cajas_diarias: tabla(),
    caja_movimientos: tabla(),
    movimientos_bancarios: tabla(),
    faltantes_caja: tabla(),
  };
  db.$transaction = async (fn) => fn(db);
  db.$queryRaw = async (_sql, id) => db.cajas_diarias.filas.filter((f) => f.id === id);
  const buscarCaja = db.cajas_diarias.findFirst;
  db.cajas_diarias.findFirst = async (args) => {
    const caja = await buscarCaja(args);
    return caja && args.include?.movimientos ? { ...caja, movimientos: db.caja_movimientos.filas.filter((m) => m.cajaId === caja.id) } : caja;
  };
  return db;
}
nuevaDb();

// ── Módulos reemplazados: base de datos, configuración y sesión ──────────
function stub(rel, exportsObj) {
  const file = require.resolve(path.join(__dirname, '..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsObj };
}
// Proxy: cada llamada usa la base del momento (se recrea en cada prueba).
stub('config/prisma', new Proxy({}, { get: (_t, k) => db[k] }));
stub('utils/configuracionSistema', { asegurarConfiguracionSistemaEmpresa: async () => config });
const permisosPedidos = new Set();
stub('middleware/auth', {
  proteger: (req, _res, next) => { req.usuario = { id: 7, nombre: 'Cajera' }; req.empresa = { id: 1 }; next(); },
  autorizarPermiso: (permiso) => (req, _res, next) => { permisosPedidos.add(`${req.method} ${req.path} ${permiso}`); next(); },
});

const { aplicarMovimientosVentaDesdeDetalles, aplicarMovimientoInventario } = require('../utils/inventario');
const { registrarMovimientoCaja, obtenerCajaConResumen } = require('../utils/caja');
const { esEfectivo } = require('../utils/formasPago');
const { validarPagosConBanco, registrarMovimientosBancariosDeVenta } = require('../utils/pagosVenta');
const rutaCaja = require('../routes/caja');
// El asiento del faltante se comprueba contra PostgreSQL en test-integracion.
require('../utils/contabilidad').crearAsientoFaltanteCaja = async () => {};

// ── Ayudas ───────────────────────────────────────────────────────────────
const HOY = new Date('2026-12-21T15:00:00.000Z'); // 10:00 en Ecuador

async function api(metodo, ruta, cuerpo) {
  const app = express();
  app.use(express.json());
  app.use('/api/caja', rutaCaja);
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}/api/caja${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      body: cuerpo ? JSON.stringify({ fecha: HOY.toISOString(), ...cuerpo }) : undefined,
    });
    return { status: r.status, body: await r.json() };
  } finally {
    await new Promise((res) => server.close(res));
  }
}

// Mismos pasos que POST /facturas tras guardar la factura (routes/facturas.js).
async function ventaPos({ numero, detalles, pagos, facturaId }) {
  validarPagosConBanco(pagos);
  await aplicarMovimientosVentaDesdeDetalles({
    tx: db, empresaId: 1, usuarioId: 7, detalles, tipoDocumento: 'FACTURA', referencia: numero, metadata: { facturaId },
  });
  for (const pago of pagos) {
    await registrarMovimientoCaja({
      tx: db, empresaId: 1, usuarioId: 7, fecha: HOY, tipo: 'VENTA_FACTURA', monto: Number(pago.total || 0),
      descripcion: `Venta por factura ${numero}`, referencia: numero, categoria: pago.formaPago || null,
      origenId: facturaId, esEfectivo: esEfectivo(pago), metadata: { facturaId, pagos },
    });
  }
  await registrarMovimientosBancariosDeVenta({ pagos, empresaId: 1, fecha: HOY, numero, tipoDocumento: 'factura', db });
}

// Mismos pasos que POST /compras con «registrar inventario» y «egreso de caja».
async function compraEfectivo({ numero, detalles, compraId }) {
  for (const d of detalles) {
    const porPaquete = d.unidadesPorPaquete || 1;
    await aplicarMovimientoInventario({
      tx: db, empresaId: 1, productoId: d.productoId, usuarioId: 7, tipo: 'ENTRADA',
      deltaCantidad: d.cantidad * porPaquete, referencia: numero,
      observacion: `Entrada por factura de compra ${numero}`, metadata: { compraId, tipo: 'FACTURA_COMPRA' },
      costoUnitario: porPaquete > 1 ? Number((d.precioUnitario / porPaquete).toFixed(4)) : d.precioUnitario,
    });
  }
  const total = detalles.reduce((s, d) => s + d.cantidad * d.precioUnitario, 0) * 1.15;
  return registrarMovimientoCaja({
    tx: db, empresaId: 1, usuarioId: 7, fecha: HOY, tipo: 'EGRESO', monto: Number(total.toFixed(2)),
    descripcion: `Pago de factura de compra ${numero}`, referencia: numero, categoria: 'COMPRA_FACTURA', origenId: compraId,
  });
}

const stock = (codigo) => db.productos_servicios.filas.find((p) => p.codigoPrincipal === codigo).stockActual;
const resumen = async () => (await obtenerCajaConResumen({ tx: db, empresaId: 1, fecha: HOY })).resumen;

test.beforeEach(() => { nuevaDb(); config.cajaDiariaHabilitada = true; config.permitirStockNegativo = false; });

// ── El día completo ──────────────────────────────────────────────────────
test('día completo: apertura, ventas, compra, manuales, cierre con faltante', async () => {
  // 1. Apertura con $50 de sencillo.
  const ap = await api('POST', '/apertura', { montoApertura: 50 });
  assert.equal(ap.status, 201);
  assert.equal(ap.body.data.resumen.totalEsperado, null, 'el conteo es a ciegas');

  // 2. Venta 1 en efectivo: 2 colas y 1 paquete de 6 aguas, más un servicio (no inventariable).
  await ventaPos({
    numero: '001-001-000000101', facturaId: 101,
    detalles: [
      { codigoPrincipal: 'COLA', cantidad: 2 },
      { codigoPrincipal: 'AGUA', cantidad: 1, esPaquete: true },
      { codigoPrincipal: 'SERV', cantidad: 1 },
    ],
    pagos: [{ uid: '01', formaPago: '01', total: 9.2 }],
  });
  assert.equal(stock('COLA'), 8);
  assert.equal(stock('AGUA'), 18, 'el paquete descuenta 6 unidades');
  assert.equal(stock('SERV'), 0, 'un servicio no mueve inventario');

  // 3. Venta 2 mixta: parte efectivo, parte transferencia al banco 3.
  await ventaPos({
    numero: '001-001-000000102', facturaId: 102,
    detalles: [{ codigoPrincipal: 'COLA', cantidad: 3 }],
    pagos: [{ uid: '01', formaPago: '01', total: 2 }, { uid: 'TRF', formaPago: '20', total: 3.75, bancoId: 3 }],
  });
  assert.equal(stock('COLA'), 5);
  const banco = db.movimientos_bancarios.filas;
  assert.equal(banco.length, 1, 'solo la transferencia va al Libro de Bancos');
  assert.equal(banco[0].bancoId, 3);
  assert.equal(Number(banco[0].debe), 3.75);
  assert.match(banco[0].numero, /-0001$/);

  let r = await resumen();
  assert.equal(r.totalVentas, 14.95);
  assert.equal(r.totalEsperado, 61.2, '50 + 9.20 + 2.00: la transferencia no entra a la caja física');

  // 4. Compra al proveedor pagada en efectivo: 2 paquetes de agua a $1.80 c/u.
  const egreso = await compraEfectivo({
    numero: '002-001-000004567', compraId: 55,
    detalles: [{ productoId: 2, cantidad: 2, unidadesPorPaquete: 6, precioUnitario: 1.8 }],
  });
  assert.equal(Number(egreso.monto), 4.14, '3.60 + 15 % IVA');
  assert.equal(stock('AGUA'), 30, 'entran 12 unidades');
  assert.equal(db.productos_servicios.filas[1].costoUnitario, 0.3, 'costo por unidad = 1.80 / 6');

  // 5. Movimientos manuales: un ingreso y un egreso (con reintento sin conexión).
  const ing = await api('POST', '/movimientos', { tipo: 'INGRESO', monto: 5, descripcion: 'Cambio de billete' });
  assert.equal(ing.status, 201);
  const eg1 = await api('POST', '/movimientos', { tipo: 'EGRESO', monto: 3, descripcion: 'Taxi', idempotencyKey: 'mov-abc' });
  const eg2 = await api('POST', '/movimientos', { tipo: 'EGRESO', monto: 3, descripcion: 'Taxi', idempotencyKey: 'mov-abc' });
  assert.equal(eg1.status, 201);
  assert.equal(eg2.status, 200);
  assert.equal(eg2.body.data.yaExistia, true, 'el reintento no duplica el egreso');

  r = await resumen();
  assert.equal(r.ingresosManuales, 5);
  assert.equal(r.egresosManuales, 7.14, 'egreso manual 3 + compra 4.14');
  assert.equal(r.totalEsperado, 59.06, '61.20 + 5 - 3 - 4.14');

  // 6. Cierre: la cajera cuenta $58.50 → faltan $0.56.
  const cierre = await api('POST', '/cierre', { arqueo: { billete50: 1, billete5: 1, moneda1: 3, moneda50: 1 }, observacionesCierre: 'Faltante en monedas' });
  assert.equal(cierre.status, 200);
  assert.equal(cierre.body.data.caja.estado, 'CERRADA');
  assert.equal(cierre.body.data.caja.diferenciaCierre, -0.56);
  assert.equal(cierre.body.data.caja.usuarioCierreId, 7);
  assert.equal(cierre.body.data.resumen.totalEsperado, 59.06);
  assert.deepEqual(db.faltantes_caja.filas.map((f) => [f.usuarioId, Number(f.saldo)]), [[7, 0.56]]);

  // 7. Con la caja cerrada no se puede volver a abrir, cerrar ni mover.
  assert.equal((await api('POST', '/cierre', { arqueo: { moneda1: 1 } })).status, 400);
  assert.equal((await api('POST', '/apertura', { montoApertura: 10 })).status, 400);
  const tarde = await api('POST', '/movimientos', { tipo: 'INGRESO', monto: 1 });
  assert.equal(tarde.status, 400);
  assert.match(tarde.body.mensaje, /cerrada/);
});

test('anular una venta en efectivo devuelve el stock y descuenta del efectivo esperado', async () => {
  await api('POST', '/apertura', { montoApertura: 20 });
  const detalles = [{ codigoPrincipal: 'COLA', cantidad: 4 }];
  await ventaPos({ numero: '001-001-000000201', facturaId: 201, detalles, pagos: [{ uid: '01', formaPago: '01', total: 4 }] });
  assert.equal(stock('COLA'), 6);

  // Mismos pasos que la anulación de factura: reverso de inventario y de caja.
  await aplicarMovimientosVentaDesdeDetalles({ tx: db, empresaId: 1, usuarioId: 7, detalles, tipoDocumento: 'FACTURA', referencia: '001-001-000000201', revertir: true });
  await registrarMovimientoCaja({ tx: db, empresaId: 1, usuarioId: 7, fecha: HOY, tipo: 'ANULACION_FACTURA', monto: 4, esEfectivo: true });

  assert.equal(stock('COLA'), 10);
  const r = await resumen();
  assert.equal(r.totalVentas, 0);
  assert.equal(r.totalEsperado, 20);
  const tipos = db.movimientos_inventario.filas.map((m) => m.tipo);
  assert.deepEqual(tipos, ['VENTA_FACTURA', 'ANULACION_FACTURA']);
});

test('venta sin stock suficiente se rechaza y no toca la caja', async () => {
  await api('POST', '/apertura', { montoApertura: 10 });
  await assert.rejects(
    ventaPos({ numero: '001-001-000000301', facturaId: 301, detalles: [{ codigoPrincipal: 'COLA', cantidad: 11 }], pagos: [{ uid: '01', total: 11 }] }),
    /Stock insuficiente para Cola 500 ml\. Disponible: 10/,
  );
  assert.equal(stock('COLA'), 10);
  assert.equal((await resumen()).totalVentas, 0);
});

test('con stock negativo permitido la venta pasa y el stock queda en negativo', async () => {
  config.permitirStockNegativo = true;
  await ventaPos({ numero: '001-001-000000302', facturaId: 302, detalles: [{ codigoPrincipal: 'COLA', cantidad: 12 }], pagos: [{ uid: '01', total: 12 }] });
  assert.equal(stock('COLA'), -2);
});

test('transferencia sin cuenta bancaria se rechaza antes de mover inventario', async () => {
  await assert.rejects(
    ventaPos({ numero: '001-001-000000401', facturaId: 401, detalles: [{ codigoPrincipal: 'COLA', cantidad: 1 }], pagos: [{ uid: 'TRF', formaPago: '20', total: 1 }] }),
    /cuenta bancaria/,
  );
  assert.equal(stock('COLA'), 10);
  assert.equal(db.caja_movimientos.filas.length, 0);
});

test('la primera venta del día crea la caja aunque no se haya registrado apertura', async () => {
  await ventaPos({ numero: '001-001-000000501', facturaId: 501, detalles: [{ codigoPrincipal: 'COLA', cantidad: 1 }], pagos: [{ uid: '01', total: 1.5 }] });
  assert.equal(db.cajas_diarias.filas.length, 1);
  const r = await resumen();
  assert.equal(r.montoApertura, 0);
  assert.equal(r.totalEsperado, 1.5);
  // Registrar la apertura después sigue funcionando (y suma a lo esperado).
  const ap = await api('POST', '/apertura', { montoApertura: 30 });
  assert.equal(ap.status, 201);
  assert.equal(ap.body.data.resumen.totalEsperado, null);
  assert.equal((await obtenerCajaConResumen({ tx: db, empresaId: 1, fecha: HOY })).resumen.totalEsperado, 31.5);
  assert.equal((await api('POST', '/apertura', { montoApertura: 30 })).status, 409, 'la apertura repetida responde 409');
});

test('caja diaria deshabilitada: la ruta responde 403 y las ventas no registran caja', async () => {
  config.cajaDiariaHabilitada = false;
  const r = await api('POST', '/apertura', { montoApertura: 10 });
  assert.equal(r.status, 403);
  await ventaPos({ numero: '001-001-000000601', facturaId: 601, detalles: [{ codigoPrincipal: 'COLA', cantidad: 1 }], pagos: [{ uid: '01', total: 1 }] });
  assert.equal(db.caja_movimientos.filas.length, 0);
  assert.equal(stock('COLA'), 9, 'el inventario se descuenta igual');
});

test('movimientos manuales inválidos se rechazan', async () => {
  assert.equal((await api('POST', '/movimientos', { tipo: 'ROBO', monto: 5 })).status, 400);
  assert.equal((await api('POST', '/movimientos', { tipo: 'EGRESO', monto: 0 })).status, 400);
  assert.equal(db.caja_movimientos.filas.length, 0);
});

test('apertura, movimientos y cierre exigen el permiso caja.gestionar', async () => {
  permisosPedidos.clear();
  await api('POST', '/apertura', { montoApertura: 1 });
  await api('POST', '/movimientos', { tipo: 'INGRESO', monto: 1 });
  await api('POST', '/cierre', { arqueo: { moneda1: 2 } });
  assert.ok(permisosPedidos.has('POST /apertura caja.gestionar'));
  assert.ok(permisosPedidos.has('POST /movimientos caja.gestionar'));
  assert.ok(permisosPedidos.has('POST /cierre caja.gestionar'));
});

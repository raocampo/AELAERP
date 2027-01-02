// Sucursales fase 2: caja diaria independiente por caja física
// (utils/caja.js + utils/contextoCaja.js). BD simulada en memoria.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

function stub(rel, exportsObj) {
  const file = require.resolve(path.join(__dirname, '..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsObj };
}

const config = { cajaDiariaHabilitada: true, sucursalesHabilitado: true, cajaNombre: 'Caja General' };
stub('utils/configuracionSistema', { asegurarConfiguracionSistemaEmpresa: async () => config });
stub('config/prisma', {});

const caja = require('../utils/caja');
const { conCajaFisica, middlewareCaja, cajaFisicaDelRequest, leerCajaId } = require('../utils/contextoCaja');

const sucursales = { 1: { nombre: 'Matriz' }, 2: { nombre: 'Norte' } };
const puntos = {
  10: { id: 10, activo: true, sucursal: sucursales[1] },
  20: { id: 20, activo: true, sucursal: sucursales[2] },
};

function crearDb() {
  const db = {
    fisicas: [
      { id: 1, empresaId: 1, puntoEmisionId: 10, nombre: 'Caja 1', activo: true },
      { id: 2, empresaId: 1, puntoEmisionId: 20, nombre: 'Caja 2', activo: true },
      { id: 3, empresaId: 1, puntoEmisionId: 20, nombre: 'Caja vieja', activo: false },
      { id: 9, empresaId: 2, puntoEmisionId: 10, nombre: 'Otra empresa', activo: true },
    ],
    diarias: [],
    movs: [],
    choqueUnaVez: false,
  };
  const conPunto = (c) => c && ({ ...c, puntoEmision: puntos[c.puntoEmisionId] });
  const coincide = (fila, where) => Object.entries(where).every(([k, v]) => {
    if (k === 'puntoEmision') return puntos[fila.puntoEmisionId]?.activo === v.activo;
    if (v instanceof Date) return fila[k]?.getTime() === v.getTime();
    return fila[k] === v;
  });
  db.tx = {
    $queryRaw: async () => [{ estado: 'ABIERTA' }],
    cajas: {
      findFirst: async ({ where }) => conPunto(db.fisicas.filter((c) => coincide(c, where)).sort((a, b) => a.puntoEmisionId - b.puntoEmisionId || a.id - b.id)[0]),
      findMany: async ({ where }) => db.fisicas.filter((c) => coincide(c, where)).map(conPunto),
    },
    cajas_diarias: {
      findFirst: async ({ where }) => db.diarias.find((d) => coincide(d, where)) || null,
      findMany: async ({ where }) => db.diarias.filter((d) => coincide(d, where)).map((d) => ({
        ...d,
        cajaFisica: conPunto(db.fisicas.find((c) => c.id === d.cajaFisicaId)),
        movimientos: db.movs.filter((m) => m.cajaId === d.id),
      })),
      create: async ({ data }) => {
        if (db.choqueUnaVez) {
          // Simula que otra venta creó la misma caja un instante antes.
          db.choqueUnaVez = false;
          db.diarias.push({ id: db.diarias.length + 1, estado: 'ABIERTA', ...data, nombreCaja: 'creada por otro' });
          const e = new Error('Unique constraint failed'); e.code = 'P2002'; throw e;
        }
        const fila = { id: db.diarias.length + 1, estado: 'ABIERTA', ...data };
        db.diarias.push(fila);
        return fila;
      },
    },
    caja_movimientos: {
      create: async ({ data }) => { db.movs.push(data); return data; },
      findMany: async ({ where }) => db.movs.filter((m) => m.cajaId === where.cajaId),
    },
  };
  return db;
}

const HOY = '2026-12-21';

test('sin el módulo de sucursales: una sola caja general por día, se ignora la cabecera', async () => {
  config.sucursalesHabilitado = false;
  try {
    const db = crearDb();
    await conCajaFisica(2, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'VENTA_FACTURA', monto: 10 }));
    await conCajaFisica(1, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'VENTA_NOTA', monto: 5 }));
    assert.equal(db.diarias.length, 1);
    assert.equal(db.diarias[0].cajaFisicaId, null);
    assert.equal(db.diarias[0].nombreCaja, 'Caja General');
    assert.equal(db.movs.length, 2);
  } finally {
    config.sucursalesHabilitado = true;
  }
});

test('con el módulo: cada caja física tiene su propia caja diaria, según la cabecera', async () => {
  const db = crearDb();
  await conCajaFisica(1, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'VENTA_FACTURA', monto: 10 }));
  await conCajaFisica(2, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'VENTA_FACTURA', monto: 7 }));
  await conCajaFisica(2, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'INGRESO', monto: 3 }));
  assert.equal(db.diarias.length, 2);
  const [c1, c2] = db.diarias;
  assert.equal(c1.cajaFisicaId, 1);
  assert.equal(c1.nombreCaja, 'Matriz · Caja 1');
  assert.equal(c2.cajaFisicaId, 2);
  assert.equal(c2.nombreCaja, 'Norte · Caja 2');
  assert.equal(db.movs.filter((m) => m.cajaId === c2.id).length, 2);
});

test('cabecera de una caja inactiva o de otra empresa, o sin cabecera: va a la primera caja activa', async () => {
  for (const id of [3, 9, null]) {
    const db = crearDb();
    await conCajaFisica(id, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'INGRESO', monto: 1 }));
    assert.equal(db.diarias[0].cajaFisicaId, 1, `cabecera ${id}`);
  }
});

test('cajaFisicaId explícito (tablero) manda sobre la cabecera del navegador', async () => {
  const db = crearDb();
  const r = await conCajaFisica(1, () => caja.obtenerCajaConResumen({ tx: db.tx, empresaId: 1, fecha: HOY, cajaFisicaId: 2 }));
  assert.equal(r.caja.cajaFisicaId, 2);
});

test('si dos ventas crean la misma caja a la vez, la segunda usa la de la primera', async () => {
  const db = crearDb();
  db.choqueUnaVez = true;
  const c = await conCajaFisica(2, () => caja.obtenerOCrearCajaDelDia({ tx: db.tx, empresaId: 1, fecha: HOY }));
  assert.equal(c.nombreCaja, 'creada por otro');
  assert.equal(db.diarias.length, 1);
});

test('tablero: cajas con movimientos y cajas físicas sin abrir, con totales', async () => {
  const db = crearDb();
  await conCajaFisica(2, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'VENTA_FACTURA', monto: 20 }));
  await conCajaFisica(2, () => caja.registrarMovimientoCaja({ tx: db.tx, empresaId: 1, fecha: HOY, tipo: 'VENTA_NOTA', monto: 5, esEfectivo: false }));
  const t = await caja.tableroCajasDelDia({ tx: db.tx, empresaId: 1, fecha: HOY });
  assert.equal(t.porCaja, true);
  assert.deepEqual(t.cajas.map((c) => [c.cajaFisicaId, c.estado]), [[2, 'ABIERTA'], [1, 'SIN_MOVIMIENTOS']]);
  assert.equal(t.cajas[0].nombre, 'Norte · Caja 2');
  assert.equal(t.cajas[0].sucursal, 'Norte');
  assert.equal(t.totales.totalVentas, 25);
  assert.equal(t.totales.totalEsperado, 20);
  assert.equal(t.totales.abiertas, 1);
});

test('cabecera X-Caja-Id: se lee solo si es un entero positivo', async () => {
  assert.equal(leerCajaId('12'), 12);
  assert.equal(leerCajaId(' 7 '), 7);
  for (const malo of ['', 'abc', '-1', '0', undefined, null, '99999999999']) assert.equal(leerCajaId(malo), null, String(malo));
  const req = { headers: { 'x-caja-id': '5' } };
  let visto;
  await new Promise((resolve) => middlewareCaja(req, {}, () => { visto = cajaFisicaDelRequest(); resolve(); }));
  assert.equal(visto, 5);
  assert.equal(req.cajaFisicaId, 5);
  assert.equal(cajaFisicaDelRequest(), null);
});

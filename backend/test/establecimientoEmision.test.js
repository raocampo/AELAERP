// Comprobantes emitidos desde otro establecimiento o punto (Sucursales,
// 2026-12-22): el XML debe llevar el estab/ptoEmi del documento (los mismos de
// la clave de acceso) y la dirección de esa sucursal; numEstabRuc del ATS es
// el NÚMERO de establecimientos.
const test = require('node:test');
const assert = require('node:assert/strict');
const sri = require('../utils/sri');
const { configEmision, numeroEstablecimientos } = require('../utils/establecimientoEmision');

const CONFIG = {
  empresaId: 1, ruc: '1790012345001', ambiente: 1, establecimiento: '001', puntoEmision: '001',
  razonSocial: 'COMERCIAL S.A.', dirMatriz: 'AV. AMAZONAS 100, QUITO', dirEstablecimiento: 'AV. AMAZONAS 100, QUITO',
  obligadoContabilidad: true,
};

const sucursales = [
  { empresaId: 1, establecimiento: '001', direccion: 'AV. AMAZONAS 100, QUITO', activo: true },
  { empresaId: 1, establecimiento: '002', direccion: 'CALLE BOLÍVAR 25, LOJA', activo: true },
  { empresaId: 1, establecimiento: '003', direccion: '', activo: true },
  { empresaId: 1, establecimiento: '004', direccion: 'CERRADA', activo: false },
  { empresaId: 2, establecimiento: '002', direccion: 'OTRA EMPRESA', activo: true },
];
const db = {
  sucursales: {
    findFirst: async ({ where }) => sucursales.find((s) => s.empresaId === where.empresaId && s.establecimiento === where.establecimiento) || null,
    count: async ({ where }) => sucursales.filter((s) => s.empresaId === where.empresaId && s.activo === where.activo).length,
  },
};

test('configEmision: estab/ptoEmi del documento y dirección de su sucursal', async () => {
  const c = await configEmision(CONFIG, { db, empresaId: 1, establecimiento: '2', puntoEmision: '3' });
  assert.equal(c.establecimiento, '002');
  assert.equal(c.puntoEmision, '003');
  assert.equal(c.dirEstablecimiento, 'CALLE BOLÍVAR 25, LOJA');
  assert.equal(c.dirMatriz, CONFIG.dirMatriz);
  assert.equal(CONFIG.establecimiento, '001', 'no modifica la config original');
});

test('configEmision: sucursal sin dirección → null fuera del establecimiento de la config; la propia se conserva', async () => {
  const sinDir = await configEmision(CONFIG, { db, empresaId: 1, establecimiento: '003', puntoEmision: '001' });
  assert.equal(sinDir.dirEstablecimiento, null);
  const propia = await configEmision({ ...CONFIG, dirEstablecimiento: 'LOCAL 1' }, { db: { sucursales: { findFirst: async () => null } }, empresaId: 1 });
  assert.equal(propia.establecimiento, '001');
  assert.equal(propia.dirEstablecimiento, 'LOCAL 1');
  const caida = await configEmision(CONFIG, { db: { sucursales: { findFirst: async () => { throw new Error('sin base'); } } }, empresaId: 1, establecimiento: '001' });
  assert.equal(caida.dirEstablecimiento, CONFIG.dirEstablecimiento, 'si falla la consulta, no rompe la emisión');
});

test('XML de factura desde 002-001: infoTributaria y dirEstablecimiento coherentes con la clave de acceso', async () => {
  const config = await configEmision(CONFIG, { db, empresaId: 1, establecimiento: '002', puntoEmision: '001' });
  const claveAcceso = sri.generarClaveAcceso({
    fecha: new Date('2026-12-22T15:00:00Z'), tipoCod: '01', ruc: CONFIG.ruc, ambiente: 1, estab: '002', ptoEmi: '001', secuencial: '000000007',
  });
  const { xml } = sri.generarXMLFactura({
    claveAcceso, secuencial: '000000007', fechaEmision: new Date('2026-12-22T15:00:00Z'),
    tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999', razonSocialComprador: 'CONSUMIDOR FINAL',
    detalles: [{ codigoPrincipal: 'A1', descripcion: 'Agua', cantidad: 1, precioUnitario: 1, descuento: 0, ivaPorcentaje: 15 }],
    pagos: [{ formaPago: 'Efectivo', total: 1.15 }],
  }, config);
  assert.match(xml, /<estab>002<\/estab>\s*<ptoEmi>001<\/ptoEmi>\s*<secuencial>000000007<\/secuencial>/);
  assert.match(xml, /<dirMatriz>AV\. AMAZONAS 100, QUITO<\/dirMatriz>/);
  assert.match(xml, /<dirEstablecimiento>CALLE BOLÍVAR 25, LOJA<\/dirEstablecimiento>/);
  // La serie dentro de la clave de acceso (posiciones 25-30) es la misma del XML.
  assert.equal(claveAcceso.slice(24, 30), '002001');
});

test('numEstabRuc: número de establecimientos activos, de los que venden o 1 (3 dígitos)', async () => {
  assert.equal(await numeroEstablecimientos(db, 1, ['001', '002']), '003'); // 3 sucursales activas
  assert.equal(await numeroEstablecimientos(db, 1, ['001', '002', '005', '006']), '004'); // vende en más de las registradas
  assert.equal(await numeroEstablecimientos({}, 9, []), '001'); // sin sucursales
  assert.equal(await numeroEstablecimientos({ sucursales: { count: async () => { throw new Error('x'); } } }, 1, ['001']), '001');
});

// ── Punto de emisión de cada documento ─────────────────────────────────────
const { resolverPuntoEmision } = require('../utils/establecimientoEmision');
const { conCajaFisica } = require('../utils/contextoCaja');

const dbPuntos = (sucursalesHabilitado) => ({
  configuracion_sistema: { findUnique: async () => ({ sucursalesHabilitado }) },
  puntos_emision: {
    findFirst: async ({ where }) => ({
      '002-001': { activo: true },
      '003-001': { activo: false },
    })[`${where.establecimiento}-${where.puntoEmision}`] || null,
  },
  cajas: {
    findFirst: async ({ where }) => ({
      7: { puntoEmision: { establecimiento: '002', puntoEmision: '001', activo: true } },
      8: { puntoEmision: { establecimiento: '003', puntoEmision: '001', activo: false } },
    })[where.id] || null,
  },
});

test('resolverPuntoEmision: el del pedido tiene prioridad sobre la caja del navegador', async () => {
  const r = await conCajaFisica(7, () => resolverPuntoEmision({ db: dbPuntos(true), empresaId: 1, config: CONFIG, establecimiento: '1', puntoEmision: '2' }));
  assert.deepEqual(r, { establecimiento: '001', puntoEmision: '002', origen: 'pedido' });
});

test('resolverPuntoEmision: sin datos en el pedido usa la caja del navegador (módulo activo)', async () => {
  const r = await conCajaFisica(7, () => resolverPuntoEmision({ db: dbPuntos(true), empresaId: 1, config: CONFIG }));
  assert.deepEqual(r, { establecimiento: '002', puntoEmision: '001', origen: 'caja' });
});

test('resolverPuntoEmision: módulo apagado, caja inactiva o sin caja → el de la configuración', async () => {
  const esperado = { establecimiento: '001', puntoEmision: '001', origen: 'configuracion' };
  assert.deepEqual(await conCajaFisica(7, () => resolverPuntoEmision({ db: dbPuntos(false), empresaId: 1, config: CONFIG })), esperado);
  assert.deepEqual(await conCajaFisica(8, () => resolverPuntoEmision({ db: dbPuntos(true), empresaId: 1, config: CONFIG })), esperado);
  assert.deepEqual(await resolverPuntoEmision({ db: dbPuntos(true), empresaId: 1, config: CONFIG }), esperado);
});

test('resolverPuntoEmision con validar: rechaza puntos no registrados o inactivos (solo con sucursales)', async () => {
  const db = dbPuntos(true);
  await assert.rejects(resolverPuntoEmision({ db, empresaId: 1, config: CONFIG, establecimiento: '005', puntoEmision: '001', validar: true }),
    (e) => e.status === 400 && /005-001 no está registrado/.test(e.message));
  await assert.rejects(resolverPuntoEmision({ db, empresaId: 1, config: CONFIG, establecimiento: '003', puntoEmision: '001', validar: true }),
    (e) => e.status === 400 && /inactivo/.test(e.message));
  const ok = await resolverPuntoEmision({ db, empresaId: 1, config: CONFIG, establecimiento: '002', puntoEmision: '001', validar: true });
  assert.equal(ok.establecimiento, '002');
  // El de la configuración nunca se rechaza; con el módulo apagado no se valida.
  await resolverPuntoEmision({ db: { ...db, puntos_emision: { findFirst: async () => null } }, empresaId: 1, config: CONFIG, establecimiento: '001', puntoEmision: '001', validar: true });
  await resolverPuntoEmision({ db: dbPuntos(false), empresaId: 1, config: CONFIG, establecimiento: '009', puntoEmision: '001', validar: true });
});

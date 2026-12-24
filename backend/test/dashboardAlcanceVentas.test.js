// Panel principal (GET /empresas/estadisticas): quien ve estadísticas ve las
// ventas de toda la empresa; los demás roles, solo las que ellos emitieron.
const test = require('node:test');
const assert = require('node:assert/strict');
const empresas = require('../routes/empresas');

const handler = empresas.stack
  .find(({ route }) => route?.path === '/estadisticas' && route.methods.get)
  .route.stack.at(-1).handle;

const respuesta = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

function prismaFalso(consultas) {
  const anotar = (tabla, op, valor) => async (args) => { consultas.push({ tabla, op, where: args?.where }); return valor; };
  return {
    facturas: {
      count: anotar('facturas', 'count', 3),
      aggregate: anotar('facturas', 'aggregate', { _sum: { importeTotal: 100 }, _count: { id: 2 } }),
      findMany: anotar('facturas', 'findMany', [{ importeTotal: 10, pagos: [{ formaPago: '01', total: 10 }] }]),
    },
    notas_venta: {
      count: anotar('notas_venta', 'count', 1),
      aggregate: anotar('notas_venta', 'aggregate', { _sum: { total: 20 }, _count: { id: 1 } }),
      findMany: anotar('notas_venta', 'findMany', []),
    },
    facturas_compra: { aggregate: anotar('facturas_compra', 'aggregate', { _sum: { importeTotal: 50 }, _count: { id: 4 } }) },
    clientes: { count: async () => 5 },
    productos_servicios: { count: async () => 7 },
    proveedores: { count: async () => 2 },
    cajas_diarias: { findMany: async () => [] },
    configuracion_sri: { findFirst: async () => ({ contribuyenteRimpe: true, negocioPopular: false }) },
    $queryRaw: async () => [{ total: 0 }],
  };
}

const consultar = async (usuario) => {
  const consultas = [];
  const res = respuesta();
  await handler({ prisma: prismaFalso(consultas), empresa: { id: 1, factAnualesMax: null, plan: 'pro' }, usuario }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return { data: res.body.data, consultas };
};

// Consultas de ventas del mes y de hoy (las que deben ir filtradas por emisor).
const ventasDelPeriodo = (consultas) => consultas.filter((c) =>
  (c.tabla === 'facturas' || c.tabla === 'notas_venta') && (c.op === 'findMany' || (c.op === 'aggregate' && c.where?.fechaEmision && !esAnual(c.where.fechaEmision))));
const esAnual = (rango) => (rango.lt - rango.gte) > 40 * 86400000;

test('el administrador ve las ventas de toda la empresa, compras e ingresos del año', async () => {
  const { data, consultas } = await consultar({ id: 9, rol: 'admin', permisosExtra: [] });
  assert.equal(data.alcanceVentas, 'empresa');
  for (const c of ventasDelPeriodo(consultas)) assert.equal(c.where.emisorId, undefined);
  assert.equal(data.comprasMes, 50);
  assert.equal(data.ingresosAnio, 120);
});

test('el cajero solo ve sus propias ventas, sin compras ni ingresos de la empresa', async () => {
  const { data, consultas } = await consultar({ id: 42, rol: 'cajero', permisosExtra: [] });
  assert.equal(data.alcanceVentas, 'usuario');
  const periodo = ventasDelPeriodo(consultas);
  assert.equal(periodo.length, 4);
  for (const c of periodo) assert.equal(c.where.emisorId, 42);
  assert.equal(data.comprasMes, null);
  assert.equal(data.comprasHoy, null);
  assert.equal(data.ingresosAnio, null);
  assert.equal(data.alertaRimpe, null);
});

test('un cajero con el permiso extra de estadísticas ve toda la empresa', async () => {
  const { data } = await consultar({ id: 42, rol: 'cajero', permisosExtra: ['estadisticas.ver'] });
  assert.equal(data.alcanceVentas, 'empresa');
});

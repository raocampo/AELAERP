const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calcularPagoCuentaUtilidades, tramoPara, esSociedad, sugerirPagoCuentaUtilidades,
} = require('../utils/pagoCuentaUtilidades');

test('hasta USD 100.000 la tarifa es 0%', () => {
  assert.equal(calcularPagoCuentaUtilidades({ saldoUtilidades: 100000 }).valor, 0);
  assert.deepEqual(calcularPagoCuentaUtilidades({ saldoUtilidades: 100000 }).cuotas, []);
});

test('tarifa única sobre el 100% de la base, sin restar el primer tramo (Art. 39.2.1)', () => {
  // 959.000 × 0,75% = 7.192,50 (no (959.000 − 100.000) × 0,75%)
  const r = calcularPagoCuentaUtilidades({ saldoUtilidades: 959000 });
  assert.equal(r.tarifaPorcentaje, 0.75);
  assert.equal(r.valor, 7192.5);
  assert.deepEqual(r.cuotas, [2397.5, 2397.5, 2397.5]);
});

test('el salto de tramo aplica la tarifa mayor a toda la base', () => {
  assert.equal(calcularPagoCuentaUtilidades({ saldoUtilidades: 1000000 }).valor, 7500);
  assert.equal(calcularPagoCuentaUtilidades({ saldoUtilidades: 1000000.01 }).tarifaPorcentaje, 1.25);
  assert.equal(tramoPara(600000000).tarifa, 0.025);
});

test('descuenta dividendos, capitalizaciones y montos restringidos; nunca base negativa', () => {
  const r = calcularPagoCuentaUtilidades({
    saldoUtilidades: 130000, dividendosDistribuidos: 10000, utilidadesCapitalizadas: 5000, montoRestringido: 0,
  });
  assert.equal(r.base, 115000);
  assert.equal(r.valor, 862.5);
  assert.equal(calcularPagoCuentaUtilidades({ saldoUtilidades: 50, dividendosDistribuidos: 100 }).base, 0);
});

test('las tres cuotas suman exacto el valor (la última absorbe el redondeo)', () => {
  const r = calcularPagoCuentaUtilidades({ saldoUtilidades: 123456.78 });
  assert.equal(Math.round(r.cuotas.reduce((s, c) => s + c, 0) * 100) / 100, r.valor);
});

test('solo sociedades (tercer dígito 9 o 6) están obligadas', () => {
  assert.equal(esSociedad('1790012345001'), true);
  assert.equal(esSociedad('1760001550001'), true);
  assert.equal(esSociedad('1103568240001'), false);
});

test('sugerencia: suma haber − debe de las cuentas de resultados al 31 de julio (plan Supercias, pérdidas restan)', async () => {
  const cuentas = [
    { id: 1, codigo: '30601', nombre: 'GANANCIAS ACUMULADAS' },
    { id: 2, codigo: '30602', nombre: '(-) PÉRDIDAS ACUMULADAS' },
    { id: 3, codigo: '30701', nombre: 'GANANCIA NETA DEL PERIODO' },
  ];
  let filtroFecha;
  const db = {
    plan_cuentas: {
      findFirst: async ({ where }) => (where.codigo === '306' ? { id: 99 } : null),
      findMany: async ({ where }) => cuentas.filter((c) => where.codigo.in.includes(c.codigo)),
    },
    asientos_contables_detalle: {
      groupBy: async ({ where }) => {
        filtroFecha = where.asiento.fecha.lte;
        return [
          { cuentaId: 1, _sum: { debe: 0, haber: 150000 } },
          { cuentaId: 2, _sum: { debe: 20000, haber: 0 } },
          { cuentaId: 3, _sum: { debe: 0, haber: 80000 } },
        ];
      },
    },
  };
  const s = await sugerirPagoCuentaUtilidades({ db, empresaId: 1, anio: 2026, ruc: '1790012345001' });
  assert.equal(s.plan, 'supercias');
  assert.equal(s.saldoSugerido, 210000);
  assert.equal(s.aplicable, true);
  assert.equal(filtroFecha.toISOString().slice(0, 10), '2026-07-31');
  const pn = await sugerirPagoCuentaUtilidades({ db, empresaId: 1, anio: 2026, ruc: '1103568240001' });
  assert.equal(pn.aplicable, false);
});

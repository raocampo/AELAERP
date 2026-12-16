const test = require('node:test');
const assert = require('node:assert/strict');
const {
  construirWhereCompras, estadoDeclaracionCompra, cambioLote, ACCIONES_LOTE,
} = require('../utils/comprasFiltro');
const { CUTOFF_APROBACION_CEDULA } = require('../utils/comprasFiscal');

test('filtro vacío: solo la empresa', () => {
  assert.deepEqual(construirWhereCompras({}, 7), { empresaId: 7 });
});

test('proveedor/RUC, fechas y tipo de gasto se combinan con AND', () => {
  const w = construirWhereCompras({
    busqueda: ' 1790012345001 ', fechaDesde: '2026-11-01', fechaHasta: '2026-11-30', tipoGasto: 'SIN_CLASIFICAR', origenRegistro: 'BUZON_SRI',
  }, 3);
  assert.equal(w.empresaId, 3);
  assert.equal(w.tipoGasto, null);
  assert.equal(w.origenRegistro, 'BUZON_SRI');
  const fechas = w.AND.find((c) => c.fechaEmision);
  assert.equal(fechas.fechaEmision.gte.toISOString().slice(0, 10), '2026-11-01');
  assert.equal(fechas.fechaEmision.lte.getHours(), 23);
  const texto = w.AND.find((c) => c.OR);
  assert.equal(texto.OR[1].identificacionProveedor.contains, '1790012345001');
});

test('sin columna tipoGasto no filtra por ella', () => {
  const w = construirWhereCompras({ tipoGasto: 'SALUD' }, 1, { tipoGastoDisponible: false });
  assert.equal('tipoGasto' in w, false);
});

test('filtro de declaración: cuenta, pendiente y no cuenta', () => {
  const cuenta = construirWhereCompras({ declaracion: 'CUENTA' }, 1).AND[0];
  assert.equal(cuenta.anulada, false);
  assert.deepEqual(cuenta.esGastoPersonal, { not: true });
  assert.ok(cuenta.OR.some((c) => c.aprobadaPorContador === true));

  const pend = construirWhereCompras({ declaracion: 'PENDIENTE' }, 1).AND[0];
  assert.equal(pend.receptorEsRuc, false);
  assert.equal(pend.aprobadaPorContador, false);
  assert.equal(pend.fechaEmision.gte, CUTOFF_APROBACION_CEDULA);

  const no = construirWhereCompras({ declaracion: 'NO_CUENTA' }, 1).AND[0];
  // Anuladas o gasto personal; las pendientes de check van aparte (grupos disjuntos).
  assert.deepEqual(no.OR, [{ anulada: true }, { esGastoPersonal: true }]);

  // "A revisar (cédula)" junto con un rango de fechas: ambas condiciones se aplican.
  const w = construirWhereCompras({ pendienteRevisionCedula: 'true', fechaDesde: '2025-06-01' }, 1);
  assert.equal(w.AND.length, 2);
});

test('estado de cada compra frente a la declaración', () => {
  const despues = new Date('2026-11-10');
  const antes = new Date('2025-11-10');
  assert.equal(estadoDeclaracionCompra({ anulada: true, receptorEsRuc: true }), 'ANULADA');
  assert.equal(estadoDeclaracionCompra({ esGastoPersonal: true, receptorEsRuc: true }), 'GASTO_PERSONAL');
  assert.equal(estadoDeclaracionCompra({ receptorEsRuc: true, fechaEmision: despues }), 'CUENTA');
  assert.equal(estadoDeclaracionCompra({ receptorEsRuc: null, fechaEmision: despues }), 'CUENTA');
  assert.equal(estadoDeclaracionCompra({ receptorEsRuc: false, aprobadaPorContador: false, fechaEmision: despues }), 'PENDIENTE');
  assert.equal(estadoDeclaracionCompra({ receptorEsRuc: false, aprobadaPorContador: true, fechaEmision: despues }), 'APROBADA');
  assert.equal(estadoDeclaracionCompra({ receptorEsRuc: false, aprobadaPorContador: false, fechaEmision: antes }), 'CUENTA');
});

test('acciones en lote', () => {
  assert.deepEqual(cambioLote('aprobar'), { data: { aprobadaPorContador: true }, soloCedula: true });
  assert.deepEqual(cambioLote('quitarAprobacion').data, { aprobadaPorContador: false });
  assert.deepEqual(cambioLote('gastoPersonal').data, { esGastoPersonal: true });
  assert.deepEqual(cambioLote('noGastoPersonal').data, { esGastoPersonal: false, categoriaGastoPersonal: null });
  assert.deepEqual(cambioLote('tipoGasto', 'SALUD').data, { tipoGasto: 'SALUD' });
  assert.deepEqual(cambioLote('tipoGasto', '').data, { tipoGasto: null });
  assert.throws(() => cambioLote('tipoGasto', 'INVENTADO'), /no válido/);
  assert.throws(() => cambioLote('borrar'), /no válida/);
  assert.equal(ACCIONES_LOTE.length, 5);
});

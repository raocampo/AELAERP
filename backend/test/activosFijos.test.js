const test = require('node:test');
const assert = require('node:assert/strict');
const af = require('../utils/activosFijos');

// ─── Cálculo puro ────────────────────────────────────────────────────

function activoBase(extra = {}) {
  return {
    id: 1, empresaId: 1, codigo: 'AF-00001', nombre: 'Laptop', estado: 'ACTIVO',
    costoAdquisicion: 1000, valorResidual: 0, vidaUtilMeses: 36,
    depreciacionAcumuladaInicial: 0,
    fechaAdquisicion: new Date('2026-01-15T00:00:00Z'),
    fechaInicioDepreciacion: new Date('2026-01-15T00:00:00Z'),
    ...extra,
  };
}

test('períodos: siguiente, anterior, fin de mes y lectura en UTC', () => {
  assert.equal(af.siguientePeriodo('2026-12'), '2027-01');
  assert.equal(af.anteriorPeriodo('2027-01'), '2026-12');
  assert.equal(af.fechaFinPeriodo('2028-02').toISOString(), '2028-02-29T00:00:00.000Z');
  // Medianoche UTC del 1 de marzo no debe leerse como febrero.
  assert.equal(af.periodoDeFecha(new Date('2026-03-01T00:00:00Z')), '2026-03');
  assert.equal(af.esPeriodoValido('2026-13'), false);
  assert.equal(af.esPeriodoValido('2026-07'), true);
});

test('línea recta: la suma de las cuotas cierra exacta en la base depreciable', () => {
  const activo = activoBase({ costoAdquisicion: 1000, vidaUtilMeses: 36 });
  const tabla = af.proyectarDepreciacion(activo, []);
  assert.equal(tabla.length, 36);
  assert.equal(tabla[0].periodo, '2026-01');
  assert.equal(tabla[35].periodo, '2028-12');
  const suma = af.round2(tabla.reduce((s, f) => s + f.valor, 0));
  assert.equal(suma, 1000);
  assert.equal(tabla[35].valorLibros, 0);
  // Cuotas de 27.78 / 27.77 alternadas, nunca un mes 37 con centavos sueltos.
  assert.ok(tabla.every((f) => f.valor === 27.78 || f.valor === 27.77));
});

test('valor residual: deprecia solo costo − residual y deja el residual en libros', () => {
  const activo = activoBase({ costoAdquisicion: 12000, valorResidual: 2000, vidaUtilMeses: 60 });
  const tabla = af.proyectarDepreciacion(activo, []);
  assert.equal(tabla.length, 60);
  assert.equal(tabla[0].valor, 166.67);
  assert.equal(tabla[59].valorLibros, 2000);
});

test('secuencia: no deprecia un mes si falta el anterior, ni repite uno registrado', () => {
  const activo = activoBase();
  const deps = [{ periodo: '2026-01', valor: 27.78, anulada: false }];
  assert.equal(af.calcularDepreciacionPeriodo(activo, deps, '2026-01').estado, 'YA_REGISTRADO');
  const salto = af.calcularDepreciacionPeriodo(activo, deps, '2026-03');
  assert.equal(salto.estado, 'PENDIENTE_ANTERIOR');
  assert.equal(salto.periodoEsperado, '2026-02');
  assert.equal(af.calcularDepreciacionPeriodo(activo, deps, '2026-02').estado, 'DEPRECIAR');
  assert.equal(af.calcularDepreciacionPeriodo(activo, [], '2025-12').estado, 'NO_INICIA');
});

test('una depreciación anulada no cuenta: el período vuelve a ser depreciable', () => {
  const activo = activoBase();
  const deps = [{ periodo: '2026-01', valor: 27.78, anulada: true }];
  const r = af.calcularDepreciacionPeriodo(activo, deps, '2026-01');
  assert.equal(r.estado, 'DEPRECIAR');
  assert.equal(af.acumuladaActual(activo, deps), 0);
});

test('saldo inicial: continúa desde la depreciación acumulada previa y termina en la base', () => {
  // Vehículo de $30,000 a 5 años con 2 años ya depreciados fuera de AELA.
  const activo = activoBase({
    costoAdquisicion: 30000, vidaUtilMeses: 60, depreciacionAcumuladaInicial: 12000,
    fechaInicioDepreciacion: new Date('2026-01-01T00:00:00Z'),
  });
  const tabla = af.proyectarDepreciacion(activo, []);
  assert.equal(tabla.length, 36);
  assert.equal(tabla[0].valor, 500);
  assert.equal(tabla[0].acumulada, 12500);
  assert.equal(tabla[35].valorLibros, 0);
});

test('no depreciable, dado de baja o totalmente depreciado no generan cuota', () => {
  const activo = activoBase();
  assert.equal(af.calcularDepreciacionPeriodo(activo, [], '2026-01', { depreciable: false }).estado, 'NO_DEPRECIABLE');
  assert.equal(af.calcularDepreciacionPeriodo({ ...activo, estado: 'BAJA' }, [], '2026-01').estado, 'INACTIVO');
  const completo = activoBase({ costoAdquisicion: 100, vidaUtilMeses: 1 });
  const deps = [{ periodo: '2026-01', valor: 100, anulada: false }];
  assert.equal(af.calcularDepreciacionPeriodo(completo, deps, '2026-02').estado, 'TOTALMENTE_DEPRECIADO');
});

test('calcularBaja: venta con ganancia, venta con pérdida y baja sin venta', () => {
  assert.deepEqual(af.calcularBaja({ costo: 1000, acumulada: 600, valorVenta: 500 }), {
    costo: 1000, acumulada: 600, deterioro: 0, valorVenta: 500, valorLibros: 400, ganancia: 100, perdida: 0,
  });
  const perdida = af.calcularBaja({ costo: 1000, acumulada: 600, valorVenta: 300 });
  assert.equal(perdida.perdida, 100);
  assert.equal(perdida.ganancia, 0);
  const baja = af.calcularBaja({ costo: 1000, acumulada: 1000 });
  assert.equal(baja.perdida, 0);
  assert.equal(baja.ganancia, 0);
});

test('agruparLineasDepreciacion: gasto por cuenta y centro de costo, acumulada solo por cuenta', () => {
  const { gastos, acumuladas } = af.agruparLineasDepreciacion([
    { cuentaGastoDepId: 50, cuentaDepAcumuladaId: 20, centroCostoId: 3, valor: 10.1, categoriaNombre: 'Cómputo' },
    { cuentaGastoDepId: 50, cuentaDepAcumuladaId: 20, centroCostoId: 3, valor: 5.05, categoriaNombre: 'Cómputo' },
    { cuentaGastoDepId: 50, cuentaDepAcumuladaId: 20, centroCostoId: 4, valor: 2, categoriaNombre: 'Cómputo' },
    { cuentaGastoDepId: 50, cuentaDepAcumuladaId: 21, valor: 7, categoriaNombre: 'Muebles' },
  ]);
  assert.deepEqual(gastos.map((g) => [g.cuentaId, g.centroCostoId, g.valor]), [[50, 3, 15.15], [50, 4, 2], [50, null, 7]]);
  assert.deepEqual(acumuladas.map((g) => [g.cuentaId, g.valor]), [[20, 17.15], [21, 7]]);
});

// ─── Operaciones con BD simulada ─────────────────────────────────────

function coincide(fila, where = {}) {
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return cond.some((c) => coincide(fila, c));
    const v = fila[k];
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond) return cond.in.includes(v);
      if ('notIn' in cond) return !cond.notIn.includes(v);
      if ('startsWith' in cond) return String(v || '').startsWith(cond.startsWith);
      if ('gte' in cond || 'lte' in cond) {
        const t = new Date(v).getTime();
        return (!('gte' in cond) || t >= new Date(cond.gte).getTime()) && (!('lte' in cond) || t <= new Date(cond.lte).getTime());
      }
      return true;
    }
    return v === cond;
  });
}

// Defaults de columna que PostgreSQL aplica y la BD simulada debe imitar.
const DEFAULTS = {
  activos_fijos_depreciaciones: { anulada: false },
  activos_fijos_categorias: { activo: true, porcentajeValorResidual: 0 },
  activos_fijos_ajustes: { anulado: false },
};

function tabla(nombre, filas, estado) {
  let sig = 1000;
  return {
    findMany: async ({ where, include, orderBy } = {}) => {
      let r = filas.filter((f) => coincide(f, where));
      if (orderBy?.periodo === 'desc') r = [...r].sort((a, b) => (a.periodo < b.periodo ? 1 : -1));
      return r.map((f) => estado.expandir(nombre, f, include));
    },
    findFirst: async ({ where, include, orderBy } = {}) => {
      let r = filas.filter((f) => coincide(f, where));
      if (orderBy?.periodo === 'desc') r = [...r].sort((a, b) => (a.periodo < b.periodo ? 1 : -1));
      return r[0] ? estado.expandir(nombre, r[0], include) : null;
    },
    count: async ({ where } = {}) => filas.filter((f) => coincide(f, where)).length,
    create: async ({ data, include }) => {
      const fila = { id: sig++, ...(DEFAULTS[nombre] || {}), ...data };
      if (nombre === 'asientos_contables') fila.detalles = data.detalles.create;
      filas.push(fila);
      return estado.expandir(nombre, fila, include);
    },
    update: async ({ where, data }) => Object.assign(filas.find((f) => f.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const r = filas.filter((f) => coincide(f, where));
      r.forEach((f) => Object.assign(f, data));
      return { count: r.length };
    },
  };
}

function crearDbFake({ cuentas = [], categorias = [], activos = [], depreciaciones = [], periodos = [], ajustes = [] } = {}) {
  const estado = {
    plan_cuentas: cuentas, activos_fijos_categorias: categorias, activos_fijos: activos,
    activos_fijos_depreciaciones: depreciaciones, periodos_contables: periodos, asientos_contables: [],
    activos_fijos_ajustes: ajustes, activos_fijos_movimientos: [],
    expandir(nombre, fila, include) {
      if (!include) return fila;
      const out = { ...fila };
      if (nombre === 'activos_fijos') {
        if (include.categoria) out.categoria = estado.activos_fijos_categorias.find((c) => c.id === fila.categoriaId);
        if (include.depreciaciones) {
          out.depreciaciones = estado.activos_fijos_depreciaciones.filter((d) => d.activoFijoId === fila.id && coincide(d, include.depreciaciones.where));
        }
        if (include.ajustes) {
          out.ajustes = estado.activos_fijos_ajustes.filter((x) => x.activoFijoId === fila.id && coincide(x, include.ajustes.where));
        }
      }
      return out;
    },
  };
  const db = {
    estado,
    centros_costo: { findMany: async () => [] },
    $transaction: async (fn) => fn(db),
  };
  for (const nombre of ['plan_cuentas', 'activos_fijos_categorias', 'activos_fijos', 'activos_fijos_depreciaciones', 'periodos_contables', 'asientos_contables', 'activos_fijos_ajustes', 'activos_fijos_movimientos']) {
    db[nombre] = tabla(nombre, estado[nombre], estado);
  }
  return db;
}

const cuenta = (id, codigo, extra = {}) => ({ id, empresaId: 1, codigo, nombre: codigo, nivel: 4, activo: true, aceptaMovimiento: true, ...extra });

function escenarioDepreciacion(extraActivos = []) {
  return crearDbFake({
    cuentas: [cuenta(10, '1.2.01.001'), cuenta(20, '1.2.02.001'), cuenta(50, '5.1.03.001'), cuenta(60, '1.1.01.001')],
    categorias: [{ id: 1, empresaId: 1, nombre: 'Equipos de Computo', depreciable: true, cuentaActivoId: 10, cuentaDepAcumuladaId: 20, cuentaGastoDepId: 50 }],
    activos: [
      activoBase({ id: 1, categoriaId: 1 }),
      activoBase({ id: 2, codigo: 'AF-00002', nombre: 'Impresora', categoriaId: 1, costoAdquisicion: 360, vidaUtilMeses: 36 }),
      ...extraActivos,
    ],
  });
}

test('generar depreciación: un asiento cuadrado por mes y una fila por activo', async () => {
  const db = escenarioDepreciacion();
  const previa = await af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-01', simular: true });
  assert.equal(previa.items.length, 2);
  assert.equal(previa.total, 37.78);
  assert.equal(db.estado.asientos_contables.length, 0, 'la vista previa no debe escribir');

  const r = await af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-01', usuarioId: 7 });
  assert.equal(db.estado.asientos_contables.length, 1);
  const asiento = db.estado.asientos_contables[0];
  assert.equal(asiento.tipo, 'DEPRECIACION_ACTIVO_FIJO');
  assert.equal(asiento.referencia, 'AF-DEP-2026-01');
  assert.equal(asiento.fecha.toISOString(), '2026-01-31T00:00:00.000Z');
  assert.equal(asiento.totalDebe, 37.78);
  assert.equal(asiento.totalHaber, 37.78);
  assert.deepEqual(asiento.detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[50, 37.78, 0], [20, 0, 37.78]]);
  assert.equal(db.estado.activos_fijos_depreciaciones.length, 2);
  assert.ok(db.estado.activos_fijos_depreciaciones.every((d) => d.asientoId === asiento.id));
  assert.equal(r.asiento.numero, asiento.numero);

  await assert.rejects(
    af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-01' }),
    /No hay depreciación por registrar/,
  );
});

test('generar depreciación: informa activos con meses anteriores pendientes', async () => {
  const db = escenarioDepreciacion();
  const previa = await af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-02', simular: true });
  assert.equal(previa.items.length, 0);
  assert.equal(previa.pendientes.length, 2);
  assert.equal(previa.pendientes[0].periodoEsperado, '2026-01');
});

test('generar depreciación: exige cuentas configuradas y período contable abierto', async () => {
  const sinCuentas = escenarioDepreciacion();
  sinCuentas.estado.activos_fijos_categorias[0].cuentaGastoDepId = null;
  await assert.rejects(
    af.generarDepreciacionPeriodo({ db: sinCuentas, empresaId: 1, periodo: '2026-01' }),
    /Configure las cuentas/,
  );

  const cerrado = escenarioDepreciacion();
  cerrado.estado.periodos_contables.push({
    id: 1, empresaId: 1, codigo: '2026-01', estado: 'CERRADO',
    fechaInicio: new Date('2026-01-01T00:00:00Z'), fechaFin: new Date('2026-01-31T23:59:59Z'),
  });
  await assert.rejects(
    af.generarDepreciacionPeriodo({ db: cerrado, empresaId: 1, periodo: '2026-01' }),
    /se encuentra cerrado/,
  );
  assert.equal(cerrado.estado.asientos_contables.length, 0);
});

test('el último mes marca el activo como DEPRECIADO y anular lo revierte', async () => {
  const db = escenarioDepreciacion();
  db.estado.activos_fijos.splice(0, 2, activoBase({ id: 3, categoriaId: 1, costoAdquisicion: 100, vidaUtilMeses: 1 }));
  await af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-01' });
  assert.equal(db.estado.activos_fijos[0].estado, 'DEPRECIADO');

  const r = await af.anularDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-01' });
  assert.equal(r.reversos.length, 1);
  const reverso = db.estado.asientos_contables[1];
  assert.equal(reverso.tipo, 'DEPRECIACION_ACTIVO_FIJO_REVERSO');
  assert.deepEqual(reverso.detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[50, 0, 100], [20, 100, 0]]);
  assert.ok(db.estado.activos_fijos_depreciaciones.every((d) => d.anulada));
  assert.equal(db.estado.activos_fijos[0].estado, 'ACTIVO');
});

test('anular solo el último período depreciado', async () => {
  const db = escenarioDepreciacion();
  await af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-01' });
  await af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-02' });
  await assert.rejects(
    af.anularDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-01' }),
    /último período depreciado \(2026-02\)/,
  );
});

test('venta con ganancia: asiento cuadrado que retira costo y depreciación acumulada', async () => {
  const db = escenarioDepreciacion();
  db.estado.plan_cuentas.push(cuenta(70, '4.1.02.001'), cuenta(71, '5.1.03.002'));
  db.estado.activos_fijos_depreciaciones.push(
    { id: 1, empresaId: 1, activoFijoId: 1, periodo: '2026-01', valor: 27.78, anulada: false },
    { id: 2, empresaId: 1, activoFijoId: 1, periodo: '2026-02', valor: 27.77, anulada: false },
  );
  const r = await af.registrarBaja({
    db, empresaId: 1, activoId: 1, tipo: 'VENTA', fecha: '2026-03-10', motivo: 'Renovación',
    valorVenta: 1000, cuentaContrapartidaId: 60, cuentaGananciaId: 70, cuentaPerdidaId: 71,
  });
  assert.equal(r.calculo.ganancia, 55.55);
  const asiento = db.estado.asientos_contables[0];
  assert.equal(asiento.tipo, 'ACTIVO_FIJO_BAJA');
  assert.equal(asiento.fecha.toISOString(), '2026-03-10T00:00:00.000Z');
  assert.deepEqual(asiento.detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [
    [20, 55.55, 0], [60, 1000, 0], [10, 0, 1000], [70, 0, 55.55],
  ]);
  assert.equal(db.estado.activos_fijos[0].estado, 'VENDIDO');
  assert.equal(db.estado.activos_fijos[0].asientoBajaId, asiento.id);

  await assert.rejects(
    af.registrarBaja({ db, empresaId: 1, activoId: 1, tipo: 'BAJA', fecha: '2026-03-11', motivo: 'x' }),
    /ya fue dado de baja/,
  );
});

test('baja sin venta registra la pérdida por el valor en libros', async () => {
  const db = escenarioDepreciacion();
  db.estado.plan_cuentas.push(cuenta(71, '5.1.03.002'));
  await af.registrarBaja({
    db, empresaId: 1, activoId: 2, tipo: 'BAJA', fecha: '2026-01-20', motivo: 'Daño irreparable', cuentaPerdidaId: 71,
  });
  const asiento = db.estado.asientos_contables[0];
  assert.deepEqual(asiento.detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[71, 360, 0], [10, 0, 360]]);
  assert.equal(db.estado.activos_fijos[1].estado, 'BAJA');
});

test('baja: rechaza fechas con depreciaciones posteriores registradas', async () => {
  const db = escenarioDepreciacion();
  db.estado.activos_fijos_depreciaciones.push({ id: 1, empresaId: 1, activoFijoId: 1, periodo: '2026-04', valor: 27.78, anulada: false });
  await assert.rejects(
    af.registrarBaja({ db, empresaId: 1, activoId: 1, tipo: 'BAJA', fecha: '2026-03-15', motivo: 'Robo', cuentaPerdidaId: 50 }),
    /depreciaciones registradas después/,
  );
});

test('categorías predeterminadas (plan base): usa cuentas existentes, crea las faltantes y no renombra', async () => {
  const db = crearDbFake({
    cuentas: [
      cuenta(1, '1.2.01', { nivel: 3, aceptaMovimiento: false }),
      cuenta(2, '1.2.02', { nivel: 3, aceptaMovimiento: false }),
      cuenta(3, '1.2.01.001', { nombre: 'Computadoras (nombre del cliente)' }),
      cuenta(4, '1.2.02.001'),
      cuenta(5, '5.1.03.001'),
      // Código ocupado por una cuenta de grupo: no se usa ni se modifica.
      cuenta(6, '1.2.01.004', { nombre: 'Grupo propio', aceptaMovimiento: false }),
    ],
  });
  const { plan, creadas } = await af.crearCategoriasPredeterminadas({ db, empresaId: 1 });
  assert.equal(plan, 'base');
  assert.equal(creadas.length, 6);
  const comp = creadas.find((c) => c.codigo === 'COMP');
  assert.equal(comp.cuentaActivoId, 3);
  assert.equal(comp.cuentaDepAcumuladaId, 4);
  assert.equal(comp.cuentaGastoDepId, 5);
  assert.equal(Number(comp.vidaUtilAnios), 3);
  assert.equal(db.estado.plan_cuentas.find((c) => c.id === 3).nombre, 'Computadoras (nombre del cliente)');
  const edif = creadas.find((c) => c.codigo === 'EDIF');
  assert.equal(edif.cuentaActivoId, null, 'el código ocupado por un grupo queda sin asignar');
  const terr = creadas.find((c) => c.codigo === 'TERR');
  assert.equal(terr.depreciable, false);
  assert.equal(terr.cuentaGastoDepId, null);
  const veh = creadas.find((c) => c.codigo === 'VEH');
  assert.ok(veh.cuentaDepAcumuladaId, 'crea 1.2.02.003 bajo su grupo');

  const segunda = await af.crearCategoriasPredeterminadas({ db, empresaId: 1 });
  assert.equal(segunda.creadas.length, 0, 'es idempotente');
});

test('categorías predeterminadas (plan Supercias): solo usa cuentas del plan, sin crear', async () => {
  const db = crearDbFake({
    cuentas: [
      cuenta(1, '10201', { nivel: 3, aceptaMovimiento: false }),
      cuenta(2, '1020108'), cuenta(3, '1020112'), cuenta(4, '52022101'),
    ],
  });
  const { plan, creadas } = await af.crearCategoriasPredeterminadas({ db, empresaId: 1 });
  assert.equal(plan, 'supercias');
  const comp = creadas.find((c) => c.codigo === 'COMP');
  assert.deepEqual([comp.cuentaActivoId, comp.cuentaDepAcumuladaId, comp.cuentaGastoDepId], [2, 3, 4]);
  assert.equal(creadas.find((c) => c.codigo === 'VEH').cuentaActivoId, null);
  assert.equal(db.estado.plan_cuentas.length, 4, 'no crea cuentas en el plan Supercias');
});

test('siguienteCodigoActivo continúa el consecutivo AF-', async () => {
  const db = crearDbFake({ activos: [{ id: 1, empresaId: 1, codigo: 'AF-00007' }, { id: 2, empresaId: 1, codigo: 'OTRO-1' }] });
  assert.equal(await af.siguienteCodigoActivo(db, 1), 'AF-00008');
});

// ─── Fase PRO: ajustes de valor, traslados y reporte tributario ──────

const dep = (id, activoFijoId, periodo, valor) => ({ id, empresaId: 1, activoFijoId, periodo, valor, anulada: false });

test('mejora: el valor nuevo se deprecia en la vida restante y cierra exacto', () => {
  // 1.200 a 12 meses; tras 6 meses (600 depreciado) se agrega una mejora de 600.
  const activo = activoBase({ costoAdquisicion: 1200, vidaUtilMeses: 12 });
  const deps = ['01', '02', '03', '04', '05', '06'].map((m, i) => dep(i + 1, 1, `2026-${m}`, 100));
  const ajustes = [{ id: 1, tipo: 'MEJORA', periodo: '2026-06', valor: 600, valorLibrosDespues: 1200, vidaRestanteMeses: 6, anulado: false }];
  const r = af.resumenValor(activo, deps, ajustes);
  assert.deepEqual([r.costoTotal, r.costoTributario, r.acumulada, r.valorLibros], [1800, 1800, 600, 1200]);
  const tabla = af.proyectarDepreciacion(activo, deps, { ajustes });
  assert.equal(tabla.length, 6);
  assert.ok(tabla.every((f) => f.valor === 200));
  assert.equal(tabla[5].valorLibros, 0);
});

test('deterioro: baja el valor en libros y la cuota de los meses siguientes', () => {
  const activo = activoBase({ costoAdquisicion: 1200, vidaUtilMeses: 12 });
  const deps = ['01', '02', '03', '04', '05', '06'].map((m, i) => dep(i + 1, 1, `2026-${m}`, 100));
  const ajustes = [{ id: 1, tipo: 'DETERIORO', periodo: '2026-06', valor: 300, valorLibrosDespues: 300, vidaRestanteMeses: 6, anulado: false }];
  const r = af.resumenValor(activo, deps, ajustes);
  assert.equal(r.deterioro, 300);
  assert.equal(r.valorLibros, 300);
  const sig = af.calcularDepreciacionPeriodo(activo, deps, '2026-07', { ajustes });
  assert.equal(sig.valor, 50);
  assert.equal(af.vidaRestanteActual(activo, deps, ajustes), 6);
});

function escenarioPro() {
  const db = escenarioDepreciacion();
  db.estado.plan_cuentas.push(cuenta(70, '4.1.02.001'), cuenta(71, '5.1.03.002'), cuenta(80, '1.2.02.090'), cuenta(81, '5.1.03.003'), cuenta(82, '3.1.02.002'));
  Object.assign(db.estado.activos_fijos_categorias[0], { cuentaDeterioroAcumId: 80, cuentaGastoDeterioroId: 81, cuentaSuperavitRevalId: 82 });
  // Laptop (id 1): 1.000 a 36 meses con enero y febrero depreciados.
  db.estado.activos_fijos_depreciaciones.push(dep(1, 1, '2026-01', 27.78), dep(2, 1, '2026-02', 27.77));
  return db;
}

test('registrarAjuste exige la depreciación al día hasta el mes del ajuste', async () => {
  const db = escenarioPro();
  await assert.rejects(
    af.registrarAjuste({ db, empresaId: 1, activoId: 1, tipo: 'MEJORA', fecha: '2026-03-20', valor: 300, cuentaContrapartidaId: 60 }),
    /Registre primero la depreciación de 2026-03 a 2026-03/,
  );
});

test('mejora: asiento al activo y depreciación siguiente sobre el nuevo valor', async () => {
  const db = escenarioPro();
  const r = await af.registrarAjuste({ db, empresaId: 1, activoId: 1, tipo: 'MEJORA', fecha: '2026-02-25', valor: 340, cuentaContrapartidaId: 60, descripcion: 'Ampliación RAM' });
  assert.equal(r.valorLibrosAntes, 944.45);
  assert.equal(r.valorLibrosDespues, 1284.45);
  assert.equal(r.ajuste.vidaRestanteMeses, 34);
  const asiento = db.estado.asientos_contables[0];
  assert.equal(asiento.tipo, 'ACTIVO_FIJO_MEJORA');
  assert.deepEqual(asiento.detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[10, 340, 0], [60, 0, 340]]);
  const previa = await af.generarDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-03', simular: true });
  assert.equal(previa.items.find((i) => i.activoFijoId === 1).valor, 37.78); // 1.284,45 / 34
});

test('revaluación al alza contra superávit y a la baja contra la cuenta elegida', async () => {
  const db = escenarioPro();
  await af.registrarAjuste({ db, empresaId: 1, activoId: 1, tipo: 'REVALUACION', fecha: '2026-02-28', nuevoValor: 1100 });
  assert.deepEqual(db.estado.asientos_contables[0].detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[10, 155.55, 0], [82, 0, 155.55]]);
  const db2 = escenarioPro();
  await af.registrarAjuste({ db: db2, empresaId: 1, activoId: 1, tipo: 'REVALUACION', fecha: '2026-02-28', nuevoValor: 900, cuentaContrapartidaId: 71 });
  assert.deepEqual(db2.estado.asientos_contables[0].detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[71, 44.45, 0], [10, 0, 44.45]]);
  await assert.rejects(
    af.registrarAjuste({ db: escenarioPro(), empresaId: 1, activoId: 1, tipo: 'REVALUACION', fecha: '2026-02-28', nuevoValor: 944.45 }),
    /igual al valor en libros/,
  );
});

test('deterioro y baja posterior: el asiento de baja retira también el deterioro acumulado', async () => {
  const db = escenarioPro();
  await af.registrarAjuste({ db, empresaId: 1, activoId: 1, tipo: 'DETERIORO', fecha: '2026-02-28', valor: 144.45 });
  assert.deepEqual(db.estado.asientos_contables[0].detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[81, 144.45, 0], [80, 0, 144.45]]);
  await assert.rejects(
    af.registrarAjuste({ db, empresaId: 1, activoId: 1, tipo: 'REVERSION_DETERIORO', fecha: '2026-02-28', valor: 200, cuentaContrapartidaId: 70 }),
    /no puede superar el deterioro acumulado/,
  );
  await af.registrarBaja({ db, empresaId: 1, activoId: 1, tipo: 'BAJA', fecha: '2026-03-01', motivo: 'Obsoleto', cuentaPerdidaId: 71 });
  const baja = db.estado.asientos_contables[1];
  assert.deepEqual(baja.detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[20, 55.55, 0], [80, 144.45, 0], [71, 800, 0], [10, 0, 1000]]);
});

test('anularAjuste revierte el último ajuste; la depreciación previa no se anula con ajustes posteriores', async () => {
  const db = escenarioPro();
  const { ajuste } = await af.registrarAjuste({ db, empresaId: 1, activoId: 1, tipo: 'DETERIORO', fecha: '2026-02-28', valor: 100 });
  db.estado.activos_fijos_depreciaciones.push(dep(3, 2, '2026-01', 10), dep(4, 2, '2026-02', 10));
  await assert.rejects(af.anularDepreciacionPeriodo({ db, empresaId: 1, periodo: '2026-02' }), /ajustes de valor registrados/);
  const r = await af.anularAjuste({ db, empresaId: 1, ajusteId: ajuste.id });
  assert.ok(r.reverso);
  assert.deepEqual(db.estado.asientos_contables[1].detalles.map((d) => [d.cuentaId, d.debe, d.haber]), [[81, 0, 100], [80, 100, 0]]);
  assert.equal(db.estado.activos_fijos_ajustes[0].anulado, true);
});

test('traslado: guarda el historial y actualiza ubicación y responsable', async () => {
  const db = escenarioPro();
  db.estado.activos_fijos[0].ubicacion = 'Bodega';
  const mov = await af.registrarTraslado({ db, empresaId: 1, activoId: 1, fecha: '2026-03-02', ubicacionNueva: 'Gerencia', responsableNuevo: 'Ana Ruiz', motivo: 'Reasignación' });
  assert.deepEqual([mov.ubicacionAnterior, mov.ubicacionNueva, mov.responsableNuevo], ['Bodega', 'Gerencia', 'Ana Ruiz']);
  assert.equal(db.estado.activos_fijos[0].ubicacion, 'Gerencia');
  await assert.rejects(
    af.registrarTraslado({ db, empresaId: 1, activoId: 1, fecha: '2026-03-03', ubicacionNueva: 'Gerencia', responsableNuevo: 'Ana Ruiz' }),
    /nueva ubicación o un nuevo responsable/,
  );
});

test('reporte tributario: exceso sobre la vida útil tributaria, revaluación y deterioro no deducibles', async () => {
  const db = crearDbFake({
    categorias: [{ id: 1, empresaId: 1, nombre: 'Cómputo', depreciable: true, vidaUtilAnios: 2, vidaUtilTributariaAnios: 3 }],
    activos: [
      activoBase({ id: 1, categoriaId: 1, costoAdquisicion: 3600, vidaUtilMeses: 24 }),
      activoBase({ id: 2, codigo: 'AF-00002', categoriaId: 1, costoAdquisicion: 3600, vidaUtilMeses: 36 }),
    ],
    depreciaciones: [dep(1, 1, '2026-01', 150), dep(2, 1, '2026-02', 150), dep(3, 2, '2026-01', 100), dep(4, 2, '2025-12', 100)],
    ajustes: [
      { id: 1, empresaId: 1, activoFijoId: 2, tipo: 'REVALUACION', periodo: '2025-06', valor: 400, valorLibrosDespues: 3900, vidaRestanteMeses: 30, anulado: false },
      { id: 2, empresaId: 1, activoFijoId: 2, tipo: 'DETERIORO', periodo: '2026-01', valor: 50, valorLibrosDespues: 3750, vidaRestanteMeses: 29, anulado: false },
    ],
  });
  const r = await af.reporteTributarioDepreciacion({ db, empresaId: 1, anio: 2026 });
  const [a1, a2] = r.filas;
  // Activo 1: vida contable 24 meses, tributaria 36 → límite 100/mes; 2 meses de 150.
  assert.deepEqual([a1.depreciacionContable, a1.depreciacionDeducible, a1.noDeducibleExcesoLimite], [300, 200, 100]);
  // Activo 2: revaluación 400 sobre costo total 4.000 (10%) → 10 no deducibles del mes.
  assert.deepEqual([a2.depreciacionContable, a2.noDeducibleRevaluacion, a2.depreciacionDeducible, a2.deterioroNoDeducible], [100, 10, 90, 50]);
  assert.equal(r.totales.totalNoDeducible, 160);
});

test('superávit por revaluación: suma lo cargado al superávit y omite anulados y lo cargado a otra cuenta', () => {
  const ajustes = [
    { id: 1, tipo: 'REVALUACION', periodo: '2026-01', valor: 1000, cuentaContrapartidaId: null },
    { id: 2, tipo: 'REVALUACION', periodo: '2026-02', valor: -300, cuentaContrapartidaId: 50 },
    { id: 3, tipo: 'REVALUACION', periodo: '2026-03', valor: -200, cuentaContrapartidaId: 99 },
    { id: 4, tipo: 'REVALUACION', periodo: '2026-04', valor: 500, cuentaContrapartidaId: null, anulado: true },
    { id: 5, tipo: 'MEJORA', periodo: '2026-04', valor: 400, cuentaContrapartidaId: null },
  ];
  assert.equal(af.superavitRevaluacion(ajustes, 50), 700);
  assert.equal(af.superavitRevaluacion([{ id: 1, tipo: 'REVALUACION', periodo: '2026-01', valor: -100, cuentaContrapartidaId: null }], 50), 0);
  assert.equal(af.superavitRevaluacion([], 50), 0);
});

test('baseFacturaPorTarifa toma la base de la tarifa indicada', () => {
  const f = { subtotal0: '10.00', subtotal5: 0, subtotal12: 0, subtotal15: '250.50' };
  assert.equal(af.baseFacturaPorTarifa(f, 15), 250.5);
  assert.equal(af.baseFacturaPorTarifa(f, 0), 10);
  assert.equal(af.baseFacturaPorTarifa(f, 12), 0);
});

// Módulo Equipos, fase 4: trade-in (equipo usado como parte de pago),
// compensación en la factura y reacondicionamiento (utils/equiposTradeIn.js).
// BD simulada en memoria con los asientos contables reales: no se toca
// ninguna base de datos ni el SRI.
const test = require('node:test');
const assert = require('node:assert/strict');
const ti = require('../utils/equiposTradeIn');
const { imeiValido } = require('../utils/equipos');
const { categoriaFormaPago, esEfectivo, requiereBanco } = require('../utils/formasPago');
const { desglosarEfectivoBanco } = require('../utils/pagosVenta');

// ─── BD falsa en memoria ─────────────────────────────────────────────────────
function crearBD() {
  const tablas = {};
  const seq = {};
  const filas = (t) => (tablas[t] = tablas[t] || []);
  const num = (v) => (v instanceof Date ? v.getTime() : Number(v));
  const cumple = (val, cond) => {
    if (cond === null || typeof cond !== 'object' || cond instanceof Date) {
      if (cond instanceof Date) return val instanceof Date && val.getTime() === cond.getTime();
      // Columnas con valor por defecto en la BD (anulado = false) que no se crean.
      return val === cond || ((cond === null || cond === false) && val === undefined);
    }
    if ('in' in cond && !cond.in.includes(val)) return false;
    if ('not' in cond && (cond.not === null ? val === null || val === undefined : val === cond.not)) return false;
    if ('gte' in cond && !(num(val) >= num(cond.gte))) return false;
    if ('lte' in cond && !(num(val) <= num(cond.lte))) return false;
    if ('gt' in cond && !(num(val) > num(cond.gt))) return false;
    if ('startsWith' in cond && !String(val ?? '').startsWith(cond.startsWith)) return false;
    if ('contains' in cond && !String(val ?? '').toLowerCase().includes(String(cond.contains).toLowerCase())) return false;
    return true;
  };
  const coincide = (fila, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return v.some((w) => coincide(fila, w));
    if (k === 'AND') return v.every((w) => coincide(fila, w));
    if (k === 'NOT') return !coincide(fila, v);
    return cumple(fila[k], v);
  });
  const aplicarData = (f, data) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && ('increment' in v || 'decrement' in v)) {
        f[k] = Number((Number(f[k] || 0) + Number(v.increment || 0) - Number(v.decrement || 0)).toFixed(4));
      } else if (v !== undefined) {
        f[k] = v;
      }
    }
  };
  const ordenar = (lista, orderBy) => {
    if (!orderBy) return lista;
    const [[campo, dir]] = Object.entries(Array.isArray(orderBy) ? orderBy[0] : orderBy);
    return [...lista].sort((a, b) => (dir === 'desc' ? -1 : 1) * (num(a[campo]) - num(b[campo])));
  };
  const copia = (f) => (f ? { ...f, ...(f.detalles ? { detalles: f.detalles.map((d) => ({ ...d })) } : {}) } : null);
  const modelo = (t) => ({
    findFirst: async ({ where, orderBy } = {}) => copia(ordenar(filas(t).filter((x) => coincide(x, where)), orderBy)[0]),
    findUnique: async ({ where, include }) => {
      const f = copia(filas(t).find((x) => coincide(x, where)));
      if (f && include?.factura) f.factura = copia(filas('facturas').find((x) => x.id === f.facturaId));
      if (f && include?.banco) f.banco = null;
      return f;
    },
    findMany: async ({ where, orderBy } = {}) => ordenar(filas(t).filter((x) => coincide(x, where)), orderBy).map(copia),
    count: async ({ where } = {}) => filas(t).filter((x) => coincide(x, where)).length,
    create: async ({ data }) => {
      seq[t] = (seq[t] || 0) + 1;
      if (t === 'equipos_identificadores' && filas(t).some((f) => f.empresaId === data.empresaId && f.valor === data.valor)) {
        const e = new Error('unique'); e.code = 'P2002'; throw e;
      }
      const fila = { id: seq[t], createdAt: new Date(), ...data };
      if (t === 'asientos_contables') fila.detalles = (data.detalles?.create || []).map((d, i) => ({ id: i + 1, ...d }));
      filas(t).push(fila);
      return copia(fila);
    },
    createMany: async ({ data }) => { for (const d of data) await modelo(t).create({ data: d }); return { count: data.length }; },
    update: async ({ where, data }) => {
      const f = filas(t).find((x) => x.id === where.id);
      if (!f) throw new Error(`${t} ${where.id} no existe`);
      aplicarData(f, data);
      return copia(f);
    },
    updateMany: async ({ where, data }) => {
      const lista = filas(t).filter((x) => coincide(x, where));
      lista.forEach((f) => aplicarData(f, data));
      return { count: lista.length };
    },
    deleteMany: async ({ where }) => {
      const antes = filas(t).length;
      tablas[t] = filas(t).filter((x) => !coincide(x, where));
      return { count: antes - tablas[t].length };
    },
  });
  const db = { tablas };
  for (const t of ['empresas', 'configuracion_sistema', 'configuracion_contable', 'plan_cuentas', 'asientos_contables',
    'centros_costo', 'productos_servicios', 'movimientos_inventario', 'equipos', 'equipos_identificadores',
    'equipos_eventos', 'equipos_tipos', 'clientes', 'anticipos_cliente', 'cobros_cliente', 'facturas',
    'equipos_tradein', 'equipos_tradein_fotos', 'liquidaciones_compra']) db[t] = modelo(t);
  return db;
}

function imei(base14) {
  for (let d = 0; d <= 9; d++) {
    const v = `${base14}${d}`;
    if (imeiValido(v)) return v;
  }
  throw new Error('sin dígito');
}

const REVISION_OK = Object.fromEntries(ti.REVISION_TRADEIN.map((r) => [r.clave, 'OK']));

async function sembrar() {
  const db = crearBD();
  await db.empresas.create({ data: { id: 1, ruc: '1790012345001' } });
  await db.configuracion_sistema.create({ data: { empresaId: 1, equiposHabilitado: true, inventarioHabilitado: true, permitirStockNegativo: false } });
  const tipo = await db.equipos_tipos.create({ data: { empresaId: 1, nombre: 'Celulares', garantiaMesesNuevo: 12, garantiaMesesReacond: 3,
    identificadores: [{ clave: 'imei1', etiqueta: 'IMEI 1', obligatorio: true, validacion: 'imei' }] } });
  const usado = await db.productos_servicios.create({ data: { empresaId: 1, codigoPrincipal: 'IP12U', nombre: 'iPhone 12 usado', controlSerie: true,
    equipoTipoId: tipo.id, inventariable: true, stockActual: 1, costoUnitario: 300, activo: true } });
  const pantalla = await db.productos_servicios.create({ data: { empresaId: 1, codigoPrincipal: 'PANT12', nombre: 'Pantalla iPhone 12', controlSerie: false,
    inventariable: true, stockActual: 5, costoUnitario: 40, activo: true } });
  const funda = await db.productos_servicios.create({ data: { empresaId: 1, codigoPrincipal: 'FUNDA', nombre: 'Funda', controlSerie: false, inventariable: true, stockActual: 3, costoUnitario: 2, activo: true } });
  const cliente = await db.clientes.create({ data: { empresaId: 1, tipoIdentificacion: '05', identificacion: '1104567890', razonSocial: 'MARIA LOPEZ' } });
  const otroCliente = await db.clientes.create({ data: { empresaId: 1, tipoIdentificacion: '05', identificacion: '1100000001', razonSocial: 'PEDRO RUIZ' } });
  const cf = await db.clientes.create({ data: { empresaId: 1, tipoIdentificacion: '07', identificacion: '9999999999999', razonSocial: 'CONSUMIDOR FINAL' } });
  return { db, tipo, usado, pantalla, funda, cliente, otroCliente, cf };
}

const datosTradeIn = (ctx, extra = {}) => ({
  clienteId: ctx.cliente.id,
  productoId: ctx.usado.id,
  identificadores: { imei1: imei('35693803564380') },
  marca: 'Apple', modelo: 'iPhone 12 128GB', grado: 'B',
  valorAcordado: 250,
  revision: REVISION_OK,
  verificacion: { resultado: 'LIMPIO', fuente: 'Lista de equipos bloqueados ARCOTEL' },
  declaracion: { aceptada: true },
  ...extra,
});

const asientos = (db, tipo) => db.tablas.asientos_contables?.filter((a) => !tipo || a.tipo === tipo) || [];
const cuenta = (db, id) => db.tablas.plan_cuentas.find((c) => c.id === id)?.codigo;
const lineas = (db, a) => a.detalles.map((d) => [cuenta(db, d.cuentaId), Number(d.debe), Number(d.haber)]);

// ─── Formas de pago ──────────────────────────────────────────────────────────
test('la compensación (SRI 15 / equipo recibido) no es efectivo ni banco', () => {
  for (const p of [{ uid: 'TI' }, { formaPago: '15' }, { uid: '15' }]) {
    assert.equal(categoriaFormaPago(p), 'COMPENSACION');
    assert.equal(esEfectivo(p), false);
    assert.equal(requiereBanco(p), false);
  }
  const d = desglosarEfectivoBanco({ pagos: [{ uid: '01', total: 100 }, { uid: 'TI', formaPago: '15', total: 250 }] });
  assert.deepEqual(d, { efectivo: 100, banco: 0 });
});

// ─── Registro ────────────────────────────────────────────────────────────────
test('trade-in: exige cliente identificado, cuenta cerrada, IMEI no reportado y declaración', async () => {
  const ctx = await sembrar();
  const reg = (extra) => ti.registrarTradeIn(ctx.db, { empresaId: 1, usuarioId: 7, datos: datosTradeIn(ctx, extra) });
  await assert.rejects(reg({ clienteId: ctx.cf.id }), /cédula, RUC o pasaporte/);
  await assert.rejects(reg({ revision: { ...REVISION_OK, cuentaLiberada: 'FALLA' } }), /iCloud \/ Google activa/);
  await assert.rejects(reg({ revision: { ...REVISION_OK, pantalla: undefined } }), /Pantalla y táctil/);
  await assert.rejects(reg({ verificacion: { resultado: 'REPORTADO', fuente: 'ARCOTEL' } }), /reportado/);
  await assert.rejects(reg({ verificacion: { resultado: 'NO_APLICA' } }), /obligatoria/);
  await assert.rejects(reg({ verificacion: { resultado: 'LIMPIO' } }), /dónde consultó/);
  await assert.rejects(reg({ declaracion: { aceptada: false } }), /declaración de procedencia/);
  await assert.rejects(reg({ productoId: ctx.funda.id }), /no se vende con IMEI/);
  await assert.rejects(reg({ valorAcordado: 0 }), /valor acordado/);
  assert.equal(ctx.db.tablas.equipos?.length || 0, 0, 'nada se registra si falla la validación');
});

test('trade-in: el equipo entra al stock como usado, el kárdex suma y el cliente queda con saldo a favor', async () => {
  const ctx = await sembrar();
  const r = await ti.registrarTradeIn(ctx.db, { empresaId: 1, usuarioId: 7, datos: datosTradeIn(ctx) });
  assert.equal(r.numero, 1);
  assert.equal(r.estado, 'REGISTRADO');

  const equipo = ctx.db.tablas.equipos[0];
  assert.equal(equipo.condicion, 'USADO');
  assert.equal(equipo.estado, 'EN_STOCK');
  assert.equal(equipo.origen, 'TRADE_IN');
  assert.equal(equipo.grado, 'B');
  assert.equal(Number(equipo.costo), 250);
  assert.equal(equipo.productoId, ctx.usado.id);

  const prod = ctx.db.tablas.productos_servicios.find((p) => p.id === ctx.usado.id);
  assert.equal(prod.stockActual, 2);
  assert.equal(prod.costoUnitario, 275, 'costo ponderado: (1×300 + 1×250) / 2');
  const mov = ctx.db.tablas.movimientos_inventario[0];
  assert.equal(mov.tipo, 'ENTRADA');
  assert.equal(mov.costoUnitario, 250);
  assert.equal(mov.referencia, 'TI-1');

  const ant = ctx.db.tablas.anticipos_cliente[0];
  assert.equal(ant.metodoPago, 'tradein');
  assert.equal(Number(ant.monto), 250);
  assert.equal(Number(ant.saldoPendiente), 250);
  assert.equal(ant.clienteId, ctx.cliente.id);

  const [asiento] = asientos(ctx.db, 'ANTICIPO_CLIENTE');
  assert.deepEqual(lineas(ctx.db, asiento), [['1.1.04.001', 250, 0], ['2.1.05.001', 0, 250]]);
  assert.equal(ant.asientoId, asiento.id);

  const eventos = ctx.db.tablas.equipos_eventos.map((e) => e.tipo);
  assert.deepEqual(eventos, ['INGRESO', 'TRADE_IN']);
  assert.equal(r.declaracion.nombre, 'MARIA LOPEZ');
  assert.equal(r.declaracion.identificacion, '1104567890');
  assert.match(r.declaracion.texto, /procedencia|lícita/);

  // El mismo IMEI no entra dos veces.
  await assert.rejects(ti.registrarTradeIn(ctx.db, { empresaId: 1, usuarioId: 7, datos: datosTradeIn(ctx) }), /ya está registrado/);
});

test('trade-in a reacondicionamiento: queda fuera de la venta', async () => {
  const ctx = await sembrar();
  await ti.registrarTradeIn(ctx.db, { empresaId: 1, datos: datosTradeIn(ctx, { destino: 'REACONDICIONAMIENTO' }) });
  assert.equal(ctx.db.tablas.equipos[0].estado, 'EN_REACONDICIONAMIENTO');
});

// ─── Aplicación en la factura ────────────────────────────────────────────────
test('sin líneas de trade-in los pagos de la factura quedan intactos', async () => {
  const ctx = await sembrar();
  const pagos = [{ formaPago: '01', total: 100 }];
  const r = await ti.prepararCompensacionTradeIn(ctx.db, 1, pagos, { identificacionComprador: '1104567890' });
  assert.equal(r.hay, false);
  assert.equal(r.pagos, pagos);
});

test('compensación: solo el mismo cliente, sin pasar el saldo ni el total; baja el saldo y asienta contra la CxC', async () => {
  const ctx = await sembrar();
  const t = await ti.registrarTradeIn(ctx.db, { empresaId: 1, datos: datosTradeIn(ctx) });
  const pagos = [{ formaPago: '01', uid: '01', total: 150 }, { uid: 'TI', formaPago: '15', tradeInId: t.id, total: 250, bancoId: 4 }];

  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, pagos, { identificacionComprador: '1100000001' }), /MARIA LOPEZ/);
  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, [{ tradeInId: t.id, total: 260 }], { identificacionComprador: '1104567890' }), /no alcanza/);
  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, [{ tradeInId: t.id, total: 100 }, { tradeInId: t.id, total: 100 }], { identificacionComprador: '1104567890' }), /dos veces/);

  const prep = await ti.prepararCompensacionTradeIn(ctx.db, 1, pagos, { identificacionComprador: '1104567890' });
  assert.equal(prep.hay, true);
  assert.equal(prep.pagos[0], pagos[0]);
  assert.equal(prep.pagos[1].formaPago, '15');
  assert.equal(prep.pagos[1].bancoId, undefined);

  const factura = await ctx.db.facturas.create({ data: { empresaId: 1, numeroFactura: '001-001-000000010', importeTotal: 400, clienteId: ctx.cliente.id, fechaEmision: new Date() } });
  await assert.rejects(
    ti.aplicarCompensacionTradeIn(ctx.db, { empresaId: 1, factura: { ...factura, importeTotal: 200 }, compensaciones: prep.compensaciones }),
    /supera el total/,
  );
  const [cobro] = await ti.aplicarCompensacionTradeIn(ctx.db, { empresaId: 1, factura, compensaciones: prep.compensaciones, usuarioId: 7 });
  assert.equal(cobro.metodoPago, 'compensacion');
  assert.equal(Number(cobro.monto), 250);
  assert.equal(cobro.tradeInId, t.id);
  assert.equal(ctx.db.tablas.anticipos_cliente[0].saldoPendiente, 0);
  assert.equal(ctx.db.tablas.equipos_tradein[0].estado, 'APLICADO');
  const [asCobro] = asientos(ctx.db, 'COBRO');
  assert.deepEqual(lineas(ctx.db, asCobro), [['2.1.05.001', 250, 0], ['1.1.03.001', 0, 250]]);

  // Ya sin saldo: otra caja no puede volver a usarlo.
  await assert.rejects(
    ti.aplicarCompensacionTradeIn(ctx.db, { empresaId: 1, factura, compensaciones: prep.compensaciones }),
    /cambió mientras se emitía/,
  );
  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, [{ tradeInId: t.id, total: 10 }], { identificacionComprador: '1104567890' }), /no alcanza/);
});

test('uso parcial del saldo: queda REGISTRADO con el resto', async () => {
  const ctx = await sembrar();
  const t = await ti.registrarTradeIn(ctx.db, { empresaId: 1, datos: datosTradeIn(ctx) });
  const prep = await ti.prepararCompensacionTradeIn(ctx.db, 1, [{ tradeInId: t.id, total: 100 }], { identificacionComprador: '1104567890' });
  const factura = await ctx.db.facturas.create({ data: { empresaId: 1, numeroFactura: '001-001-000000011', importeTotal: 100, clienteId: ctx.cliente.id } });
  await ti.aplicarCompensacionTradeIn(ctx.db, { empresaId: 1, factura, compensaciones: prep.compensaciones });
  assert.equal(ctx.db.tablas.anticipos_cliente[0].saldoPendiente, 150);
  assert.equal(ctx.db.tablas.equipos_tradein[0].estado, 'REGISTRADO');
});

// ─── Anulaciones ─────────────────────────────────────────────────────────────
test('anular la factura devuelve el saldo; recién entonces se puede anular el trade-in', async () => {
  const ctx = await sembrar();
  const t = await ti.registrarTradeIn(ctx.db, { empresaId: 1, usuarioId: 7, datos: datosTradeIn(ctx) });
  const prep = await ti.prepararCompensacionTradeIn(ctx.db, 1, [{ tradeInId: t.id, total: 250 }], { identificacionComprador: '1104567890' });
  const factura = await ctx.db.facturas.create({ data: { empresaId: 1, numeroFactura: '001-001-000000012', importeTotal: 400, clienteId: ctx.cliente.id } });
  await ti.aplicarCompensacionTradeIn(ctx.db, { empresaId: 1, factura, compensaciones: prep.compensaciones });

  await assert.rejects(ti.anularTradeIn(ctx.db, { empresaId: 1, id: t.id, motivo: 'error' }), /factura 001-001-000000012/);

  const n = await ti.revertirCompensacionTradeIn(ctx.db, { empresaId: 1, facturaId: factura.id, usuarioId: 7 });
  assert.equal(n, 1);
  assert.equal(ctx.db.tablas.cobros_cliente[0].anulado, true);
  assert.equal(ctx.db.tablas.anticipos_cliente[0].saldoPendiente, 250);
  assert.equal(ctx.db.tablas.equipos_tradein[0].estado, 'REGISTRADO');
  const [rev] = asientos(ctx.db, 'REVERSO_COBRO');
  assert.deepEqual(lineas(ctx.db, rev), [['2.1.05.001', 0, 250], ['1.1.03.001', 250, 0]]);
  // Una factura sin compensación no hace nada.
  assert.equal(await ti.revertirCompensacionTradeIn(ctx.db, { empresaId: 1, facturaId: 999 }), 0);

  await assert.rejects(ti.anularTradeIn(ctx.db, { empresaId: 1, id: t.id, motivo: '' }), /motivo/);
  await ti.anularTradeIn(ctx.db, { empresaId: 1, id: t.id, motivo: 'El cliente desistió', usuarioId: 7 });
  const equipo = ctx.db.tablas.equipos[0];
  assert.equal(equipo.estado, 'BAJA');
  assert.equal(ctx.db.tablas.equipos_identificadores.length, 0, 'el IMEI queda libre');
  assert.equal(ctx.db.tablas.productos_servicios.find((p) => p.id === ctx.usado.id).stockActual, 1);
  assert.equal(ctx.db.tablas.anticipos_cliente[0].anulado, true);
  const [revAnt] = asientos(ctx.db, 'REVERSO_ANTICIPO_CLIENTE');
  assert.deepEqual(lineas(ctx.db, revAnt), [['1.1.04.001', 0, 250], ['2.1.05.001', 250, 0]]);
  assert.equal(ctx.db.tablas.equipos_tradein[0].estado, 'ANULADO');
  await assert.rejects(ti.anularTradeIn(ctx.db, { empresaId: 1, id: t.id, motivo: 'otra vez' }), /ya está anulado/);
});

test('no se anula si el equipo ya se vendió o hay una liquidación vigente', async () => {
  const ctx = await sembrar();
  const t = await ti.registrarTradeIn(ctx.db, { empresaId: 1, datos: datosTradeIn(ctx) });
  const liq = await ctx.db.liquidaciones_compra.create({ data: { empresaId: 1, numeroLiquidacion: '001-001-000000003', anulada: false } });
  await ctx.db.equipos_tradein.update({ where: { id: t.id }, data: { liquidacionId: liq.id } });
  await assert.rejects(ti.anularTradeIn(ctx.db, { empresaId: 1, id: t.id, motivo: 'x' }), /liquidación de compra 001-001-000000003/);
  await ctx.db.liquidaciones_compra.update({ where: { id: liq.id }, data: { anulada: true } });
  await ctx.db.equipos.update({ where: { id: t.equipoId }, data: { estado: 'VENDIDO' } });
  await assert.rejects(ti.anularTradeIn(ctx.db, { empresaId: 1, id: t.id, motivo: 'x' }), /ya no está en stock/);
});

// ─── Reacondicionamiento ─────────────────────────────────────────────────────
test('reacondicionamiento: repuesto sale del inventario y suma al costo; termina como reacondicionado', async () => {
  const ctx = await sembrar();
  const t = await ti.registrarTradeIn(ctx.db, { empresaId: 1, datos: datosTradeIn(ctx) });
  const id = t.equipoId;

  await assert.rejects(ti.agregarCostoReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, datos: { tipo: 'SERVICIO', monto: 10, descripcion: 'x' } }), /Primero pase/);
  await ti.iniciarReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, usuarioId: 7 });
  assert.equal(ctx.db.tablas.equipos[0].estado, 'EN_REACONDICIONAMIENTO');
  await assert.rejects(ti.iniciarReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id }), /Solo un equipo en stock/);

  await assert.rejects(ti.agregarCostoReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, datos: { tipo: 'REPUESTO', productoId: ctx.usado.id, cantidad: 1 } }), /IMEI \/ serie/);
  await assert.rejects(ti.agregarCostoReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, datos: { tipo: 'REPUESTO', productoId: ctx.pantalla.id, cantidad: 9 } }), /Stock insuficiente/);
  await ti.agregarCostoReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, usuarioId: 7, datos: { tipo: 'REPUESTO', productoId: ctx.pantalla.id, cantidad: 1 } });
  await assert.rejects(ti.agregarCostoReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, datos: { tipo: 'SERVICIO', monto: 15 } }), /Describa/);
  await ti.agregarCostoReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, datos: { tipo: 'SERVICIO', monto: 15, descripcion: 'Mano de obra' } });

  const eqp = ctx.db.tablas.equipos[0];
  assert.equal(Number(eqp.costo), 305);
  assert.equal(Number(eqp.costoReparaciones), 55);
  const pant = ctx.db.tablas.productos_servicios.find((p) => p.id === ctx.pantalla.id);
  assert.equal(pant.stockActual, 4);
  // El valor de la pantalla pasa al producto del equipo (2 unidades: 275 → 295).
  assert.equal(ctx.db.tablas.productos_servicios.find((p) => p.id === ctx.usado.id).costoUnitario, 295);

  await assert.rejects(ti.terminarReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, datos: {} }), /grado/);
  await ti.terminarReacondicionamiento(ctx.db, { empresaId: 1, equipoId: id, datos: { grado: 'A', precioSugerido: 420 } });
  const fin = ctx.db.tablas.equipos[0];
  assert.equal(fin.estado, 'EN_STOCK');
  assert.equal(fin.condicion, 'REACONDICIONADO');
  assert.equal(fin.grado, 'A');
  assert.equal(fin.precioSugerido, 420);
  const tipos = ctx.db.tablas.equipos_eventos.map((e) => e.tipo);
  assert.deepEqual(tipos.slice(-4), ['REACOND_INICIO', 'REACOND_COSTO', 'REACOND_COSTO', 'REACOND_FIN']);

  // Con costos de reacondicionamiento ya no se anula el trade-in.
  await assert.rejects(ti.anularTradeIn(ctx.db, { empresaId: 1, id: t.id, motivo: 'x' }), /reacondicionamiento registrados/);
});

test('terminar sin reacondicionar conserva la condición', async () => {
  const ctx = await sembrar();
  const t = await ti.registrarTradeIn(ctx.db, { empresaId: 1, datos: datosTradeIn(ctx, { destino: 'REACONDICIONAMIENTO' }) });
  await ti.terminarReacondicionamiento(ctx.db, { empresaId: 1, equipoId: t.equipoId, datos: { reacondicionado: false } });
  const e = ctx.db.tablas.equipos[0];
  assert.equal(e.estado, 'EN_STOCK');
  assert.equal(e.condicion, 'USADO');
});

test('costo promedio', () => {
  assert.equal(ti.costoPromedio(0, 0, 1, 250), 250);
  assert.equal(ti.costoPromedio(3, 100, 1, 300), 150);
});

// ─── Anticipo del cliente aplicado en la factura (2026-12-20) ────────────────
const anticiposCliente = require('../utils/anticiposCliente');

test('anticipo de orden: se aplica como SRI 15, baja el saldo, se revierte y solo se devuelve sin uso', async () => {
  const ctx = await sembrar();
  const anticipo = await anticiposCliente.crearAnticipoCliente(ctx.db, {
    empresaId: 1, clienteId: ctx.cliente.id, nombreCliente: 'MARIA LOPEZ', monto: 30, metodoPago: 'efectivo', ordenServicioId: 9,
  });
  assert.equal(anticipo.ordenServicioId, 9);
  assert.deepEqual(lineas(ctx.db, asientos(ctx.db, 'ANTICIPO_CLIENTE')[0]), [['1.1.01.001', 30, 0], ['2.1.05.001', 0, 30]]);

  // Otro cliente, saldo insuficiente y duplicado.
  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, [{ anticipoId: anticipo.id, total: 10 }], { identificacionComprador: '1100000001' }), /MARIA LOPEZ/);
  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, [{ anticipoId: anticipo.id, total: 31 }], { identificacionComprador: '1104567890' }), /no alcanza/);
  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, [{ anticipoId: anticipo.id, total: 5 }, { anticipoId: anticipo.id, total: 5 }], { identificacionComprador: '1104567890' }), /dos veces/);

  const pagos = [{ formaPago: '01', uid: '01', total: 20 }, { uid: 'TI', formaPago: '15', anticipoId: anticipo.id, total: 25, bancoId: 3 }];
  const prep = await ti.prepararCompensacionTradeIn(ctx.db, 1, pagos, { identificacionComprador: '1104567890' });
  assert.equal(prep.hay, true);
  assert.equal(prep.pagos[0], pagos[0]);
  assert.equal(prep.pagos[1].formaPago, '15');
  assert.equal(prep.pagos[1].uid, 'ANT');
  assert.equal(prep.pagos[1].bancoId, undefined);

  const factura = await ctx.db.facturas.create({ data: { empresaId: 1, numeroFactura: '001-001-000000020', importeTotal: 45, clienteId: ctx.cliente.id } });
  const [cobro] = await ti.aplicarCompensacionTradeIn(ctx.db, { empresaId: 1, factura, compensaciones: prep.compensaciones });
  assert.equal(cobro.anticipoId, anticipo.id);
  assert.equal(cobro.tradeInId, null);
  assert.equal(ctx.db.tablas.anticipos_cliente[0].saldoPendiente, 5);
  assert.deepEqual(lineas(ctx.db, asientos(ctx.db, 'COBRO')[0]), [['2.1.05.001', 25, 0], ['1.1.03.001', 0, 25]]);

  // Con una parte usada no se puede devolver (el reverso sería por el total).
  await assert.rejects(anticiposCliente.anularAnticipoCliente(ctx.db, { empresaId: 1, anticipoId: anticipo.id, motivo: 'x' }), /ya se aplicaron \$25\.00/);

  assert.equal(await ti.revertirCompensacionTradeIn(ctx.db, { empresaId: 1, facturaId: factura.id }), 1);
  assert.equal(ctx.db.tablas.anticipos_cliente[0].saldoPendiente, 30);

  await anticiposCliente.anularAnticipoCliente(ctx.db, { empresaId: 1, anticipoId: anticipo.id, motivo: 'retira sin reparar' });
  assert.equal(ctx.db.tablas.anticipos_cliente[0].anulado, true);
  assert.equal(ctx.db.tablas.anticipos_cliente[0].saldoPendiente, 0);
  await assert.rejects(ti.prepararCompensacionTradeIn(ctx.db, 1, [{ anticipoId: anticipo.id, total: 1 }], { identificacionComprador: '1104567890' }), /anulado/);
});

test('el saldo de un trade-in no se aplica por su anticipo directamente', async () => {
  const ctx = await sembrar();
  const t = await ti.registrarTradeIn(ctx.db, { empresaId: 1, datos: datosTradeIn(ctx) });
  await assert.rejects(
    ti.prepararCompensacionTradeIn(ctx.db, 1, [{ anticipoId: t.anticipoId, total: 10 }], { identificacionComprador: '1104567890' }),
    /aplíquelo como trade-in/,
  );
});

test('resumen de anticipos: total y saldo sin los anulados', () => {
  const r = anticiposCliente.resumenAnticipos([
    { id: 1, numero: 'A1', monto: 20, saldoPendiente: 5, metodoPago: 'efectivo', anulado: false },
    { id: 2, numero: 'A2', monto: 10, saldoPendiente: 0, metodoPago: 'efectivo', anulado: true },
  ]);
  assert.equal(r.total, 20);
  assert.equal(r.saldo, 5);
  assert.equal(r.lista.length, 2);
});

// Fase 1 del módulo Equipos: IMEI/serie en compras y ventas, garantía en la
// factura (utils/equiposVenta.js + <detallesAdicionales> en utils/sri.js).
// BD simulada en memoria: no se toca ninguna base real ni el SRI.
const test = require('node:test');
const assert = require('node:assert/strict');
const sri = require('../utils/sri');
const ev = require('../utils/equiposVenta');
const eqInv = require('../utils/equiposInventario');
const { imeiValido } = require('../utils/equipos');

// ─── BD falsa en memoria ─────────────────────────────────────────────────────
function crearBD() {
  const tablas = {};
  const seq = {};
  const filas = (t) => (tablas[t] = tablas[t] || []);
  const coincide = (fila, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return v.some((w) => coincide(fila, w));
    if (k === 'NOT') return !coincide(fila, v);
    const val = fila[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v && !v.in.includes(val)) return false;
      if ('not' in v && val === v.not) return false;
      return true;
    }
    return val === v || (v === null && val === undefined);
  });
  const incluir = (f, inc) => {
    const out = { ...f };
    if (inc?.tipo) out.tipo = filas('equipos_tipos').find((t) => t.id === f.equipoTipoId) || null;
    if (inc?.idents) out.idents = filas('equipos_identificadores').filter((i) => i.equipoId === f.id).map((i) => ({ ...i }));
    return out;
  };
  const modelo = (t) => ({
    findFirst: async ({ where, include, select } = {}) => {
      const f = filas(t).find((x) => coincide(x, where));
      return f ? incluir(f, include || select) : null;
    },
    findUnique: async ({ where }) => {
      const f = filas(t).find((x) => coincide(x, where));
      return f ? { ...f } : null;
    },
    findMany: async ({ where, include, select } = {}) => filas(t).filter((x) => coincide(x, where)).map((f) => incluir(f, include || select)),
    count: async ({ where } = {}) => filas(t).filter((x) => coincide(x, where)).length,
    create: async ({ data }) => {
      seq[t] = (seq[t] || 0) + 1;
      if (t === 'equipos_identificadores' && filas(t).some((f) => f.empresaId === data.empresaId && f.valor === data.valor)) {
        const e = new Error('unique'); e.code = 'P2002'; throw e;
      }
      const fila = { id: seq[t], createdAt: new Date(), ...data };
      filas(t).push(fila);
      return { ...fila };
    },
    createMany: async ({ data }) => { for (const d of data) await modelo(t).create({ data: d }); return { count: data.length }; },
    update: async ({ where, data }) => {
      const f = filas(t).find((x) => x.id === where.id);
      Object.assign(f, data);
      return { ...f };
    },
    updateMany: async ({ where, data }) => {
      const lista = filas(t).filter((x) => coincide(x, where));
      lista.forEach((f) => Object.assign(f, data));
      return { count: lista.length };
    },
    deleteMany: async ({ where }) => {
      const antes = filas(t).length;
      tablas[t] = filas(t).filter((x) => !coincide(x, where));
      return { count: antes - tablas[t].length };
    },
  });
  const db = { tablas };
  for (const t of ['configuracion_sistema', 'productos_servicios', 'equipos', 'equipos_identificadores',
    'equipos_eventos', 'equipos_tipos', 'clientes', 'facturas_compra', 'codigos_compra_alternos']) db[t] = modelo(t);
  return db;
}

// IMEI válido (Luhn) a partir de 14 dígitos.
function imei(base14) {
  for (let d = 0; d <= 9; d++) {
    const v = `${base14}${d}`;
    if (imeiValido(v)) return v;
  }
  throw new Error('sin dígito');
}

const CONFIG = {
  ruc: '1790012345001', ambiente: 1, establecimiento: '001', puntoEmision: '001',
  razonSocial: 'CELULARES DEL SUR S.A.', nombreComercial: 'CELUSUR', dirMatriz: 'Av. Universitaria y Mercadillo, Loja',
  obligadoContabilidad: true,
};
const FECHA = new Date('2026-12-18T15:00:00Z');

async function sembrar({ habilitado = true, opciones = {} } = {}) {
  const db = crearBD();
  await db.configuracion_sistema.create({ data: { empresaId: 1, equiposHabilitado: habilitado, equiposOpciones: opciones } });
  const tipo = await db.equipos_tipos.create({ data: { empresaId: 1, nombre: 'Celulares', garantiaMesesNuevo: 12, garantiaMesesReacond: 3,
    identificadores: [{ clave: 'imei1', etiqueta: 'IMEI 1', obligatorio: true, validacion: 'imei' }, { clave: 'imei2', etiqueta: 'IMEI 2', validacion: 'imei' }] } });
  const prod = await db.productos_servicios.create({ data: { empresaId: 1, codigoPrincipal: 'A15', nombre: 'Samsung A15', controlSerie: true, activo: true } });
  const otro = await db.productos_servicios.create({ data: { empresaId: 1, codigoPrincipal: 'FUNDA', nombre: 'Funda', controlSerie: false, activo: true } });
  const unidad = async (base, extra = {}) => {
    const v = imei(base);
    const e = await db.equipos.create({ data: { empresaId: 1, equipoTipoId: tipo.id, productoId: prod.id, identificadorPrincipal: v,
      propietario: 'EMPRESA', estado: 'EN_STOCK', condicion: 'NUEVO', grado: null, ...extra } });
    await db.equipos_identificadores.create({ data: { empresaId: 1, equipoId: e.id, tipo: 'imei1', valor: v } });
    return { ...e, imei: v };
  };
  return { db, tipo, prod, otro, unidad };
}

const linea = (extra) => ({ codigoPrincipal: 'A15', descripcion: 'Samsung A15 128GB', cantidad: 1, precioUnitario: 180, descuento: 0, ivaPorcentaje: 15, ...extra });

// ─── XML ─────────────────────────────────────────────────────────────────────
const xmlFactura = (detalles, extra = {}) => sri.generarXMLFactura({
  claveAcceso: '1'.repeat(49), secuencial: '000000001', fechaEmision: new Date('2026-12-18T12:00:00'),
  tipoIdentificacionComprador: '05', identificacionComprador: '1712345678', razonSocialComprador: 'JUAN PEREZ',
  detalles, pagos: [{ formaPago: 'Efectivo', total: 1 }], ...extra,
}, CONFIG).xml;

test('XML: sin detallesAdicionales la factura no lleva la etiqueta', () => {
  const xml = xmlFactura([linea()]);
  assert.doesNotMatch(xml, /detallesAdicionales/);
});

test('XML: <detallesAdicionales> va entre precioTotalSinImpuesto e impuestos, máximo 3', () => {
  const xml = xmlFactura([linea({ detallesAdicionales: [
    { nombre: 'IMEI', valor: '356938035643809' },
    { nombre: 'Garantia', valor: '12 meses, hasta 18/12/2027' },
    { nombre: 'Condicion', valor: 'Reacondicionado\ngrado A' },
    { nombre: 'Sobra', valor: 'no va' },
  ] })]);
  assert.match(xml, /<precioTotalSinImpuesto>180\.00<\/precioTotalSinImpuesto>\s*<detallesAdicionales>\s*<detAdicional nombre="IMEI" valor="356938035643809"\/>\s*<detAdicional nombre="Garantia" valor="12 meses, hasta 18\/12\/2027"\/>\s*<detAdicional nombre="Condicion" valor="Reacondicionado grado A"\/>\s*<\/detallesAdicionales>\s*<impuestos>/);
  assert.doesNotMatch(xml, /Sobra/);
});

test('XML: camposAdicionales (Garantia) va en infoAdicional antes del RUC Proveedor', () => {
  const xml = xmlFactura([linea()], { camposAdicionales: [{ nombre: 'Garantia', valor: 'Otorgada por CELUSUR' }] });
  assert.match(xml, /<campoAdicional nombre="Garantia">Otorgada por CELUSUR<\/campoAdicional>\s*<campoAdicional nombre="RUC Proveedor">/);
});

// ─── Venta ───────────────────────────────────────────────────────────────────
test('módulo apagado: los detalles quedan exactamente iguales', async () => {
  const { db } = await sembrar({ habilitado: false });
  const detalles = [linea({ series: ['123'] })];
  const r = await ev.prepararSeriesVenta(db, 1, detalles, { config: CONFIG, fecha: FECHA });
  assert.equal(r.detalles, detalles);
  assert.equal(r.hayEquipos, false);
  assert.deepEqual(r.camposAdicionales, []);
});

test('venta sin productos con serie: sin cambios', async () => {
  const { db } = await sembrar();
  const detalles = [linea({ codigoPrincipal: 'FUNDA', descripcion: 'Funda' })];
  const r = await ev.prepararSeriesVenta(db, 1, detalles, { config: CONFIG, fecha: FECHA });
  assert.equal(r.detalles, detalles);
  assert.equal(r.hayEquipos, false);
});

test('producto con control de serie sin IMEI: error claro', async () => {
  const { db } = await sembrar();
  await assert.rejects(ev.prepararSeriesVenta(db, 1, [linea()], { config: CONFIG, fecha: FECHA }), /se vende con IMEI\/serie/);
});

test('la cantidad debe coincidir con el número de IMEI', async () => {
  const { db, unidad } = await sembrar();
  const u = await unidad('35693803564380');
  await assert.rejects(ev.prepararSeriesVenta(db, 1, [linea({ cantidad: 2, series: [u.imei] })], { config: CONFIG, fecha: FECHA }), /cantidad \(2\)/);
});

test('venta válida: IMEI, garantía por unidad y campo Garantia de la factura', async () => {
  const { db, unidad } = await sembrar();
  const a = await unidad('35693803564380');
  const b = await unidad('35693803564381', { condicion: 'REACONDICIONADO', grado: 'A' });
  const r = await ev.prepararSeriesVenta(db, 1, [linea({ cantidad: 2, series: [a.imei, ` ${b.imei} `] }), linea({ codigoPrincipal: 'FUNDA' })], { config: CONFIG, fecha: FECHA });
  assert.equal(r.hayEquipos, true);
  const d = r.detalles[0];
  assert.deepEqual(d.detallesAdicionales[0], { nombre: 'IMEI', valor: `${a.imei}, ${b.imei}` });
  assert.equal(d.detallesAdicionales[1].nombre, 'Garantia');
  assert.equal(d.detallesAdicionales[1].valor, '12 meses, hasta 18/12/2027; 3 meses, hasta 18/03/2027');
  assert.deepEqual(d.detallesAdicionales[2], { nombre: 'Condicion', valor: 'Reacondicionado grado A' });
  assert.deepEqual(d.equiposVendidos.map((u) => u.id), [a.id, b.id]);
  assert.equal(r.detalles[1].detallesAdicionales, undefined);
  assert.equal(r.camposAdicionales.length, 1);
  assert.equal(r.camposAdicionales[0].nombre, 'Garantia');
  assert.match(r.camposAdicionales[0].valor, /Otorgada por CELUSUR .*Válida en Av\. Universitaria y Mercadillo, Loja con esta factura\./);
  assert.ok(r.camposAdicionales[0].valor.length <= 300);
});

test('garantías apagadas: solo el IMEI, sin campo Garantia', async () => {
  const { db, unidad } = await sembrar({ opciones: { garantiasHabilitado: false } });
  const a = await unidad('35693803564380');
  const r = await ev.prepararSeriesVenta(db, 1, [linea({ series: [a.imei] })], { config: CONFIG, fecha: FECHA });
  assert.deepEqual(r.detalles[0].detallesAdicionales.map((x) => x.nombre), ['IMEI']);
  assert.deepEqual(r.camposAdicionales, []);
});

test('no se vende un IMEI vendido, de cliente, repetido o inexistente', async () => {
  const { db, unidad } = await sembrar();
  const vendido = await unidad('35693803564380', { estado: 'VENDIDO' });
  const deCliente = await unidad('35693803564381', { propietario: 'CLIENTE', estado: 'EN_TALLER' });
  const libre = await unidad('35693803564382');
  const prep = (series) => ev.prepararSeriesVenta(db, 1, [linea({ cantidad: series.length, series })], { config: CONFIG, fecha: FECHA });
  await assert.rejects(prep([vendido.imei]), /no está disponible/);
  await assert.rejects(prep([deCliente.imei]), /equipo de cliente/);
  await assert.rejects(prep([libre.imei, libre.imei]), /repetido/);
  await assert.rejects(prep(['999999999999999']), /no está registrado/);
});

test('más de 300 caracteres de IMEI en una línea: pide dividirla', async () => {
  const { db, unidad } = await sembrar();
  const series = [];
  for (let i = 0; i < 19; i++) series.push((await unidad(`356938035643${String(i).padStart(2, '0')}`)).imei);
  await assert.rejects(ev.prepararSeriesVenta(db, 1, [linea({ cantidad: 19, series })], { config: CONFIG, fecha: FECHA }), /Divida las unidades/);
});

test('se descarta equiposVendidos enviado por el cliente', async () => {
  const { db } = await sembrar();
  const r = await ev.prepararSeriesVenta(db, 1, [linea({ codigoPrincipal: 'FUNDA', equiposVendidos: [{ id: 1 }], detallesAdicionales: [{ nombre: 'x', valor: 'y' }] })], { config: CONFIG, fecha: FECHA });
  assert.equal(r.detalles[0].equiposVendidos, undefined);
  assert.equal(r.detalles[0].detallesAdicionales, undefined);
  assert.equal(ev.equiposDeDetalles(r.detalles).length, 0);
});

test('vender marca VENDIDO con cliente y garantía; otra caja no puede vender el mismo; anular devuelve a stock', async () => {
  const { db, unidad } = await sembrar();
  const cli = await db.clientes.create({ data: { empresaId: 1, identificacion: '1712345678' } });
  const a = await unidad('35693803564380');
  const { detalles } = await ev.prepararSeriesVenta(db, 1, [linea({ series: [a.imei] })], { config: CONFIG, fecha: FECHA });
  const venta = { empresaId: 1, detalles, documentoTipo: 'FACTURA', documentoId: 50, numero: '001-001-000000050', fecha: FECHA,
    comprador: { identificacion: '1712345678', razonSocial: 'JUAN' }, usuarioId: 1 };
  assert.equal(await ev.aplicarVentaSeries(db, venta), 1);
  const eq = db.tablas.equipos.find((e) => e.id === a.id);
  assert.equal(eq.estado, 'VENDIDO');
  assert.equal(eq.clienteId, cli.id);
  assert.equal(eq.garantiaHasta.toISOString().slice(0, 10), '2027-12-18');
  assert.ok(db.tablas.equipos_eventos.some((e) => e.tipo === 'VENTA' && e.documentoId === 50 && e.documentoTipo === 'FACTURA'));

  await assert.rejects(ev.aplicarVentaSeries(db, { ...venta, documentoId: 51 }), /ya no está disponible/);

  assert.equal(await ev.revertirVentaSeries(db, { empresaId: 1, detalles, documentoTipo: 'FACTURA', documentoId: 50, motivo: 'error' }), 1);
  assert.equal(eq.estado, 'EN_STOCK');
  assert.equal(eq.clienteId, null);
  assert.equal(eq.garantiaHasta, null);
  assert.ok(db.tablas.equipos_eventos.some((e) => e.tipo === 'ANULACION_VENTA' && e.documentoId === 50));
});

// ─── Compras ─────────────────────────────────────────────────────────────────
test('registrar IMEI desde una compra: costo por unidad, tope por cantidad y anulación', async () => {
  const { db, prod, tipo } = await sembrar();
  await db.productos_servicios.update({ where: { id: prod.id }, data: { equipoTipoId: tipo.id } });
  const compra = { id: 7, anulada: false, numeroFactura: '001-002-000000123', razonSocialProveedor: 'DISTRIBUIDORA',
    detalles: [{ productoId: prod.id, descripcion: 'Samsung A15', cantidad: 2, precioUnitario: 150, descuento: 10, subtotal: 290 }] };
  const i1 = imei('35693803564380');
  const i2 = imei('35693803564381');
  const i3 = imei('35693803564382');
  const creados = await ev.registrarSeriesCompra(db, { empresaId: 1, compra, lineaIndex: 0, series: [`${i1} / ${i2}`, i3], usuarioId: 1 });
  assert.equal(creados.length, 2);
  assert.equal(creados[0].costo, 145);
  assert.equal(creados[0].origen, 'COMPRA');
  assert.equal(creados[0].compraId, 7);
  assert.deepEqual(db.tablas.equipos_identificadores.filter((x) => x.equipoId === creados[0].id).map((x) => x.valor), [i1, i2]);
  assert.ok(db.tablas.equipos_eventos.some((e) => e.equipoId === creados[0].id && e.tipo === 'INGRESO' && e.documentoTipo === 'COMPRA' && e.documentoId === 7));

  await assert.rejects(ev.registrarSeriesCompra(db, { empresaId: 1, compra, lineaIndex: 0, series: [imei('35693803564383')] }), /ya hay 2 registrada/);
  await assert.rejects(ev.registrarSeriesCompra(db, { empresaId: 1, compra: { ...compra, id: 8 }, lineaIndex: 0, series: [i3] }), /ya está registrado/);

  // Una unidad vendida bloquea la anulación de la compra.
  db.tablas.equipos.find((e) => e.id === creados[1].id).estado = 'VENDIDO';
  await assert.rejects(ev.darDeBajaUnidadesCompra(db, { empresaId: 1, compraId: 7 }), /ya no está en stock/);

  db.tablas.equipos.find((e) => e.id === creados[1].id).estado = 'EN_STOCK';
  assert.equal(await ev.darDeBajaUnidadesCompra(db, { empresaId: 1, compraId: 7 }), 2);
  assert.ok(db.tablas.equipos.filter((e) => e.compraId === 7).every((e) => e.estado === 'BAJA'));
  // Los IMEI quedan libres para registrarlos de nuevo.
  assert.equal(db.tablas.equipos_identificadores.filter((x) => [i1, i2, i3].includes(x.valor)).length, 0);
});

test('texto de garantía: reemplaza datos y nunca pasa de 300 caracteres', () => {
  const corto = ev.textoGarantiaFactura('Por {empresa} en {direccion}.', { empresa: 'CELUSUR', direccion: 'Loja' });
  assert.equal(corto, 'Por CELUSUR en Loja.');
  const largo = ev.textoGarantiaFactura('{empresa} '.padEnd(250, 'x') + ' {direccion}', { empresa: 'E', direccion: 'D'.repeat(200) });
  assert.ok(largo.length <= 300);
  assert.match(largo, /…$/);
});

// ─── IMEI pendientes de compras (buzón) y bajas por unidad ───────────────────

test('compras del buzón: la línea sin producto enlazado se resuelve por código o alias y queda pendiente de IMEI', async () => {
  const { db, prod, tipo } = await sembrar();
  await db.productos_servicios.update({ where: { id: prod.id }, data: { equipoTipoId: tipo.id } });
  await db.codigos_compra_alternos.create({ data: { empresaId: 1, codigo: 'SM-A155', productoId: prod.id, unidadesEquivalentes: 1 } });
  const buzon = await db.facturas_compra.create({ data: {
    empresaId: 1, anulada: false, numeroFactura: '001-001-000000555', razonSocialProveedor: 'MAYORISTA', fechaEmision: new Date(), origenRegistro: 'BUZON_SRI',
    detalles: [
      { codigoPrincipal: 'A15', descripcion: 'SAMSUNG A15 128GB', cantidad: 2, precioUnitario: 150, subtotal: 300 },
      { codigoPrincipal: 'FUNDA', descripcion: 'Funda', cantidad: 5, precioUnitario: 2, subtotal: 10 },
      { codigoPrincipal: 'SM-A155', descripcion: 'SAMSUNG A15 (código proveedor)', cantidad: 1, precioUnitario: 150, subtotal: 150 },
      { codigoPrincipal: 'XYZ', descripcion: 'Desconocido', cantidad: 1, precioUnitario: 9, subtotal: 9 },
    ] } });
  await db.facturas_compra.create({ data: { empresaId: 1, anulada: true, numeroFactura: 'ANULADA', fechaEmision: new Date(), detalles: [{ codigoPrincipal: 'A15', cantidad: 3 }] } });

  let r = await eqInv.comprasPendientesImei(db, 1, {});
  assert.equal(r.compras.length, 1);
  assert.equal(r.unidadesFaltantes, 3);
  assert.deepEqual(r.compras[0].lineas.map((l) => [l.index, l.productoId, l.faltan, l.enlazado]), [[0, prod.id, 2, false], [2, prod.id, 1, false]]);

  // Se registra sobre la línea sin productoId: el producto lo pone el servidor.
  const creados = await ev.registrarSeriesCompra(db, { empresaId: 1, compra: buzon, lineaIndex: 0, series: [imei('35693803564390'), imei('35693803564391')] });
  assert.ok(creados.every((e) => e.productoId === prod.id && e.equipoTipoId === tipo.id && e.costo === 150));
  await ev.registrarSeriesCompra(db, { empresaId: 1, compra: buzon, lineaIndex: 2, series: [imei('35693803564392')] });
  // Una línea que no es de ningún producto no se puede registrar.
  await assert.rejects(ev.registrarSeriesCompra(db, { empresaId: 1, compra: buzon, lineaIndex: 3, series: [imei('35693803564393')] }), /no corresponde a ningún producto/);

  r = await eqInv.comprasPendientesImei(db, 1, {});
  assert.equal(r.compras.length, 0);
  const lineas = await eqInv.lineasSerieCompra(db, 1, buzon);
  assert.deepEqual(lineas.map((l) => [l.index, l.registradas, l.faltan]), [[0, 2, 0], [2, 1, 0]]);
});

test('sin productos con IMEI no hay nada pendiente', async () => {
  const { db, prod } = await sembrar();
  await db.productos_servicios.update({ where: { id: prod.id }, data: { controlSerie: false } });
  const r = await eqInv.comprasPendientesImei(db, 1, {});
  assert.equal(r.sinProductosSerie, true);
});

test('baja por unidad: exige marcar las unidades, valida estado y producto, y la anulación las devuelve', async () => {
  const { db, prod, otro, unidad } = await sembrar();
  const u1 = await unidad('35693803564400');
  const u2 = await unidad('35693803564401');
  const vendida = await unidad('35693803564402', { estado: 'VENDIDO' });
  const p = { ...prod, stockActual: 3 }; // 2 con IMEI en stock + 1 sin registrar
  const item = (extra) => ({ productoId: prod.id, cantidad: 1, ...extra });

  // 1 unidad del stock sin IMEI puede salir sin marcar; 2 no.
  assert.equal((await eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item()], productos: [p] })).size, 0);
  await assert.rejects(eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item({ cantidad: 2 })], productos: [p] }), /solo 1 del stock no tienen IMEI/);
  await assert.rejects(eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item({ cantidad: 2 })], productos: [{ ...p, stockActual: 2 }] }), /marque qué unidades/);
  await assert.rejects(eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item({ cantidad: 1.5, equipos: [u1.id] })], productos: [p] }), /número entero/);
  await assert.rejects(eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item({ equipos: [u1.id, u2.id] })], productos: [p] }), /marcó 2 unidades/);
  await assert.rejects(eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item({ equipos: [vendida.id] })], productos: [p] }), /no está en stock/);
  await assert.rejects(eqInv.prepararBajaSeries(db, { empresaId: 1, items: [{ productoId: otro.id, cantidad: 1, equipos: [u1.id] }], productos: [{ ...otro, controlSerie: true }] }), /no es de Funda/);

  const mapa = await eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item({ cantidad: 2, equipos: [u1.id, u2.id] })], productos: [p] });
  const series = mapa.get(prod.id);
  assert.deepEqual(series, [{ equipoId: u1.id, identificador: u1.imei }, { equipoId: u2.id, identificador: u2.imei }]);

  assert.equal(await eqInv.aplicarBajaSeries(db, { empresaId: 1, bajaId: 9, numero: 'BAJ-000009', causa: 'Daño', series, usuarioId: 1 }), 2);
  assert.ok([u1.id, u2.id].every((id) => db.tablas.equipos.find((e) => e.id === id).estado === 'BAJA'));
  assert.equal(db.tablas.equipos_eventos.filter((e) => e.tipo === 'BAJA' && e.documentoTipo === 'BAJA_INVENTARIO' && e.documentoId === 9).length, 2);
  // Los IMEI no se liberan (el equipo existe y puede volver).
  assert.equal(db.tablas.equipos_identificadores.filter((x) => [u1.imei, u2.imei].includes(x.valor)).length, 2);
  // Otra baja con las mismas unidades: ya no están en stock.
  await assert.rejects(eqInv.aplicarBajaSeries(db, { empresaId: 1, bajaId: 10, numero: 'BAJ-000010', series }), /ya no está en stock/);

  // Una se vendió "a mano" después: al anular solo vuelve la que sigue de baja.
  db.tablas.equipos.find((e) => e.id === u2.id).estado = 'VENDIDO';
  assert.equal(await eqInv.revertirBajaSeries(db, { empresaId: 1, bajaId: 9, numero: 'BAJ-000009', items: [{ series }], motivo: 'error' }), 1);
  assert.equal(db.tablas.equipos.find((e) => e.id === u1.id).estado, 'EN_STOCK');
  assert.ok(db.tablas.equipos_eventos.some((e) => e.equipoId === u1.id && e.tipo === 'BAJA_ANULADA'));

  // Con el módulo apagado no se exige nada.
  db.tablas.configuracion_sistema[0].equiposHabilitado = false;
  assert.equal((await eqInv.prepararBajaSeries(db, { empresaId: 1, items: [item({ cantidad: 3 })], productos: [p] })).size, 0);
});

test('una unidad de compra dada de baja del inventario sigue contando en la línea', async () => {
  const { db, prod } = await sembrar();
  const compra = { id: 21, anulada: false, detalles: [{ productoId: prod.id, descripcion: 'A15', cantidad: 1, precioUnitario: 150, subtotal: 150 }] };
  const [u] = await ev.registrarSeriesCompra(db, { empresaId: 1, compra, lineaIndex: 0, series: [imei('35693803564410')] });
  await eqInv.aplicarBajaSeries(db, { empresaId: 1, bajaId: 1, numero: 'BAJ-1', series: [{ equipoId: u.id, identificador: u.identificadorPrincipal }] });
  await assert.rejects(ev.registrarSeriesCompra(db, { empresaId: 1, compra, lineaIndex: 0, series: [imei('35693803564411')] }), /ya hay 1 registrada/);
});

test('margen: el precio de venta de la unidad es neto del descuento de la línea (incluye el general prorrateado)', async () => {
  const { db, unidad } = await sembrar();
  await db.clientes.create({ data: { empresaId: 1, identificacion: '1712345678' } });
  const a = await unidad('35693803564380');
  const b = await unidad('35693803564398');
  // 2 unidades a $500 con $60 de descuento en la línea → $470 netos cada una.
  const { detalles } = await ev.prepararSeriesVenta(db, 1, [linea({ cantidad: 2, precioUnitario: 500, descuento: 60, series: [a.imei, b.imei] })], { config: CONFIG, fecha: FECHA });
  await ev.aplicarVentaSeries(db, { empresaId: 1, detalles, documentoTipo: 'FACTURA', documentoId: 60, numero: '001-001-000000060', fecha: FECHA,
    comprador: { identificacion: '1712345678', razonSocial: 'JUAN' }, usuarioId: 1 });
  const ventas = db.tablas.equipos_eventos.filter((e) => e.tipo === 'VENTA' && e.documentoId === 60);
  assert.equal(ventas.length, 2);
  for (const v of ventas) {
    assert.equal(Number(v.costo), 470);
    assert.equal(v.detalle.precioLista, 500);
    assert.equal(v.detalle.descuentoUnidad, 30);
  }
});

// Módulo Equipos, fase 5: equipos de clientes sin número de serie (código
// interno), página pública del estado de la orden, mantenimiento preventivo
// y reportes. Sin base de datos: BD simulada mínima por prueba.
const test = require('node:test');
const assert = require('node:assert/strict');
const eq = require('../utils/equipos');
const { normalizarOpcionesEquipos } = require('../utils/equiposOpciones');
const { proximoMantenimientoAlEntregar } = require('../routes/servicioTecnico')._interno;
const { enmascarar, lineaDeTiempo } = require('../routes/consultaOrden')._interno;
const rep = require('../utils/equiposReportes');

const TIPO_PC = {
  id: 2,
  identificadores: [{ clave: 'serie', etiqueta: 'Serie', obligatorio: true, validacion: 'alfanumerico' }],
};
const TIPO_CEL = {
  id: 1,
  identificadores: [
    { clave: 'imei1', etiqueta: 'IMEI 1', obligatorio: true, validacion: 'imei' },
    { clave: 'serie', etiqueta: 'Serie', obligatorio: false, validacion: 'alfanumerico' },
  ],
};

// tx falsa para crearEquipo: guarda lo creado.
function txFalsa(tipo, identsExistentes = []) {
  const creados = { equipos: [], idents: [], eventos: [] };
  return {
    creados,
    equipos_tipos: { findFirst: async () => tipo },
    clientes: { findFirst: async () => ({ id: 7 }) },
    productos_servicios: { findFirst: async () => ({ id: 3 }) },
    equipos_identificadores: {
      findFirst: async ({ where }) => (identsExistentes.includes(where.valor) ? { id: 1 } : null),
      findMany: async ({ where }) => identsExistentes.filter((v) => where.valor.in.includes(v)).map((valor) => ({ valor, equipoId: 99 })),
      createMany: async ({ data }) => { creados.idents.push(...data); return { count: data.length }; },
    },
    equipos: { create: async ({ data }) => { const e = { id: 50, ...data }; creados.equipos.push(e); return e; } },
    equipos_eventos: { create: async ({ data }) => { creados.eventos.push(data); return data; } },
  };
}

test('sin serie: el identificador obligatorio deja de serlo y se agrega el código interno', () => {
  const r = eq.validarIdentificadores(TIPO_PC, {}, { codigoInterno: 'SS-ABCD2345' });
  assert.equal(r.principal, 'SS-ABCD2345');
  assert.deepEqual(r.valores, { interno: 'SS-ABCD2345' });
  assert.throws(() => eq.validarIdentificadores(TIPO_PC, {}), /Falta Serie/);
});

test('sin serie: si se escribió el IMEI, se valida y queda como principal', () => {
  const r = eq.validarIdentificadores(TIPO_CEL, { imei1: '490154203237518' }, { codigoInterno: 'SS-ZZZZ2222' });
  assert.equal(r.principal, '490154203237518');
  assert.equal(r.lista.length, 2);
  assert.throws(() => eq.validarIdentificadores(TIPO_CEL, { imei1: '490154203237519' }, { codigoInterno: 'SS-X' }), /no es válido/);
});

test('crearEquipo: equipo de cliente sin serie recibe un código SS- único', async () => {
  const tx = txFalsa(TIPO_PC);
  const e = await eq.crearEquipo(tx, 1, { equipoTipoId: 2, propietario: 'CLIENTE', clienteId: 7, estado: 'EN_TALLER', sinSerie: true, marca: 'Dell' }, 1);
  assert.match(e.identificadorPrincipal, /^SS-[A-Z2-9]{8}$/);
  assert.equal(tx.creados.idents[0].tipo, 'interno');
  assert.equal(tx.creados.idents[0].valor, e.identificadorPrincipal);
});

test('crearEquipo: el stock propio nunca entra sin serie', async () => {
  const tx = txFalsa(TIPO_PC);
  await assert.rejects(
    eq.crearEquipo(tx, 1, { equipoTipoId: 2, propietario: 'EMPRESA', sinSerie: true }, 1),
    /Falta Serie/,
  );
});

test('generarCodigoInterno reintenta si el código ya existe', async () => {
  let llamadas = 0;
  const tx = { equipos_identificadores: { findFirst: async () => (llamadas++ === 0 ? { id: 1 } : null) } };
  const c = await eq.generarCodigoInterno(tx, 1);
  assert.match(c, /^SS-/);
  assert.equal(llamadas, 2);
});

test('opciones: consulta pública y meses de mantenimiento con valores por defecto y límites', () => {
  const d = normalizarOpcionesEquipos({});
  assert.equal(d.consultaPublicaHabilitada, true);
  assert.equal(d.mesesMantenimientoPreventivo, 6);
  const o = normalizarOpcionesEquipos({ consultaPublicaHabilitada: false, mesesMantenimientoPreventivo: 99 });
  assert.equal(o.consultaPublicaHabilitada, false);
  assert.equal(o.mesesMantenimientoPreventivo, 60);
});

test('mantenimiento preventivo al entregar', () => {
  const ahora = new Date('2026-12-19T15:00:00Z');
  const cliente = { propietario: 'CLIENTE' };
  const mant = { tipo: 'MANTENIMIENTO', estado: 'LISTO', equipo: cliente };
  // Orden de mantenimiento: se agenda a N meses.
  assert.equal(proximoMantenimientoAlEntregar(mant, {}, { mesesMantenimientoPreventivo: 6 }, ahora).toISOString().slice(0, 10), '2027-06-19');
  // Opción en 0: no se agenda.
  assert.equal(proximoMantenimientoAlEntregar(mant, {}, { mesesMantenimientoPreventivo: 0 }, ahora), undefined);
  // Reparación sin fecha: no se toca.
  assert.equal(proximoMantenimientoAlEntregar({ ...mant, tipo: 'REPARACION' }, {}, {}, ahora), undefined);
  // Fecha elegida por el usuario, o vacía para no agendar.
  assert.equal(proximoMantenimientoAlEntregar(mant, { proximoMantenimiento: '2027-03-01' }, {}, ahora).toISOString().slice(0, 10), '2027-03-01');
  assert.equal(proximoMantenimientoAlEntregar(mant, { proximoMantenimiento: '' }, {}, ahora), null);
  assert.throws(() => proximoMantenimientoAlEntregar(mant, { proximoMantenimiento: '2026-01-01' }, {}, ahora), /pasada/);
  // Equipo de la empresa: nunca.
  assert.equal(proximoMantenimientoAlEntregar({ ...mant, equipo: { propietario: 'EMPRESA' } }, {}, {}, ahora), undefined);
});

test('consulta pública: enmascara cédula e IMEI', () => {
  assert.equal(enmascarar('1104359052'), '••••••9052');
  assert.equal(enmascarar('490154203237518'), '••••••7518');
  assert.equal(enmascarar('123'), '123');
});

test('consulta pública: línea de tiempo según el estado y el historial', () => {
  const recibido = new Date('2026-12-18T11:00:00Z');
  const orden = { estado: 'LISTO', recibidoEn: recibido, createdAt: recibido, listoEn: new Date('2026-12-19T10:00:00Z') };
  const eventos = [
    { tipo: 'CAMBIO_ESTADO_TALLER', detalle: { hacia: 'EN_DIAGNOSTICO' }, fecha: new Date('2026-12-18T12:00:00Z') },
    { tipo: 'REPARACION', detalle: { hacia: 'EN_REPARACION' }, fecha: new Date('2026-12-18T15:00:00Z') },
  ];
  const pasos = lineaDeTiempo(orden, eventos);
  assert.deepEqual(pasos.map((p) => p.hecho), [true, true, true, true, false]);
  assert.equal(pasos.find((p) => p.actual).clave, 'LISTO');
  assert.equal(pasos[1].fecha.toISOString(), '2026-12-18T12:00:00.000Z');
  assert.equal(pasos[3].fecha.toISOString(), '2026-12-19T10:00:00.000Z');
  const anulada = lineaDeTiempo({ ...orden, estado: 'ANULADA' }, []);
  assert.ok(anulada.every((p) => !p.hecho));
});

test('reportes: período por defecto, validación y rangos de antigüedad', () => {
  const p = rep.periodo('2026-12-01', '2026-12-31');
  assert.ok(p.desde < p.hasta);
  assert.throws(() => rep.periodo('2026-12-31', '2026-12-01'), /posterior/);
  assert.equal(rep.rangoAntiguedad(10), '0 a 30 días');
  assert.equal(rep.rangoAntiguedad(200), 'Más de 180 días');
  assert.equal(rep.formatearCelda(12.5, 'dinero'), '$12.50');
  assert.equal(rep.formatearCelda(null, 'dinero'), '');
});

test('reportes: cuadre de stock y stock agrupado', async () => {
  const db = {
    productos_servicios: {
      findMany: async ({ where }) => (where.controlSerie
        ? [{ id: 1, codigoPrincipal: 'A1', nombre: 'iPhone 13', stockActual: 3 }, { id: 2, codigoPrincipal: 'B2', nombre: 'Galaxy A15', stockActual: 1 }]
        : [{ id: 1, codigoPrincipal: 'A1', nombre: 'iPhone 13' }]),
    },
    equipos: {
      groupBy: async () => [{ productoId: 1, _count: { _all: 2 } }, { productoId: 2, _count: { _all: 1 } }],
      findMany: async () => [
        { productoId: 1, condicion: 'NUEVO', grado: null, costo: 500, estado: 'EN_STOCK' },
        { productoId: 1, condicion: 'NUEVO', grado: null, costo: 520, estado: 'EN_STOCK' },
        { productoId: 1, condicion: 'USADO', grado: 'B', costo: 300, estado: 'EN_REACONDICIONAMIENTO' },
      ],
    },
  };
  const cuadre = await rep.generarReporte(db, 1, 'cuadre');
  assert.equal(cuadre.filas[0].diferencia, 1);
  assert.equal(cuadre.filas[1].situacion, 'Cuadra');
  assert.deepEqual(cuadre.resumen[1], ['Productos que no cuadran', '1']);
  const stock = await rep.generarReporte(db, 1, 'stock');
  assert.equal(stock.filas.length, 2);
  const nuevos = stock.filas.find((f) => f.condicion === 'Nuevo');
  assert.equal(nuevos.unidades, 2);
  assert.equal(nuevos.costoPromedio, 510);
  assert.equal(stock.filas.find((f) => f.condicion === 'Usado').enReacond, 1);
  await assert.rejects(rep.generarReporte(db, 1, 'inexistente'), /no válido/);
});

test('reportes: margen por unidad toma la última venta y descarta las anuladas', async () => {
  const db = {
    equipos_eventos: {
      findMany: async () => [
        { equipoId: 10, documentoTipo: 'FACTURA', detalle: { numero: '001-001-000000001' }, costo: 700, createdAt: new Date('2026-12-05') },
        { equipoId: 10, documentoTipo: 'FACTURA', detalle: { numero: '001-001-000000009' }, costo: 650, createdAt: new Date('2026-12-10') },
        { equipoId: 11, documentoTipo: 'NOTA_VENTA', detalle: { numero: '000000003' }, costo: 400, createdAt: new Date('2026-12-11') },
      ],
    },
    // El equipo 11 volvió a stock (venta anulada): no aparece.
    equipos: { findMany: async () => [{ id: 10, productoId: 1, identificadorPrincipal: '490154203237518', condicion: 'REACONDICIONADO', grado: 'A', costo: 450, costoReparaciones: 50 }] },
    productos_servicios: { findMany: async () => [{ id: 1, codigoPrincipal: 'A1', nombre: 'iPhone 13' }] },
  };
  const r = await rep.generarReporte(db, 1, 'margen', { desde: '2026-12-01', hasta: '2026-12-31' });
  assert.equal(r.filas.length, 1);
  assert.equal(r.filas[0].precio, 650);
  assert.equal(r.filas[0].margen, 200);
  assert.equal(r.filas[0].documento, 'FAC 001-001-000000009');
});

test('opciones: formato de la orden impresa admite A5_DOBLE (2026-12-20)', () => {
  assert.equal(normalizarOpcionesEquipos({}).formatoOrdenImpresa, 'A4_MEDIA');
  assert.equal(normalizarOpcionesEquipos({ formatoOrdenImpresa: 'A5' }).formatoOrdenImpresa, 'A5');
  assert.equal(normalizarOpcionesEquipos({ formatoOrdenImpresa: 'A5_DOBLE' }).formatoOrdenImpresa, 'A5_DOBLE');
  assert.equal(normalizarOpcionesEquipos({ formatoOrdenImpresa: 'CARTA' }).formatoOrdenImpresa, 'A4_MEDIA');
});

test('reportes: rendimiento por técnico (2026-12-20)', () => {
  const { calcularRendimientoTecnicos } = rep;
  const d = (s) => new Date(`2026-12-${s}:00Z`);
  const ordenes = [
    // Ana: una a tiempo (6 h), una tarde (30 h), una en curso; mano de obra entregada.
    { id: 1, tipo: 'REPARACION', estado: 'ENTREGADO', tecnicoId: 1, recibidoEn: d('01T08:00'), listoEn: d('01T14:00'), fechaPromesa: d('02T00:00'),
      items: [{ tipo: 'MANO_OBRA', cantidad: 1, precioUnitario: 20 }, { tipo: 'REPUESTO', cantidad: 1, precioUnitario: 50 }] },
    { id: 2, tipo: 'REPARACION', estado: 'LISTO', tecnicoId: 1, recibidoEn: d('03T08:00'), listoEn: d('04T14:00'), fechaPromesa: d('04T08:00'), items: [] },
    { id: 3, tipo: 'REPARACION', estado: 'EN_REPARACION', tecnicoId: 1, recibidoEn: d('05T08:00'), items: [] },
    // Luis: no pudo reparar una; una anulada no cuenta.
    { id: 4, tipo: 'REPARACION', estado: 'ENTREGADO', tecnicoId: 2, recibidoEn: d('01T08:00'), listoEn: d('01T10:00'), items: [] },
    { id: 5, tipo: 'REPARACION', estado: 'ANULADA', tecnicoId: 2, recibidoEn: d('01T08:00'), items: [] },
    // Garantía de un equipo que antes reparó Luis: el reingreso es de Luis.
    { id: 6, tipo: 'GARANTIA', estado: 'RECIBIDO', tecnicoId: null, recibidoEn: d('10T08:00'), items: [] },
  ];
  const filas = calcularRendimientoTecnicos(ordenes, { 6: { id: 99, tecnicoId: 2 } }, { 1: 'Ana', 2: 'Luis' }, new Set([4]));
  const ana = filas.find((f) => f.tecnico === 'Ana');
  const luis = filas.find((f) => f.tecnico === 'Luis');
  const sin = filas.find((f) => f.tecnico === 'Sin asignar');
  assert.deepEqual(
    [ana.asignadas, ana.terminadas, ana.entregadas, ana.pendientes, ana.horasPromedio, ana.cumplimiento, ana.manoObra],
    [3, 2, 1, 1, 18, 50, 20],
  );
  assert.deepEqual([luis.asignadas, luis.noReparadas, luis.reingresos, luis.cumplimiento], [1, 1, 1, null]);
  assert.deepEqual([sin.asignadas, sin.pendientes], [1, 1]);
  assert.equal(filas[0].tecnico, 'Ana', 'ordenado por cantidad de órdenes');
});

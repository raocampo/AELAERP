const test = require('node:test');
const assert = require('node:assert/strict');
const { XMLParser } = require('fast-xml-parser');
const { calendario, periodoIvaTuristico, normalizarOpcionesIvaTuristico, validarContextoIvaTuristico, tarifaProductoTuristico } = require('../utils/ivaTuristico');
const { validarIvaFactura } = require('../utils/ivaFactura');
const sri = require('../utils/sri');
const { casillerosF104, basesNotaCreditoPorTarifa } = require('../routes/declaraciones');
const { resumenVentas } = require('../utils/resumenVentas');
const { parsearFacturaCompraDesdeXml } = require('../utils/importacionProductos');
const { parsearFacturaXML } = require('../utils/importarFacturasVentaXML');

const habilitacion = { establecimiento: '002', registroTurismo: 'REG-TEST', luaf: 'LUAF-TEST', desde: '2026-01-01', hasta: '2026-12-31', actividades: ['alojamiento', 'transporte_aereo'] };
const detalle = { codigoPrincipal: 'HOTEL', descripcion: 'Habitación', cantidad: 1, precioUnitario: 100, descuento: 0, ivaPorcentaje: 8 };
const config = { ruc: '1790000000001', razonSocial: 'TURISMO TEST', ambiente: 1, establecimiento: '002', puntoEmision: '001', dirMatriz: 'Quito' };
const emitirXml = (detalles = [detalle]) => sri.generarXMLFactura({ fechaEmision: new Date('2026-11-02T12:00:00Z'), tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999', razonSocialComprador: 'CONSUMIDOR FINAL', detalles }, config);
function dbCon({ opciones = { establecimientos: [habilitacion] }, actividad = 'alojamiento', tarifa = 15 } = {}) {
  return {
    configuracion_sistema: { findUnique: async ({ where }) => { assert.deepEqual(where, { empresaId: 5 }); return { ivaTuristicoOpciones: opciones }; } },
    productos_servicios: { findMany: async ({ where }) => { assert.equal(where.empresaId, 5); return actividad ? [{ codigoPrincipal: 'HOTEL', actividadTuristica: actividad, tarifaIva: tarifa }] : []; } },
  };
}

test('calendario solo habilita días expresos de decretos verificados, incluidos sus extremos', () => {
  for (const p of calendario.periodos) {
    assert.equal(periodoIvaTuristico(p.desde)?.decreto, p.decreto);
    assert.equal(periodoIvaTuristico(p.hasta)?.decreto, p.decreto);
    // Prensa solo mientras el Registro Oficial no publique el texto, y marcado.
    assert.match(p.fuente, p.fuenteOficialPendiente ? /^https:\/\/www\.eluniverso\.com\// : /^https:\/\/www\.(sri|registroficial)\.gob\.ec\//);
    for (const offset of [-1, 1]) {
      const d = new Date(offset === -1 ? p.desde : p.hasta); d.setUTCDate(d.getUTCDate() + offset);
      assert.equal(periodoIvaTuristico(d), null);
    }
  }
  assert.equal(periodoIvaTuristico('2026-12-25'), null);
  assert.equal(periodoIvaTuristico('2027-01-04'), null);
  assert.equal(periodoIvaTuristico('2026-02-31'), null);
});

test('IVA turístico exige habilitación válida, por establecimiento y actividad, desde la BD del tenant', async () => {
  const [d] = await validarContextoIvaTuristico(dbCon(), 5, [detalle], '2026-11-02', '002');
  assert.equal(d.ivaTuristico.decreto, '526');
  assert.equal(d.ivaTuristico.establecimiento, '002');
  assert.equal(d.ivaTuristico.actividad, 'alojamiento');
  assert.equal(detalle.ivaTuristico, undefined, 'no modifica la solicitud original');
  await assert.rejects(validarContextoIvaTuristico(dbCon(), 5, [detalle], '2026-11-02', '001'), /establecimiento 001/);
  await assert.rejects(validarContextoIvaTuristico(dbCon({ actividad: null }), 5, [{ ...detalle, actividadTuristica: 'alojamiento', ivaTuristico: d.ivaTuristico }], '2026-11-02', '002'), /catálogo/);
  await assert.rejects(validarContextoIvaTuristico(dbCon({ opciones: null }), 5, [detalle], '2026-11-02', '002'), /LUAF/);
  await assert.rejects(validarContextoIvaTuristico(dbCon({ opciones: { establecimientos: [{ ...habilitacion, hasta: '2026-10-31' }] } }), 5, [detalle], '2026-11-02', '002'), /vigentes/);
  await assert.rejects(validarContextoIvaTuristico(dbCon(), 5, [detalle], '2026-11-04', '002'), /no existe/);
});

test('un boleto aéreo usa la fecha del vuelo; otros servicios no pueden cambiar la fecha para eludir el calendario', async () => {
  const boleto = { ...detalle, fechaServicioTuristico: '2026-11-02' };
  const [validado] = await validarContextoIvaTuristico(dbCon({ actividad: 'transporte_aereo' }), 5, [boleto], '2026-10-20', '002');
  assert.equal(validado.ivaTuristico.fechaServicio, '2026-11-02');
  await assert.rejects(validarContextoIvaTuristico(dbCon(), 5, [boleto], '2026-10-20', '002'), /no existe/);
  await assert.rejects(validarContextoIvaTuristico(dbCon({ actividad: 'transporte_aereo' }), 5, [detalle], '2026-11-02', '002'), /fecha/);
});

test('configuración turística apagada por defecto y validada sin aceptar períodos inventados del cliente', () => {
  assert.deepEqual(normalizarOpcionesIvaTuristico(null), { establecimientos: [] });
  assert.deepEqual(normalizarOpcionesIvaTuristico({ establecimientos: [habilitacion], periodos: [{ desde: '2027-01-01' }] }), { establecimientos: [habilitacion] });
  for (const cambio of [{ luaf: '' }, { registroTurismo: '' }, { establecimiento: '000' }, { desde: '2026-02-31' }, { hasta: '2025-01-01' }, { actividades: ['ropa'] }]) {
    assert.throws(() => normalizarOpcionesIvaTuristico({ establecimientos: [{ ...habilitacion, ...cambio }] }), /IVA turístico/);
  }
});

test('una venta normal no consulta habilitaciones; el 12% no se habilita como tarifa turística actual', async () => {
  const normal = [{ ...detalle, ivaPorcentaje: 15 }];
  assert.equal(await validarContextoIvaTuristico({}, 5, normal, '2026-11-02', '001'), normal);
  assert.throws(() => validarIvaFactura([{ ...detalle, ivaPorcentaje: 12 }], '2026-11-02'), /12%.*no vigente/);
  assert.throws(() => validarIvaFactura([detalle], '2026-12-25'), /decreto/);
});

test('XML factura mixta 8/15/5/0/no objeto: bases e impuestos completos, código 8 y total correcto', () => {
  const lineas = [8, 15, 5, 0, 6].map((ivaPorcentaje) => ({ ...detalle, ivaPorcentaje }));
  const { xml, totales } = emitirXml(lineas);
  assert.equal(totales.subtotal8, 100);
  assert.equal(totales.totalIva, 28);
  assert.equal(totales.importeTotal, 528);
  const f = new XMLParser().parse(xml).factura;
  assert.equal(f.infoFactura.totalSinImpuestos, 500);
  const bloques = f.infoFactura.totalConImpuestos.totalImpuesto;
  assert.equal(bloques.find((b) => b.codigoPorcentaje === 8).valor, 8);
  assert.equal(bloques.find((b) => b.codigoPorcentaje === 8).baseImponible, 100);
  assert.equal(f.detalles.detalle[0].impuestos.impuesto.tarifa, 8);
});

test('compras e importación histórica conservan la tarifa 8 sin exigir la habilitación turística del comprador', () => {
  const { xml } = emitirXml();
  const compra = parsearFacturaCompraDesdeXml(xml);
  assert.equal(compra.totales.subtotal8, 100);
  assert.equal(compra.totales.subtotal12, 0);
  assert.equal(compra.totales.totalIva, 8);
  const venta = parsearFacturaXML(xml.replace('<claveAcceso/>', `<claveAcceso>${'1'.repeat(49)}</claveAcceso>`));
  assert.equal(venta.subtotal8, 100);
  assert.equal(venta.subtotal15, 0);
  assert.equal(venta.detalles[0].ivaPorcentaje, 8);
});

test('una NC recibida conserva la base 8 y la base gravada correcta', () => {
  const xml = '<notaCredito><infoTributaria><estab>002</estab><ptoEmi>001</ptoEmi><secuencial>1</secuencial></infoTributaria><infoNotaCredito><totalConImpuestos><totalImpuesto><codigo>2</codigo><codigoPorcentaje>8</codigoPorcentaje><baseImponible>50</baseImponible><valor>4</valor></totalImpuesto></totalConImpuestos></infoNotaCredito></notaCredito>';
  const d = sri.parsearNotaCreditoRecibidaXml(xml);
  assert.equal(d.base8, 50);
  assert.equal(d.base15, 0);
  assert.equal(d.baseGravada, 50);
  assert.equal(d.iva, 4);
  assert.equal(basesNotaCreditoPorTarifa({ totalSinImpuestos: 50, detalles: [{ ...detalle, precioUnitario: 50 }] })[8], 50);
});

test('la NC emitida fuera del feriado conserva el IVA 8 de la factura original', () => {
  const { xml } = sri.generarXMLNotaCredito({ fechaEmision: new Date('2026-12-28T12:00:00Z'),
    fechaEmisionDocSustento: new Date('2026-11-02T12:00:00Z'), numeroFacturaAfectada: '002-001-000000001',
    tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999', razonSocialComprador: 'CONSUMIDOR FINAL', motivoModificacion: 'Devolución', detalles: [detalle] }, config);
  const nc = new XMLParser().parse(xml).notaCredito;
  assert.equal(nc.infoNotaCredito.valorModificacion, 108);
  assert.equal(nc.infoNotaCredito.totalConImpuestos.totalImpuesto.codigoPorcentaje, 8);
  assert.equal(nc.detalles.detalle.impuestos.impuesto.valor, 8);
});

test('resumen de ventas incluye la base turística sin presentarla como tarifa cero', () => {
  const { totales } = resumenVentas([{ subtotal8: 100, subtotal15: 100, totalIva: 23, importeTotal: 223, estadoSri: 'AUTORIZADO', pagos: [{ formaPago: '01', total: 223 }] }]);
  assert.equal(totales.baseIva, 200);
  assert.equal(totales.base0, 0);
  assert.equal(totales.iva, 23);
});

test('el precio del menú público usa 8% solo para el servicio/local/fecha habilitados', () => {
  const producto = { tarifaIva: 15, actividadTuristica: 'alojamiento' };
  const opciones = { establecimientos: [habilitacion] };
  assert.equal(tarifaProductoTuristico(producto, '2026-11-02', opciones, '002'), 8);
  assert.equal(tarifaProductoTuristico(producto, '2026-11-04', opciones, '002'), 15);
  assert.equal(tarifaProductoTuristico(producto, '2026-11-02', opciones, '001'), 15);
  assert.equal(tarifaProductoTuristico({ tarifaIva: 15 }, '2026-11-02', opciones, '002'), 15);
  assert.equal(tarifaProductoTuristico({ ...producto, tarifaIva: 0 }, '2026-11-02', opciones, '002'), 0);
});

test('F104 distingue el 8% en los casilleros oficiales 410/420/430 y 530/533/534', () => {
  const datos = {
    ventas: { subtotalNeto0: 0, subtotalNeto5: 0, subtotalNeto8: 100, subtotalNeto12: 0, subtotalNeto15: 100, subtotalNoObjeto: 0, ivaGenerado: 23 },
    compras: { subtotal0: 0, subtotal5: 0, subtotal8: 50, subtotal12: 0, subtotal15: 0, subtotalNoObjeto: 0, subtotalExento: 0, liquidaciones: { subtotal0: 0, subtotal5: 0, subtotal12: 0, subtotal15: 0 }, ncRecibidas: { subtotal8: 10 }, ivaCreditoFiscal: 3.2 }, resultado: {}, retencionesEmitidas: {}, retenciones: {},
  };
  const cas = casillerosF104(datos);
  assert.equal(cas.ventas.find((r) => r.cas === '410/420/430').iva, 8);
  assert.equal(cas.ventas.find((r) => r.cas === '401/411/421').iva, 15);
  assert.equal(cas.ventas.find((r) => r.cas === '409/419/429').base, 200);
  assert.equal(cas.compras.find((r) => r.cas === '530/533/534').base, 40);
  assert.equal(cas.compras.find((r) => r.cas === '530/533/534').iva, 3.2);
});

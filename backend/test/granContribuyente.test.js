const test = require('node:test');
const assert = require('node:assert/strict');
const sri = require('../utils/sri');

// Anexo 24 de la Ficha Técnica (v2.28 en adelante): comprobantes de venta,
// notas de crédito y notas de débito de grandes contribuyentes llevan
// <campoAdicional nombre="Gran Contribuyente">resolución</campoAdicional>.
const CONFIG = {
  ruc: '1790012345001',
  ambiente: 1,
  establecimiento: '001',
  puntoEmision: '001',
  razonSocial: 'GRAN EMPRESA S.A.',
  dirMatriz: 'AV. AMAZONAS',
  obligadoContabilidad: true,
};
const RESOLUCION = 'NAC-GCFOIOC21-00000868-E';
const CAMPO = `<campoAdicional nombre="Gran Contribuyente">${RESOLUCION}</campoAdicional>`;
const fecha = new Date('2026-12-03T12:00:00');

const factura = (config) => sri.generarXMLFactura({
  fechaEmision: fecha,
  tipoIdentificacionComprador: '04',
  identificacionComprador: '1790000000001',
  razonSocialComprador: 'CLIENTE S.A.',
  detalles: [{ codigoPrincipal: 'A1', descripcion: 'Servicio', cantidad: 1, precioUnitario: 100, descuento: 0, ivaPorcentaje: 15 }],
  pagos: [{ formaPago: 'Transferencia', total: 115 }],
}, config).xml;

const notaCredito = (config) => sri.generarXMLNotaCredito({
  claveAcceso: '0'.repeat(49), secuencial: '000000001', fechaEmision: fecha,
  tipoIdentificacionComprador: '04', identificacionComprador: '1790000000001', razonSocialComprador: 'CLIENTE S.A.',
  numeroFacturaAfectada: '001-001-000000010', fechaEmisionDocSustento: fecha, motivoModificacion: 'Devolución',
  detalles: [{ descripcion: 'Servicio', cantidad: 1, precioUnitario: 100, ivaPorcentaje: 15 }],
}, config).xml;

const notaDebito = (config) => sri.generarXMLNotaDebito({
  claveAcceso: '0'.repeat(49), secuencial: '000000001', fechaEmision: fecha,
  tipoIdentificacionComprador: '04', identificacionComprador: '1790000000001', razonSocialComprador: 'CLIENTE S.A.',
  numeroDocSustento: '001-001-000000010', codDocSustento: '01', fechaEmisionDocSustento: fecha,
  motivos: [{ razon: 'Intereses por mora', valor: 10 }],
}, config).xml;

test('factura, nota de crédito y nota de débito incluyen la leyenda de gran contribuyente con su resolución', () => {
  const config = { ...CONFIG, granContribuyente: RESOLUCION };
  for (const [tipo, xml] of [['factura', factura(config)], ['NC', notaCredito(config)], ['ND', notaDebito(config)]]) {
    assert.ok(xml.includes(CAMPO), `${tipo} debe incluir el campo de gran contribuyente`);
    // Convive con el RUC del proveedor (Anexo 26), que sigue siendo obligatorio.
    assert.ok(xml.includes('<campoAdicional nombre="RUC Proveedor">'), `${tipo} conserva RUC Proveedor`);
    const bloques = xml.match(/<infoAdicional>/g) || [];
    assert.equal(bloques.length, 1, `${tipo} tiene un solo bloque infoAdicional`);
  }
});

test('sin resolución configurada no se agrega la leyenda', () => {
  for (const xml of [factura(CONFIG), notaCredito(CONFIG), notaDebito(CONFIG), factura({ ...CONFIG, granContribuyente: '  ' })]) {
    assert.ok(!xml.includes('Gran Contribuyente'));
    assert.ok(xml.includes('<campoAdicional nombre="RUC Proveedor">'));
  }
});

test('el comprobante de retención no lleva la leyenda (el Anexo 24 no lo incluye)', () => {
  const { xml } = sri.generarXMLRetencion({
    claveAcceso: '0'.repeat(49), secuencial: '000000001', fechaEmision: fecha, periodoFiscal: '12/2026',
    tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000001', razonSocialProveedor: 'PROVEEDOR S.A.',
    tipoDocSustento: '01', numeroDocSustento: '001001000000123', fechaEmisionDocSustento: fecha,
    impuestos: [{ codigo: '1', codigoPorcentaje: '312', baseImponible: 100, porcentajeRetener: 2, valorRetenido: 2 }],
  }, { ...CONFIG, granContribuyente: RESOLUCION });
  assert.ok(!xml.includes('Gran Contribuyente'));
  assert.ok(xml.includes('<campoAdicional nombre="RUC Proveedor">'));
});

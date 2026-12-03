const test = require('node:test');
const assert = require('node:assert/strict');
const sri = require('../utils/sri');
const { completarCodigoAuxiliarSri, esCodigoMaterialConstruccion } = require('../utils/catalogosSri');

// Anexo 23 de la Ficha Técnica: venta de materiales de construcción.
const CONFIG = {
  ruc: '1790012345001', ambiente: 1, establecimiento: '001', puntoEmision: '001',
  razonSocial: 'FERRETERIA S.A.', dirMatriz: 'AV. 10 DE AGOSTO', obligadoContabilidad: true,
};

const xmlFactura = (detalles, config = CONFIG) => sri.generarXMLFactura({
  fechaEmision: new Date('2026-12-03T12:00:00'),
  tipoIdentificacionComprador: '04', identificacionComprador: '1790000000001', razonSocialComprador: 'CONSTRUCTORA S.A.',
  detalles, pagos: [{ formaPago: 'Transferencia', total: 1 }],
}, config).xml;

const linea = (extra) => ({ codigoPrincipal: 'CEM50', descripcion: 'Cemento 50 kg', cantidad: 1, precioUnitario: 8, descuento: 0, ivaPorcentaje: 15, ...extra });

test('esCodigoMaterialConstruccion reconoce solo los códigos de la Tabla 31', () => {
  assert.equal(esCodigoMaterialConstruccion('F010401'), true);
  assert.equal(esCodigoMaterialConstruccion(' f010802 '), true);
  assert.equal(esCodigoMaterialConstruccion('7861001234567'), false);
  assert.equal(esCodigoMaterialConstruccion(null), false);
});

test('la factura escribe codigoAuxiliar con el código de material, entre codigoPrincipal y descripcion', () => {
  const xml = xmlFactura([linea({ codigoAuxiliar: 'F010401' })]);
  assert.match(xml, /<codigoPrincipal>CEM50<\/codigoPrincipal>\s*<codigoAuxiliar>F010401<\/codigoAuxiliar>\s*<descripcion>/);
});

test('un código de barras en codigoAuxiliar no va al XML (comportamiento previo intacto)', () => {
  const xml = xmlFactura([linea({ codigoAuxiliar: '7861001234567' })]);
  assert.ok(!xml.includes('<codigoAuxiliar>'));
});

test('el sector transporte conserva su código H492001 aunque el producto tenga código de material', () => {
  const xml = xmlFactura([linea({ codigoAuxiliar: 'F010401' })], { ...CONFIG, sectorTransporte: 'OPERADORA' });
  assert.ok(xml.includes('<codigoAuxiliar>H492001</codigoAuxiliar>'));
  assert.ok(!xml.includes('F010401'));
});

test('completarCodigoAuxiliarSri toma el código del producto por codigoPrincipal, solo si es del catálogo', async () => {
  const db = {
    productos_servicios: {
      findMany: async ({ where }) => [
        { codigoPrincipal: 'CEM50', codigoAuxiliar: 'F010401' },
        { codigoPrincipal: 'TOR01', codigoAuxiliar: '7861001234567' },
      ].filter((p) => where.codigoPrincipal.in.includes(p.codigoPrincipal)),
    },
  };
  const r = await completarCodigoAuxiliarSri(db, 1, [
    { codigoPrincipal: 'cem50', descripcion: 'Cemento' },
    { codigoPrincipal: 'TOR01', descripcion: 'Tornillo' },
    { codigoPrincipal: 'SRV001', descripcion: 'Servicio' },
  ]);
  assert.equal(r[0].codigoAuxiliar, 'F010401');
  assert.equal(r[1].codigoAuxiliar, undefined);
  assert.equal(r[2].codigoAuxiliar, undefined);
});

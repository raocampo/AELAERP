const test = require('node:test');
const assert = require('node:assert/strict');
const sri = require('../utils/sri');
const h = require('../utils/herramientasSri');

const CONFIG = { ruc: '1790011223001', razonSocial: 'COMERCIAL EJEMPLO S.A.', nombreComercial: 'Ejemplo', dirMatriz: 'Quito', ambiente: 2, establecimiento: '001', puntoEmision: '002', obligadoContabilidad: true };
const clave = sri.generarClaveAcceso({ fecha: new Date('2026-12-10T15:00:00Z'), tipoCod: '01', ruc: CONFIG.ruc, ambiente: 2, estab: '001', ptoEmi: '002', secuencial: '000000123' });
const { xml } = sri.generarXMLFactura({
  claveAcceso: clave, secuencial: '000000123', fechaEmision: new Date('2026-12-10T15:00:00Z'),
  tipoIdentificacionComprador: '04', identificacionComprador: '1790000000001', razonSocialComprador: 'CLIENTE DEMO S.A.',
  emailComprador: 'compras@cliente.ec',
  detalles: [{ codigoPrincipal: 'S1', descripcion: 'Servicio', cantidad: 2, precioUnitario: 150, descuento: 0, ivaPorcentaje: 15 }],
  pagos: [{ formaPago: 'Transferencia', total: 345 }],
}, CONFIG);

test('decodificarClaveAcceso lee fecha, tipo, RUC, ambiente y número', () => {
  const d = h.decodificarClaveAcceso(clave);
  assert.equal(d.valida, true);
  assert.deepEqual([d.fechaEmision, d.tipoComprobante, d.ruc, d.ambiente, d.numero], ['2026-12-10', '01', '1790011223001', 2, '001-002-000000123']);
});

test('decodificarClaveAcceso rechaza longitud y dígito verificador incorrectos', () => {
  assert.equal(h.decodificarClaveAcceso('123').valida, false);
  const mal = clave.slice(0, 48) + ((Number(clave[48]) + 1) % 10);
  assert.match(h.decodificarClaveAcceso(mal).error, /verificador/);
});

test('extraerXmlComprobante separa el comprobante del sobre de autorización', () => {
  const sobre = `<autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>${clave}</numeroAutorizacion><fechaAutorizacion>2026-12-10T10:15:22-05:00</fechaAutorizacion><comprobante><![CDATA[${xml}]]></comprobante></autorizacion>`;
  const e = h.extraerXmlComprobante(sobre);
  assert.equal(e.estado, 'AUTORIZADO');
  assert.equal(e.numeroAutorizacion, clave);
  assert.ok(e.xmlComprobante.includes('<factura'));
  assert.equal(h.extraerXmlComprobante(xml).numeroAutorizacion, null);
  assert.throws(() => h.extraerXmlComprobante('hola'), /no es un XML/);
});

test('facturaParaRide arma factura y emisor desde el XML, con sus campos adicionales', () => {
  const r = h.facturaParaRide({ xmlComprobante: xml, numeroAutorizacion: clave });
  assert.equal(r.config.ruc, '1790011223001');
  assert.equal(r.config.obligadoContabilidad, true);
  assert.equal(r.factura.importeTotal, 345);
  assert.equal(r.factura.subtotal15, 300);
  assert.ok(r.camposAdicionales.some((c) => /mail|correo/i.test(c.nombre) && c.valor === 'compras@cliente.ec'));
  assert.equal(h.resumenComprobante(xml).receptor, 'CLIENTE DEMO S.A.');
});

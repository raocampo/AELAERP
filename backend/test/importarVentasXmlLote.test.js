// Importación de facturas de venta emitidas fuera de AELA (2026-12-19):
// XML sueltos o .zip, sobre de autorización del portal del SRI, RUC emisor y
// claves de acceso. El servicio del SRI va SIMULADO: no se hace ninguna
// llamada real.
const test = require('node:test');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const lote = require('../utils/importarVentasXmlLote');
const { parsearFacturaXML } = require('../utils/importarFacturasVentaXML');

const RUC = '1103817084001';
// fecha 19122026, tipo 01, RUC, ambiente 2, serie 001001, secuencial, código, emisión 1, dígito
const clave = (secuencial, { tipo = '01', ruc = RUC } = {}) => `19122026${tipo}${ruc}2001001${String(secuencial).padStart(9, '0')}12345678` + '1' + '0';

function facturaXml({ ruc = RUC, claveAcceso = clave(1) } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<factura id="comprobante" version="1.1.0">
  <infoTributaria><ambiente>2</ambiente><razonSocial>TALLER X</razonSocial><ruc>${ruc}</ruc><claveAcceso>${claveAcceso}</claveAcceso>
    <codDoc>01</codDoc><estab>001</estab><ptoEmi>001</ptoEmi><secuencial>000000001</secuencial></infoTributaria>
  <infoFactura><fechaEmision>19/12/2026</fechaEmision><tipoIdentificacionComprador>05</tipoIdentificacionComprador>
    <razonSocialComprador>JUAN PEREZ</razonSocialComprador><identificacionComprador>1104359052</identificacionComprador>
    <totalSinImpuestos>10.00</totalSinImpuestos><totalDescuento>0.00</totalDescuento>
    <totalConImpuestos><totalImpuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><baseImponible>10.00</baseImponible><valor>1.50</valor></totalImpuesto></totalConImpuestos>
    <propina>0</propina><importeTotal>11.50</importeTotal>
    <pagos><pago><formaPago>01</formaPago><total>11.50</total></pago></pagos></infoFactura>
  <detalles><detalle><codigoPrincipal>S1</codigoPrincipal><descripcion>Mantenimiento</descripcion><cantidad>1</cantidad><precioUnitario>10</precioUnitario><descuento>0</descuento><precioTotalSinImpuesto>10.00</precioTotalSinImpuesto>
    <impuestos><impuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><tarifa>15</tarifa><baseImponible>10.00</baseImponible><valor>1.50</valor></impuesto></impuestos></detalle></detalles>
</factura>`;
}

const sobre = (interno, estado = 'AUTORIZADO') => `<?xml version="1.0" encoding="UTF-8"?>
<autorizacion><estado>${estado}</estado><numeroAutorizacion>${clave(1)}</numeroAutorizacion>
<fechaAutorizacion>2026-12-19T10:15:00-05:00</fechaAutorizacion><ambiente>PRODUCCIÓN</ambiente>
<comprobante><![CDATA[${interno}]]></comprobante></autorizacion>`;

test('acepta el XML dentro del sobre de autorización que entrega el portal del SRI', () => {
  const d = parsearFacturaXML(sobre(facturaXml()));
  assert.equal(d.rucEmisor, RUC);
  assert.equal(d.importeTotal, 11.5);
  assert.equal(d.subtotal15, 10);
  assert.equal(d.fechaAutorizacion.toISOString(), '2026-12-19T15:15:00.000Z');
  // y el <factura> solo, como antes
  assert.equal(parsearFacturaXML(facturaXml()).numeroFactura, '001-001-000000001');
});

test('rechaza comprobantes no autorizados o de otro tipo', () => {
  assert.throws(() => parsearFacturaXML(sobre(facturaXml(), 'NO AUTORIZADO')), /no está autorizado/);
  assert.throws(() => parsearFacturaXML('<notaCredito><infoTributaria/></notaCredito>'), /otro tipo \(notaCredito\)/);
});

test('lee XML sueltos y los que vienen dentro de un .zip', () => {
  const zip = new AdmZip();
  zip.addFile('a.xml', Buffer.from(facturaXml()));
  zip.addFile('leeme.txt', Buffer.from('x'));
  const archivos = lote.leerXmlsDeArchivos([
    { originalname: 'ventas.zip', buffer: zip.toBuffer() },
    { originalname: 'suelta.XML', buffer: Buffer.from(sobre(facturaXml())) },
    { originalname: 'foto.png', buffer: Buffer.from('x') },
  ]);
  assert.deepEqual(archivos.map((a) => a.nombre), ['a.xml', 'suelta.XML']);
});

test('extrae claves de acceso de un texto (pegado o .txt del SRI) sin repetir', () => {
  const texto = `FACTURA\t001-001-000000001\t${clave(1)}\n${clave(2)} ${clave(1)}\nNo es clave: ${'1'.repeat(50)}`;
  assert.deepEqual(lote.extraerClavesAcceso(texto), [clave(1), clave(2)]);
});

test('valida la clave: tipo factura, RUC de la empresa y ambiente', () => {
  const rucs = new Set([RUC]);
  assert.equal(lote.validarClave(clave(1), rucs), null);
  assert.match(lote.validarClave(clave(1, { tipo: '04' }), rucs), /No es una factura/);
  assert.match(lote.validarClave(clave(1, { ruc: '1790016919001' }), rucs), /otro emisor/);
  assert.deepEqual(lote.partesClave(clave(7)), { fecha: '2026-12-19', tipo: '01', ruc: RUC, ambiente: '2', numero: '001-001-000000007' });
});

test('un XML de otro emisor (una compra) no entra como venta', () => {
  const d = parsearFacturaXML(facturaXml({ ruc: '1790016919001' }));
  assert.match(lote.validarEmisor(d, new Set([RUC])), /otro emisor/);
  assert.equal(lote.validarEmisor(parsearFacturaXML(facturaXml()), new Set([RUC])), null);
});

test('descarga del SRI (simulado) con resultados por clave', async () => {
  const llamadas = [];
  const autorizar = async (c, ambiente) => {
    llamadas.push([c, ambiente]);
    if (c === clave(2)) return { autorizado: false, estado: 'NO_AUTORIZADO' };
    if (c === clave(3)) throw new Error('timeout');
    return { autorizado: true, xmlAutorizado: facturaXml({ claveAcceso: c }), numeroAutorizacion: c, fechaAutorizacion: new Date() };
  };
  const r = await lote.descargarDelSri([clave(1), clave(2), clave(3)], autorizar, { concurrencia: 2 });
  assert.equal(r.length, 3);
  assert.ok(r[0].xml);
  assert.match(r[1].error, /no la devuelve como autorizada/);
  assert.match(r[2].error, /timeout/);
  assert.ok(llamadas.every(([, amb]) => amb === 2));
});

test('importarFactura registra la venta con su asiento y no duplica', async () => {
  const facturas = [];
  const db = {
    facturas: {
      findUnique: async ({ where }) => facturas.find((f) => f.claveAcceso === where.claveAcceso) || null,
      create: async ({ data }) => { const f = { id: facturas.length + 1, ...data }; facturas.push(f); return { id: f.id, numeroFactura: f.numeroFactura, importeTotal: f.importeTotal, estadoSri: f.estadoSri }; },
    },
    clientes: { upsert: async () => ({ id: 9 }) },
  };
  const d = parsearFacturaXML(sobre(facturaXml()));
  let asientos = 0;
  const crearAsiento = async () => { asientos++; return { asiento: { id: 1 } }; };
  const r = await lote.importarFactura(db, { empresaId: 1, d, crearAsiento });
  assert.equal(r.asientoOk, true);
  assert.equal(facturas[0].estadoSri, 'AUTORIZADO');
  assert.equal(facturas[0].origenRegistro, 'IMPORTACION');
  assert.equal(facturas[0].clienteId, 9);
  assert.ok(facturas[0].fechaAutorizacion instanceof Date);
  await assert.rejects(lote.importarFactura(db, { empresaId: 1, d, crearAsiento }), /Ya está registrada/);
  assert.equal(asientos, 1);
});

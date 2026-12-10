const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../config/prisma');
const compras = require('../routes/compras');

const xml = `<factura>
  <infoTributaria><ruc>1790016919001</ruc><razonSocial>PROVEEDOR TEST</razonSocial>
    <estab>001</estab><ptoEmi>001</ptoEmi><secuencial>000000001</secuencial></infoTributaria>
  <infoFactura><fechaEmision>01/12/2026</fechaEmision><totalSinImpuestos>1.00</totalSinImpuestos>
    <totalConImpuestos><totalImpuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje>
      <baseImponible>1.00</baseImponible><valor>0.15</valor></totalImpuesto></totalConImpuestos>
    <importeTotal>1.15</importeTotal></infoFactura>
  <detalles>${[1, 2, 3].map((id) => `<detalle><codigoPrincipal>P${id}</codigoPrincipal><descripcion>Producto ${id}</descripcion>
    <cantidad>1</cantidad><precioUnitario>0.3333</precioUnitario><descuento>0</descuento>
    <precioTotalSinImpuesto>0.33</precioTotalSinImpuesto><impuestos><impuesto><codigo>2</codigo>
    <codigoPorcentaje>4</codigoPorcentaje><valor>0.05</valor></impuesto></impuestos></detalle>`).join('')}</detalles>
</factura>`;

const handler = (ruta) => compras.stack.find(({ route }) => route?.path === ruta && route.methods.post).route.stack.at(-1).handle;
const respuesta = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

test('precarga y registro de compras conservan el precio y los centavos de la cabecera XML', async () => {
  const vista = respuesta();
  await handler('/importar/xml')({ file: { buffer: Buffer.from(xml) } }, vista);
  assert.equal(vista.statusCode, 200);
  const { proveedor, comprobante, detalles, totales, pagos, xmlOrigen } = vista.body.data;
  assert.equal(detalles[0].precioUnitario, 0.3333);
  assert.equal(totales.subtotal15, 1);
  assert.equal(totales.importeTotal, 1.15);
  assert.equal(pagos[0].total, 1.15);

  let guardada;
  const db = {
    proveedores: { findFirst: async () => null, create: async () => ({ id: 1 }) },
    empresas: { findUnique: async () => null },
    productos_servicios: { findFirst: async () => null },
    codigos_compra_alternos: { findFirst: async () => null },
    items_compra_pendientes: { create: async () => ({}) },
    facturas_compra: {
      create: async ({ data }) => (guardada = { id: 1, ...data }),
      update: async () => guardada,
      findUnique: async () => guardada,
    },
    auditoria: { create: async () => ({}) },
    asientos_contables: { findFirst: async () => ({ id: 1 }) },
    $transaction: async (fn) => fn(db),
  };
  const registrar = async (lineas) => {
    const res = respuesta();
    await prisma.runWithClient(db, () => handler('/')({
      empresa: { id: 1 },
      usuario: { id: 1 },
      headers: {},
      body: { ...proveedor, ...comprobante, origenRegistro: 'XML', xmlOrigen, detalles: lineas },
    }, res));
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    return guardada;
  };

  const original = await registrar(detalles);
  assert.equal(original.detalles[0].precioUnitario, 0.3333);
  assert.equal(original.detalles[0].subtotal, 0.33);
  assert.equal(original.subtotal15, 1);
  assert.equal(original.importeTotal, 1.15);
  assert.equal(original.pagos[0].total, 1.15);

  const editada = await registrar([{ ...detalles[0], precioUnitario: 0.2 }, ...detalles.slice(1)]);
  assert.equal(editada.detalles[0].precioUnitario, 0.2);
  assert.equal(editada.importeTotal, 0.99);
  assert.equal(editada.pagos[0].total, 0.99);
});

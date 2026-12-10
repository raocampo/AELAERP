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

test('concilia una compra histórica y su asiento con los importes declarados por el emisor', async () => {
  const clave = '0'.repeat(49);
  const xmlOrigen = xml
    .replace('</infoTributaria>', `<claveAcceso>${clave}</claveAcceso></infoTributaria>`)
    .replaceAll('1.00', '25.59').replace('0.15', '3.84').replace('1.15', '29.42')
    .replace('</infoFactura>', '<totalDescuento>2.42</totalDescuento></infoFactura>')
    .replaceAll('<precioTotalSinImpuesto>0.33', '<precioTotalSinImpuesto>1.87');
  const compra = {
    id: 1, empresaId: 1, tipoComprobante: 'FACTURA', numeroFactura: '001-001-000000001',
    identificacionProveedor: '1790016919001', claveAcceso: clave, xmlOrigen,
    fechaEmision: new Date('2026-11-12'), subtotal15: 25.56, totalIva: 3.83,
    totalDescuento: 2.44, importeTotal: 29.39, movimientosInventario: 3,
    pagos: [{ formaPago: '20', total: 29.4 }],
    detalles: [1, 2, 3].map((id) => ({
      codigoPrincipal: `P${id}`, cantidad: 1, precioUnitario: 0.3333, subtotal: 1.86,
      productoId: id, inventariable: true, precioVentaReferencial: 0.9,
    })),
  };

  const referencias = ['INVENTARIO_COMPRAS', 'COMPRAS_GASTO', 'IVA_COMPRAS', 'CXP_PROVEEDORES'];
  const asiento = { id: 2, numero: 'AS-2', bloqueado: true };
  const sinVinculos = { count: async () => 0 };
  let actualizaciones = 0;
  let asientoActualizado;
  const db = {
    $queryRaw: async () => [],
    $transaction: async (fn) => fn(db),
    facturas_compra: {
      findFirst: async () => compra,
      findUnique: async () => compra,
      update: async ({ data }) => { actualizaciones += 1; Object.assign(compra, data); },
    },
    asientos_contables: {
      findFirst: async () => asiento,
      update: async ({ where, data }) => { assert.equal(where.id, asiento.id); asientoActualizado = data; },
    },
    periodos_contables: { findFirst: async () => null },
    movimientos_caja_chica: sinVinculos,
    pagos_proveedor: sinVinculos,
    retenciones: sinVinculos,
    auditoria: { create: async () => ({}) },
    configuracion_contable: { findUnique: async () => null },
    configuracion_cuentas_referencia: { findMany: async () => referencias.map(
      (codigoReferencia, i) => ({ codigoReferencia, cuenta: { id: i + 1, activo: true, aceptaMovimiento: true } }),
    ) },
    plan_cuentas: { findMany: async ({ where }) => where.id.in.map((id) => ({ id, activo: true, aceptaMovimiento: true })) },
  };
  const conciliar = async () => {
    const res = respuesta();
    await prisma.runWithClient(db, () => handler('/:id/conciliar-xml')({
      params: { id: '1' }, empresa: { id: 1 }, usuario: { id: 1 }, headers: {},
    }, res));
    return res;
  };

  assert.equal((await conciliar()).statusCode, 409);
  assert.equal(actualizaciones, 0);
  asiento.bloqueado = false;
  assert.equal((await conciliar()).body.conciliada, true);
  assert.equal(compra.importeTotal, 29.42);
  assert.equal(compra.totalIva, 3.84);
  assert.equal(compra.subtotal15, 25.59);
  assert.equal(compra.totalDescuento, 2.42);
  assert.equal(compra.pagos[0].total, 29.42);
  assert.equal(compra.detalles[0].subtotal, 1.87);
  assert.equal(compra.detalles[0].productoId, 1);
  assert.equal(compra.detalles[0].precioVentaReferencial, 0.9);
  assert.equal(compra.movimientosInventario, 3);
  assert.equal(asientoActualizado.totalDebe, 29.42);
  assert.equal(asientoActualizado.totalHaber, 29.42);
  assert.equal((await conciliar()).body.conciliada, false);
  assert.equal(actualizaciones, 1);
});

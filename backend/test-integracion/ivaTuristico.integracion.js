const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const prisma = require('../config/prisma');
const { validarContextoIvaTuristico } = require('../utils/ivaTuristico');
const sri = require('../utils/sri');

test('IVA turístico con PostgreSQL: habilitación, factura mixta, NC, F104 y migración idempotente', async (t) => {
  const nombre = new URL(process.env.DATABASE_URL || '').pathname;
  assert.match(nombre, /(^|_)(ci|test|integracion)(_|$)/i, 'Solo usar una BD de pruebas');
  t.after(() => prisma.$disconnect());
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000002', razonSocial: 'TURISMO PRUEBA CI' } });
  const empresaId = empresa.id;
  const cfgSri = await prisma.configuracion_sri.create({ data: { empresaId, ruc: empresa.ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Quito', establecimiento: '002', puntoEmision: '001', ambiente: 1 } });
  const habilitacion = { establecimiento: '002', registroTurismo: 'REG-CI', luaf: 'LUAF-CI', desde: '2026-01-01', hasta: '2026-12-31', actividades: ['alojamiento'] };
  await prisma.configuracion_sistema.create({ data: { empresaId, ivaTuristicoOpciones: { establecimientos: [habilitacion] } } });
  await prisma.productos_servicios.create({ data: { empresaId, codigoPrincipal: 'HOTEL-CI', nombre: 'Habitación CI', tarifaIva: 15, precioUnitario: 100, actividadTuristica: 'alojamiento' } });
  const fecha = new Date('2026-11-02T12:00:00Z');
  const detalles = await validarContextoIvaTuristico(prisma, empresaId, [
    { codigoPrincipal: 'HOTEL-CI', descripcion: 'Habitación', cantidad: 1, precioUnitario: 100, ivaPorcentaje: 8 },
    { codigoPrincipal: 'OTRO', descripcion: 'Artículo no turístico', cantidad: 1, precioUnitario: 100, ivaPorcentaje: 15 },
  ], fecha, '002');
  await assert.rejects(validarContextoIvaTuristico(prisma, empresaId, [detalles[0]], fecha, '001'), /LUAF/);
  const { xml, totales } = sri.generarXMLFactura({ fechaEmision: fecha, detalles, tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999', razonSocialComprador: 'CONSUMIDOR FINAL' }, { ruc: empresa.ruc, razonSocial: empresa.razonSocial, establecimiento: '002', puntoEmision: '001', ambiente: 1, dirMatriz: 'Quito' });
  const factura = await prisma.facturas.create({ data: {
    empresaId, claveAcceso: '8'.repeat(49), numeroFactura: '002-001-000000001', secuencial: '000000001', establecimiento: '002', puntoEmision: '001', rucEmisor: empresa.ruc, razonSocialEmisor: empresa.razonSocial,
    tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999', razonSocialComprador: 'CONSUMIDOR FINAL', fechaEmision: fecha,
    ...totales, detalles, pagos: [{ formaPago: '01', total: totales.importeTotal }], xmlGenerado: xml, estadoSri: 'AUTORIZADO',
  } });
  assert.equal(Number(factura.subtotal8), 100);
  assert.equal(Number(factura.subtotal15), 100);
  assert.equal(Number(factura.importeTotal), 223);
  await prisma.notas_credito.create({ data: {
    empresaId, claveAcceso: '7'.repeat(49), numeroNC: '002-001-000000001', secuencial: '000000001', establecimiento: '002', puntoEmision: '001', facturaId: factura.id,
    numeroFacturaAfectada: factura.numeroFactura, tipoIdentificacionComprador: '07', identificacionComprador: '9999999999999', razonSocialComprador: 'CONSUMIDOR FINAL', motivoModificacion: 'Devolución de prueba',
    fechaEmision: fecha, fechaEmisionDocSustento: fecha, totalSinImpuestos: 25, totalIva: 2, importeTotal: 27, detalles: [{ ...detalles[0], precioUnitario: 25 }], estadoSri: 'AUTORIZADO',
  } });
  const compra = await prisma.facturas_compra.create({ data: { empresaId, tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000003', razonSocialProveedor: 'HOTEL PROVEEDOR CI', numeroFactura: '001-001-000000001', fechaEmision: fecha, subtotal12: 50, totalIva: 4, importeTotal: 54, detalles: [{ porcentajeIva: 8, subtotal: 50 }], pagos: [] } });
  const sql = fs.readFileSync(path.join(__dirname, '../prisma/migrations/20270101000000_iva_turistico/migration.sql'), 'utf8');
  const pg = new Client({ connectionString: process.env.DATABASE_URL });
  try { await pg.connect(); await pg.query(sql); await pg.query(sql); } finally { await pg.end(); }
  const corregida = await prisma.facturas_compra.findUnique({ where: { id: compra.id } });
  assert.equal(Number(corregida.subtotal8), 50);
  assert.equal(Number(corregida.subtotal12), 0);
  assert.equal(Number(corregida.importeTotal), 54);
  assert.equal(Number(corregida.totalIva), 4);
  const router = require('../routes/declaraciones');
  const handler = router.stack.find((l) => l.route?.path === '/f104' && l.route.methods.get).route.stack.at(-1).handle;
  const res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(b) { this.body = b; return this; } };
  await handler({ empresa: { id: empresaId }, prisma, query: { anio: '2026', mes: '11' } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.ventas.subtotalNeto8, 75);
  assert.equal(res.body.data.ventas.ivaGenerado, 21);
  assert.equal(res.body.data.compras.subtotal8, 50);
  assert.equal(res.body.data.casilleros.ventas.find((f) => f.cas === '410/420/430').iva, 6);
  assert.equal(res.body.data.casilleros.compras.find((f) => f.cas === '530/533/534').iva, 4);

  const ats = require('../routes/ats');
  const exportar = ats.stack.find((l) => l.route?.path === '/exportar' && l.route.methods.get).route.stack.at(-1).handle;
  const salida = { ...res, body: null, setHeader() {}, send(b) { this.body = b; return this; } };
  await exportar({ empresa: { id: empresaId }, query: { anio: '2026', mes: '11' } }, salida);
  assert.equal(salida.statusCode, 200, JSON.stringify(salida.body));
  const { XMLParser } = require('fast-xml-parser');
  const iva = new XMLParser().parse(salida.body).iva;
  const ventas = Array.isArray(iva.ventas.detalleVentas) ? iva.ventas.detalleVentas : [iva.ventas.detalleVentas];
  assert.equal(ventas.find((v) => v.tipoComprobante === 18).baseImpGrav, 200);
  assert.equal(iva.compras.detalleCompras.baseImpGrav, 50);

  // Salidas PDF reales: comprueba que los totales mixtos caben y que el
  // recibo/RIDE pueden generarse con las nuevas columnas de Prisma.
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'aela-iva-turistico-'));
  const ride = path.join(dir, 'ride.pdf');
  const recibo = path.join(dir, 'recibo.pdf');
  t.after(() => { fs.unlinkSync(ride); fs.unlinkSync(recibo); fs.rmdirSync(dir); });
  await sri.generarRIDEFactura(factura, cfgSri, ride);
  await sri.generarReciboPOS(factura, cfgSri, recibo);
  for (const fichero of [ride, recibo]) assert.equal(fs.readFileSync(fichero).subarray(0, 4).toString(), '%PDF');

  // La cabecera prevalece sobre las líneas cuando hay diferencias de
  // redondeo. Una mezcla dudosa queda intacta para conciliación con XML.
  const casos = [
    { numero: '000000002', subtotal12: 50.01, detalles: [{ porcentajeIva: 8, subtotal: 50 }], esperado8: 50.01, esperado12: 0 },
    { numero: '000000003', subtotal12: 70, detalles: [{ porcentajeIva: 8, subtotal: 50 }, { porcentajeIva: 12, subtotal: 20 }], esperado8: 50, esperado12: 20 },
    { numero: '000000004', subtotal12: 70.01, detalles: [{ porcentajeIva: 8, subtotal: 50 }, { porcentajeIva: 12, subtotal: 20 }], esperado8: 0, esperado12: 70.01 },
  ];
  const registros = [];
  for (const caso of casos) registros.push(await prisma.facturas_compra.create({ data: { empresaId, tipoIdentificacionProveedor: '04', identificacionProveedor: '1790000000003', razonSocialProveedor: 'HOTEL PROVEEDOR CI', numeroFactura: `001-001-${caso.numero}`, fechaEmision: fecha, subtotal12: caso.subtotal12, totalIva: 4, importeTotal: caso.subtotal12 + 4, detalles: caso.detalles, pagos: [] } }));
  const pgRedondeo = new Client({ connectionString: process.env.DATABASE_URL });
  try { await pgRedondeo.connect(); await pgRedondeo.query(sql); await pgRedondeo.query(sql); } finally { await pgRedondeo.end(); }
  for (const [i, registro] of registros.entries()) {
    const actual = await prisma.facturas_compra.findUnique({ where: { id: registro.id } });
    assert.equal(Number(actual.subtotal8), casos[i].esperado8);
    assert.equal(Number(actual.subtotal12), casos[i].esperado12);
    assert.equal(Number(actual.importeTotal), Number(registro.importeTotal));
    assert.equal(Number(actual.totalIva), 4);
  }
});

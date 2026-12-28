const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const prisma = require('../config/prisma');
const sri = require('../utils/sri');
const email = require('../utils/email');
const { ejecutarCiclo } = require('../utils/colaSRI');
const app = require('../app');

test('guardar sin firmar persiste la factura y la cola no la firma ni la envía', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const llamadas = { firma: 0, envio: 0, autorizacion: 0, correo: 0 };
  t.mock.method(sri, 'firmarXML', () => { llamadas.firma++; return '<firmado-ci/>'; });
  t.mock.method(sri, 'enviarComprobanteSRI', async () => {
    llamadas.envio++;
    // Respuesta controlada para comprobar la ruta de envío sin llamar a servicios.
    return { estado: 'DEVUELTA', mensajes: [{ identificador: 'CI', mensaje: 'Respuesta de prueba' }] };
  });
  t.mock.method(sri, 'autorizarComprobanteSRI', async () => { llamadas.autorizacion++; throw new Error('No corresponde autorizar'); });
  t.mock.method(email, 'enviarDocumentoFiscal', async () => { llamadas.correo++; });
  const empresa = await prisma.empresas.create({ data: { ruc: '1790000000071', razonSocial: 'GUARDADO CI', plan: 'pro' } });
  await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: 'pro', cajaDiariaHabilitada: false, inventarioHabilitado: false, contabilidadHabilitada: false } });
  // Un certificado disponible permite detectar cualquier intento accidental de firma.
  await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc: empresa.ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Quito', tipoCertificado: 'archivo', certificadoP12Data: Buffer.from('certificado-ci-controlado').toString('base64') } });
  await prisma.productos_servicios.create({ data: { empresaId: empresa.id, codigoPrincipal: 'GUARDADO-CI', nombre: 'Servicio CI', inventariable: false, tarifaIva: 0, precioUnitario: 10 } });
  const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: 'Guardado CI', username: 'guardado_ci', email: 'guardado@ci.local', password: 'sin-uso', rol: 'admin' } });
  const token = jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET);
  const server = app.listen(0);
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await prisma.$disconnect(); });
  const body = { tipoIdentificacionComprador: '06', identificacionComprador: 'CLIENTE-CI', razonSocialComprador: 'Cliente CI', detalles: [{ codigoPrincipal: 'GUARDADO-CI', descripcion: 'Servicio CI', cantidad: 1, precioUnitario: 10, ivaPorcentaje: 0 }], pagos: [{ formaPago: '01', total: 10 }] };
  const post = async (ruta, datos) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/facturas${ruta}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
    return { status: r.status, json: await r.json() };
  };
  const pendiente = async id => {
    const fila = await prisma.facturas.findUnique({ where: { id } });
    assert.equal(fila.estadoSri, 'PENDIENTE_FIRMA');
    assert.ok(fila.xmlGenerado.includes('<factura'));
    for (const campo of ['xmlFirmado', 'xmlAutorizado', 'numeroAutorizacion', 'fechaAutorizacion']) assert.equal(fila[campo], null, campo);
  };
  const idempotencyKey = randomUUID();
  const guardada = await post('', { ...body, procesarSri: false, idempotencyKey });
  assert.equal(guardada.status, 201, JSON.stringify(guardada.json));
  assert.match(guardada.json.mensaje, /guardada sin firmar ni enviar/);
  await pendiente(guardada.json.data.id);
  await ejecutarCiclo();
  await new Promise(resolve => setTimeout(resolve, 100));
  await pendiente(guardada.json.data.id);
  assert.deepEqual(llamadas, { firma: 0, envio: 0, autorizacion: 0, correo: 0 });
  const repetida = await post('', { ...body, procesarSri: false, idempotencyKey });
  assert.equal(repetida.status, 200); assert.equal(repetida.json.data.id, guardada.json.data.id);
  assert.equal(await prisma.facturas.count({ where: { empresaId: empresa.id } }), 1);

  for (const valor of ['false', null, 0, {}]) {
    const invalida = await post('', { ...body, procesarSri: valor });
    assert.equal(invalida.status, 400); assert.match(invalida.json.error, /procesarSri/);
  }
  assert.equal(await prisma.facturas.count({ where: { empresaId: empresa.id } }), 1);

  // Solo una acción posterior explícita habilita el procesamiento de la guardada.
  const reenviada = await post(`/${guardada.json.data.id}/reenviar`, {});
  assert.equal(reenviada.status, 200, JSON.stringify(reenviada.json));
  assert.equal(llamadas.firma, 1); assert.equal(llamadas.envio, 1);

  // El botón Firmar y enviar y los clientes anteriores conservan su comportamiento.
  for (const opcion of [{ procesarSri: true }, {}]) {
    const anterior = llamadas.envio;
    const creada = await post('', { ...body, ...opcion });
    assert.equal(creada.status, 201, JSON.stringify(creada.json));
    assert.match(creada.json.mensaje, /Procesando en SRI/);
    for (let intento = 0; intento < 100 && llamadas.envio === anterior; intento++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(llamadas.envio, anterior + 1);
  }
  assert.equal(llamadas.firma, 3); assert.equal(llamadas.autorizacion, 0); assert.equal(llamadas.correo, 0);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('caja: conteo a ciegas una sola vez, faltante por cobrar y caja cerrada sin movimientos', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const crear = async (ruc, sufijo, plan) => {
    const empresa = await prisma.empresas.create({ data: { ruc, razonSocial: `CAJA CI ${sufijo}`, plan } });
    await prisma.configuracion_sistema.create({ data: { empresaId: empresa.id, tipoSistema: plan, cajaDiariaHabilitada: true, facturacionHabilitada: true, contabilidadHabilitada: plan === 'pro' } });
    await prisma.configuracion_sri.create({ data: { empresaId: empresa.id, ruc, razonSocial: empresa.razonSocial, dirMatriz: 'Loja', establecimiento: '097', puntoEmision: '001', activo: true } });
    const usuario = await prisma.usuarios.create({ data: { empresaId: empresa.id, nombre: `Caja ${sufijo}`, username: `caja_${sufijo}`, email: `caja_${sufijo}@ci.local`, password: 'sin-uso', rol: 'admin' } });
    return { empresa, usuario, token: jwt.sign({ id: usuario.id, empresaId: empresa.id, rol: 'admin', tenantSlug: null }, process.env.JWT_SECRET) };
  };
  const a = await crear('1790000000981', 'a', 'pro');
  const b = await crear('1790000000982', 'b', 'lite');
  const server = app.listen(0);
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await prisma.$disconnect(); });
  const llamar = (quien, metodo, ruta, cuerpo) => fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, { method: metodo, headers: { Authorization: `Bearer ${quien.token}`, 'Content-Type': 'application/json' }, body: metodo === 'GET' ? undefined : JSON.stringify(cuerpo || {}), signal: AbortSignal.timeout(20000) });
  const pedir = async (...args) => { const r = await llamar(...args); const cuerpo = await r.json().catch(() => ({})); return { ...cuerpo, estado: r.status }; };
  const nota = (formaPago) => ({
    tipoIdentificacion: '07', identificacion: '9999999999999', razonSocial: 'CONSUMIDOR FINAL',
    detalles: [{ descripcion: 'Servicio', cantidad: 1, precioUnitario: 3 }], formaPago, pagos: [{ formaPago, total: 3 }],
  });
  const asientoCuadrado = async (empresaId, tipo) => {
    const asiento = await prisma.asientos_contables.findFirst({ where: { empresaId, tipo }, include: { detalles: { include: { cuenta: true } } } });
    assert.ok(asiento, `falta el asiento ${tipo}`);
    assert.equal(Number(asiento.totalDebe), Number(asiento.totalHaber));
    return asiento.detalles.map((d) => [d.cuenta.nombre, Number(d.debe), Number(d.haber)]);
  };

  assert.equal((await pedir(a, 'POST', '/caja/apertura', { montoApertura: 12 })).estado, 201);
  assert.equal((await pedir(a, 'GET', '/caja/resumen')).data.resumen.totalEsperado, null, 'el conteo es a ciegas');

  // Sin conteo no se cierra, en ningún plan.
  assert.equal((await pedir(a, 'POST', '/caja/cierre', { montoCierreReal: 12 })).estado, 400);
  assert.equal((await pedir(a, 'POST', '/caja/cierre', { arqueo: { billete10: -1 } })).estado, 400);
  assert.equal((await pedir(b, 'POST', '/caja/apertura', { montoApertura: 5 })).estado, 201);
  assert.equal((await pedir(b, 'POST', '/caja/cierre', { montoCierreReal: 5 })).estado, 400);

  const conteo = { billete10: 1, billete1: 1, moneda50: 1 };
  const cierre = await pedir(a, 'POST', '/caja/cierre', { arqueo: conteo, montoCierreReal: 999 });
  assert.equal(cierre.estado, 200, JSON.stringify(cierre));
  const id = cierre.data.caja.id;
  assert.deepEqual([Number(cierre.data.caja.montoCierreReal), Number(cierre.data.caja.diferenciaCierre), cierre.data.resumen.totalEsperado], [11.5, -0.5, 12]);

  // El conteo no se repite ni se puede borrar la diferencia.
  assert.equal((await pedir(a, 'POST', '/caja/cierre', { arqueo: { billete10: 1, moneda1: 2 } })).estado, 400);
  for (const ruta of [`/caja/${id}/recuento`, `/caja/${id}/movimiento-faltante`, `/caja/cierre/${id}/cuadrar`]) {
    assert.equal((await pedir(a, 'POST', ruta, { arqueo: conteo, tipo: 'EGRESO', monto: 0.5, motivo: 'x' })).estado, 404, ruta);
  }

  const [faltante] = (await pedir(a, 'GET', '/caja/faltantes')).data.faltantes;
  assert.deepEqual([faltante.cajaId, faltante.saldo, faltante.responsable], [id, 0.5, 'Caja a']);
  assert.deepEqual(await asientoCuadrado(a.empresa.id, 'FALTANTE_CAJA'), [['Cuentas por Cobrar Empleados', 0.5, 0], ['Caja', 0, 0.5]]);

  // Caja cerrada: ni movimientos ni ventas en efectivo del día.
  assert.equal((await pedir(a, 'POST', '/caja/movimientos', { tipo: 'INGRESO', monto: 1, descripcion: 'x' })).estado, 400);
  const venta = await pedir(a, 'POST', '/notas-venta', nota('Efectivo'));
  assert.equal(venta.estado, 400, JSON.stringify(venta));
  assert.match(venta.mensaje, /ya está cerrada/);
  assert.equal(await prisma.notas_venta.count({ where: { empresaId: a.empresa.id } }), 0);
  const anticipo = await pedir(a, 'POST', '/anticipos/proveedores', { nombreProveedor: 'Proveedor CI', monto: 5, metodoPago: 'efectivo', saleDeCaja: true });
  assert.equal(anticipo.estado, 400, JSON.stringify(anticipo));
  assert.equal(await prisma.anticipos_proveedor.count({ where: { empresaId: a.empresa.id } }), 0, 'no queda a medias');

  // Pago: con respaldo, sin pasar del saldo, solo de la propia empresa.
  const pagar = (quien, cuerpo) => pedir(quien, 'POST', `/caja/faltantes/${faltante.id}/pagos`, cuerpo);
  assert.equal((await pagar(a, { forma: 'ROL', monto: 0.2 })).estado, 400);
  assert.equal((await pagar(a, { forma: 'ROL', monto: 9, respaldo: 'x' })).estado, 400);
  assert.equal((await pagar(b, { forma: 'ROL', monto: 0.2, respaldo: 'x' })).estado, 404);
  assert.equal((await pagar(a, { forma: 'EFECTIVO', monto: 0.5, respaldo: 'Recibo 1' })).estado, 400, 'la caja de hoy está cerrada');
  assert.equal(await prisma.faltantes_caja_pagos.count({ where: { faltanteId: faltante.id } }), 0);
  const porRol = await pagar(a, { forma: 'ROL', monto: 0.2, respaldo: 'Autorización firmada' });
  assert.deepEqual([porRol.estado, porRol.data.saldo], [200, 0.3]);
  assert.equal((await asientoCuadrado(a.empresa.id, 'COBRO_FALTANTE'))[1][0], 'Cuentas por Cobrar Empleados');

  const pdf = await llamar(a, 'GET', `/caja/${id}/acta.pdf`);
  assert.equal(pdf.status, 200);
  assert.ok(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.equal((await llamar(b, 'GET', `/caja/${id}/acta.pdf`)).status, 404);

  // Sobrante: queda visible y no compensa el faltante. Lite también hace arqueo.
  const sobra = await pedir(b, 'POST', '/caja/cierre', { arqueo: { billete5: 1, moneda25: 1 } });
  assert.equal(sobra.estado, 200, JSON.stringify(sobra));
  const pendientesB = (await pedir(b, 'GET', '/caja/faltantes')).data;
  assert.deepEqual([pendientesB.faltantes, pendientesB.sobrantes.map((s) => s.monto)], [[], [0.25]]);
  // Lo que no es efectivo no toca el arqueo: la venta sigue y no entra a la caja cerrada.
  const movimientos = await prisma.caja_movimientos.count({ where: { empresaId: b.empresa.id } });
  const conTarjeta = await pedir(b, 'POST', '/notas-venta', nota('Otros con utilización del sistema financiero'));
  assert.equal(conTarjeta.estado, 201, JSON.stringify(conTarjeta));
  assert.equal(await prisma.caja_movimientos.count({ where: { empresaId: b.empresa.id } }), movimientos);

  // Pago en efectivo un día con la caja abierta: entra a caja y salda la deuda.
  await prisma.cajas_diarias.update({ where: { id }, data: { fechaOperacion: new Date('2026-01-02T00:00:00.000Z') } });
  assert.equal((await pagar(a, { forma: 'EFECTIVO', monto: 0.3, respaldo: 'Recibo 2' })).data.saldo, 0);
  assert.equal(Number((await prisma.caja_movimientos.findFirst({ where: { empresaId: a.empresa.id, categoria: 'FALTANTE_CAJA' } })).monto), 0.3);
  assert.deepEqual((await pedir(a, 'GET', '/caja/faltantes')).data.faltantes, []);
});

// Repuestos de la orden de servicio (abastecimiento y pedidos) y
// notificaciones del sistema (2026-12-20).
const test = require('node:test');
const assert = require('node:assert/strict');
const taller = require('../utils/taller');
const notif = require('../utils/notificaciones');

function bdProductos(lista) {
  return {
    productos_servicios: {
      findMany: async ({ where }) => lista.filter((p) => p.empresaId === where.empresaId && where.OR.some((c) => (
        (c.id && c.id.in.includes(p.id)) || (c.codigoPrincipal && c.codigoPrincipal.in.includes(p.codigoPrincipal))
      ))),
    },
  };
}

test('abastecimiento: en bodega, sin stock (suma la demanda), no registrado y no inventariable', async () => {
  const db = bdProductos([
    { id: 1, empresaId: 1, codigoPrincipal: 'MEM8', inventariable: true, stockActual: 2 },
    { id: 2, empresaId: 1, codigoPrincipal: 'PEGA', inventariable: false, stockActual: 0 },
  ]);
  const items = [
    { uid: 'a', tipo: 'REPUESTO', productoId: 1, cantidad: 1 },
    { uid: 'b', tipo: 'REPUESTO', codigoPrincipal: 'mem8', cantidad: 2 }, // 1 + 2 > 2
    { uid: 'c', tipo: 'REPUESTO', descripcion: 'Pantalla', cantidad: 1 },
    { uid: 'd', tipo: 'REPUESTO', productoId: 2, cantidad: 1 },
    { uid: 'e', tipo: 'MANO_OBRA', cantidad: 1 },
    { uid: 'f', tipo: 'REPUESTO', productoId: 1, cantidad: 1, bodega: { fecha: 'x' } },
  ];
  const ab = await taller.abastecimientoRepuestos(db, 1, items);
  assert.equal(ab.a.estado, 'EN_BODEGA');
  assert.equal(ab.b.estado, 'SIN_STOCK');
  assert.equal(ab.c.estado, 'NO_REGISTRADO');
  assert.equal(ab.d.estado, 'NO_INVENTARIABLE');
  assert.equal(ab.e, undefined);
  assert.equal(ab.f, undefined, 'lo ya entregado por bodega no cuenta');

  const { items: marcados, avisos } = taller.marcarPedidos(items, ab, { usuarioId: 7, ahora: new Date('2026-12-20T10:00:00Z') });
  assert.equal(marcados.find((i) => i.uid === 'b').pedido.estado, 'SOLICITADO');
  assert.equal(marcados.find((i) => i.uid === 'c').pedido.usuarioId, 7);
  assert.equal(marcados.find((i) => i.uid === 'a').pedido, undefined);
  assert.deepEqual(avisos.map((a) => `${a.tipo}:${a.item.uid}`), ['ENTREGAR:a', 'PEDIR:b', 'PEDIR:c']);
  // Ya solicitado: no se vuelve a pedir.
  const otra = taller.marcarPedidos(marcados, ab);
  assert.deepEqual(otra.avisos.map((a) => a.tipo), ['ENTREGAR']);
});

test('ítems: precio por confirmar solo en repuestos; el pedido se conserva si es el mismo repuesto', () => {
  const previos = [{ uid: 'x1', tipo: 'REPUESTO', descripcion: 'Pantalla', codigoPrincipal: null, cantidad: 1, precioUnitario: 60, ivaPorcentaje: 15, pedido: { estado: 'PEDIDO' } }];
  const nuevos = taller.normalizarItemsOrden([
    { uid: 'x1', tipo: 'REPUESTO', descripcion: 'Pantalla', cantidad: 1, precioUnitario: 65, ivaPorcentaje: 15, porCotizar: true, pedido: { estado: 'RECIBIDO' } },
    { tipo: 'MANO_OBRA', descripcion: 'Servicio', cantidad: 1, precioUnitario: 10, ivaPorcentaje: 15, porCotizar: true },
  ], previos);
  assert.equal(nuevos[0].porCotizar, true);
  assert.deepEqual(nuevos[0].pedido, { estado: 'PEDIDO' }, 'el pedido lo maneja bodega, no el formulario');
  assert.equal(nuevos[1].porCotizar, undefined);
  const cambiado = taller.normalizarItemsOrden([{ uid: 'x1', tipo: 'REPUESTO', descripcion: 'Batería', cantidad: 1, precioUnitario: 20, ivaPorcentaje: 15 }], previos);
  assert.equal(cambiado[0].pedido, undefined, 'otro repuesto: el pedido anterior no aplica');
});

test('notificaciones: destinatarios por permiso (incluye multiempresa) y sin repetir la misma clave', async () => {
  const creadas = [];
  const db = {
    usuarios: { findMany: async () => [
      { id: 1, rol: 'admin', permisosExtra: null },
      { id: 2, rol: 'tecnico', permisosExtra: null },
      { id: 3, rol: 'operador', permisosExtra: ['inventario.gestionar'] },
    ] },
    usuario_empresas: { findMany: async () => [
      { rol: 'supervisor', usuario: { id: 9, activo: true, permisosExtra: null } },
      { rol: 'supervisor', usuario: { id: 10, activo: false, permisosExtra: null } },
    ] },
    notificaciones: {
      findMany: async ({ where }) => creadas.filter((n) => where.usuarioId.in.includes(n.usuarioId) && n.clave === where.clave),
      createMany: async ({ data }) => { creadas.push(...data); return { count: data.length }; },
    },
  };
  const ids = await notif.destinatariosConPermiso(db, 1, ['inventario.gestionar'], { excluir: [1] });
  assert.deepEqual(ids.sort(), [3, 9]);
  const aviso = { empresaId: 1, permisos: ['inventario.gestionar'], tipo: 'REPUESTO_PEDIR', titulo: 'Pedir', clave: 'REP-1-a-PEDIR' };
  assert.equal(await notif.notificarPorPermiso(db, aviso), 3);
  assert.equal(await notif.notificarPorPermiso(db, aviso), 0, 'misma clave: no se repite');
  assert.equal(await notif.notificarSeguro(async () => { throw new Error('x'); }), 0);
});

test('notificaciones: con correo=true se envía en segundo plano solo a quien tiene correo', async () => {
  const enviados = [];
  notif._interno.setEnviarCorreo(async (m) => { enviados.push(m); });
  const creadas = [];
  const db = {
    usuarios: { findMany: async () => [{ email: 'bodega@x.ec', nombre: 'Ana' }, { email: null, nombre: 'Sin correo' }] },
    notificaciones: {
      findMany: async () => [],
      createMany: async ({ data }) => { creadas.push(...data); return { count: data.length }; },
    },
  };
  const antes = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'https://aela.ejemplo.ec/';
  const n = await notif.notificar(db, { empresaId: 1, usuarios: [5, 6], tipo: 'REPUESTO_PEDIR', titulo: 'Pedir repuesto — orden N.° 3', mensaje: '1 × Pantalla', enlace: '/servicio-tecnico/repuestos', correo: true });
  await new Promise((r) => setTimeout(r, 20));
  process.env.FRONTEND_URL = antes;
  notif._interno.setEnviarCorreo(null);
  assert.equal(n, 2);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].to, 'bodega@x.ec');
  assert.match(enviados[0].subject, /Pedir repuesto/);
  assert.match(enviados[0].text, /https:\/\/aela\.ejemplo\.ec\/servicio-tecnico\/repuestos/);
});

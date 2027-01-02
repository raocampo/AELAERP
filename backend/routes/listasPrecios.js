const express = require('express');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { exigirOperacionDiaria } = require('../utils/operacionDiaria');
const { precioDeLista, normalizarLista } = require('../utils/listasPrecios');

const router = express.Router();
router.use(proteger, exigirOperacionDiaria);
const gestionar = autorizarPermiso('productos.gestionar');
const vender = autorizarPermiso(['productos.ver', 'facturacion.emitir', 'pos.usar', 'notasVenta.gestionar']);
const id = (v) => (/^[1-9]\d{0,8}$/.test(String(v)) ? Number(v) : -1);
const db = (req) => req.prisma || prisma;

const manejar = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    if (error.code === 'P2002') return res.status(400).json({ success: false, mensaje: 'Ya existe una lista con ese nombre.' });
    console.error('Listas de precios:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo completar la operación con las listas de precios.' });
  }
};
const lista = async (req, res) => {
  const fila = await db(req).listas_precios.findFirst({ where: { id: id(req.params.id), empresaId: req.empresa.id } });
  if (!fila) res.status(404).json({ success: false, mensaje: 'Lista no encontrada.' });
  return fila;
};

router.get('/', vender, manejar(async (req, res) => {
  const data = await db(req).listas_precios.findMany({
    where: { empresaId: req.empresa.id }, orderBy: { nombre: 'asc' },
    include: { _count: { select: { precios: true, clientes: true } } },
  });
  res.json({ success: true, data });
}));

// Lista que le corresponde a un cliente, con los precios ya resueltos de los
// códigos pedidos (para las líneas que ya están en pantalla).
router.post('/resolver', vender, manejar(async (req, res) => {
  const identificacion = String(req.body?.identificacion || '').trim();
  const cliente = identificacion ? await db(req).clientes.findFirst({
    where: { empresaId: req.empresa.id, identificacion }, include: { listaPrecio: { include: { precios: { include: { producto: { select: { codigoPrincipal: true } } } } } } },
  }) : null;
  const l = cliente?.listaPrecio;
  if (!l || !l.activo) return res.json({ success: true, data: null });
  const fijos = Object.fromEntries(l.precios.map((p) => [p.producto.codigoPrincipal, Number(p.precio)]));
  const codigos = [...new Set((Array.isArray(req.body.codigos) ? req.body.codigos : []).map(String))].slice(0, 500);
  const productos = codigos.length ? await db(req).productos_servicios.findMany({
    where: { empresaId: req.empresa.id, codigoPrincipal: { in: codigos } }, select: { codigoPrincipal: true, precioUnitario: true },
  }) : [];
  const precios = Object.fromEntries(productos.map((p) => [p.codigoPrincipal,
    precioDeLista({ precioBase: p.precioUnitario, descuentoPct: l.descuentoPct, precioFijo: fijos[p.codigoPrincipal] })]));
  res.json({ success: true, data: { id: l.id, nombre: l.nombre, descuentoPct: Number(l.descuentoPct), fijos, precios } });
}));

router.post('/', gestionar, manejar(async (req, res) => {
  let datos; try { datos = normalizarLista(req.body); } catch (e) { return res.status(400).json({ success: false, mensaje: e.message }); }
  res.status(201).json({ success: true, data: await db(req).listas_precios.create({ data: { ...datos, empresaId: req.empresa.id } }) });
}));

router.put('/:id', gestionar, manejar(async (req, res) => {
  const fila = await lista(req, res); if (!fila) return;
  let datos; try { datos = normalizarLista(req.body); } catch (e) { return res.status(400).json({ success: false, mensaje: e.message }); }
  res.json({ success: true, data: await db(req).listas_precios.update({ where: { id: fila.id }, data: datos }) });
}));

router.get('/:id', gestionar, manejar(async (req, res) => {
  const fila = await lista(req, res); if (!fila) return;
  const [precios, clientes] = await Promise.all([
    db(req).precios_lista.findMany({ where: { listaId: fila.id }, include: { producto: { select: { id: true, codigoPrincipal: true, nombre: true, precioUnitario: true } } }, orderBy: { producto: { nombre: 'asc' } } }),
    db(req).clientes.findMany({ where: { empresaId: req.empresa.id, listaPrecioId: fila.id }, select: { id: true, identificacion: true, razonSocial: true }, orderBy: { razonSocial: 'asc' } }),
  ]);
  res.json({ success: true, data: { ...fila, precios, clientes } });
}));

// precio vacío quita el precio fijo.
router.put('/:id/precios/:productoId', gestionar, manejar(async (req, res) => {
  const fila = await lista(req, res); if (!fila) return;
  const producto = await db(req).productos_servicios.findFirst({ where: { id: id(req.params.productoId), empresaId: req.empresa.id } });
  if (!producto) return res.status(404).json({ success: false, mensaje: 'Producto no encontrado.' });
  const clave = { listaId_productoId: { listaId: fila.id, productoId: producto.id } };
  if (req.body?.precio === '' || req.body?.precio == null) {
    await db(req).precios_lista.deleteMany({ where: { listaId: fila.id, productoId: producto.id } });
    return res.json({ success: true, data: null });
  }
  const precio = Number(req.body.precio);
  if (!Number.isFinite(precio) || precio <= 0 || precio >= 1e9) return res.status(400).json({ success: false, mensaje: 'El precio debe ser mayor que cero.' });
  const data = await db(req).precios_lista.upsert({ where: clave, create: { listaId: fila.id, productoId: producto.id, precio }, update: { precio } });
  res.json({ success: true, data });
}));

// Asigna o quita la lista de un cliente.
router.put('/clientes/:clienteId', gestionar, manejar(async (req, res) => {
  let listaPrecioId = null;
  if (req.body?.listaPrecioId) {
    req.params.id = req.body.listaPrecioId;
    const fila = await lista(req, res); if (!fila) return;
    listaPrecioId = fila.id;
  }
  const r = await db(req).clientes.updateMany({ where: { id: id(req.params.clienteId), empresaId: req.empresa.id }, data: { listaPrecioId } });
  if (!r.count) return res.status(404).json({ success: false, mensaje: 'Cliente no encontrado.' });
  res.json({ success: true });
}));

module.exports = router;

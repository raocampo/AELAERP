// Órdenes de compra. Son un pedido al proveedor: no mueven inventario ni
// contabilidad, eso ocurre al registrar la factura. Los precios son referenciales.
class ErrorOrden extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function validarItems(lista) {
  if (!Array.isArray(lista) || lista.length === 0 || lista.length > 200) throw new ErrorOrden('La orden necesita entre 1 y 200 productos.');
  const items = lista.map((i, n) => {
    const descripcion = String(i?.descripcion || '').trim().slice(0, 300);
    const cantidad = Number(i?.cantidad);
    const precio = Number(i?.precio || 0);
    if (!descripcion) throw new ErrorOrden(`Falta la descripción de la línea ${n + 1}.`);
    if (!(cantidad > 0) || cantidad > 1e7) throw new ErrorOrden(`Revise la cantidad de la línea ${n + 1}.`);
    if (!(precio >= 0) || precio > 1e9) throw new ErrorOrden(`Revise el precio de la línea ${n + 1}.`);
    return { codigo: String(i.codigo || '').trim().slice(0, 50), descripcion, cantidad, precio };
  });
  return { items, total: r2(items.reduce((s, i) => s + r2(i.cantidad * i.precio), 0)) };
}

async function datos(db, empresaId, cuerpo, hoy) {
  const proveedorId = Number(cuerpo?.proveedorId);
  const proveedor = Number.isInteger(proveedorId) && await db.proveedores.findFirst({ where: { id: proveedorId, empresaId } });
  if (!proveedor) throw new ErrorOrden('Seleccione un proveedor.');
  const fecha = (v) => (FECHA.test(v || '') && !Number.isNaN(Date.parse(v)) ? new Date(`${v}T12:00:00Z`) : null);
  return {
    proveedorId,
    fecha: fecha(cuerpo.fecha) || fecha(hoy),
    fechaEntrega: fecha(cuerpo.fechaEntrega),
    observaciones: String(cuerpo.observaciones || '').trim().slice(0, 500) || null,
    ...validarItems(cuerpo.items),
  };
}

async function crear({ db, empresaId, usuarioId, cuerpo, hoy }) {
  const data = await datos(db, empresaId, cuerpo, hoy);
  for (let intento = 0; ; intento += 1) {
    const ultima = await db.ordenes_compra.findFirst({ where: { empresaId }, orderBy: { id: 'desc' }, select: { numero: true } });
    const numero = `OC-${String(Number(ultima?.numero.slice(3) || 0) + 1).padStart(6, '0')}`;
    try {
      return await db.ordenes_compra.create({ data: { ...data, empresaId, usuarioId, numero } });
    } catch (e) {
      if (e.code !== 'P2002' || intento >= 4) throw e;
    }
  }
}

async function buscar(db, empresaId, id) {
  const orden = await db.ordenes_compra.findFirst({ where: { id, empresaId }, include: { proveedor: true, compra: { select: { id: true, numeroFactura: true, importeTotal: true } } } });
  if (!orden) throw new ErrorOrden('Orden no encontrada.', 404);
  return orden;
}

// El cambio de estado va en el WHERE: dos clics a la vez no aplican dos veces.
async function cambiar(db, empresaId, id, desde, data) {
  const { count } = await db.ordenes_compra.updateMany({ where: { id, empresaId, estado: { in: desde } }, data: { ...data, updatedAt: new Date() } });
  if (!count) {
    await buscar(db, empresaId, id);
    throw new ErrorOrden('El estado de la orden no permite esta acción.', 409);
  }
  return buscar(db, empresaId, id);
}

const actualizar = async ({ db, empresaId, id, cuerpo, hoy }) => cambiar(db, empresaId, id, ['BORRADOR'], await datos(db, empresaId, cuerpo, hoy));
const aprobar = ({ db, empresaId, id, usuarioId }) => cambiar(db, empresaId, id, ['BORRADOR'], { estado: 'APROBADA', aprobadaPorId: usuarioId, aprobadaEn: new Date() });
const anular = ({ db, empresaId, id }) => cambiar(db, empresaId, id, ['BORRADOR', 'APROBADA'], { estado: 'ANULADA' });

/** Facturas de compra del mismo proveedor que aún no están ligadas a una orden. */
async function facturasDisponibles({ db, empresaId, id }) {
  const orden = await buscar(db, empresaId, id);
  return db.facturas_compra.findMany({
    where: { empresaId, anulada: false, identificacionProveedor: orden.proveedor.identificacion, ordenCompra: null },
    select: { id: true, numeroFactura: true, fechaEmision: true, importeTotal: true },
    orderBy: { fechaEmision: 'desc' }, take: 50,
  });
}

async function recibir({ db, empresaId, id, compraId }) {
  const disponibles = await facturasDisponibles({ db, empresaId, id });
  if (!disponibles.some((f) => f.id === Number(compraId))) throw new ErrorOrden('Elija una factura de este proveedor que no esté ligada a otra orden.');
  return cambiar(db, empresaId, id, ['APROBADA'], { estado: 'RECIBIDA', compraId: Number(compraId) });
}

module.exports = { ErrorOrden, validarItems, crear, actualizar, aprobar, anular, recibir, buscar, facturasDisponibles };

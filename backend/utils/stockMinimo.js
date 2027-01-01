const { createHash } = require('node:crypto');
function filtroStock(db, empresaId) {
  return { empresaId, activo: true, inventariable: true, OR: [
    { stockActual: { lt: 0 } },
    { stockMinimo: { gt: 0 }, stockActual: { lte: db.productos_servicios.fields.stockMinimo } },
  ] };
}
function resumenStock(productos) {
  const filas = productos.map(p => ({ id: p.id, codigo: p.codigoPrincipal, nombre: p.nombre, stock: Number(p.stockActual), minimo: Number(p.stockMinimo), negativo: Number(p.stockActual) < 0 }));
  const firma = createHash('sha256').update(JSON.stringify(filas.map(p => [p.id, p.stock, p.minimo]).sort((a, b) => a[0] - b[0]))).digest('hex');
  return { filas, total: filas.length, negativos: filas.filter(p => p.negativo).length, firma };
}
async function consultarStock(db, empresaId) {
  return resumenStock(await db.productos_servicios.findMany({
    where: filtroStock(db, empresaId), orderBy: [{ stockActual: 'asc' }, { id: 'asc' }],
    select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true, stockMinimo: true },
  }));
}
async function avisarStock(db, empresaId, { notificar = require('./notificaciones').notificarPorPermiso, correo = false } = {}) {
  const resumen = await consultarStock(db, empresaId);
  if (!resumen.total) return 0;
  return notificar(db, {
    empresaId, permisos: ['inventario.ver'], tipo: 'STOCK_MINIMO', titulo: `${resumen.total} productos necesitan revisión de stock`,
    mensaje: `${resumen.negativos} con existencias negativas.\n${resumen.filas.slice(0, 20).map(p => `${p.codigo}: ${p.stock} (mínimo ${p.minimo})`).join('\n')}`,
    enlace: '/inventario/stock-minimo', clave: `stock-minimo:${empresaId}:${resumen.firma}`, correo,
  });
}
module.exports = { filtroStock, resumenStock, consultarStock, avisarStock };

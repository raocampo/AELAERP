const { Prisma } = require('@prisma/client');
const { fechaCivil } = require('./operacionDiaria');
const { inicioDiaEC, finDiaEC, formatFechaHora } = require('./fechas');
const D = n => new Prisma.Decimal(n);
function construirKardex(movimientos, { desde = null, stockSinMovimientos = null } = {}) {
  const avisos = new Set(), filas = [];
  let stock = movimientos.length ? Number(movimientos[0].stockAnterior) : stockSinMovimientos;
  let valor = stock === 0 ? D(0) : null;
  if (valor === null) avisos.add('El saldo inicial no tiene costo de apertura respaldado en los movimientos.');
  let apertura = { stock, valor: valor?.toFixed(2) ?? null };
  for (const m of movimientos) {
    if (stock !== null && !D(m.stockAnterior).equals(D(stock))) { valor = null; avisos.add('El historial tiene diferencias de existencias entre movimientos; revise la apertura y los ajustes.'); }
    const delta = D(m.stockNuevo).minus(m.stockAnterior);
    const costo = m.costoUnitario == null ? null : D(m.costoUnitario);
    const importe = costo && costo.isFinite() && costo.gte(0) ? delta.times(costo).toDecimalPlaces(2) : null;
    if (importe === null) { valor = null; avisos.add('Hay movimientos sin costo válido registrado; no se estima su valor.'); }
    else if (valor !== null) valor = valor.plus(importe);
    stock = Number(m.stockNuevo);
    if (desde && new Date(m.createdAt) < desde) { apertura = { stock, valor: valor?.toFixed(2) ?? null }; continue; }
    filas.push({ id: m.id, fecha: m.createdAt, fechaLocal: formatFechaHora(m.createdAt), tipo: m.tipo, referencia: m.referencia || '',
      entrada: delta.gt(0) ? delta.toFixed(3) : '0.000', salida: delta.lt(0) ? delta.abs().toFixed(3) : '0.000', costo: costo?.toFixed(4) ?? null,
      valorEntrada: importe && delta.gt(0) ? importe.toFixed(2) : (importe === null ? null : '0.00'),
      valorSalida: importe && delta.lt(0) ? importe.abs().toFixed(2) : (importe === null ? null : '0.00'),
      saldoStock: stock, saldoValor: valor?.toFixed(2) ?? null,
    });
  }
  return { apertura, filas, cierre: { stock, valor: valor?.toFixed(2) ?? null }, advertencias: [...avisos] };
}
function periodoKardex(consulta = {}) {
  const desde = consulta.desde ? (fechaCivil(consulta.desde), inicioDiaEC(consulta.desde)) : null;
  const hasta = consulta.hasta ? (fechaCivil(consulta.hasta), finDiaEC(consulta.hasta)) : null;
  if (desde && hasta && desde >= hasta) throw new Error('Revise el período del Kardex.');
  return { desde, hasta };
}
async function consultarKardex(db, empresaId, productoId, consulta = {}) {
  const { desde, hasta } = periodoKardex(consulta);
  const producto = await db.productos_servicios.findFirst({ where: { id: productoId, empresaId }, select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true } });
  if (!producto) return null;
  const movimientos = await db.movimientos_inventario.findMany({ where: { empresaId, productoId, ...(hasta ? { createdAt: { lt: hasta } } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, tipo: true, stockAnterior: true, stockNuevo: true, costoUnitario: true, referencia: true, createdAt: true } });
  const resultado = construirKardex(movimientos, { desde, stockSinMovimientos: hasta ? null : Number(producto.stockActual) });
  if (!hasta && movimientos.length && !D(resultado.cierre.stock).equals(producto.stockActual)) {
    resultado.advertencias.push('El stock actual no coincide con el último movimiento registrado.'); resultado.cierre.valor = null;
  }
  return { producto, ...resultado, metodo: 'Costos registrados por movimiento; no se reconstruye un costo de apertura desconocido.' };
}
module.exports = { construirKardex, periodoKardex, consultarKardex };

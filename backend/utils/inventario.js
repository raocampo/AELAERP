const prisma = require('../config/prisma');
const { asegurarConfiguracionSistemaEmpresa } = require('./configuracionSistema');
const { prepararMovimientoSucursal } = require('./stockSucursal');

function roundStock(valor) {
  return Number(Number(valor || 0).toFixed(3));
}

async function aplicarMovimientoInventario({
  tx = prisma,
  empresaId,
  productoId,
  usuarioId = null,
  tipo,
  deltaCantidad,
  referencia = null,
  observacion = null,
  metadata = null,
  costoUnitario = null,
  // Sucursales fase 3: undefined = automática (caja del request, o la del
  // movimiento original si es una anulación); número = esa sucursal.
  sucursalId = undefined,
  // Venta de un producto escrito a mano que bodega todavía no ingresa.
  permitirNegativo = false,
}) {
  const base = await asegurarConfiguracionSistemaEmpresa(empresaId, tx);
  const config = permitirNegativo ? { ...base, permitirStockNegativo: true } : base;
  if (!config?.inventarioHabilitado) return null;

  const producto = await tx.productos_servicios.findFirst({
    where: { id: parseInt(productoId, 10), empresaId },
  });

  if (!producto) throw new Error('Producto no encontrado para movimiento de inventario');
  if (!producto.inventariable) return null;

  const delta = roundStock(deltaCantidad);
  if (delta === 0) return null;

  const stockAnterior = roundStock(producto.stockActual);
  const stockNuevo = roundStock(stockAnterior + delta);

  // Solo las salidas se frenan: un ingreso menor que lo ya vendido debe poder registrarse.
  if (!config.permitirStockNegativo && delta < 0 && stockNuevo < 0) {
    throw new Error(`Stock insuficiente para ${producto.nombre}. Disponible: ${stockAnterior}`);
  }

  // Comprobar el stock de la sucursal ANTES de escribir nada.
  const enSucursal = await prepararMovimientoSucursal({
    tx, empresaId, config, producto, tipo, referencia, delta, stockNuevoTotal: stockNuevo, sucursalId,
  });

  const productoActualizado = await tx.productos_servicios.update({
    where: { id: producto.id },
    data: {
      stockActual: stockNuevo,
      ...(costoUnitario !== null && costoUnitario !== undefined ? { costoUnitario: Number(costoUnitario) } : {}),
    },
  });

  if (enSucursal) await enSucursal.aplicar();

  const movimiento = await tx.movimientos_inventario.create({
    data: {
      empresaId,
      productoId: producto.id,
      usuarioId: usuarioId ? parseInt(usuarioId, 10) : null,
      tipo,
      cantidad: Math.abs(delta),
      stockAnterior,
      stockNuevo,
      costoUnitario: costoUnitario !== null && costoUnitario !== undefined
        ? Number(costoUnitario)
        : Number(productoActualizado.costoUnitario || producto.costoUnitario || 0),
      referencia,
      observacion,
      metadata,
      sucursalId: enSucursal?.sucursalId ?? null,
    },
  });

  return { producto: productoActualizado, movimiento };
}

// Máximo de ítems en catálogo para el plan Lite — mismo tope que
// checkLimiteProductos (middleware/edition.js), duplicado acá porque ese
// middleware depende de `req` y esto corre dentro de una transacción sin
// acceso a la request.
const LIMITE_PRODUCTOS_LITE = 200;

// Crea en el catálogo, ANTES de aplicar los movimientos de venta, los
// productos nuevos que el usuario pidió explícitamente agregar desde una
// línea manual de POS/Factura/Nota de Venta (checkbox "Añadir al
// catálogo" — ver PuntoVenta.jsx, FormFactura.jsx y FormNotaVenta.jsx). Idempotente: si el código ya existe
// (fue creado por otra línea de la misma venta, o ya estaba en el
// catálogo) no hace nada con él. Solo llamar en el sentido "aplicar"
// (nunca al revertir/anular — ver aplicarMovimientosVentaDesdeDetalles).
// Con el módulo de inventario apagado el producto igual se crea (sin control
// de stock: inventariable false), para no tener que volver a escribirlo.
const MARCA_PENDIENTE = 'pendiente de ingreso en bodega';
const TIPOS_DE_VENTA = ['VENTA_NOTA', 'VENTA_FACTURA', 'ANULACION_NOTA', 'ANULACION_FACTURA'];

// Creado desde una venta y sin ningún movimiento de bodega todavía: se puede
// seguir vendiendo, y el stock negativo muestra cuánto falta por ingresar.
async function _pendienteDeIngreso(tx, productoId) {
  const creado = await tx.movimientos_inventario.count({
    where: { productoId, observacion: { contains: MARCA_PENDIENTE } },
  });
  if (!creado) return false;
  return (await tx.movimientos_inventario.count({
    where: { productoId, tipo: { notIn: TIPOS_DE_VENTA } },
  })) === 0;
}

async function _asegurarProductosDesdeDetalles({ tx, empresaId, detalles, inventariable = true }) {
  const porCodigo = new Map();
  for (const d of detalles) {
    if (!d?.crearEnCatalogo) continue;
    const codigo = String(d.codigoPrincipal || '').trim().toUpperCase();
    if (!codigo || porCodigo.has(codigo)) continue;
    porCodigo.set(codigo, d);
  }
  if (porCodigo.size === 0) return new Set();

  const codigos = [...porCodigo.keys()];
  const existentes = await tx.productos_servicios.findMany({
    where: { empresaId, codigoPrincipal: { in: codigos } },
    select: { codigoPrincipal: true },
  });
  const yaExisten = new Set(existentes.map((p) => p.codigoPrincipal));
  const faltantes = codigos.filter((c) => !yaExisten.has(c));
  if (faltantes.length === 0) return new Set();

  const empresa = await tx.empresas.findUnique({ where: { id: empresaId }, select: { plan: true } });
  const plan = empresa?.plan === 'full' ? 'pro' : (empresa?.plan || 'pro');
  if (plan === 'lite') {
    const total = await tx.productos_servicios.count({ where: { empresaId } });
    if (total + faltantes.length > LIMITE_PRODUCTOS_LITE) {
      throw new Error(`El plan AELA Lite permite un máximo de ${LIMITE_PRODUCTOS_LITE} productos en el catálogo. Desmarca "Añadir al catálogo" en la línea manual, o actualiza de plan.`);
    }
  }

  for (const codigo of faltantes) {
    const d = porCodigo.get(codigo);
    try {
      await tx.productos_servicios.create({
        data: {
          empresaId,
          codigoPrincipal: codigo,
          nombre: String(d.descripcion || codigo).trim().slice(0, 300) || codigo,
          precioUnitario: Number(d.precioUnitario || 0),
          tarifaIva: Number(d.ivaPorcentaje ?? d.tarifaIva ?? 15),
          inventariable,
          unidadMedida: 'UND',
        },
      });
    } catch (err) {
      // P2002 = ya lo creó otra línea de la misma venta con el mismo
      // código (carrera dentro de la propia transacción) — no es un error.
      if (err.code !== 'P2002') throw err;
    }
  }
  return new Set(faltantes);
}

async function aplicarMovimientosVentaDesdeDetalles({
  tx = prisma,
  empresaId,
  usuarioId = null,
  detalles = [],
  tipoDocumento = 'FACTURA',
  referencia = null,
  metadata = null,
  revertir = false,
}) {
  const config = await asegurarConfiguracionSistemaEmpresa(empresaId, tx);
  // Las líneas manuales marcadas "Añadir al catálogo" se guardan como producto
  // siempre, también sin el módulo de inventario (antes se omitían).
  let creados = new Set();
  if (!revertir) {
    creados = await _asegurarProductosDesdeDetalles({ tx, empresaId, detalles, inventariable: Boolean(config?.inventarioHabilitado) });
  }
  if (!config?.inventarioHabilitado) return [];

  // Buscar los productos ANTES de sumar cantidades (y no después, como
  // antes) — una línea vendida "por paquete" (detalle.esPaquete) descuenta
  // stock por `unidadesPorPaquete`, no por la cantidad de paquetes vendida,
  // y ese factor solo se conoce leyendo el producto real en BD. Nunca se
  // confía en un factor que mande el cliente, para que no se pueda alterar
  // el descuento de stock manipulando el request.
  const codigosDetalle = [...new Set(
    detalles.map((d) => String(d.codigoPrincipal || '').trim().toUpperCase()).filter(Boolean)
  )];
  if (codigosDetalle.length === 0) return [];

  const productos = await tx.productos_servicios.findMany({
    where: {
      empresaId,
      codigoPrincipal: { in: codigosDetalle },
      inventariable: true,
    },
  });
  const productoPorCodigo = new Map(productos.map((p) => [p.codigoPrincipal, p]));

  const agregados = new Map();
  detalles.forEach((detalle) => {
    const codigo = String(detalle.codigoPrincipal || '').trim().toUpperCase();
    const cantidadLinea = roundStock(detalle.cantidad || 0);
    if (!codigo || cantidadLinea <= 0) return;
    const factor = detalle.esPaquete
      ? Math.max(1, parseInt(productoPorCodigo.get(codigo)?.unidadesPorPaquete ?? 1, 10) || 1)
      : 1;
    const cantidad = roundStock(cantidadLinea * factor);
    agregados.set(codigo, roundStock((agregados.get(codigo) || 0) + cantidad));
  });

  if (agregados.size === 0) return [];

  const tipo = revertir
    ? (tipoDocumento === 'NOTA_VENTA' ? 'ANULACION_NOTA' : 'ANULACION_FACTURA')
    : (tipoDocumento === 'NOTA_VENTA' ? 'VENTA_NOTA' : 'VENTA_FACTURA');

  const resultados = [];
  for (const producto of productos) {
    const cantidad = agregados.get(producto.codigoPrincipal);
    if (!cantidad) continue;

    const delta = revertir ? cantidad : -cantidad;
    const nuevo = creados.has(producto.codigoPrincipal);
    const faltaStock = !revertir && !config.permitirStockNegativo
      && roundStock(producto.stockActual) - cantidad < 0;
    const permitirNegativo = faltaStock && (nuevo || await _pendienteDeIngreso(tx, producto.id));
    const resultado = await aplicarMovimientoInventario({
      tx,
      permitirNegativo,
      empresaId,
      productoId: producto.id,
      usuarioId,
      tipo,
      deltaCantidad: delta,
      referencia,
      observacion: `${revertir ? 'Reverso' : 'Salida'} automática por ${tipoDocumento.toLowerCase()}${nuevo ? ` · producto nuevo, ${MARCA_PENDIENTE}` : ''}`,
      metadata,
      costoUnitario: producto.costoUnitario,
    });

    if (resultado) resultados.push(resultado);
  }

  return resultados;
}

module.exports = {
  roundStock,
  aplicarMovimientoInventario,
  aplicarMovimientosVentaDesdeDetalles,
};

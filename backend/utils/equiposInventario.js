/**
 * Módulo Equipos ↔ compras e inventario.
 *
 * - IMEI pendientes de compras: las líneas de productos con control de serie
 *   cuyas unidades todavía no se registraron (sobre todo las compras que
 *   llegan del buzón del SRI, cuyas líneas pueden venir sin producto enlazado
 *   y solo con el código del proveedor).
 * - Bajas de inventario por unidad: qué IMEI/series salen en una baja, cómo
 *   pasan a BAJA y cómo vuelven a stock si la baja se anula.
 */
const { ErrorEquipos, registrarEvento } = require('./equipos');
const { buscarProductoCoincidente } = require('./comprasInventario');

const MAX_COMPRAS_REVISION = 1500;

function detallesDe(compra) {
  if (Array.isArray(compra?.detalles)) return compra.detalles;
  if (typeof compra?.detalles === 'string') {
    try { return JSON.parse(compra.detalles || '[]'); } catch { return []; }
  }
  return [];
}

/** Unidades físicas de una línea de compra (venta por paquete incluida). */
function unidadesLinea(linea, producto = null) {
  const porPaquete = Math.max(1, parseInt(linea?.unidadesPorPaquete ?? producto?.unidadesPorPaquete ?? 1, 10) || 1);
  return Math.floor((Number(linea?.cantidad) || 0) * porPaquete);
}

// Igual que esCodigoAuxiliarValido de utils/comprasInventario.js.
const codigoAuxValido = (c) => { const v = String(c || '').trim(); return v !== '' && v !== '0'; };

/**
 * Catálogo en memoria de los productos con control de serie, para resolver
 * muchas líneas sin una consulta por línea. Mismo orden que
 * buscarProductoCoincidente: productoId → código principal → código auxiliar → alias.
 */
async function catalogoSerie(db, empresaId) {
  const productos = await db.productos_servicios.findMany({
    where: { empresaId, controlSerie: true, activo: true },
    select: { id: true, nombre: true, codigoPrincipal: true, codigoAuxiliar: true, unidadesPorPaquete: true, equipoTipoId: true },
  });
  const porId = new Map(productos.map((p) => [p.id, p]));
  const porCodigo = new Map();
  const porAuxiliar = new Map();
  for (const p of productos) {
    if (p.codigoPrincipal) porCodigo.set(p.codigoPrincipal, p);
    if (codigoAuxValido(p.codigoAuxiliar)) porAuxiliar.set(p.codigoAuxiliar, p);
  }
  const alias = new Map();
  if (productos.length && db.codigos_compra_alternos) {
    const filas = await db.codigos_compra_alternos.findMany({
      where: { empresaId, productoId: { in: productos.map((p) => p.id) } },
      select: { codigo: true, productoId: true, unidadesEquivalentes: true },
    });
    for (const a of filas) alias.set(a.codigo, { ...porId.get(a.productoId), unidadesPorPaquete: a.unidadesEquivalentes });
  }
  // Ids de productos activos SIN control de serie no se conocen aquí: si la
  // línea ya tiene productoId y no es de serie, se respeta y no se sugiere.
  return {
    vacio: productos.length === 0,
    resolver(linea) {
      if (linea?.productoId) return porId.get(Number(linea.productoId)) || null;
      if (linea?.codigoPrincipal && porCodigo.has(linea.codigoPrincipal)) return porCodigo.get(linea.codigoPrincipal);
      if (codigoAuxValido(linea?.codigoAuxiliar) && porAuxiliar.has(linea.codigoAuxiliar)) return porAuxiliar.get(linea.codigoAuxiliar);
      for (const c of [linea?.codigoPrincipal, codigoAuxValido(linea?.codigoAuxiliar) ? linea.codigoAuxiliar : null]) {
        if (c && alias.has(c)) return alias.get(c);
      }
      return null;
    },
  };
}

/** Producto de una línea de compra, resuelto en el servidor (nunca lo manda el cliente). */
async function productoDeLinea(db, empresaId, linea) {
  if (!linea) return null;
  const p = await buscarProductoCoincidente(db, empresaId, linea);
  if (!p) return null;
  // Si la línea apunta a un producto concreto, solo vale ese.
  if (linea.productoId && Number(linea.productoId) !== p.id) return null;
  return p;
}

/** Unidades registradas por línea (todas las de la compra cuentan, también las dadas de baja). */
async function registradasPorLinea(db, empresaId, compraIds) {
  if (!compraIds.length) return new Map();
  const unidades = await db.equipos.findMany({
    where: { empresaId, compraId: { in: compraIds } },
    select: { compraId: true, compraLinea: true },
  });
  const mapa = new Map();
  for (const u of unidades) {
    const k = `${u.compraId}:${u.compraLinea}`;
    mapa.set(k, (mapa.get(k) || 0) + 1);
  }
  return mapa;
}

/**
 * Líneas con control de serie de una compra: cuántas unidades tiene, cuántas
 * ya se registraron y cuántas faltan.
 */
async function lineasSerieCompra(db, empresaId, compra, catalogo = null) {
  const cat = catalogo || await catalogoSerie(db, empresaId);
  if (cat.vacio) return [];
  const registradas = await registradasPorLinea(db, empresaId, [compra.id]);
  return detallesDe(compra).map((linea, index) => {
    const producto = cat.resolver(linea);
    const reg = registradas.get(`${compra.id}:${index}`) || 0;
    if (!producto && !reg) return null;
    const total = unidadesLinea(linea, producto);
    return {
      index,
      descripcion: linea.descripcion || producto?.nombre || '',
      codigo: linea.codigoPrincipal || null,
      productoId: producto?.id || null,
      productoNombre: producto?.nombre || null,
      enlazado: Boolean(linea.productoId),
      total,
      registradas: reg,
      faltan: Math.max(0, total - reg),
    };
  }).filter(Boolean);
}

/**
 * Compras no anuladas (por defecto del último año) con líneas de equipos a las
 * que les faltan IMEI/series. Agrupado por compra, más recientes primero.
 */
async function comprasPendientesImei(db, empresaId, { dias = 365, soloBuzon = false } = {}) {
  const cat = await catalogoSerie(db, empresaId);
  if (cat.vacio) return { compras: [], unidadesFaltantes: 0, sinProductosSerie: true };
  const desde = new Date(Date.now() - Math.max(1, Math.min(3650, Number(dias) || 365)) * 86400000);
  const compras = await db.facturas_compra.findMany({
    where: { empresaId, anulada: false, fechaEmision: { gte: desde }, ...(soloBuzon ? { origenRegistro: 'BUZON_SRI' } : {}) },
    select: { id: true, numeroFactura: true, razonSocialProveedor: true, fechaEmision: true, origenRegistro: true, detalles: true },
    orderBy: [{ fechaEmision: 'desc' }, { id: 'desc' }],
    take: MAX_COMPRAS_REVISION,
  });
  // Primero se filtran en memoria las compras que tienen alguna línea de serie.
  const candidatas = compras
    .map((c) => ({ c, lineas: detallesDe(c).map((l, i) => ({ l, i, p: cat.resolver(l) })).filter((x) => x.p) }))
    .filter((x) => x.lineas.length);
  const registradas = await registradasPorLinea(db, empresaId, candidatas.map((x) => x.c.id));
  const salida = [];
  let unidadesFaltantes = 0;
  for (const { c, lineas } of candidatas) {
    const pendientes = lineas.map(({ l, i, p }) => {
      const total = unidadesLinea(l, p);
      const reg = registradas.get(`${c.id}:${i}`) || 0;
      return {
        index: i, descripcion: l.descripcion || p.nombre, codigo: l.codigoPrincipal || null,
        productoId: p.id, productoNombre: p.nombre, enlazado: Boolean(l.productoId),
        total, registradas: reg, faltan: Math.max(0, total - reg),
      };
    }).filter((x) => x.faltan > 0);
    if (!pendientes.length) continue;
    unidadesFaltantes += pendientes.reduce((s, x) => s + x.faltan, 0);
    salida.push({
      compraId: c.id, numeroFactura: c.numeroFactura, proveedor: c.razonSocialProveedor,
      fechaEmision: c.fechaEmision, origen: c.origenRegistro, lineas: pendientes,
    });
  }
  return { compras: salida, unidadesFaltantes, sinProductosSerie: false, revisadas: compras.length, tope: compras.length >= MAX_COMPRAS_REVISION };
}

// ─── Bajas de inventario por unidad ──────────────────────────────────────────

function idsUnidades(valor) {
  if (!Array.isArray(valor)) return [];
  return [...new Set(valor.map((v) => Number.parseInt(typeof v === 'object' && v ? v.id ?? v.equipoId : v, 10)).filter((n) => n > 0))];
}

/**
 * Antes de registrar la baja: para cada línea de un producto con control de
 * serie exige las unidades (`item.equipos: [ids]`), que estén en stock, sean
 * de la empresa y de ese producto, y que la cantidad sea igual al número de
 * unidades (salvo la parte del stock que no tiene IMEI registrado). Devuelve Map productoId → [{ equipoId, identificador }].
 * Con el módulo apagado no hace nada.
 */
async function prepararBajaSeries(db, { empresaId, items = [], productos = [] }) {
  const resultado = new Map();
  const cfg = await db.configuracion_sistema.findUnique({ where: { empresaId }, select: { equiposHabilitado: true } });
  if (!cfg?.equiposHabilitado) return resultado;
  const porId = new Map(productos.map((p) => [p.id, p]));
  for (const it of items) {
    const p = porId.get(it.productoId);
    if (!p?.controlSerie) continue;
    const ids = idsUnidades(it.equipos);
    const cantidad = Number(it.cantidad);
    if (!Number.isInteger(cantidad)) throw new ErrorEquipos(`${p.nombre} se maneja por unidades: la cantidad debe ser un número entero`);
    if (ids.length > cantidad) throw new ErrorEquipos(`${p.nombre}: marcó ${ids.length} unidades y la cantidad es ${cantidad}`);
    if (ids.length < cantidad) {
      // Stock anterior al módulo (sin IMEI registrado): esa diferencia puede
      // salir sin marcar unidades, pero nunca más de lo que no tiene IMEI.
      const enStock = await db.equipos.count({ where: { empresaId, productoId: p.id, propietario: 'EMPRESA', estado: 'EN_STOCK' } });
      const sinRegistrar = Math.max(0, Math.floor(Number(p.stockActual) || 0) - enStock);
      if (cantidad - ids.length > sinRegistrar) {
        throw new ErrorEquipos(sinRegistrar > 0
          ? `${p.nombre}: marque las unidades que se dan de baja (solo ${sinRegistrar} del stock no tienen IMEI registrado)`
          : `${p.nombre} se maneja con IMEI / serie: marque qué unidades se dan de baja`);
      }
    }
    if (!ids.length) continue;
    const unidades = await db.equipos.findMany({
      where: { empresaId, id: { in: ids } },
      select: { id: true, productoId: true, estado: true, propietario: true, identificadorPrincipal: true },
    });
    for (const id of ids) {
      const u = unidades.find((x) => x.id === id);
      if (!u) throw new ErrorEquipos(`Una de las unidades de ${p.nombre} no existe`, 404);
      if (u.propietario !== 'EMPRESA') throw new ErrorEquipos(`El equipo ${u.identificadorPrincipal} es de un cliente; no se da de baja del inventario`);
      if (u.productoId !== p.id) throw new ErrorEquipos(`El equipo ${u.identificadorPrincipal} no es de ${p.nombre}`);
      if (u.estado !== 'EN_STOCK') throw new ErrorEquipos(`El equipo ${u.identificadorPrincipal} no está en stock (${u.estado})`, 409);
    }
    resultado.set(p.id, ids.map((id) => ({ equipoId: id, identificador: unidades.find((x) => x.id === id).identificadorPrincipal })));
  }
  return resultado;
}

/**
 * Dentro de la transacción de la baja: las unidades pasan a BAJA (UPDATE
 * condicional, así nadie las vende al mismo tiempo) con su evento. Los IMEI
 * NO se liberan: el equipo existe y puede volver si se anula la baja.
 */
async function aplicarBajaSeries(tx, { empresaId, bajaId, numero, causa, series = [], usuarioId = null }) {
  if (!series.length) return 0;
  const ids = series.map((s) => s.equipoId);
  const r = await tx.equipos.updateMany({ where: { empresaId, id: { in: ids }, estado: 'EN_STOCK' }, data: { estado: 'BAJA' } });
  if (r.count !== ids.length) throw new ErrorEquipos('Una de las unidades ya no está en stock (otra persona la vendió o la movió). Recargue y vuelva a intentar.', 409);
  for (const s of series) {
    await registrarEvento(tx, {
      empresaId, equipoId: s.equipoId, tipo: 'BAJA', usuarioId,
      documentoTipo: 'BAJA_INVENTARIO', documentoId: bajaId,
      detalle: { numero, causa: causa || null },
    });
  }
  return ids.length;
}

/** Al anular la baja: las unidades que siguen de BAJA vuelven a stock. */
async function revertirBajaSeries(tx, { empresaId, bajaId, numero, items = [], motivo = null, usuarioId = null }) {
  const series = items.flatMap((it) => (Array.isArray(it.series) ? it.series : []));
  if (!series.length) return 0;
  let devueltas = 0;
  for (const s of series) {
    const r = await tx.equipos.updateMany({ where: { empresaId, id: s.equipoId, estado: 'BAJA' }, data: { estado: 'EN_STOCK' } });
    if (!r.count) continue;
    devueltas += 1;
    await registrarEvento(tx, {
      empresaId, equipoId: s.equipoId, tipo: 'BAJA_ANULADA', usuarioId,
      documentoTipo: 'BAJA_INVENTARIO', documentoId: bajaId,
      detalle: { numero, motivo },
    });
  }
  return devueltas;
}

module.exports = {
  unidadesLinea,
  catalogoSerie,
  productoDeLinea,
  lineasSerieCompra,
  comprasPendientesImei,
  prepararBajaSeries,
  aplicarBajaSeries,
  revertirBajaSeries,
};

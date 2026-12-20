// ====================================
// utils/equiposReportes.js — AELA
// Reportes del módulo Equipos y Servicio Técnico (fase 5, plan §6.9).
// Cada reporte devuelve { titulo, columnas, filas, resumen } y la misma
// estructura sirve para la pantalla, el Excel y el PDF.
//   columnas: [{ clave, titulo, tipo: 'texto'|'entero'|'dinero'|'fecha'|'porcentaje', ancho }]
//   filas:    [{ [clave]: valor }]
//   resumen:  [[etiqueta, valor]] (valor ya formateado como texto)
// ====================================

const DIA = 86400000;
const ESTADOS_EN_STOCK = ['EN_STOCK', 'RESERVADO', 'EN_REACONDICIONAMIENTO'];

const ETIQUETA_CONDICION = { NUEVO: 'Nuevo', USADO: 'Usado', REACONDICIONADO: 'Reacondicionado' };
const ETIQUETA_ESTADO_EQUIPO = {
  EN_STOCK: 'En stock', RESERVADO: 'Reservado', EN_REACONDICIONAMIENTO: 'En reacondicionamiento', VENDIDO: 'Vendido',
};
const ETIQUETA_ESTADO_ORDEN = {
  RECIBIDO: 'Recibido', EN_DIAGNOSTICO: 'En diagnóstico', ESPERA_APROBACION: 'Espera aprobación', EN_REPARACION: 'En reparación',
  ESPERA_REPUESTO: 'Espera repuesto', LISTO: 'Listo', NO_REPARADO: 'No reparado', ENTREGADO: 'Entregado', ANULADA: 'Anulada',
};
const ETIQUETA_TIPO_ORDEN = { REPARACION: 'Reparación', MANTENIMIENTO: 'Mantenimiento', GARANTIA: 'Garantía' };
const ETIQUETA_ESTADO_TRADEIN = { REGISTRADO: 'Registrado', APLICADO: 'Aplicado', ANULADO: 'Anulado' };

const REPORTES = {
  stock: 'Unidades en stock por producto, condición y grado',
  antiguedad: 'Antigüedad del stock',
  cuadre: 'Cuadre de stock contra unidades registradas',
  margen: 'Margen por unidad vendida',
  garantias: 'Garantías vigentes y por vencer',
  ordenes: 'Órdenes de servicio',
  tecnicos: 'Rendimiento por técnico',
  tradein: 'Trade-ins del período',
};
const CON_PERIODO = new Set(['margen', 'ordenes', 'tecnicos', 'tradein']);

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const dinero = (n) => `$${r2(n).toFixed(2)}`;
const diasEntre = (a, b) => Math.max(0, Math.floor((new Date(b) - new Date(a)) / DIA));

function descripcionEquipo(e) {
  return [e?.marca, e?.modelo].filter(Boolean).join(' ') || e?.tipo?.nombre || 'Equipo';
}

// Período [desde, hasta] (fechas aaaa-mm-dd, hasta incluido). Por defecto, el mes actual.
function periodo(desdeTxt, hastaTxt, ahora = new Date()) {
  const valida = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? s : null);
  const d = valida(desdeTxt);
  const h = valida(hastaTxt);
  const desde = d ? new Date(`${d}T00:00:00-05:00`) : new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1, 5));
  const hasta = h ? new Date(`${h}T23:59:59.999-05:00`) : ahora;
  if (desde > hasta) {
    const e = new Error('La fecha inicial es posterior a la final');
    e.status = 400;
    throw e;
  }
  return { desde, hasta };
}

async function productosPorId(db, empresaId, ids) {
  const unicos = [...new Set(ids.filter(Boolean))];
  if (!unicos.length) return {};
  const lista = await db.productos_servicios.findMany({
    where: { empresaId, id: { in: unicos } },
    select: { id: true, codigoPrincipal: true, nombre: true },
  });
  return Object.fromEntries(lista.map((p) => [p.id, p]));
}

// 1. Unidades en stock agrupadas por producto, condición y grado.
async function reporteStock(db, empresaId) {
  const equipos = await db.equipos.findMany({
    where: { empresaId, propietario: 'EMPRESA', estado: { in: ESTADOS_EN_STOCK } },
    select: { productoId: true, condicion: true, grado: true, costo: true, estado: true },
  });
  const productos = await productosPorId(db, empresaId, equipos.map((e) => e.productoId));
  const grupos = new Map();
  for (const e of equipos) {
    const clave = `${e.productoId || 0}|${e.condicion}|${e.grado || ''}`;
    const g = grupos.get(clave) || { productoId: e.productoId, condicion: e.condicion, grado: e.grado, unidades: 0, enReacond: 0, costo: 0 };
    g.unidades += 1;
    if (e.estado === 'EN_REACONDICIONAMIENTO') g.enReacond += 1;
    g.costo += num(e.costo);
    grupos.set(clave, g);
  }
  const filas = [...grupos.values()].map((g) => ({
    codigo: productos[g.productoId]?.codigoPrincipal || '—',
    producto: productos[g.productoId]?.nombre || 'Sin producto',
    condicion: ETIQUETA_CONDICION[g.condicion] || g.condicion,
    grado: g.grado || '',
    unidades: g.unidades,
    enReacond: g.enReacond,
    costoTotal: r2(g.costo),
    costoPromedio: r2(g.costo / g.unidades),
  })).sort((a, b) => a.producto.localeCompare(b.producto) || a.condicion.localeCompare(b.condicion));
  const totalUnidades = filas.reduce((s, f) => s + f.unidades, 0);
  const totalCosto = filas.reduce((s, f) => s + f.costoTotal, 0);
  return {
    columnas: [
      { clave: 'codigo', titulo: 'Código', tipo: 'texto', ancho: 12 },
      { clave: 'producto', titulo: 'Producto', tipo: 'texto', ancho: 34 },
      { clave: 'condicion', titulo: 'Condición', tipo: 'texto', ancho: 14 },
      { clave: 'grado', titulo: 'Grado', tipo: 'texto', ancho: 7 },
      { clave: 'unidades', titulo: 'Unidades', tipo: 'entero', ancho: 9 },
      { clave: 'enReacond', titulo: 'En reacond.', tipo: 'entero', ancho: 9 },
      { clave: 'costoTotal', titulo: 'Costo total', tipo: 'dinero', ancho: 12 },
      { clave: 'costoPromedio', titulo: 'Costo prom.', tipo: 'dinero', ancho: 12 },
    ],
    filas,
    resumen: [['Unidades', String(totalUnidades)], ['Costo del stock', dinero(totalCosto)]],
  };
}

// 2. Antigüedad: cada unidad en stock con los días desde su ingreso.
const RANGOS = [[30, '0 a 30 días'], [60, '31 a 60 días'], [90, '61 a 90 días'], [180, '91 a 180 días'], [Infinity, 'Más de 180 días']];
function rangoAntiguedad(dias) {
  return RANGOS.find(([max]) => dias <= max)[1];
}
async function reporteAntiguedad(db, empresaId, ahora = new Date()) {
  const equipos = await db.equipos.findMany({
    where: { empresaId, propietario: 'EMPRESA', estado: { in: ESTADOS_EN_STOCK } },
    select: { productoId: true, identificadorPrincipal: true, condicion: true, grado: true, estado: true, costo: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  const productos = await productosPorId(db, empresaId, equipos.map((e) => e.productoId));
  const filas = equipos.map((e) => {
    const dias = diasEntre(e.createdAt, ahora);
    return {
      codigo: productos[e.productoId]?.codigoPrincipal || '—',
      producto: productos[e.productoId]?.nombre || 'Sin producto',
      identificador: e.identificadorPrincipal,
      condicion: `${ETIQUETA_CONDICION[e.condicion] || e.condicion}${e.grado ? ` ${e.grado}` : ''}`,
      estado: ETIQUETA_ESTADO_EQUIPO[e.estado] || e.estado,
      ingreso: e.createdAt,
      dias,
      rango: rangoAntiguedad(dias),
      costo: r2(e.costo),
    };
  });
  const resumen = RANGOS.map(([, etiqueta]) => {
    const del = filas.filter((f) => f.rango === etiqueta);
    return [etiqueta, `${del.length} u. · ${dinero(del.reduce((s, f) => s + f.costo, 0))}`];
  });
  return {
    columnas: [
      { clave: 'codigo', titulo: 'Código', tipo: 'texto', ancho: 10 },
      { clave: 'producto', titulo: 'Producto', tipo: 'texto', ancho: 26 },
      { clave: 'identificador', titulo: 'IMEI / serie', tipo: 'texto', ancho: 16 },
      { clave: 'condicion', titulo: 'Condición', tipo: 'texto', ancho: 12 },
      { clave: 'estado', titulo: 'Estado', tipo: 'texto', ancho: 11 },
      { clave: 'ingreso', titulo: 'Ingreso', tipo: 'fecha', ancho: 9 },
      { clave: 'dias', titulo: 'Días', tipo: 'entero', ancho: 6 },
      { clave: 'costo', titulo: 'Costo', tipo: 'dinero', ancho: 10 },
    ],
    filas,
    resumen,
  };
}

// 3. Cuadre: stock del inventario contra unidades registradas (EN_STOCK y
// RESERVADO cuentan en el inventario; en reacondicionamiento también, porque
// el equipo sigue siendo de la empresa).
async function reporteCuadre(db, empresaId) {
  const productos = await db.productos_servicios.findMany({
    where: { empresaId, controlSerie: true, activo: true },
    select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true },
    orderBy: { nombre: 'asc' },
  });
  const unidades = await db.equipos.groupBy({
    by: ['productoId'],
    where: { empresaId, propietario: 'EMPRESA', estado: { in: ESTADOS_EN_STOCK }, productoId: { in: productos.map((p) => p.id) } },
    _count: { _all: true },
  });
  const conteo = Object.fromEntries(unidades.map((u) => [u.productoId, u._count._all]));
  const filas = productos.map((p) => {
    const stock = num(p.stockActual);
    const registradas = conteo[p.id] || 0;
    const diferencia = Math.round((stock - registradas) * 1000) / 1000;
    return {
      codigo: p.codigoPrincipal,
      producto: p.nombre,
      stock,
      registradas,
      diferencia,
      situacion: diferencia === 0 ? 'Cuadra' : diferencia > 0 ? 'Faltan IMEI/serie por registrar' : 'Hay más unidades que stock',
    };
  });
  const descuadrados = filas.filter((f) => f.diferencia !== 0).length;
  return {
    columnas: [
      { clave: 'codigo', titulo: 'Código', tipo: 'texto', ancho: 12 },
      { clave: 'producto', titulo: 'Producto', tipo: 'texto', ancho: 34 },
      { clave: 'stock', titulo: 'Stock inventario', tipo: 'entero', ancho: 11 },
      { clave: 'registradas', titulo: 'Unidades registradas', tipo: 'entero', ancho: 11 },
      { clave: 'diferencia', titulo: 'Diferencia', tipo: 'entero', ancho: 9 },
      { clave: 'situacion', titulo: 'Situación', tipo: 'texto', ancho: 23 },
    ],
    filas,
    resumen: [['Productos con IMEI/serie', String(filas.length)], ['Productos que no cuadran', String(descuadrados)]],
  };
}

// 4. Margen por unidad vendida en el período: precio de venta (sin IVA, del
// evento VENTA) menos el costo de la unidad (que ya incluye reparaciones).
async function reporteMargen(db, empresaId, { desde, hasta }) {
  const ventas = await db.equipos_eventos.findMany({
    where: { empresaId, tipo: 'VENTA', fecha: { gte: desde, lte: hasta } },
    select: { equipoId: true, documentoTipo: true, detalle: true, costo: true, fecha: true },
    orderBy: { fecha: 'asc' },
  });
  // La última venta de cada unidad (si se anuló y se volvió a vender).
  const porEquipo = new Map();
  for (const v of ventas) porEquipo.set(v.equipoId, v);
  const equipos = await db.equipos.findMany({
    where: { empresaId, id: { in: [...porEquipo.keys()] }, estado: 'VENDIDO' },
    select: { id: true, productoId: true, identificadorPrincipal: true, condicion: true, grado: true, costo: true, costoReparaciones: true },
  });
  const productos = await productosPorId(db, empresaId, equipos.map((e) => e.productoId));
  const filas = equipos.map((e) => {
    const v = porEquipo.get(e.id);
    const precio = r2(v.costo);
    const costo = r2(e.costo);
    const margen = r2(precio - costo);
    return {
      fecha: v.fecha,
      documento: `${v.documentoTipo === 'NOTA_VENTA' ? 'NV' : 'FAC'} ${v.detalle?.numero || ''}`.trim(),
      producto: productos[e.productoId]?.nombre || 'Sin producto',
      identificador: e.identificadorPrincipal,
      condicion: `${ETIQUETA_CONDICION[e.condicion] || e.condicion}${e.grado ? ` ${e.grado}` : ''}`,
      costo,
      reparaciones: r2(e.costoReparaciones),
      precio,
      margen,
      margenPct: precio > 0 ? r2((margen / precio) * 100) : 0,
    };
  }).sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
  const ventasTot = filas.reduce((s, f) => s + f.precio, 0);
  const costoTot = filas.reduce((s, f) => s + f.costo, 0);
  return {
    columnas: [
      { clave: 'fecha', titulo: 'Fecha', tipo: 'fecha', ancho: 9 },
      { clave: 'documento', titulo: 'Documento', tipo: 'texto', ancho: 14 },
      { clave: 'producto', titulo: 'Producto', tipo: 'texto', ancho: 22 },
      { clave: 'identificador', titulo: 'IMEI / serie', tipo: 'texto', ancho: 15 },
      { clave: 'condicion', titulo: 'Condición', tipo: 'texto', ancho: 10 },
      { clave: 'costo', titulo: 'Costo', tipo: 'dinero', ancho: 9 },
      { clave: 'reparaciones', titulo: 'De ello reparac.', tipo: 'dinero', ancho: 9 },
      { clave: 'precio', titulo: 'Precio venta', tipo: 'dinero', ancho: 9 },
      { clave: 'margen', titulo: 'Margen', tipo: 'dinero', ancho: 9 },
      { clave: 'margenPct', titulo: 'Margen %', tipo: 'porcentaje', ancho: 7 },
    ],
    filas,
    resumen: [
      ['Unidades vendidas', String(filas.length)],
      ['Ventas (sin IVA)', dinero(ventasTot)],
      ['Costo', dinero(costoTot)],
      ['Margen', `${dinero(ventasTot - costoTot)}${ventasTot > 0 ? ` (${r2(((ventasTot - costoTot) / ventasTot) * 100)} %)` : ''}`],
    ],
  };
}

// 5. Garantías vigentes de los equipos vendidos y las que vencen en 30 días.
async function reporteGarantias(db, empresaId, ahora = new Date()) {
  const equipos = await db.equipos.findMany({
    where: { empresaId, estado: { in: ['VENDIDO', 'EN_TALLER'] }, garantiaHasta: { gte: ahora } },
    select: {
      productoId: true, identificadorPrincipal: true, marca: true, modelo: true, fechaVenta: true, garantiaHasta: true, estado: true,
      tipo: { select: { nombre: true } },
      cliente: { select: { razonSocial: true, identificacion: true, telefono: true } },
    },
    orderBy: { garantiaHasta: 'asc' },
  });
  const productos = await productosPorId(db, empresaId, equipos.map((e) => e.productoId));
  const filas = equipos.map((e) => {
    const dias = Math.ceil((new Date(e.garantiaHasta) - ahora) / DIA);
    return {
      cliente: e.cliente?.razonSocial || 'Consumidor final',
      identificacion: e.cliente?.identificacion || '',
      telefono: e.cliente?.telefono || '',
      producto: productos[e.productoId]?.nombre || descripcionEquipo(e),
      identificador: e.identificadorPrincipal,
      fechaVenta: e.fechaVenta,
      garantiaHasta: e.garantiaHasta,
      dias,
      situacion: dias <= 30 ? 'Por vencer' : 'Vigente',
    };
  });
  return {
    columnas: [
      { clave: 'cliente', titulo: 'Cliente', tipo: 'texto', ancho: 20 },
      { clave: 'identificacion', titulo: 'Identificación', tipo: 'texto', ancho: 11 },
      { clave: 'telefono', titulo: 'Teléfono', tipo: 'texto', ancho: 10 },
      { clave: 'producto', titulo: 'Producto', tipo: 'texto', ancho: 20 },
      { clave: 'identificador', titulo: 'IMEI / serie', tipo: 'texto', ancho: 14 },
      { clave: 'fechaVenta', titulo: 'Venta', tipo: 'fecha', ancho: 8 },
      { clave: 'garantiaHasta', titulo: 'Garantía hasta', tipo: 'fecha', ancho: 8 },
      { clave: 'dias', titulo: 'Días', tipo: 'entero', ancho: 5 },
      { clave: 'situacion', titulo: 'Situación', tipo: 'texto', ancho: 8 },
    ],
    filas,
    resumen: [
      ['Garantías vigentes', String(filas.length)],
      ['Por vencer (30 días)', String(filas.filter((f) => f.situacion === 'Por vencer').length)],
    ],
  };
}

// 6. Órdenes de servicio recibidas en el período, con el resumen por estado,
// por técnico, el tiempo promedio de reparación y los equipos abandonados.
async function reporteOrdenes(db, empresaId, { desde, hasta }, { diasAbandono = 90 } = {}, ahora = new Date()) {
  const ordenes = await db.ordenes_servicio.findMany({
    where: { empresaId, createdAt: { gte: desde, lte: hasta } },
    select: {
      numero: true, tipo: true, estado: true, recibidoEn: true, createdAt: true, listoEn: true, entregadoEn: true,
      tecnicoId: true, items: true, presupuesto: true,
      cliente: { select: { razonSocial: true } },
      equipo: { select: { marca: true, modelo: true, identificadorPrincipal: true, tipo: { select: { nombre: true } } } },
    },
    orderBy: { numero: 'asc' },
  });
  const tecnicos = await db.usuarios.findMany({
    where: { id: { in: [...new Set(ordenes.map((o) => o.tecnicoId).filter(Boolean))] } },
    select: { id: true, nombre: true },
  });
  const nombreTec = Object.fromEntries(tecnicos.map((t) => [t.id, t.nombre]));
  const totalItems = (items) => (Array.isArray(items) ? items : []).reduce((s, it) => {
    const base = num(it.cantidad) * num(it.precioUnitario);
    return s + base + base * (num(it.ivaPorcentaje) / 100);
  }, 0);

  const filas = ordenes.map((o) => {
    const recibido = o.recibidoEn || o.createdAt;
    const cerrada = ['ENTREGADO', 'ANULADA'].includes(o.estado);
    const diasReparacion = o.listoEn ? diasEntre(recibido, o.listoEn) : null;
    return {
      numero: o.numero,
      recibido,
      cliente: o.cliente?.razonSocial || '',
      equipo: `${descripcionEquipo(o.equipo)} · ${o.equipo?.identificadorPrincipal || ''}`,
      tipo: ETIQUETA_TIPO_ORDEN[o.tipo] || o.tipo,
      estado: ETIQUETA_ESTADO_ORDEN[o.estado] || o.estado,
      tecnico: nombreTec[o.tecnicoId] || 'Sin asignar',
      listo: o.listoEn,
      diasReparacion,
      diasEnTaller: diasEntre(recibido, o.entregadoEn || (cerrada ? recibido : ahora)),
      total: r2(totalItems(o.items)),
      _estado: o.estado,
    };
  });

  const porEstado = {};
  for (const f of filas) porEstado[f.estado] = (porEstado[f.estado] || 0) + 1;
  const porTecnico = {};
  for (const f of filas) {
    if (f._estado === 'ANULADA') continue;
    const t = porTecnico[f.tecnico] || { ordenes: 0, reparadas: 0, dias: 0 };
    t.ordenes += 1;
    if (f.diasReparacion !== null) { t.reparadas += 1; t.dias += f.diasReparacion; }
    porTecnico[f.tecnico] = t;
  }
  const conTiempo = filas.filter((f) => f.diasReparacion !== null);
  const promedio = conTiempo.length ? r2(conTiempo.reduce((s, f) => s + f.diasReparacion, 0) / conTiempo.length) : null;
  // Abandonados: listos (o no reparados) hace más de N días y sin retirar,
  // sin importar el período (es una foto de hoy).
  const limite = new Date(ahora.getTime() - diasAbandono * DIA);
  const abandonados = await db.ordenes_servicio.count({
    where: { empresaId, estado: { in: ['LISTO', 'NO_REPARADO'] }, listoEn: { lt: limite } },
  });

  return {
    columnas: [
      { clave: 'numero', titulo: 'N.°', tipo: 'entero', ancho: 5 },
      { clave: 'recibido', titulo: 'Recibido', tipo: 'fecha', ancho: 8 },
      { clave: 'cliente', titulo: 'Cliente', tipo: 'texto', ancho: 17 },
      { clave: 'equipo', titulo: 'Equipo', tipo: 'texto', ancho: 20 },
      { clave: 'tipo', titulo: 'Tipo', tipo: 'texto', ancho: 9 },
      { clave: 'estado', titulo: 'Estado', tipo: 'texto', ancho: 10 },
      { clave: 'tecnico', titulo: 'Técnico', tipo: 'texto', ancho: 11 },
      { clave: 'diasReparacion', titulo: 'Días hasta listo', tipo: 'entero', ancho: 6 },
      { clave: 'diasEnTaller', titulo: 'Días en taller', tipo: 'entero', ancho: 6 },
      { clave: 'total', titulo: 'Total', tipo: 'dinero', ancho: 8 },
    ],
    filas: filas.map(({ _estado, ...f }) => f),
    resumen: [
      ['Órdenes recibidas', String(filas.length)],
      ...Object.entries(porEstado).map(([estado, n]) => [`· ${estado}`, String(n)]),
      ['Tiempo promedio hasta "listo"', promedio === null ? '—' : `${promedio} días`],
      ...Object.entries(porTecnico).map(([tec, t]) => [
        `Técnico: ${tec}`,
        `${t.ordenes} orden(es)${t.reparadas ? ` · promedio ${r2(t.dias / t.reparadas)} días` : ''}`,
      ]),
      [`Equipos abandonados (listos hace más de ${diasAbandono} días)`, String(abandonados)],
    ],
  };
}

// 6b. Rendimiento por técnico (2026-12-20): de las órdenes recibidas en el
// período (sin anuladas), cuántas tiene cada técnico, cuántas terminó y
// entregó, cuánto tarda en promedio hasta "listo" (en horas: muchas
// reparaciones se hacen el mismo día), si cumple la fecha prometida, cuántos
// equipos le volvieron por garantía y la mano de obra que generó.
// Reingreso por garantía: una orden de tipo GARANTIA del período se le
// atribuye al técnico de la orden anterior entregada del mismo equipo.
const HORA = 3600000;
// "No reparadas": órdenes que el técnico marcó como no reparables (evento
// NO_REPARADO, se conserva aunque luego se entreguen). Un presupuesto
// rechazado por el cliente no cuenta: no es falla del técnico.
function calcularRendimientoTecnicos(ordenes, anterioresPorOrden = {}, nombreTec = {}, noReparadas = new Set()) {
  const porTec = new Map();
  const fila = (id) => {
    const clave = id || 0;
    if (!porTec.has(clave)) {
      porTec.set(clave, {
        tecnico: nombreTec[id] || (id ? `Usuario ${id}` : 'Sin asignar'),
        asignadas: 0, terminadas: 0, entregadas: 0, pendientes: 0, noReparadas: 0,
        _horas: 0, _conPromesa: 0, _aTiempo: 0, reingresos: 0, manoObra: 0,
      });
    }
    return porTec.get(clave);
  };
  for (const o of ordenes) {
    if (o.estado === 'ANULADA') continue;
    const t = fila(o.tecnicoId);
    t.asignadas += 1;
    const recibido = o.recibidoEn || o.createdAt;
    if (o.listoEn) {
      t.terminadas += 1;
      t._horas += Math.max(0, (new Date(o.listoEn) - new Date(recibido)) / HORA);
      if (o.fechaPromesa) {
        t._conPromesa += 1;
        if (new Date(o.listoEn) <= new Date(o.fechaPromesa)) t._aTiempo += 1;
      }
    }
    if (noReparadas.has(o.id)) t.noReparadas += 1;
    if (o.estado === 'ENTREGADO') {
      t.entregadas += 1;
      for (const it of Array.isArray(o.items) ? o.items : []) {
        if (it?.tipo === 'MANO_OBRA') t.manoObra += num(it.cantidad) * num(it.precioUnitario);
      }
    }
    if (!['ENTREGADO', 'LISTO', 'NO_REPARADO'].includes(o.estado)) t.pendientes += 1;
    if (o.tipo === 'GARANTIA') {
      const previa = anterioresPorOrden[o.id];
      if (previa) fila(previa.tecnicoId).reingresos += 1;
    }
  }
  return [...porTec.values()]
    .map(({ _horas, _conPromesa, _aTiempo, ...t }) => ({
      ...t,
      horasPromedio: t.terminadas ? Math.round(_horas / t.terminadas) : null,
      cumplimiento: _conPromesa ? r2((_aTiempo / _conPromesa) * 100) : null,
      manoObra: r2(t.manoObra),
    }))
    .sort((a, b) => b.asignadas - a.asignadas || a.tecnico.localeCompare(b.tecnico));
}

async function reporteTecnicos(db, empresaId, { desde, hasta }) {
  const ordenes = await db.ordenes_servicio.findMany({
    where: { empresaId, createdAt: { gte: desde, lte: hasta } },
    select: {
      id: true, numero: true, tipo: true, estado: true, equipoId: true, tecnicoId: true, items: true,
      recibidoEn: true, createdAt: true, listoEn: true, fechaPromesa: true,
    },
    orderBy: { numero: 'asc' },
  });
  // Orden anterior entregada del mismo equipo, para atribuir los reingresos
  // por garantía.
  const garantias = ordenes.filter((o) => o.tipo === 'GARANTIA');
  const anterioresPorOrden = {};
  if (garantias.length) {
    const previas = await db.ordenes_servicio.findMany({
      where: { empresaId, equipoId: { in: [...new Set(garantias.map((o) => o.equipoId))] }, estado: 'ENTREGADO' },
      select: { id: true, equipoId: true, tecnicoId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    for (const g of garantias) {
      anterioresPorOrden[g.id] = previas.find((p) => p.equipoId === g.equipoId && p.id !== g.id && new Date(p.createdAt) < new Date(g.createdAt)) || null;
    }
  }
  const ids = new Set(ordenes.map((o) => o.tecnicoId).filter(Boolean));
  for (const p of Object.values(anterioresPorOrden)) if (p?.tecnicoId) ids.add(p.tecnicoId);
  const usuarios = await db.usuarios.findMany({ where: { id: { in: [...ids] } }, select: { id: true, nombre: true } });
  const nombreTec = Object.fromEntries(usuarios.map((u) => [u.id, u.nombre]));
  const eventosNoReparado = ordenes.length ? await db.equipos_eventos.findMany({
    where: { empresaId, tipo: 'NO_REPARADO', documentoTipo: 'ORDEN_SERVICIO', documentoId: { in: ordenes.map((o) => o.id) } },
    select: { documentoId: true },
  }) : [];
  const filas = calcularRendimientoTecnicos(ordenes, anterioresPorOrden, nombreTec, new Set(eventosNoReparado.map((e) => e.documentoId)));
  const total = (k) => filas.reduce((s, f) => s + (f[k] || 0), 0);
  return {
    columnas: [
      { clave: 'tecnico', titulo: 'Técnico', tipo: 'texto', ancho: 16 },
      { clave: 'asignadas', titulo: 'Órdenes', tipo: 'entero', ancho: 7 },
      { clave: 'terminadas', titulo: 'Terminadas', tipo: 'entero', ancho: 8 },
      { clave: 'entregadas', titulo: 'Entregadas', tipo: 'entero', ancho: 8 },
      { clave: 'pendientes', titulo: 'En curso', tipo: 'entero', ancho: 7 },
      { clave: 'noReparadas', titulo: 'No reparadas', tipo: 'entero', ancho: 8 },
      { clave: 'horasPromedio', titulo: 'Horas prom. hasta listo', tipo: 'entero', ancho: 9 },
      { clave: 'cumplimiento', titulo: 'A tiempo (fecha prometida)', tipo: 'porcentaje', ancho: 10 },
      { clave: 'reingresos', titulo: 'Reingresos por garantía', tipo: 'entero', ancho: 9 },
      { clave: 'manoObra', titulo: 'Mano de obra (sin IVA)', tipo: 'dinero', ancho: 10 },
    ],
    filas,
    resumen: [
      ['Técnicos', String(filas.length)],
      ['Órdenes del período (sin anuladas)', String(total('asignadas'))],
      ['Terminadas', String(total('terminadas'))],
      ['Reingresos por garantía', String(total('reingresos'))],
      ['Mano de obra entregada (sin IVA)', dinero(total('manoObra'))],
      ['Nota', 'Horas desde la recepción hasta "listo". "A tiempo" solo cuenta órdenes con fecha prometida.'],
    ],
  };
}

// 7. Trade-ins del período.
async function reporteTradeIn(db, empresaId, { desde, hasta }) {
  const lista = await db.equipos_tradein.findMany({
    where: { empresaId, fecha: { gte: desde, lte: hasta } },
    select: { numero: true, fecha: true, valorAcordado: true, estado: true, destino: true, clienteId: true, equipoId: true, productoId: true },
    orderBy: { numero: 'asc' },
  });
  const [clientes, equipos, productos] = await Promise.all([
    db.clientes.findMany({ where: { empresaId, id: { in: [...new Set(lista.map((t) => t.clienteId))] } }, select: { id: true, razonSocial: true, identificacion: true } }),
    db.equipos.findMany({ where: { empresaId, id: { in: lista.map((t) => t.equipoId).filter(Boolean) } }, select: { id: true, identificadorPrincipal: true } }),
    productosPorId(db, empresaId, lista.map((t) => t.productoId)),
  ]);
  const cli = Object.fromEntries(clientes.map((c) => [c.id, c]));
  const eqs = Object.fromEntries(equipos.map((e) => [e.id, e]));
  const filas = lista.map((t) => ({
    numero: t.numero,
    fecha: t.fecha,
    cliente: cli[t.clienteId]?.razonSocial || '',
    identificacion: cli[t.clienteId]?.identificacion || '',
    producto: productos[t.productoId]?.nombre || '',
    identificador: eqs[t.equipoId]?.identificadorPrincipal || '',
    destino: t.destino === 'REACONDICIONAMIENTO' ? 'Reacondicionamiento' : 'Stock',
    valor: r2(t.valorAcordado),
    estado: ETIQUETA_ESTADO_TRADEIN[t.estado] || t.estado,
  }));
  const vigentes = lista.filter((t) => t.estado !== 'ANULADO');
  return {
    columnas: [
      { clave: 'numero', titulo: 'N.°', tipo: 'entero', ancho: 5 },
      { clave: 'fecha', titulo: 'Fecha', tipo: 'fecha', ancho: 8 },
      { clave: 'cliente', titulo: 'Cliente', tipo: 'texto', ancho: 19 },
      { clave: 'identificacion', titulo: 'Identificación', tipo: 'texto', ancho: 11 },
      { clave: 'producto', titulo: 'Producto', tipo: 'texto', ancho: 19 },
      { clave: 'identificador', titulo: 'IMEI / serie', tipo: 'texto', ancho: 14 },
      { clave: 'destino', titulo: 'Destino', tipo: 'texto', ancho: 10 },
      { clave: 'valor', titulo: 'Valor', tipo: 'dinero', ancho: 8 },
      { clave: 'estado', titulo: 'Estado', tipo: 'texto', ancho: 8 },
    ],
    filas,
    resumen: [
      ['Trade-ins (sin anulados)', String(vigentes.length)],
      ['Valor recibido', dinero(vigentes.reduce((s, t) => s + num(t.valorAcordado), 0))],
    ],
  };
}

async function generarReporte(db, empresaId, clave, { desde, hasta, opciones = {} } = {}) {
  if (!REPORTES[clave]) {
    const e = new Error('Reporte no válido');
    e.status = 400;
    throw e;
  }
  const rango = CON_PERIODO.has(clave) ? periodo(desde, hasta) : null;
  let r;
  switch (clave) {
    case 'stock': r = await reporteStock(db, empresaId); break;
    case 'antiguedad': r = await reporteAntiguedad(db, empresaId); break;
    case 'cuadre': r = await reporteCuadre(db, empresaId); break;
    case 'margen': r = await reporteMargen(db, empresaId, rango); break;
    case 'garantias': r = await reporteGarantias(db, empresaId); break;
    case 'ordenes': r = await reporteOrdenes(db, empresaId, rango, opciones); break;
    case 'tecnicos': r = await reporteTecnicos(db, empresaId, rango); break;
    default: r = await reporteTradeIn(db, empresaId, rango); break;
  }
  return { clave, titulo: REPORTES[clave], periodo: rango, ...r };
}

// Valor de una celda como texto (PDF y pantalla).
function formatearCelda(valor, tipo) {
  if (valor === null || valor === undefined || valor === '') return '';
  if (tipo === 'dinero') return dinero(valor);
  if (tipo === 'porcentaje') return `${r2(valor)} %`;
  if (tipo === 'fecha') {
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Guayaquil' });
  }
  return String(valor);
}

module.exports = {
  REPORTES,
  CON_PERIODO,
  periodo,
  rangoAntiguedad,
  generarReporte,
  formatearCelda,
  calcularRendimientoTecnicos,
};

// ====================================
// utils/taller.js — AELA
// Piezas del taller (órdenes de servicio) que no son del equipo en sí:
//  • Repuestos entregados por bodega al técnico: salen del inventario en ese
//    momento, ligados a la orden, al cliente y al técnico. Al cobrar en el POS
//    esas líneas se facturan con otro código (OS<número>-<código>) para que la
//    venta no las descuente por segunda vez.
//  • Totales separados: mano de obra (servicio) y repuestos (hardware).
//  • Garantía: tiempo restante, documento de venta y compra al proveedor.
//  • Enlaces temporales para subir fotos desde el celular (en memoria, como el
//    lector con celular).
// ====================================
const crypto = require('crypto');
const eq = require('./equipos');
const { aplicarMovimientoInventario } = require('./inventario');
const { asegurarConfiguracionSistemaEmpresa } = require('./configuracionSistema');

const { ErrorEquipos, redondear } = eq;

function nuevoUid() {
  return crypto.randomBytes(5).toString('hex');
}

const enteroPositivo = (v) => {
  const n = parseInt(v, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Normaliza los ítems que manda el usuario y conserva intactos los repuestos
 * que bodega ya entregó (no se pueden quitar ni cambiar de cantidad/código
 * sin devolverlos antes a bodega). La marca `bodega` nunca se acepta del
 * cliente: solo la ponen los endpoints de bodega.
 */
function normalizarItemsOrden(items, actuales = []) {
  const base = eq.normalizarItems(items);
  const entrada = Array.isArray(items) ? items : [];
  const nuevos = base.map((it, i) => {
    const uid = String(entrada[i]?.uid || '').replace(/[^a-z0-9]/gi, '').slice(0, 20) || nuevoUid();
    const productoId = enteroPositivo(entrada[i]?.productoId);
    // Precio por confirmar (2026-12-20): el repuesto aún no tiene precio
    // definitivo; hay que cotizarlo y avisar al cliente.
    const porCotizar = it.tipo === 'REPUESTO' && entrada[i]?.porCotizar === true;
    return { uid, ...it, ...(productoId ? { productoId } : {}), ...(porCotizar ? { porCotizar: true } : {}) };
  });
  const usados = new Set();
  for (const it of nuevos) {
    if (usados.has(it.uid)) it.uid = nuevoUid();
    usados.add(it.uid);
  }
  // El pedido al proveedor lo maneja bodega (nunca el cliente): se conserva
  // mientras la línea siga siendo el mismo repuesto.
  for (const previo of Array.isArray(actuales) ? actuales : []) {
    if (!previo?.pedido) continue;
    const it = nuevos.find((n) => n.uid === previo.uid);
    if (it && it.tipo === 'REPUESTO' && (it.codigoPrincipal || null) === (previo.codigoPrincipal || null) && it.descripcion === previo.descripcion) {
      it.pedido = previo.pedido;
    }
  }
  for (const previo of Array.isArray(actuales) ? actuales : []) {
    if (!previo?.bodega) continue;
    const it = nuevos.find((n) => n.uid === previo.uid);
    if (!it) {
      throw new ErrorEquipos(`"${previo.descripcion}" ya fue entregado por bodega: devuélvalo a bodega antes de quitarlo de la orden`);
    }
    if (Number(it.cantidad) !== Number(previo.cantidad) || (it.codigoPrincipal || null) !== (previo.codigoPrincipal || null)) {
      throw new ErrorEquipos(`"${previo.descripcion}" ya fue entregado por bodega: para cambiar la cantidad o el repuesto, devuélvalo primero a bodega`);
    }
    it.tipo = 'REPUESTO';
    if (previo.productoId) it.productoId = previo.productoId;
    it.bodega = previo.bodega;
  }
  return nuevos;
}

/** Totales de la orden, con el desglose del formulario del taller. */
function totalesOrden(items = []) {
  const lista = Array.isArray(items) ? items : [];
  const t = eq.calcularTotalesItems(lista);
  let repuestos = 0;
  let manoObra = 0;
  for (const it of lista) {
    const base = (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0);
    if (it.tipo === 'REPUESTO') repuestos += base; else manoObra += base;
  }
  return { ...t, repuestos: redondear(repuestos), manoObra: redondear(manoObra) };
}

/**
 * Líneas que se llevan al POS. Un repuesto entregado por bodega ya salió del
 * inventario: se factura con un código propio de la orden, que no coincide con
 * ningún producto, así la venta no lo descuenta otra vez (y anular esa venta
 * tampoco lo "devuelve" a bodega: el repuesto quedó instalado en el equipo).
 */
function itemsParaCobro(orden) {
  const items = Array.isArray(orden?.items) ? orden.items : [];
  return items
    .filter((it) => Number(it.cantidad) > 0)
    .map((it) => ({
      codigoPrincipal: it.bodega
        ? `OS${orden.numero}-${it.codigoPrincipal || 'REP'}`.slice(0, 25)
        : (it.codigoPrincipal || (it.tipo === 'MANO_OBRA' ? 'SERV-TEC' : 'REP-TEC')),
      descripcion: it.descripcion,
      cantidad: it.cantidad,
      precioUnitario: it.precioUnitario,
      ivaPorcentaje: it.ivaPorcentaje,
    }));
}

async function cargarOrdenAbierta(tx, empresaId, ordenId) {
  const orden = await tx.ordenes_servicio.findFirst({
    where: { id: ordenId, empresaId },
    include: { cliente: { select: { id: true, razonSocial: true } } },
  });
  if (!orden) throw new ErrorEquipos('Orden no encontrada', 404);
  if (eq.ESTADOS_ORDEN_CERRADOS.includes(orden.estado)) throw new ErrorEquipos('La orden ya está cerrada');
  return orden;
}

// Guarda los ítems solo si nadie más modificó la orden mientras tanto (dos
// clics seguidos no deben descontar el repuesto dos veces).
async function guardarItemsSiNoCambio(tx, orden, items) {
  const r = await tx.ordenes_servicio.updateMany({
    where: { id: orden.id, updatedAt: orden.updatedAt },
    data: { items, updatedAt: new Date() },
  });
  if (r.count !== 1) throw new ErrorEquipos('La orden cambió mientras tanto: actualice la pantalla e intente de nuevo', 409);
}

async function productoDelItem(tx, empresaId, it) {
  const where = it.productoId
    ? { id: Number(it.productoId), empresaId }
    : { empresaId, codigoPrincipal: String(it.codigoPrincipal || '').trim().toUpperCase() };
  if (!it.productoId && !it.codigoPrincipal) return null;
  return tx.productos_servicios.findFirst({ where, select: { id: true, nombre: true, codigoPrincipal: true, inventariable: true } });
}

/**
 * Bodega entrega un repuesto de la orden al técnico asignado: sale del
 * inventario (movimiento CONSUMO_TALLER) con la orden, el cliente y el técnico.
 */
async function entregarRepuestoBodega(tx, { empresaId, ordenId, uid, usuarioId, tecnicoNombre = null }) {
  const orden = await cargarOrdenAbierta(tx, empresaId, ordenId);
  if (!orden.tecnicoId) throw new ErrorEquipos('Asigne primero el técnico de la orden: el repuesto se entrega a su nombre');
  const items = Array.isArray(orden.items) ? orden.items.map((x) => ({ ...x })) : [];
  const it = items.find((x) => x.uid === uid);
  if (!it) throw new ErrorEquipos('Repuesto no encontrado en la orden (guarde los cambios primero)', 404);
  if (it.tipo !== 'REPUESTO') throw new ErrorEquipos('Solo los repuestos se entregan desde bodega');
  if (it.bodega) throw new ErrorEquipos('Este repuesto ya fue entregado por bodega', 409);

  const config = await asegurarConfiguracionSistemaEmpresa(empresaId, tx);
  if (!config?.inventarioHabilitado) throw new ErrorEquipos('El módulo de inventario está desactivado: no hay bodega de donde descontar');
  const producto = await productoDelItem(tx, empresaId, it);
  if (!producto) throw new ErrorEquipos('Elija el repuesto del catálogo de productos para poder entregarlo desde bodega');
  if (!producto.inventariable) throw new ErrorEquipos(`"${producto.nombre}" no lleva inventario: no se entrega desde bodega`);

  let mov;
  try {
    mov = await aplicarMovimientoInventario({
      tx,
      empresaId,
      productoId: producto.id,
      usuarioId,
      tipo: 'CONSUMO_TALLER',
      deltaCantidad: -Number(it.cantidad),
      referencia: `Orden de servicio N.° ${orden.numero}`,
      observacion: `Repuesto entregado al técnico ${tecnicoNombre || `#${orden.tecnicoId}`} — cliente ${orden.cliente?.razonSocial || ''}`.trim(),
      metadata: { ordenServicioId: orden.id, numero: orden.numero, tecnicoId: orden.tecnicoId, clienteId: orden.clienteId, uid },
    });
  } catch (e) {
    if (e instanceof ErrorEquipos) throw e;
    throw new ErrorEquipos(e.message || 'No se pudo descontar del inventario');
  }
  it.productoId = producto.id;
  it.codigoPrincipal = producto.codigoPrincipal;
  it.bodega = {
    cantidad: it.cantidad,
    fecha: new Date().toISOString(),
    usuarioId: usuarioId || null,
    tecnicoId: orden.tecnicoId,
    tecnicoNombre: tecnicoNombre || null,
    movimientoId: mov?.movimiento?.id || null,
  };
  await guardarItemsSiNoCambio(tx, orden, items);
  await eq.registrarEvento(tx, {
    empresaId, equipoId: orden.equipoId, tipo: 'REPUESTO_ENTREGADO', usuarioId,
    documentoTipo: 'ORDEN_SERVICIO', documentoId: orden.id,
    detalle: { numero: orden.numero, repuesto: it.descripcion, codigo: producto.codigoPrincipal, cantidad: it.cantidad, tecnico: tecnicoNombre },
  });
  return items;
}

/** El repuesto no se usó: vuelve a bodega (movimiento DEVOLUCION_TALLER). */
async function devolverRepuestoBodega(tx, { empresaId, ordenId, uid, usuarioId }) {
  const orden = await cargarOrdenAbierta(tx, empresaId, ordenId);
  const items = Array.isArray(orden.items) ? orden.items.map((x) => ({ ...x })) : [];
  const it = items.find((x) => x.uid === uid);
  if (!it?.bodega) throw new ErrorEquipos('Ese repuesto no fue entregado por bodega', 404);
  const producto = await productoDelItem(tx, empresaId, it);
  if (producto?.inventariable) {
    await aplicarMovimientoInventario({
      tx,
      empresaId,
      productoId: producto.id,
      usuarioId,
      tipo: 'DEVOLUCION_TALLER',
      deltaCantidad: Number(it.bodega.cantidad ?? it.cantidad),
      referencia: `Orden de servicio N.° ${orden.numero}`,
      observacion: 'Repuesto devuelto a bodega (no se usó)',
      metadata: { ordenServicioId: orden.id, numero: orden.numero, uid },
    });
  }
  delete it.bodega;
  await guardarItemsSiNoCambio(tx, orden, items);
  await eq.registrarEvento(tx, {
    empresaId, equipoId: orden.equipoId, tipo: 'REPUESTO_DEVUELTO', usuarioId,
    documentoTipo: 'ORDEN_SERVICIO', documentoId: orden.id,
    detalle: { numero: orden.numero, repuesto: it.descripcion, cantidad: it.cantidad },
  });
  return items;
}

// ─── Garantía ────────────────────────────────────────────────────────────────

function fechaCorta(f) {
  const d = new Date(f);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/** "4 meses y 12 días" a partir de los días que faltan. */
function textoTiempo(dias) {
  const d = Math.max(0, Math.floor(dias));
  const meses = Math.floor(d / 30);
  const resto = d % 30;
  const partes = [];
  if (meses) partes.push(`${meses} ${meses === 1 ? 'mes' : 'meses'}`);
  if (resto || !meses) partes.push(`${resto} ${resto === 1 ? 'día' : 'días'}`);
  return partes.join(' y ');
}

/** Garantía con el tiempo que queda y la fecha, para no preguntar a bodega. */
function garantiaDetallada(equipo, ahora = new Date()) {
  const g = eq.estadoGarantia(equipo, ahora);
  if (!equipo?.garantiaHasta) return g;
  const hasta = fechaCorta(equipo.garantiaHasta);
  return {
    ...g,
    hasta,
    texto: g.vigente
      ? `Vigente: le quedan ${textoTiempo(g.dias)} (hasta ${hasta})`
      : `Vencida desde el ${hasta} (hace ${textoTiempo(-g.dias)})`,
  };
}

/**
 * Datos de garantía de una unidad: venta (documento y fecha) y compra al
 * proveedor (para el informe al importador o distribuidor).
 */
async function infoGarantia(db, empresaId, equipo) {
  const garantia = garantiaDetallada(equipo);
  const venta = await db.equipos_eventos.findFirst({
    where: { empresaId, equipoId: equipo.id, tipo: 'VENTA' },
    orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
    select: { fecha: true, documentoTipo: true, documentoId: true, detalle: true },
  });
  const compra = equipo.compraId
    ? await db.facturas_compra.findFirst({
      where: { id: equipo.compraId, empresaId },
      select: { id: true, numeroFactura: true, fechaEmision: true, razonSocialProveedor: true, identificacionProveedor: true },
    })
    : null;
  return {
    garantia,
    venta: venta ? {
      fecha: venta.fecha,
      documentoTipo: venta.documentoTipo,
      documentoId: venta.documentoId,
      numero: venta.detalle?.numero || null,
    } : (equipo.fechaVenta ? { fecha: equipo.fechaVenta } : null),
    compra: compra ? {
      id: compra.id,
      numero: compra.numeroFactura,
      fecha: compra.fechaEmision,
      proveedor: compra.razonSocialProveedor,
      rucProveedor: compra.identificacionProveedor,
    } : null,
  };
}

// ─── Fotos desde el celular (enlace temporal por QR) ────────────────────────
const DURACION_ENLACE_MS = 2 * 60 * 60 * 1000;
const enlaces = new Map(); // token -> { db, empresaId, ordenId, usuarioId, expira }

function limpiarEnlaces(t = Date.now()) {
  for (const [k, v] of enlaces) if (t > v.expira) enlaces.delete(k);
}

function crearEnlaceFotos({ db, empresaId, ordenId, usuarioId, tenantSlug = null }) {
  limpiarEnlaces();
  // Un enlace vigente por orden y usuario: el anterior se reemplaza.
  for (const [k, v] of enlaces) {
    if (v.ordenId === ordenId && v.empresaId === empresaId && v.usuarioId === usuarioId) enlaces.delete(k);
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const expira = Date.now() + DURACION_ENLACE_MS;
  enlaces.set(token, { db, empresaId, ordenId, usuarioId, tenantSlug, expira });
  return { token, expira };
}

function obtenerEnlaceFotos(token) {
  const e = enlaces.get(String(token || ''));
  if (!e) return null;
  if (Date.now() > e.expira) { enlaces.delete(token); return null; }
  return e;
}

const ETAPAS_FOTO = ['RECEPCION', 'REVISION', 'REPARACION', 'ENTREGA'];
const MIME_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FOTO_BYTES = 6 * 1024 * 1024;
const MAX_FOTOS_ORDEN = 40;

async function guardarFoto(db, { empresaId, ordenId, archivo, etapa, descripcion, usuarioId = null, origen = 'PC' }) {
  if (!archivo?.buffer?.length) throw new ErrorEquipos('Seleccione una foto');
  if (!MIME_FOTO.includes(archivo.mimetype)) throw new ErrorEquipos('Solo se aceptan fotos JPG, PNG o WEBP');
  const orden = await db.ordenes_servicio.findFirst({ where: { id: ordenId, empresaId }, select: { id: true } });
  if (!orden) throw new ErrorEquipos('Orden no encontrada', 404);
  const total = await db.ordenes_servicio_fotos.count({ where: { ordenId } });
  if (total >= MAX_FOTOS_ORDEN) throw new ErrorEquipos(`Máximo ${MAX_FOTOS_ORDEN} fotos por orden`);
  return db.ordenes_servicio_fotos.create({
    data: {
      empresaId,
      ordenId,
      etapa: ETAPAS_FOTO.includes(etapa) ? etapa : 'RECEPCION',
      nombre: String(archivo.originalname || 'foto.jpg').slice(0, 200),
      mime: archivo.mimetype,
      tamano: archivo.size || archivo.buffer.length,
      contenido: archivo.buffer,
      descripcion: descripcion ? String(descripcion).trim().slice(0, 200) || null : null,
      usuarioId,
      origen: origen === 'CELULAR' ? 'CELULAR' : 'PC',
    },
    select: { id: true, etapa: true, nombre: true, mime: true, tamano: true, descripcion: true, origen: true, createdAt: true },
  });
}

// ─── Abastecimiento de repuestos (2026-12-20) ────────────────────────────────
// Para cada repuesto que bodega aún no entregó: ¿hay stock para entregarlo al
// técnico o hay que pedirlo?
//   EN_BODEGA      producto inventariable con stock suficiente
//   SIN_STOCK      producto inventariable sin stock suficiente → pedir
//   NO_REGISTRADO  no está en productos → pedir (o registrarlo)
//   NO_INVENTARIABLE producto que no lleva stock (no pasa por bodega)
// Varias líneas del mismo producto suman su demanda.
async function abastecimientoRepuestos(db, empresaId, items = []) {
  const lista = (Array.isArray(items) ? items : []).filter((it) => it?.tipo === 'REPUESTO' && !it.bodega && it.uid);
  if (!lista.length) return {};
  const ids = [...new Set(lista.map((it) => enteroPositivo(it.productoId)).filter(Boolean))];
  const codigos = [...new Set(lista.filter((it) => !enteroPositivo(it.productoId) && it.codigoPrincipal).map((it) => String(it.codigoPrincipal).trim().toUpperCase()))];
  const productos = (ids.length || codigos.length) ? await db.productos_servicios.findMany({
    where: { empresaId, OR: [...(ids.length ? [{ id: { in: ids } }] : []), ...(codigos.length ? [{ codigoPrincipal: { in: codigos } }] : [])] },
    select: { id: true, codigoPrincipal: true, nombre: true, inventariable: true, stockActual: true },
  }) : [];
  const porId = new Map(productos.map((p) => [p.id, p]));
  const porCodigo = new Map(productos.map((p) => [String(p.codigoPrincipal).toUpperCase(), p]));
  const demanda = new Map();
  const res = {};
  for (const it of lista) {
    const p = porId.get(enteroPositivo(it.productoId)) || (it.codigoPrincipal ? porCodigo.get(String(it.codigoPrincipal).trim().toUpperCase()) : null);
    if (!p) { res[it.uid] = { estado: 'NO_REGISTRADO', stock: null }; continue; }
    const stock = Number(p.stockActual) || 0;
    if (!p.inventariable) { res[it.uid] = { estado: 'NO_INVENTARIABLE', stock: null, productoId: p.id }; continue; }
    const pedida = (demanda.get(p.id) || 0) + (Number(it.cantidad) || 0);
    demanda.set(p.id, pedida);
    res[it.uid] = { estado: stock >= pedida ? 'EN_BODEGA' : 'SIN_STOCK', stock, productoId: p.id };
  }
  return res;
}

const ESTADOS_PEDIDO = ['SOLICITADO', 'PEDIDO', 'RECIBIDO'];
const necesitaPedido = (a) => a && (a.estado === 'SIN_STOCK' || a.estado === 'NO_REGISTRADO');

/**
 * Marca como SOLICITADO (a bodega/compras) cada repuesto que hay que pedir y
 * aún no tiene pedido. Devuelve los ítems y la lista de avisos por enviar.
 */
function marcarPedidos(items, abastecimiento, { usuarioId = null, ahora = new Date() } = {}) {
  const avisos = [];
  const nuevos = (items || []).map((it) => {
    const a = abastecimiento[it.uid];
    if (it.tipo !== 'REPUESTO' || it.bodega || !a) return it;
    if (necesitaPedido(a) && !it.pedido) {
      avisos.push({ tipo: 'PEDIR', item: it, abastecimiento: a });
      return { ...it, pedido: { estado: 'SOLICITADO', fecha: ahora.toISOString(), usuarioId } };
    }
    if (a.estado === 'EN_BODEGA') avisos.push({ tipo: 'ENTREGAR', item: it, abastecimiento: a });
    return it;
  });
  return { items: nuevos, avisos };
}

// ─── Presupuesto (2026-12-20) ────────────────────────────────────────────────
// Valor del presupuesto: el total de los ítems (servicio + repuestos con IVA)
// o, si no hay ítems, el valor estimado escrito a mano.
function valorPresupuesto(orden) {
  const items = Array.isArray(orden?.items) ? orden.items : [];
  const total = items.length ? totalesOrden(items).total : 0;
  if (total > 0) return total;
  return orden?.presupuesto !== null && orden?.presupuesto !== undefined ? redondear(orden.presupuesto) : 0;
}

/**
 * Registra la respuesta del cliente al presupuesto: aprobado → en
 * reparación; rechazado → no reparado (listo para retirar). Lo usan el
 * taller (respuesta por llamada, WhatsApp, en persona) y la página pública
 * de la orden (el cliente responde desde el enlace).
 * Condicional sobre el estado: dos respuestas a la vez no se pisan.
 */
async function responderPresupuesto(tx, {
  empresaId, ordenId, aprobado, aprobadoPor, usuarioId = null, presupuesto, origen = 'TALLER', comentario = null,
  estadosPermitidos = ['ESPERA_APROBACION', 'EN_DIAGNOSTICO', 'RECIBIDO'], include,
}) {
  const actual = await tx.ordenes_servicio.findFirst({ where: { id: ordenId, empresaId } });
  if (!actual) throw new ErrorEquipos('Orden no encontrada', 404);
  if (!estadosPermitidos.includes(actual.estado)) throw new ErrorEquipos('La orden no está esperando aprobación', 409);
  const data = {
    aprobado: Boolean(aprobado),
    aprobadoPor: String(aprobadoPor || '').slice(0, 150),
    fechaAprobacion: new Date(),
    estado: aprobado ? 'EN_REPARACION' : 'NO_REPARADO',
    listoEn: aprobado ? null : new Date(),
  };
  if (presupuesto !== undefined && presupuesto !== null && presupuesto !== '') data.presupuesto = redondear(presupuesto);
  const r = await tx.ordenes_servicio.updateMany({ where: { id: ordenId, empresaId, estado: actual.estado }, data });
  if (r.count !== 1) throw new ErrorEquipos('La orden cambió mientras tanto. Actualice e intente de nuevo.', 409);
  const o = await tx.ordenes_servicio.findFirst({ where: { id: ordenId }, ...(include ? { include } : {}) });
  await eq.registrarEvento(tx, {
    empresaId, equipoId: actual.equipoId, tipo: aprobado ? 'PRESUPUESTO_APROBADO' : 'PRESUPUESTO_RECHAZADO',
    usuarioId, documentoTipo: 'ORDEN_SERVICIO', documentoId: ordenId,
    detalle: {
      numero: actual.numero, aprobadoPor: data.aprobadoPor, presupuesto: o.presupuesto ?? null,
      total: valorPresupuesto(o), origen, ...(comentario ? { comentario: String(comentario).slice(0, 500) } : {}),
    },
  });
  return { orden: o, anterior: actual };
}

module.exports = {
  valorPresupuesto,
  responderPresupuesto,
  abastecimientoRepuestos,
  marcarPedidos,
  necesitaPedido,
  ESTADOS_PEDIDO,
  cargarOrdenAbierta,
  guardarItemsSiNoCambio,
  nuevoUid,
  normalizarItemsOrden,
  totalesOrden,
  itemsParaCobro,
  entregarRepuestoBodega,
  devolverRepuestoBodega,
  textoTiempo,
  garantiaDetallada,
  infoGarantia,
  crearEnlaceFotos,
  obtenerEnlaceFotos,
  guardarFoto,
  ETAPAS_FOTO,
  MIME_FOTO,
  MAX_FOTO_BYTES,
  MAX_FOTOS_ORDEN,
  _enlaces: enlaces,
};

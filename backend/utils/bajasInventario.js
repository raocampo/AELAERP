/**
 * Bajas de inventario con su respaldo tributario.
 *
 * Art. 28 num. 8 del Reglamento a la LRTI y Circular NAC-DGECCGC26-00000006
 * (R.O. 3er Supl. 372, 18-sep-2026): la pérdida por baja de inventarios es
 * deducible si se justifica con una declaración juramentada ante notario o
 * juez del representante legal, el bodeguero y el contador, en la que conste
 * la destrucción o la donación a una entidad pública o a una institución
 * privada sin fines de lucro (en la donación comparece también su
 * representante). Ya no rige el plazo del 31 de diciembre; el SRI puede pedir
 * en cualquier momento las actas, documentos y registros contables.
 *
 * Registrar una baja descuenta el stock (movimiento BAJA) y, con contabilidad
 * habilitada, genera el asiento Debe gasto / Haber inventario al costo
 * unitario del producto. La justificación (declaración juramentada) se
 * completa después, sin plazo; mientras falte, la baja se reporta como no
 * deducible.
 *
 * Módulo Equipos: en los productos con control de serie se marca qué unidades
 * (IMEI/serie) salen; pasan a BAJA y vuelven a stock si se anula la baja.
 */
const prisma = require('../config/prisma');
const { aplicarMovimientoInventario } = require('./inventario');
const { crearAsientoContable, obtenerConfiguracionContable } = require('./contabilidad');
const { obtenerConfiguracionSistemaOperativa } = require('./configuracionSistema');
const { fechaSoloDia, validarPeriodoAbierto } = require('./activosFijos');
const { prepararBajaSeries, aplicarBajaSeries, revertirBajaSeries } = require('./equiposInventario');

const CAUSAS = {
  CADUCIDAD: 'Caducidad / vencimiento',
  DANO: 'Daño o rotura',
  DETERIORO: 'Deterioro',
  OBSOLESCENCIA: 'Obsolescencia',
  ROBO: 'Robo o pérdida (delito)',
  CASO_FORTUITO: 'Caso fortuito o fuerza mayor',
  OTRO: 'Otra causa',
};
const DESTINOS = { DESTRUCCION: 'Destrucción', DONACION: 'Donación' };
const TIPOS_ADJUNTO = {
  ACTA: 'Acta de baja',
  DECLARACION: 'Declaración juramentada',
  FOTO: 'Foto',
  DONACION: 'Acta de donación / recepción',
  DENUNCIA: 'Denuncia',
  OTRO: 'Otro documento',
};

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => Number(v) || 0;
const texto = (v, max) => {
  const s = v == null ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};

/** Requisitos de justificación que faltan (vacío = baja justificada / deducible). */
function faltantesJustificacion(baja) {
  const faltan = [];
  if (!baja.representanteLegal) faltan.push('representante legal');
  if (!baja.bodeguero) faltan.push('bodeguero');
  if (!baja.contador) faltan.push('contador');
  if (!baja.declaracionFecha) faltan.push('fecha de la declaración juramentada');
  if (!baja.declaracionNotaria) faltan.push('notaría o juzgado');
  if (baja.destino === 'DONACION') {
    if (!baja.beneficiarioNombre) faltan.push('entidad beneficiaria');
    if (!baja.beneficiarioRuc) faltan.push('RUC de la entidad beneficiaria');
  }
  return faltan;
}

function estaJustificada(baja) {
  return baja.estado === 'REGISTRADA' && faltantesJustificacion(baja).length === 0;
}

/** Totales del reporte: justificadas (deducibles) vs pendientes de justificar. */
function resumenBajas(bajas) {
  const r = { cantidad: 0, total: 0, justificadas: 0, totalJustificado: 0, pendientes: 0, totalPendiente: 0, porCausa: {} };
  for (const b of bajas) {
    if (b.estado !== 'REGISTRADA') continue;
    const t = num(b.total);
    r.cantidad += 1;
    r.total += t;
    if (estaJustificada(b)) { r.justificadas += 1; r.totalJustificado += t; } else { r.pendientes += 1; r.totalPendiente += t; }
    r.porCausa[b.causa] = round2((r.porCausa[b.causa] || 0) + t);
  }
  r.total = round2(r.total);
  r.totalJustificado = round2(r.totalJustificado);
  r.totalPendiente = round2(r.totalPendiente);
  return r;
}

async function siguienteNumero(db, empresaId) {
  const filas = await db.bajas_inventario.findMany({ where: { empresaId, numero: { startsWith: 'BI-' } }, select: { numero: true } });
  const max = filas.reduce((m, f) => {
    const n = Number.parseInt(String(f.numero).slice(3), 10);
    return Number.isFinite(n) ? Math.max(m, n) : m;
  }, 0);
  return `BI-${String(max + 1).padStart(5, '0')}`;
}

async function cuentaUsable(db, empresaId, where) {
  return db.plan_cuentas.findFirst({ where: { empresaId, activo: true, aceptaMovimiento: true, ...where } });
}

/**
 * Cuentas sugeridas (solo existentes; nunca crea ni renombra cuentas):
 * inventario = la configurada para el costo de ventas o 1.1.04.001;
 * gasto = la usada en la última baja, una cuenta cuyo nombre hable de bajas o
 * pérdidas de inventario, o 520228 Otros gastos (plan Supercias).
 */
async function cuentasSugeridas({ db = prisma, empresaId }) {
  const config = await obtenerConfiguracionContable(empresaId, db);
  let inventario = null;
  if (config?.codigoCuentaInventario) inventario = await cuentaUsable(db, empresaId, { codigo: config.codigoCuentaInventario });
  if (!inventario) inventario = await cuentaUsable(db, empresaId, { codigo: '1.1.04.001' });

  let gasto = null;
  const ultima = await db.bajas_inventario.findFirst({ where: { empresaId, cuentaGastoId: { not: null } }, orderBy: { id: 'desc' }, select: { cuentaGastoId: true } });
  if (ultima) gasto = await cuentaUsable(db, empresaId, { id: ultima.cuentaGastoId });
  if (!gasto) {
    const candidatas = await db.plan_cuentas.findMany({
      where: { empresaId, activo: true, aceptaMovimiento: true, tipo: { in: ['GASTO', 'COSTO'] } },
      select: { id: true, codigo: true, nombre: true },
    });
    gasto = candidatas.find((c) => /(baja|p[eé]rdida).*(invent|mercader)/i.test(c.nombre))
      || candidatas.find((c) => c.codigo === '520228') || null;
  }
  const corta = (c) => (c ? { id: c.id, codigo: c.codigo, nombre: c.nombre } : null);
  return { inventario: corta(inventario), gasto: corta(gasto) };
}

function leerItems(items) {
  if (!Array.isArray(items) || !items.length) throw new Error('Agregue al menos un producto a la baja');
  const porProducto = new Map();
  for (const it of items) {
    const productoId = Number.parseInt(it?.productoId, 10);
    const cantidad = Math.round(num(it?.cantidad) * 1000) / 1000;
    if (!productoId) throw new Error('Producto inválido en la baja');
    if (!(cantidad > 0)) throw new Error('La cantidad de cada producto debe ser mayor a cero');
    if (porProducto.has(productoId)) throw new Error('Un producto está repetido en la baja; sume las cantidades en una sola línea');
    porProducto.set(productoId, { productoId, cantidad, observacion: texto(it?.observacion, 300), equipos: Array.isArray(it?.equipos) ? it.equipos : [] });
  }
  return [...porProducto.values()];
}

function leerJustificacion(body) {
  const datos = {};
  for (const [campo, max] of [['representanteLegal', 200], ['bodeguero', 200], ['contador', 200], ['declaracionNotaria', 200],
    ['declaracionNumero', 80], ['beneficiarioNombre', 300], ['beneficiarioRepresentante', 200]]) {
    if (campo in body) datos[campo] = texto(body[campo], max);
  }
  if ('beneficiarioRuc' in body) {
    const ruc = texto(body.beneficiarioRuc, 13);
    if (ruc && !/^\d{13}$/.test(ruc)) throw new Error('El RUC de la entidad beneficiaria debe tener 13 dígitos');
    datos.beneficiarioRuc = ruc;
  }
  if ('declaracionFecha' in body) {
    if (!body.declaracionFecha) datos.declaracionFecha = null;
    else {
      const f = fechaSoloDia(body.declaracionFecha);
      if (!f) throw new Error('Fecha de la declaración juramentada inválida');
      datos.declaracionFecha = f;
    }
  }
  return datos;
}

/**
 * Registra la baja: descuenta el stock de cada producto (movimiento BAJA) y,
 * con contabilidad habilitada, genera el asiento al costo unitario vigente.
 */
async function registrarBaja({ db = prisma, empresaId, body = {}, usuarioId = null }) {
  if (!CAUSAS[body.causa]) throw new Error('Seleccione la causa de la baja');
  if (!DESTINOS[body.destino]) throw new Error('Indique si los bienes se destruyen o se donan');
  const descripcion = texto(body.descripcion, 2000);
  if (!descripcion) throw new Error('Describa el motivo y las circunstancias de la baja');
  const fecha = fechaSoloDia(body.fecha || new Date());
  if (!fecha) throw new Error('Fecha de la baja inválida');
  const items = leerItems(body.items);
  const justificacion = leerJustificacion(body);

  // Configuración operativa: respeta los módulos del plan (sin contabilidad en Lite).
  const config = await obtenerConfiguracionSistemaOperativa(empresaId, db);
  if (!config?.inventarioHabilitado) throw new Error('El módulo de inventario está deshabilitado');
  const contabilizar = Boolean(config.contabilidadHabilitada);

  const productos = await db.productos_servicios.findMany({ where: { empresaId, id: { in: items.map((i) => i.productoId) } } });
  const porId = new Map(productos.map((p) => [p.id, p]));
  const lineas = items.map((it) => {
    const p = porId.get(it.productoId);
    if (!p) throw new Error('Uno de los productos no existe');
    if (!p.inventariable) throw new Error(`${p.nombre} no maneja inventario`);
    if (num(p.stockActual) < it.cantidad) throw new Error(`Stock insuficiente de ${p.nombre}: hay ${num(p.stockActual)} y se quiere dar de baja ${it.cantidad}`);
    const costoUnitario = num(p.costoUnitario);
    return { ...it, codigo: p.codigoPrincipal, nombre: p.nombre, costoUnitario, total: round2(it.cantidad * costoUnitario) };
  });
  // IMEI/series de las líneas de equipos (solo con el módulo Equipos activo).
  const seriesPorProducto = await prepararBajaSeries(db, { empresaId, items, productos });
  const total = round2(lineas.reduce((s, l) => s + l.total, 0));

  let cuentaGasto = null;
  let cuentaInventario = null;
  if (contabilizar && total > 0) {
    await validarPeriodoAbierto(db, empresaId, fecha);
    const sug = await cuentasSugeridas({ db, empresaId });
    const idGasto = Number.parseInt(body.cuentaGastoId, 10) || sug.gasto?.id;
    const idInv = Number.parseInt(body.cuentaInventarioId, 10) || sug.inventario?.id;
    cuentaGasto = idGasto ? await cuentaUsable(db, empresaId, { id: idGasto }) : null;
    cuentaInventario = idInv ? await cuentaUsable(db, empresaId, { id: idInv }) : null;
    if (!cuentaGasto) throw new Error('Seleccione la cuenta de gasto para la baja (debe aceptar movimiento)');
    if (!cuentaInventario) throw new Error('Seleccione la cuenta de inventario (debe aceptar movimiento)');
  }

  const numero = await siguienteNumero(db, empresaId);
  return db.$transaction(async (tx) => {
    const baja = await tx.bajas_inventario.create({
      data: {
        empresaId, numero, fecha, causa: body.causa, destino: body.destino, descripcion, total,
        ...justificacion, cuentaGastoId: cuentaGasto?.id ?? null, usuarioId,
      },
    });
    for (const l of lineas) {
      const series = seriesPorProducto.get(l.productoId) || null;
      if (series) await aplicarBajaSeries(tx, { empresaId, bajaId: baja.id, numero, causa: CAUSAS[body.causa], series, usuarioId });
      const mov = await aplicarMovimientoInventario({
        tx, empresaId, productoId: l.productoId, usuarioId, tipo: 'BAJA', deltaCantidad: -l.cantidad,
        referencia: numero, observacion: `Baja ${numero}: ${CAUSAS[body.causa]}`, metadata: { bajaInventarioId: baja.id },
      });
      await tx.bajas_inventario_items.create({
        data: {
          bajaId: baja.id, productoId: l.productoId, codigo: l.codigo, nombre: l.nombre, cantidad: l.cantidad,
          costoUnitario: l.costoUnitario, total: l.total, observacion: l.observacion, movimientoId: mov?.movimiento?.id ?? null,
          ...(series ? { series } : {}),
        },
      });
    }
    let asiento = null;
    if (cuentaGasto && cuentaInventario) {
      asiento = await crearAsientoContable({
        empresaId, fecha, tipo: 'BAJA_INVENTARIO', referencia: numero, usuarioId, tx,
        descripcion: `Baja de inventario ${numero} — ${CAUSAS[body.causa]} (${DESTINOS[body.destino].toLowerCase()})`,
        detalles: [
          { cuentaId: cuentaGasto.id, descripcion: `Baja de inventario ${numero}`, debe: total, haber: 0 },
          { cuentaId: cuentaInventario.id, descripcion: `Baja de inventario ${numero}`, debe: 0, haber: total },
        ],
      });
      await tx.bajas_inventario.update({ where: { id: baja.id }, data: { asientoId: asiento.id } });
    }
    return { baja: { ...baja, asientoId: asiento?.id ?? null }, asiento: asiento ? { id: asiento.id, numero: asiento.numero } : null };
  }, { timeout: 60000 });
}

/** Completa o corrige los datos de la declaración juramentada (sin plazo). */
async function actualizarJustificacion({ db = prisma, empresaId, bajaId, body = {} }) {
  const baja = await db.bajas_inventario.findFirst({ where: { id: Number(bajaId), empresaId } });
  if (!baja) throw new Error('Baja de inventario no encontrada');
  if (baja.estado !== 'REGISTRADA') throw new Error('La baja está anulada');
  return db.bajas_inventario.update({ where: { id: baja.id }, data: leerJustificacion(body) });
}

/**
 * Anula la baja: devuelve el stock (movimiento BAJA_ANULADA) y reversa el
 * asiento con uno inverso en la fecha indicada (por defecto hoy).
 */
async function anularBaja({ db = prisma, empresaId, bajaId, motivo, usuarioId = null, fecha }) {
  const baja = await db.bajas_inventario.findFirst({ where: { id: Number(bajaId), empresaId }, include: { items: true } });
  if (!baja) throw new Error('Baja de inventario no encontrada');
  if (baja.estado !== 'REGISTRADA') throw new Error('La baja ya está anulada');
  const razon = texto(motivo, 500);
  if (!razon) throw new Error('Indique el motivo de la anulación');
  const fechaReverso = fechaSoloDia(fecha || new Date());
  let detallesReverso = null;
  if (baja.asientoId) {
    await validarPeriodoAbierto(db, empresaId, fechaReverso);
    const original = await db.asientos_contables_detalle.findMany({ where: { asientoId: baja.asientoId } });
    detallesReverso = original.map((d) => ({
      cuentaId: d.cuentaId, descripcion: `Anulación baja ${baja.numero}`, debe: num(d.haber), haber: num(d.debe), centroCostoId: d.centroCostoId ?? null,
    }));
  }
  return db.$transaction(async (tx) => {
    await revertirBajaSeries(tx, { empresaId, bajaId: baja.id, numero: baja.numero, items: baja.items, motivo: razon, usuarioId });
    for (const it of baja.items) {
      await aplicarMovimientoInventario({
        tx, empresaId, productoId: it.productoId, usuarioId, tipo: 'BAJA_ANULADA', deltaCantidad: num(it.cantidad),
        referencia: baja.numero, observacion: `Anulación de la baja ${baja.numero}: ${razon}`, metadata: { bajaInventarioId: baja.id },
        costoUnitario: num(it.costoUnitario),
      });
    }
    let asiento = null;
    if (detallesReverso) {
      asiento = await crearAsientoContable({
        empresaId, fecha: fechaReverso, tipo: 'BAJA_INVENTARIO_ANULADA', referencia: `${baja.numero}-ANUL`, usuarioId, tx,
        descripcion: `Anulación de la baja de inventario ${baja.numero} — ${razon}`.slice(0, 500), detalles: detallesReverso,
      });
    }
    const actualizada = await tx.bajas_inventario.update({
      where: { id: baja.id },
      data: { estado: 'ANULADA', motivoAnulacion: razon, anuladaEn: new Date(), asientoAnulacionId: asiento?.id ?? null },
    });
    return { baja: actualizada, asiento: asiento ? { id: asiento.id, numero: asiento.numero } : null };
  }, { timeout: 60000 });
}

module.exports = {
  CAUSAS,
  DESTINOS,
  TIPOS_ADJUNTO,
  faltantesJustificacion,
  estaJustificada,
  resumenBajas,
  cuentasSugeridas,
  registrarBaja,
  actualizarJustificacion,
  anularBaja,
};

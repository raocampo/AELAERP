// ====================================
// Activos Fijos — gestión operativa (fase 3)
// backend/utils/activosFijosOperacion.js
//
// Complementa la parte contable (utils/activosFijos.js) con lo que necesita
// quien custodia los bienes, tomado del diseño de SVEHCSA (gestión de
// equipos del HCSA) y adaptado a AELA:
//  - Ficha técnica por categoría (campos configurables) y estado físico.
//  - Mantenimiento preventivo/correctivo con plan por frecuencia, alertas y
//    asiento opcional del costo.
//  - Toma física de inventario: lo registrado contra lo encontrado, con
//    lectura del QR de la etiqueta y cierre con traslados automáticos.
// ====================================

const prisma = require('../config/prisma');
const { crearAsientoContable } = require('./contabilidad');
const {
  ESTADOS_VIGENTES, fechaSoloDia, validarPeriodoAbierto, obtenerCuenta, registrarTraslado,
} = require('./activosFijos');
const { CAMPOS_FICHA_PREDETERMINADOS } = require('./camposFichaActivos');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const CONDICIONES = ['NUEVO', 'BUENO', 'REGULAR', 'MALO', 'INSERVIBLE'];
const TIPOS_MANTENIMIENTO = ['PREVENTIVO', 'CORRECTIVO', 'INSPECCION'];
const ESTADOS_MANTENIMIENTO = ['PROGRAMADO', 'EN_PROCESO', 'COMPLETADO', 'CANCELADO'];
const RESULTADOS_MANTENIMIENTO = ['OK', 'OBSERVADO', 'REPARADO', 'FUERA_DE_SERVICIO'];
const RESULTADOS_TOMA = ['PENDIENTE', 'ENCONTRADO', 'OTRA_UBICACION', 'NO_ENCONTRADO'];
const TIPOS_CAMPO = ['texto', 'numero', 'fecha', 'lista'];

// ─── Ficha técnica ───────────────────────────────────────────────────

/** Valida y limpia la definición de campos de una categoría. */
function normalizarCamposFicha(campos) {
  if (campos == null || campos === '') return null;
  if (!Array.isArray(campos)) throw new Error('Los campos de la ficha deben ser una lista');
  const claves = new Set();
  const limpios = campos.map((c, i) => {
    const etiqueta = String(c?.etiqueta || '').trim().slice(0, 80);
    if (!etiqueta) throw new Error(`El campo ${i + 1} de la ficha no tiene nombre`);
    const clave = String(c?.clave || etiqueta)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9]+(.)?/g, (_, ch) => (ch ? ch.toUpperCase() : ''))
      .replace(/^./, (ch) => ch.toLowerCase())
      .slice(0, 40) || `campo${i + 1}`;
    if (claves.has(clave)) throw new Error(`El campo "${etiqueta}" está repetido`);
    claves.add(clave);
    const tipo = TIPOS_CAMPO.includes(c?.tipo) ? c.tipo : 'texto';
    const campo = { clave, etiqueta, tipo };
    if (tipo === 'lista') {
      const opciones = (Array.isArray(c.opciones) ? c.opciones : String(c.opciones || '').split(','))
        .map((o) => String(o).trim()).filter(Boolean).slice(0, 30);
      if (!opciones.length) throw new Error(`El campo "${etiqueta}" es una lista sin opciones`);
      campo.opciones = opciones;
    }
    return campo;
  });
  if (limpios.length > 30) throw new Error('Máximo 30 campos por ficha');
  return limpios;
}

/**
 * Deja en la ficha del activo solo los campos definidos en su categoría,
 * con el tipo correcto; los vacíos se omiten.
 */
function normalizarEspecificaciones(camposFicha, valores) {
  if (!valores || typeof valores !== 'object') return null;
  const campos = Array.isArray(camposFicha) ? camposFicha : [];
  const salida = {};
  for (const campo of campos) {
    const v = valores[campo.clave];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    if (campo.tipo === 'numero') {
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`"${campo.etiqueta}" debe ser un número`);
      salida[campo.clave] = n;
    } else if (campo.tipo === 'fecha') {
      const f = fechaSoloDia(v);
      if (!f) throw new Error(`"${campo.etiqueta}" debe ser una fecha válida`);
      salida[campo.clave] = f.toISOString().slice(0, 10);
    } else if (campo.tipo === 'lista') {
      if (!campo.opciones.includes(String(v))) throw new Error(`"${campo.etiqueta}" debe ser una de: ${campo.opciones.join(', ')}`);
      salida[campo.clave] = String(v);
    } else {
      salida[campo.clave] = String(v).trim().slice(0, 300);
    }
  }
  return Object.keys(salida).length ? salida : null;
}

// ─── Utilidades de fechas y numeración ───────────────────────────────

function sumarMeses(fecha, meses) {
  const d = fechaSoloDia(fecha);
  if (!d || !Number(meses)) return null;
  const dia = d.getUTCDate();
  const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + Number(meses), 1));
  const ultimo = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(dia, ultimo));
  return r;
}

async function siguienteNumero(db, modelo, empresaId, prefijo) {
  const filas = await db[modelo].findMany({ where: { empresaId, numero: { startsWith: `${prefijo}-` } }, select: { numero: true } });
  const max = filas.reduce((m, f) => {
    const n = Number.parseInt(String(f.numero).slice(prefijo.length + 1), 10);
    return Number.isFinite(n) ? Math.max(m, n) : m;
  }, 0);
  return `${prefijo}-${String(max + 1).padStart(5, '0')}`;
}

/**
 * Extrae el código del activo de lo leído por un lector: el código tal cual
 * ("AF-00012") o la URL del QR de la etiqueta (".../activos-fijos?codigo=AF-00012").
 */
function codigoDesdeLectura(lectura) {
  const texto = String(lectura || '').trim();
  if (!texto) return '';
  const enUrl = texto.match(/[?&]codigo=([^&#\s]+)/i);
  return decodeURIComponent(enUrl ? enUrl[1] : texto).trim().toUpperCase();
}

// ─── Mantenimiento ───────────────────────────────────────────────────

async function activoVigente(db, empresaId, activoId) {
  const activo = await db.activos_fijos.findFirst({ where: { id: Number(activoId), empresaId } });
  if (!activo) throw new Error('Activo fijo no encontrado');
  if (!ESTADOS_VIGENTES.includes(activo.estado)) throw new Error('El activo está dado de baja');
  return activo;
}

async function crearMantenimiento({
  db = prisma, empresaId, activoId, tipo, fechaProgramada, descripcion, proveedor, responsable, costo, usuarioId = null,
}) {
  if (!TIPOS_MANTENIMIENTO.includes(tipo)) throw new Error('Tipo de mantenimiento inválido');
  if (!descripcion || !String(descripcion).trim()) throw new Error('Describa el mantenimiento');
  await activoVigente(db, empresaId, activoId);
  const fecha = fechaProgramada ? fechaSoloDia(fechaProgramada) : null;
  if (fechaProgramada && !fecha) throw new Error('Fecha programada inválida');
  const numero = await siguienteNumero(db, 'activos_fijos_mantenimientos', empresaId, 'MT');
  return db.activos_fijos_mantenimientos.create({
    data: {
      empresaId, activoFijoId: Number(activoId), numero, tipo,
      fechaProgramada: fecha,
      descripcion: String(descripcion).trim().slice(0, 500),
      proveedor: proveedor ? String(proveedor).trim().slice(0, 200) : null,
      responsable: responsable ? String(responsable).trim().slice(0, 150) : null,
      costo: round2(costo),
      usuarioId,
    },
  });
}

/**
 * Completa una orden. Si es preventiva y el activo tiene frecuencia, fija el
 * próximo mantenimiento. Con `contabilizar` registra el costo:
 * Debe gasto de mantenimiento (centro de costo del activo) / Haber contrapartida.
 * Un resultado FUERA_DE_SERVICIO deja el activo en condición MALO.
 */
async function completarMantenimiento({
  db = prisma, empresaId, mantenimientoId, fechaRealizada, trabajoRealizado, resultado, costo, proveedor,
  contabilizar = false, cuentaGastoId = null, cuentaContrapartidaId = null, usuarioId = null,
}) {
  const orden = await db.activos_fijos_mantenimientos.findFirst({ where: { id: Number(mantenimientoId), empresaId } });
  if (!orden) throw new Error('Orden de mantenimiento no encontrada');
  if (['COMPLETADO', 'CANCELADO'].includes(orden.estado)) throw new Error(`La orden ya está ${orden.estado.toLowerCase()}`);
  if (!RESULTADOS_MANTENIMIENTO.includes(resultado)) throw new Error('Indique el resultado del mantenimiento');
  const fecha = fechaSoloDia(fechaRealizada);
  if (!fecha) throw new Error('Indique la fecha en que se realizó');
  const activo = await activoVigente(db, empresaId, orden.activoFijoId);
  const monto = costo === undefined || costo === null || costo === '' ? round2(orden.costo) : round2(costo);
  if (monto < 0) throw new Error('El costo no puede ser negativo');
  if (contabilizar && monto <= 0) throw new Error('Para contabilizar, el costo debe ser mayor a cero');

  let detalles = null;
  if (contabilizar) {
    await validarPeriodoAbierto(db, empresaId, fecha);
    const gasto = await obtenerCuenta(db, empresaId, cuentaGastoId, 'gasto de mantenimiento');
    const contra = await obtenerCuenta(db, empresaId, cuentaContrapartidaId, 'pago del mantenimiento');
    const ref = `${orden.numero} ${activo.codigo} ${activo.nombre}`;
    detalles = [
      { cuentaId: gasto.id, descripcion: `Mantenimiento ${ref}`, debe: monto, haber: 0, centroCostoId: activo.centroCostoId },
      { cuentaId: contra.id, descripcion: `Mantenimiento ${ref}`, debe: 0, haber: monto },
    ];
  }

  return db.$transaction(async (tx) => {
    let asiento = null;
    if (detalles) {
      asiento = await crearAsientoContable({
        empresaId, fecha,
        descripcion: `Mantenimiento ${orden.tipo.toLowerCase()} ${orden.numero} — ${activo.codigo} ${activo.nombre}`,
        tipo: 'ACTIVO_FIJO_MANTENIMIENTO', referencia: `AF-MT-${orden.id}`, usuarioId, detalles, tx,
      });
    }
    const actualizada = await tx.activos_fijos_mantenimientos.update({
      where: { id: orden.id },
      data: {
        estado: 'COMPLETADO', fechaRealizada: fecha, resultado, costo: monto,
        trabajoRealizado: trabajoRealizado ? String(trabajoRealizado).trim().slice(0, 5000) : orden.trabajoRealizado,
        proveedor: proveedor ? String(proveedor).trim().slice(0, 200) : orden.proveedor,
        cuentaGastoId: detalles ? Number(cuentaGastoId) : null,
        cuentaContrapartidaId: detalles ? Number(cuentaContrapartidaId) : null,
        asientoId: asiento?.id ?? null,
      },
    });
    const cambios = {};
    if (orden.tipo === 'PREVENTIVO' && activo.frecuenciaMantenimientoMeses) {
      cambios.proximoMantenimiento = sumarMeses(fecha, activo.frecuenciaMantenimientoMeses);
    }
    if (resultado === 'FUERA_DE_SERVICIO') cambios.condicion = 'MALO';
    if (Object.keys(cambios).length) await tx.activos_fijos.update({ where: { id: activo.id }, data: cambios });
    return { orden: actualizada, asiento: asiento ? { id: asiento.id, numero: asiento.numero } : null, proximoMantenimiento: cambios.proximoMantenimiento || null };
  });
}

async function cambiarEstadoMantenimiento({ db = prisma, empresaId, mantenimientoId, estado }) {
  if (!['EN_PROCESO', 'CANCELADO', 'PROGRAMADO'].includes(estado)) throw new Error('Estado inválido');
  const orden = await db.activos_fijos_mantenimientos.findFirst({ where: { id: Number(mantenimientoId), empresaId } });
  if (!orden) throw new Error('Orden de mantenimiento no encontrada');
  if (['COMPLETADO', 'CANCELADO'].includes(orden.estado)) throw new Error(`La orden ya está ${orden.estado.toLowerCase()}`);
  return db.activos_fijos_mantenimientos.update({ where: { id: orden.id }, data: { estado } });
}

/**
 * Alertas operativas a `dias` vista: mantenimientos preventivos por plan,
 * órdenes programadas vencidas y garantías por vencer.
 */
async function alertasActivos({ db = prisma, empresaId, dias = 30, hoy = new Date() }) {
  const inicioHoy = fechaSoloDia(hoy);
  const limite = new Date(inicioHoy.getTime() + dias * 86400000);
  const [porPlan, ordenes, garantias] = await Promise.all([
    db.activos_fijos.findMany({
      where: { empresaId, estado: { in: ESTADOS_VIGENTES }, proximoMantenimiento: { lte: limite } },
      select: { id: true, codigo: true, nombre: true, proximoMantenimiento: true, ubicacion: true },
      orderBy: { proximoMantenimiento: 'asc' },
    }),
    db.activos_fijos_mantenimientos.findMany({
      where: { empresaId, estado: { in: ['PROGRAMADO', 'EN_PROCESO'] }, fechaProgramada: { lte: limite } },
      include: { activoFijo: { select: { id: true, codigo: true, nombre: true } } },
      orderBy: { fechaProgramada: 'asc' },
    }),
    db.activos_fijos.findMany({
      where: { empresaId, estado: { in: ESTADOS_VIGENTES }, garantiaHasta: { gte: inicioHoy, lte: limite } },
      select: { id: true, codigo: true, nombre: true, garantiaHasta: true },
      orderBy: { garantiaHasta: 'asc' },
    }),
  ]);
  const vencido = (f) => f && fechaSoloDia(f) < inicioHoy;
  return {
    dias,
    mantenimientoPorPlan: porPlan.map((a) => ({ ...a, vencido: vencido(a.proximoMantenimiento) })),
    ordenesPendientes: ordenes.map((o) => ({
      id: o.id, numero: o.numero, tipo: o.tipo, estado: o.estado, fechaProgramada: o.fechaProgramada,
      descripcion: o.descripcion, activo: o.activoFijo, vencida: vencido(o.fechaProgramada),
    })),
    garantiasPorVencer: garantias,
  };
}

// ─── Toma física de inventario ───────────────────────────────────────

/**
 * Abre una toma con una foto de lo registrado: los activos vigentes (de una
 * ubicación o categoría, si se filtra), con la ubicación y el responsable
 * esperados.
 */
async function crearToma({
  db = prisma, empresaId, nombre, fecha, filtroUbicacion, filtroCategoriaId, responsable, usuarioId = null,
}) {
  if (!nombre || !String(nombre).trim()) throw new Error('Indique un nombre para la toma');
  const f = fechaSoloDia(fecha || new Date());
  const abiertas = await db.activos_fijos_tomas.count({ where: { empresaId, estado: 'ABIERTA' } });
  if (abiertas) throw new Error('Ya hay una toma física abierta; ciérrela antes de abrir otra');
  const where = { empresaId, estado: { in: ESTADOS_VIGENTES } };
  const ubic = filtroUbicacion ? String(filtroUbicacion).trim() : '';
  if (ubic) where.ubicacion = { equals: ubic, mode: 'insensitive' };
  if (filtroCategoriaId) where.categoriaId = Number(filtroCategoriaId);
  const activos = await db.activos_fijos.findMany({ where, select: { id: true, ubicacion: true, responsable: true }, orderBy: { codigo: 'asc' } });
  if (!activos.length) throw new Error('No hay activos vigentes con ese filtro');
  const numero = await siguienteNumero(db, 'activos_fijos_tomas', empresaId, 'TF');
  return db.$transaction(async (tx) => {
    const toma = await tx.activos_fijos_tomas.create({
      data: {
        empresaId, numero, nombre: String(nombre).trim().slice(0, 150), fecha: f,
        filtroUbicacion: ubic || null, filtroCategoriaId: filtroCategoriaId ? Number(filtroCategoriaId) : null,
        responsable: responsable ? String(responsable).trim().slice(0, 150) : null, usuarioId,
      },
    });
    for (const a of activos) {
      await tx.activos_fijos_tomas_items.create({
        data: { tomaId: toma.id, activoFijoId: a.id, ubicacionEsperada: a.ubicacion, responsableEsperado: a.responsable },
      });
    }
    return { ...toma, totalActivos: activos.length };
  }, { timeout: 60000 });
}

async function tomaAbierta(db, empresaId, tomaId) {
  const toma = await db.activos_fijos_tomas.findFirst({ where: { id: Number(tomaId), empresaId } });
  if (!toma) throw new Error('Toma física no encontrada');
  if (toma.estado !== 'ABIERTA') throw new Error('La toma física ya está cerrada');
  return toma;
}

/**
 * Registra la verificación de un activo. Se identifica por el ítem o por lo
 * leído del QR / código. Si se indica una ubicación distinta a la esperada,
 * queda como OTRA_UBICACION.
 */
async function verificarItemToma({
  db = prisma, empresaId, tomaId, itemId, lectura, resultado, ubicacionEncontrada, condicion, observacion, usuarioId = null,
}) {
  await tomaAbierta(db, empresaId, tomaId);
  let item;
  if (itemId) {
    item = await db.activos_fijos_tomas_items.findFirst({ where: { id: Number(itemId), tomaId: Number(tomaId) }, include: { activoFijo: true } });
  } else {
    const codigo = codigoDesdeLectura(lectura);
    if (!codigo) throw new Error('Lea el QR o escriba el código del activo');
    const activo = await db.activos_fijos.findFirst({ where: { empresaId, codigo } });
    if (!activo) throw new Error(`No existe un activo con el código ${codigo}`);
    item = await db.activos_fijos_tomas_items.findFirst({ where: { tomaId: Number(tomaId), activoFijoId: activo.id }, include: { activoFijo: true } });
    if (!item) throw new Error(`El activo ${codigo} no forma parte de esta toma (filtro de ubicación o categoría, o está dado de baja)`);
  }
  if (!item) throw new Error('Ítem de la toma no encontrado');
  if (condicion && !CONDICIONES.includes(condicion)) throw new Error('Condición inválida');
  if (resultado && !RESULTADOS_TOMA.includes(resultado)) throw new Error('Resultado inválido');

  const ubic = ubicacionEncontrada === undefined || ubicacionEncontrada === null ? null : String(ubicacionEncontrada).trim().slice(0, 150) || null;
  let final = resultado || 'ENCONTRADO';
  if (final === 'ENCONTRADO' && ubic && ubic.toUpperCase() !== String(item.ubicacionEsperada || '').toUpperCase()) final = 'OTRA_UBICACION';
  if (final === 'OTRA_UBICACION' && !ubic) throw new Error('Indique dónde se encontró el activo');

  const actualizado = await db.activos_fijos_tomas_items.update({
    where: { id: item.id },
    data: {
      resultado: final,
      ubicacionEncontrada: final === 'OTRA_UBICACION' ? ubic : (final === 'ENCONTRADO' ? item.ubicacionEsperada : null),
      condicion: condicion || null,
      observacion: observacion ? String(observacion).trim().slice(0, 300) : null,
      verificadoEn: final === 'PENDIENTE' ? null : new Date(),
      usuarioId,
    },
  });
  return { ...actualizado, codigo: item.activoFijo.codigo, nombre: item.activoFijo.nombre };
}

function resumenToma(items) {
  const r = { total: items.length, PENDIENTE: 0, ENCONTRADO: 0, OTRA_UBICACION: 0, NO_ENCONTRADO: 0 };
  for (const i of items) r[i.resultado] = (r[i.resultado] || 0) + 1;
  r.verificados = r.total - r.PENDIENTE;
  r.avance = r.total ? Math.round((r.verificados / r.total) * 100) : 0;
  return r;
}

/**
 * Cierra la toma: los pendientes pasan a NO_ENCONTRADO; los encontrados en
 * otra ubicación se trasladan (con historial y acta disponible) si
 * `aplicarTraslados`; la condición verificada se guarda en el activo.
 * Los no encontrados quedan listados para que contabilidad decida la baja.
 */
async function cerrarToma({ db = prisma, empresaId, tomaId, aplicarTraslados = true, usuarioId = null }) {
  const toma = await tomaAbierta(db, empresaId, tomaId);
  const items = await db.activos_fijos_tomas_items.findMany({ where: { tomaId: toma.id }, include: { activoFijo: true } });
  const fecha = toma.fecha;
  let traslados = 0;
  for (const it of items) {
    if (aplicarTraslados && it.resultado === 'OTRA_UBICACION' && ESTADOS_VIGENTES.includes(it.activoFijo.estado)
      && it.ubicacionEncontrada && it.ubicacionEncontrada !== it.activoFijo.ubicacion) {
      await registrarTraslado({
        db, empresaId, activoId: it.activoFijoId, fecha, ubicacionNueva: it.ubicacionEncontrada,
        motivo: `Toma física ${toma.numero}: encontrado en otra ubicación`, usuarioId,
      });
      traslados += 1;
    }
    if (it.condicion && it.condicion !== it.activoFijo.condicion && ESTADOS_VIGENTES.includes(it.activoFijo.estado)) {
      await db.activos_fijos.update({ where: { id: it.activoFijoId }, data: { condicion: it.condicion } });
    }
  }
  await db.activos_fijos_tomas_items.updateMany({ where: { tomaId: toma.id, resultado: 'PENDIENTE' }, data: { resultado: 'NO_ENCONTRADO' } });
  const cerrada = await db.activos_fijos_tomas.update({ where: { id: toma.id }, data: { estado: 'CERRADA', cerradaEn: new Date() } });
  const finales = await db.activos_fijos_tomas_items.findMany({ where: { tomaId: toma.id }, select: { resultado: true } });
  return { toma: cerrada, resumen: resumenToma(finales), traslados };
}

module.exports = {
  CONDICIONES,
  TIPOS_MANTENIMIENTO,
  ESTADOS_MANTENIMIENTO,
  RESULTADOS_MANTENIMIENTO,
  RESULTADOS_TOMA,
  CAMPOS_FICHA_PREDETERMINADOS,
  normalizarCamposFicha,
  normalizarEspecificaciones,
  sumarMeses,
  codigoDesdeLectura,
  crearMantenimiento,
  completarMantenimiento,
  cambiarEstadoMantenimiento,
  alertasActivos,
  crearToma,
  verificarItemToma,
  resumenToma,
  cerrarToma,
};

const conContextoSubida = require('../utils/subidaConContexto');
/**
 * AELA — Activos Fijos (Propiedad, Planta y Equipo)
 * /api/activos-fijos
 *
 * Registro de activos, categorías con vida útil y cuentas contables,
 * depreciación mensual en línea recta con su asiento, y baja/venta.
 * Fase PRO: ajustes de valor (mejora, revaluación, deterioro), traslados con
 * acta de entrega-recepción, reporte tributario e importación desde Excel.
 * Forma parte de Contabilidad: plan Pro, módulo contabilidadHabilitada,
 * GET → contabilidad.ver, resto → contabilidad.gestionar.
 * Cálculos y asientos en utils/activosFijos.js.
 */
const express = require('express');
const ExcelJS = require('exceljs');
const prisma = require('../config/prisma');
const { proteger } = require('../middleware/auth');
const { soloPro } = require('../middleware/edition');
const { requiereModulo } = require('../middleware/modulos');
const { tienePermiso } = require('../utils/roles');
const multer = require('multer');
const af = require('../utils/activosFijos');
const { enviarActaEntregaPdf } = require('../utils/actaActivoFijo');
const { generarPlantilla, leerActivosDesdeExcel } = require('../utils/importacionActivosFijos');
const { Prisma } = require('@prisma/client');
const op = require('../utils/activosFijosOperacion');
const { enviarHojaVidaPdf, enviarActaBajaPdf, enviarEtiquetasPdf } = require('../utils/pdfActivosFijos');

// Adjuntos: fotos (JPG/PNG/WEBP) y documentos (PDF) hasta 3 MB, 15 por activo.
const MAX_ADJUNTO = 3 * 1024 * 1024;
const MIME_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
const MIME_DOCUMENTO = ['application/pdf', ...MIME_FOTO];
const uploadAdjunto = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ADJUNTO } });

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(proteger);
router.use(soloPro);
router.use(requiereModulo('contabilidadHabilitada'));
router.use((req, res, next) => {
  const permiso = req.method === 'GET' ? 'contabilidad.ver' : 'contabilidad.gestionar';
  if (!tienePermiso(req.usuario?.rol || '', permiso)) {
    return res.status(403).json({ success: false, mensaje: 'No tiene permiso para esta acción contable' });
  }
  return next();
});

function db(req) { return req.prisma || prisma; }
function empresaId(req) { return req.empresa?.id ?? req.usuario?.empresaId ?? 1; }
function usuarioId(req) { return req.usuario?.id ?? null; }

const num = (v) => Number(v) || 0;
const toInt = (v) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};
const texto = (v, max) => {
  const s = v == null ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};

function errorCliente(res, err, contexto) {
  // Los errores de validación de negocio vienen como Error con mensaje para
  // el usuario; los de Prisma/BD se registran y se devuelven genéricos.
  if (err && err.constructor === Error && !err.code && err.message) {
    return res.status(400).json({ success: false, mensaje: err.message });
  }
  console.error(contexto, err);
  return res.status(500).json({ success: false, mensaje: 'Error interno al procesar activos fijos' });
}

function serializarCategoria(c) {
  if (!c) return c;
  return {
    ...c,
    vidaUtilAnios: num(c.vidaUtilAnios),
    porcentajeValorResidual: num(c.porcentajeValorResidual),
    vidaUtilTributariaAnios: c.vidaUtilTributariaAnios == null ? null : num(c.vidaUtilTributariaAnios),
  };
}

function serializarActivo(a) {
  const deps = a.depreciaciones || [];
  const ajustes = a.ajustes || [];
  const depreciable = a.categoria?.depreciable !== false;
  const vigente = af.ESTADOS_VIGENTES.includes(a.estado);
  const valor = af.resumenValor(a, deps, ajustes);
  return {
    ...a,
    categoria: serializarCategoria(a.categoria),
    costoAdquisicion: num(a.costoAdquisicion),
    valorResidual: num(a.valorResidual),
    depreciacionAcumuladaInicial: num(a.depreciacionAcumuladaInicial),
    valorVenta: a.valorVenta == null ? null : num(a.valorVenta),
    superavitTrasladado: a.superavitTrasladado == null ? null : num(a.superavitTrasladado),
    depreciaciones: undefined,
    ajustes: undefined,
    costoTotal: valor.costoTotal,
    mejoras: valor.mejoras,
    revaluacion: valor.revaluacion,
    deterioroAcumulado: valor.deterioro,
    depreciacionAcumulada: valor.acumulada,
    valorLibros: valor.valorLibros,
    tieneAjustes: ajustes.some((x) => !x.anulado),
    siguientePeriodo: vigente && depreciable ? af.siguientePeriodoActivo(a, deps) : null,
  };
}

// Relaciones necesarias para calcular valor en libros y siguiente período.
const INCLUDE_LISTADO = {
  categoria: true,
  depreciaciones: { where: { anulada: false }, select: { periodo: true, valor: true, anulada: true } },
  ajustes: { where: { anulado: false } },
};

async function cuentasDeEmpresa(dbc, empId, ids) {
  const limpios = [...new Set(ids.filter(Boolean).map(Number))];
  if (!limpios.length) return new Map();
  const cuentas = await dbc.plan_cuentas.findMany({
    where: { empresaId: empId, id: { in: limpios } },
    select: { id: true, codigo: true, nombre: true, activo: true, aceptaMovimiento: true },
  });
  return new Map(cuentas.map((c) => [c.id, c]));
}

// Valida que cada cuenta indicada exista en la empresa y acepte movimiento.
async function validarCuentasCategoria(dbc, empId, datos) {
  const campos = [
    ['cuentaActivoId', 'activo'],
    ['cuentaDepAcumuladaId', 'depreciación acumulada'],
    ['cuentaGastoDepId', 'gasto de depreciación'],
    ['cuentaDeterioroAcumId', 'deterioro acumulado'],
    ['cuentaGastoDeterioroId', 'gasto por deterioro'],
    ['cuentaSuperavitRevalId', 'superávit por revaluación'],
  ];
  const mapa = await cuentasDeEmpresa(dbc, empId, campos.map(([k]) => datos[k]));
  for (const [campo, etiqueta] of campos) {
    if (!datos[campo]) continue;
    const c = mapa.get(Number(datos[campo]));
    if (!c || !c.activo || !c.aceptaMovimiento) {
      throw new Error(`La cuenta de ${etiqueta} no existe, está inactiva o no acepta movimiento`);
    }
  }
}

function leerDatosCategoria(body) {
  const vidaUtilAnios = num(body.vidaUtilAnios);
  const pct = num(body.porcentajeValorResidual);
  const depreciable = body.depreciable !== false && body.depreciable !== 'false';
  if (!texto(body.codigo, 20)) throw new Error('El código de la categoría es obligatorio');
  if (!texto(body.nombre, 150)) throw new Error('El nombre de la categoría es obligatorio');
  if (depreciable && (vidaUtilAnios <= 0 || vidaUtilAnios > 100)) throw new Error('La vida útil debe estar entre 0 y 100 años');
  if (pct < 0 || pct >= 100) throw new Error('El porcentaje de valor residual debe estar entre 0 y 99');
  const vidaTrib = body.vidaUtilTributariaAnios === '' || body.vidaUtilTributariaAnios == null ? null : num(body.vidaUtilTributariaAnios);
  if (vidaTrib != null && (vidaTrib <= 0 || vidaTrib > 100)) throw new Error('La vida útil tributaria debe estar entre 0 y 100 años');
  const camposFicha = op.normalizarCamposFicha(body.camposFicha);
  return {
    camposFicha: camposFicha ?? Prisma.DbNull,
    cuentaDeterioroAcumId: toInt(body.cuentaDeterioroAcumId),
    cuentaGastoDeterioroId: toInt(body.cuentaGastoDeterioroId),
    cuentaSuperavitRevalId: toInt(body.cuentaSuperavitRevalId),
    vidaUtilTributariaAnios: depreciable ? vidaTrib : null,
    codigo: texto(body.codigo, 20).toUpperCase(),
    nombre: texto(body.nombre, 150),
    vidaUtilAnios: depreciable ? vidaUtilAnios : 0,
    porcentajeValorResidual: depreciable ? pct : 0,
    depreciable,
    cuentaActivoId: toInt(body.cuentaActivoId),
    cuentaDepAcumuladaId: depreciable ? toInt(body.cuentaDepAcumuladaId) : null,
    cuentaGastoDepId: depreciable ? toInt(body.cuentaGastoDepId) : null,
    activo: body.activo !== false && body.activo !== 'false',
  };
}

// ════════════════════════════════════════════════════════════════════
// CATEGORÍAS
// ════════════════════════════════════════════════════════════════════

router.get('/categorias', async (req, res) => {
  try {
    const empId = empresaId(req);
    const categorias = await db(req).activos_fijos_categorias.findMany({
      where: { empresaId: empId },
      include: { _count: { select: { activos: true } } },
      orderBy: { nombre: 'asc' },
    });
    const campos = ['cuentaActivoId', 'cuentaDepAcumuladaId', 'cuentaGastoDepId', 'cuentaDeterioroAcumId', 'cuentaGastoDeterioroId', 'cuentaSuperavitRevalId'];
    const mapa = await cuentasDeEmpresa(db(req), empId, categorias.flatMap((c) => campos.map((k) => c[k])));
    res.json({
      success: true,
      data: categorias.map((c) => ({
        ...serializarCategoria(c),
        totalActivos: c._count.activos,
        _count: undefined,
        cuentaActivo: mapa.get(c.cuentaActivoId) || null,
        cuentaDepAcumulada: mapa.get(c.cuentaDepAcumuladaId) || null,
        cuentaGastoDep: mapa.get(c.cuentaGastoDepId) || null,
        cuentaDeterioroAcum: mapa.get(c.cuentaDeterioroAcumId) || null,
        cuentaGastoDeterioro: mapa.get(c.cuentaGastoDeterioroId) || null,
        cuentaSuperavitReval: mapa.get(c.cuentaSuperavitRevalId) || null,
      })),
    });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/categorias:');
  }
});

router.post('/categorias/predeterminadas', async (req, res) => {
  try {
    const r = await af.crearCategoriasPredeterminadas({ db: db(req), empresaId: empresaId(req) });
    res.json({
      success: true,
      mensaje: [
        r.creadas.length ? `Se crearon ${r.creadas.length} categorías (plan de cuentas ${r.plan === 'supercias' ? 'Supercias' : 'base'})` : null,
        r.completadas.length ? `se completaron cuentas de deterioro/revaluación y vida útil tributaria en ${r.completadas.length}` : null,
      ].filter(Boolean).join('; ') || 'Las categorías predeterminadas ya existen y están completas',
      data: r.creadas.map(serializarCategoria),
    });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/categorias/predeterminadas:');
  }
});

router.post('/categorias', async (req, res) => {
  try {
    const empId = empresaId(req);
    const datos = leerDatosCategoria(req.body || {});
    await validarCuentasCategoria(db(req), empId, datos);
    const existe = await db(req).activos_fijos_categorias.findFirst({ where: { empresaId: empId, codigo: datos.codigo } });
    if (existe) throw new Error(`Ya existe una categoría con el código ${datos.codigo}`);
    const categoria = await db(req).activos_fijos_categorias.create({ data: { ...datos, empresaId: empId } });
    res.status(201).json({ success: true, data: serializarCategoria(categoria) });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/categorias:');
  }
});

router.put('/categorias/:id', async (req, res) => {
  try {
    const empId = empresaId(req);
    const actual = await db(req).activos_fijos_categorias.findFirst({ where: { id: toInt(req.params.id), empresaId: empId } });
    if (!actual) return res.status(404).json({ success: false, mensaje: 'Categoría no encontrada' });
    const datos = leerDatosCategoria({ ...actual, ...req.body });
    await validarCuentasCategoria(db(req), empId, datos);
    if (datos.codigo !== actual.codigo) {
      const dup = await db(req).activos_fijos_categorias.findFirst({ where: { empresaId: empId, codigo: datos.codigo } });
      if (dup) throw new Error(`Ya existe una categoría con el código ${datos.codigo}`);
    }
    // La vida útil y el valor residual de la categoría son los valores por
    // defecto de los activos nuevos; no cambian los activos ya registrados.
    // depreciable sí afecta a los existentes, por eso no se permite cambiarlo
    // si la categoría ya tiene activos.
    if (datos.depreciable !== actual.depreciable) {
      const usados = await db(req).activos_fijos.count({ where: { categoriaId: actual.id } });
      if (usados) throw new Error('No se puede cambiar si la categoría es depreciable porque ya tiene activos');
    }
    const categoria = await db(req).activos_fijos_categorias.update({ where: { id: actual.id }, data: datos });
    res.json({ success: true, data: serializarCategoria(categoria) });
  } catch (err) {
    errorCliente(res, err, 'PUT /activos-fijos/categorias/:id:');
  }
});

router.delete('/categorias/:id', async (req, res) => {
  try {
    const empId = empresaId(req);
    const actual = await db(req).activos_fijos_categorias.findFirst({ where: { id: toInt(req.params.id), empresaId: empId } });
    if (!actual) return res.status(404).json({ success: false, mensaje: 'Categoría no encontrada' });
    const usados = await db(req).activos_fijos.count({ where: { categoriaId: actual.id } });
    if (usados) throw new Error('La categoría tiene activos registrados; desactívela en lugar de eliminarla');
    await db(req).activos_fijos_categorias.delete({ where: { id: actual.id } });
    res.json({ success: true });
  } catch (err) {
    errorCliente(res, err, 'DELETE /activos-fijos/categorias/:id:');
  }
});

// ════════════════════════════════════════════════════════════════════
// DEPRECIACIÓN
// ════════════════════════════════════════════════════════════════════

function serializarResumenDepreciacion(r) {
  const fila = (i) => ({
    activoFijoId: i.activoFijoId, codigo: i.codigo, nombre: i.nombre,
    categoriaNombre: i.categoriaNombre, estado: i.estado, valor: i.valor,
    acumulada: i.acumulada, valorLibros: i.valorLibros, periodoEsperado: i.periodoEsperado || null,
  });
  return {
    periodo: r.periodo,
    fecha: r.fecha,
    total: r.total,
    items: r.items.map(fila),
    omitidos: r.omitidos.map(fila),
    pendientes: r.pendientes.map(fila),
    sinCuentas: [...new Set(r.sinCuentas.map((i) => i.categoriaNombre))],
    asiento: r.asiento || null,
  };
}

router.get('/depreciacion/previa', async (req, res) => {
  try {
    const r = await af.generarDepreciacionPeriodo({
      db: db(req), empresaId: empresaId(req), periodo: String(req.query.periodo || ''), simular: true,
    });
    res.json({ success: true, data: serializarResumenDepreciacion(r) });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/depreciacion/previa:');
  }
});

router.post('/depreciacion/generar', async (req, res) => {
  try {
    const r = await af.generarDepreciacionPeriodo({
      db: db(req), empresaId: empresaId(req), periodo: String(req.body?.periodo || ''), usuarioId: usuarioId(req),
    });
    res.json({
      success: true,
      mensaje: `Depreciación ${r.periodo} registrada: ${r.items.length} activo(s), $${r.total.toFixed(2)} — asiento ${r.asiento.numero}`,
      data: serializarResumenDepreciacion(r),
    });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/depreciacion/generar:');
  }
});

router.post('/depreciacion/anular', async (req, res) => {
  try {
    const r = await af.anularDepreciacionPeriodo({
      db: db(req), empresaId: empresaId(req), periodo: String(req.body?.periodo || ''), usuarioId: usuarioId(req),
    });
    res.json({
      success: true,
      mensaje: `Depreciación ${r.periodo} anulada (${r.activos} activo(s)); asiento de reverso ${r.reversos.map((x) => x.numero).join(', ')}`,
      data: r,
    });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/depreciacion/anular:');
  }
});

router.get('/depreciacion/historial', async (req, res) => {
  try {
    const empId = empresaId(req);
    const filas = await db(req).activos_fijos_depreciaciones.findMany({
      where: { empresaId: empId },
      select: { periodo: true, valor: true, anulada: true, asientoId: true },
    });
    const porPeriodo = new Map();
    for (const f of filas) {
      const clave = `${f.periodo}|${f.anulada}|${f.asientoId}`;
      const g = porPeriodo.get(clave) || { periodo: f.periodo, anulada: f.anulada, asientoId: f.asientoId, activos: 0, total: 0 };
      g.activos += 1;
      g.total = af.round2(g.total + num(f.valor));
      porPeriodo.set(clave, g);
    }
    const grupos = [...porPeriodo.values()].sort((a, b) => (a.periodo < b.periodo ? 1 : a.periodo > b.periodo ? -1 : Number(a.anulada) - Number(b.anulada)));
    const asientos = await db(req).asientos_contables.findMany({
      where: { empresaId: empId, id: { in: grupos.map((g) => g.asientoId).filter(Boolean) } },
      select: { id: true, numero: true },
    });
    const numeros = new Map(asientos.map((a) => [a.id, a.numero]));
    const ultimo = await af.ultimoPeriodoDepreciado(db(req), empId);
    res.json({
      success: true,
      data: grupos.map((g) => ({ ...g, asientoNumero: numeros.get(g.asientoId) || null, anulable: !g.anulada && g.periodo === ultimo })),
    });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/depreciacion/historial:');
  }
});

// ════════════════════════════════════════════════════════════════════
// CONSULTAS AUXILIARES
// ════════════════════════════════════════════════════════════════════

// Resumen por categoría de los activos vigentes y período sugerido.
router.get('/resumen', async (req, res) => {
  try {
    const empId = empresaId(req);
    const activos = await db(req).activos_fijos.findMany({
      where: { empresaId: empId, estado: { in: af.ESTADOS_VIGENTES } },
      include: INCLUDE_LISTADO,
    });
    const porCategoria = new Map();
    const totales = { activos: 0, costo: 0, acumulada: 0, deterioro: 0, valorLibros: 0 };
    let periodoSugerido = null;
    for (const a of activos) {
      const s = serializarActivo(a);
      const g = porCategoria.get(a.categoriaId) || { categoriaId: a.categoriaId, categoria: a.categoria?.nombre, activos: 0, costo: 0, acumulada: 0, deterioro: 0, valorLibros: 0 };
      g.activos += 1;
      g.costo = af.round2(g.costo + s.costoTotal);
      g.deterioro = af.round2(g.deterioro + s.deterioroAcumulado);
      g.acumulada = af.round2(g.acumulada + s.depreciacionAcumulada);
      g.valorLibros = af.round2(g.valorLibros + s.valorLibros);
      porCategoria.set(a.categoriaId, g);
      totales.activos += 1;
      totales.costo = af.round2(totales.costo + s.costoTotal);
      totales.deterioro = af.round2(totales.deterioro + s.deterioroAcumulado);
      totales.acumulada = af.round2(totales.acumulada + s.depreciacionAcumulada);
      totales.valorLibros = af.round2(totales.valorLibros + s.valorLibros);
      // El período sugerido es el más antiguo pendiente entre los activos
      // que aún tienen algo por depreciar.
      if (s.siguientePeriodo && a.estado === 'ACTIVO' && (!periodoSugerido || s.siguientePeriodo < periodoSugerido)) {
        periodoSugerido = s.siguientePeriodo;
      }
    }
    res.json({
      success: true,
      data: {
        totales,
        categorias: [...porCategoria.values()].sort((a, b) => String(a.categoria).localeCompare(String(b.categoria))),
        ultimoPeriodoDepreciado: await af.ultimoPeriodoDepreciado(db(req), empId),
        periodoSugerido,
      },
    });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/resumen:');
  }
});

// Compras clasificadas como ACTIVO_FIJO, para precargar el alta.
router.get('/compras-disponibles', async (req, res) => {
  try {
    const empId = empresaId(req);
    const compras = await db(req).facturas_compra.findMany({
      where: { empresaId: empId, anulada: false, tipoGasto: 'ACTIVO_FIJO' },
      select: {
        id: true, numeroFactura: true, fechaEmision: true, razonSocialProveedor: true,
        identificacionProveedor: true, proveedorId: true, importeTotal: true, totalIva: true, cuentaGastoId: true,
      },
      orderBy: { fechaEmision: 'desc' },
      take: 200,
    });
    const vinculos = await db(req).activos_fijos.groupBy({
      by: ['compraId'],
      where: { empresaId: empId, compraId: { in: compras.map((c) => c.id) } },
      _count: { _all: true },
    });
    const usados = new Map(vinculos.map((v) => [v.compraId, v._count._all]));
    res.json({
      success: true,
      data: compras.map((c) => ({
        ...c,
        importeTotal: num(c.importeTotal),
        totalIva: num(c.totalIva),
        baseSinIva: af.round2(num(c.importeTotal) - num(c.totalIva)),
        activosVinculados: usados.get(c.id) || 0,
      })),
    });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/compras-disponibles:');
  }
});

// Facturas de venta autorizadas de los últimos 6 meses para vincular a la
// venta de un activo (F104, casilleros de venta de activos fijos).
router.get('/facturas-venta', async (req, res) => {
  try {
    const desde = new Date();
    desde.setMonth(desde.getMonth() - 6);
    const q = String(req.query.q || '').trim();
    const where = { empresaId: empresaId(req), anulada: false, estadoSri: { in: ['AUTORIZADO', 'HISTORICO'] }, fechaEmision: { gte: desde } };
    if (q) where.OR = [{ numeroFactura: { contains: q } }, { razonSocialComprador: { contains: q, mode: 'insensitive' } }, { identificacionComprador: { contains: q } }];
    const facturas = await db(req).facturas.findMany({
      where,
      select: { id: true, numeroFactura: true, fechaEmision: true, razonSocialComprador: true, subtotal0: true, subtotal5: true, subtotal12: true, subtotal15: true, totalIva: true, importeTotal: true },
      orderBy: { fechaEmision: 'desc' },
      take: 50,
    });
    res.json({
      success: true,
      data: facturas.map((f) => ({
        ...f, subtotal0: num(f.subtotal0), subtotal5: num(f.subtotal5), subtotal12: num(f.subtotal12), subtotal15: num(f.subtotal15),
        totalIva: num(f.totalIva), importeTotal: num(f.importeTotal),
      })),
    });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/facturas-venta:');
  }
});

router.get('/cuentas-sugeridas', async (req, res) => {
  try {
    const r = await af.cuentasResultadoBajaSugeridas({ db: db(req), empresaId: empresaId(req) });
    const corta = (c) => (c ? { id: c.id, codigo: c.codigo, nombre: c.nombre } : null);
    res.json({ success: true, data: { ganancia: corta(r.ganancia), perdida: corta(r.perdida), resultadosAcumulados: corta(r.resultadosAcumulados) } });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/cuentas-sugeridas:');
  }
});

// ════════════════════════════════════════════════════════════════════
// ACTIVOS
// ════════════════════════════════════════════════════════════════════

function filtrosListado(req) {
  const where = { empresaId: empresaId(req) };
  const { estado, categoriaId, q } = req.query;
  if (estado === 'VIGENTES' || !estado) where.estado = { in: af.ESTADOS_VIGENTES };
  else if (estado !== 'TODOS') where.estado = String(estado);
  if (toInt(categoriaId)) where.categoriaId = toInt(categoriaId);
  if (q && String(q).trim()) {
    const t = String(q).trim();
    where.OR = ['codigo', 'nombre', 'serie', 'ubicacion', 'responsable', 'marca'].map((campo) => ({
      [campo]: { contains: t, mode: 'insensitive' },
    }));
  }
  return where;
}

router.get('/', async (req, res) => {
  try {
    const activos = await db(req).activos_fijos.findMany({
      where: filtrosListado(req),
      include: INCLUDE_LISTADO,
      orderBy: { codigo: 'asc' },
    });
    res.json({ success: true, data: activos.map(serializarActivo) });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos:');
  }
});

router.get('/exportar', async (req, res) => {
  try {
    const activos = await db(req).activos_fijos.findMany({
      where: filtrosListado(req),
      include: INCLUDE_LISTADO,
      orderBy: { codigo: 'asc' },
    });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Activos fijos');
    const encabezado = ws.addRow([
      'Código', 'Nombre', 'Categoría', 'Estado', 'Marca', 'Modelo', 'Serie', 'Ubicación', 'Responsable',
      'Proveedor', 'Factura', 'Fecha adquisición', 'Inicio depreciación', 'Vida útil (meses)',
      'Costo', 'Valor residual', 'Depreciación acumulada', 'Deterioro acumulado', 'Valor en libros', 'Fecha baja', 'Motivo baja',
    ]);
    encabezado.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FF1E293B' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    });
    const moneda = '"$"#,##0.00';
    const tot = { costo: 0, acumulada: 0, deterioro: 0, libros: 0 };
    for (const a of activos.map(serializarActivo)) {
      const fila = ws.addRow([
        a.codigo, a.nombre, a.categoria?.nombre || '', a.estado, a.marca || '', a.modelo || '', a.serie || '',
        a.ubicacion || '', a.responsable || '', a.proveedorNombre || '', a.numeroFactura || '',
        new Date(a.fechaAdquisicion), new Date(a.fechaInicioDepreciacion), a.vidaUtilMeses,
        a.costoTotal, a.valorResidual, a.depreciacionAcumulada, a.deterioroAcumulado, a.valorLibros,
        a.fechaBaja ? new Date(a.fechaBaja) : '', a.motivoBaja || '',
      ]);
      [12, 13, 20].forEach((i) => { fila.getCell(i).numFmt = 'dd/mm/yyyy'; });
      [15, 16, 17, 18, 19].forEach((i) => { fila.getCell(i).numFmt = moneda; });
      tot.costo += a.costoTotal;
      tot.acumulada += a.depreciacionAcumulada;
      tot.deterioro += a.deterioroAcumulado;
      tot.libros += a.valorLibros;
    }
    const filaTotal = ws.addRow(['', '', '', '', '', '', '', '', '', '', '', '', '', 'TOTALES',
      af.round2(tot.costo), '', af.round2(tot.acumulada), af.round2(tot.deterioro), af.round2(tot.libros)]);
    filaTotal.font = { bold: true };
    [15, 17, 18, 19].forEach((i) => { filaTotal.getCell(i).numFmt = moneda; });
    ws.columns.forEach((col, i) => { col.width = [12, 32, 20, 12][i] || 16; });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Activos-Fijos.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/exportar:');
  }
});

// ─── Reporte tributario de depreciación (apoyo para el F101) ──────────
router.get('/reporte-tributario', async (req, res) => {
  try {
    const anio = toInt(req.query.anio) || new Date().getFullYear();
    const r = await af.reporteTributarioDepreciacion({ db: db(req), empresaId: empresaId(req), anio });
    if (req.query.formato !== 'xlsx') return res.json({ success: true, data: r });

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Depreciación ${anio}`);
    ws.addRow([`Depreciación deducible y no deducible ${anio} — documento de apoyo para la conciliación tributaria`]).font = { bold: true };
    ws.addRow([]);
    const enc = ws.addRow(['Código', 'Activo', 'Categoría', 'Meses', 'Vida contable (m)', 'Vida tributaria (m)', 'Costo tributario',
      'Depreciación contable', 'Deducible', 'No deducible: exceso', 'No deducible: revaluación', 'Deterioro no deducible', 'Reversión deterioro']);
    enc.font = { bold: true };
    r.filas.forEach((f) => ws.addRow([f.codigo, f.nombre, f.categoria, f.meses, f.vidaUtilContableMeses, f.vidaUtilTributariaMeses,
      f.costoTributario, f.depreciacionContable, f.depreciacionDeducible, f.noDeducibleExcesoLimite, f.noDeducibleRevaluacion,
      f.deterioroNoDeducible, f.reversionDeterioro]));
    const t = r.totales;
    ws.addRow(['', 'TOTALES', '', '', '', '', '', t.depreciacionContable, t.depreciacionDeducible, t.noDeducibleExcesoLimite,
      t.noDeducibleRevaluacion, t.deterioroNoDeducible, t.reversionDeterioro]).font = { bold: true };
    ws.columns.forEach((c, i) => { c.width = [12, 30, 18][i] || 15; if (i >= 6) c.numFmt = '"$"#,##0.00'; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Depreciacion-tributaria-${anio}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/reporte-tributario:');
  }
});

// ─── Importación desde Excel ─────────────────────────────────────────
router.get('/importacion/plantilla', async (req, res) => {
  try {
    const categorias = await db(req).activos_fijos_categorias.findMany({
      where: { empresaId: empresaId(req), activo: true }, orderBy: { codigo: 'asc' },
    });
    const buffer = await generarPlantilla(categorias);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Plantilla-Activos-Fijos.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/importacion/plantilla:');
  }
});

// POST /importacion?confirmar=1 — sin confirmar solo valida y devuelve la
// vista previa. Se importa todo o nada: con una fila inválida no se crea
// ninguna. Los activos entran como SALDO_INICIAL (sin asiento).
router.post('/importacion', conContextoSubida(upload.single('archivo')), async (req, res) => {
  try {
    if (!req.file?.buffer) throw new Error('Adjunte el archivo Excel');
    const empId = empresaId(req);
    const dbc = db(req);
    const filas = leerActivosDesdeExcel(req.file.buffer);
    if (!filas.length) throw new Error('El archivo no tiene filas con datos');
    if (filas.length > 2000) throw new Error('Máximo 2.000 activos por archivo');

    const categorias = await dbc.activos_fijos_categorias.findMany({ where: { empresaId: empId } });
    const porClave = new Map();
    categorias.forEach((c) => { porClave.set(c.codigo.toUpperCase(), c); porClave.set(c.nombre.trim().toUpperCase(), c); });
    const existentes = new Set((await dbc.activos_fijos.findMany({ where: { empresaId: empId }, select: { codigo: true } })).map((a) => a.codigo));
    const enArchivo = new Set();

    const validas = [];
    const errores = [];
    for (const { fila, datos } of filas) {
      try {
        const cat = porClave.get(String(datos.categoria || '').trim().toUpperCase());
        if (!cat) throw new Error(`Categoría "${datos.categoria || ''}" no existe`);
        const codigo = texto(datos.codigo, 20)?.toUpperCase() || null;
        if (codigo && (existentes.has(codigo) || enArchivo.has(codigo))) throw new Error(`El código ${codigo} ya existe`);
        if (codigo) enArchivo.add(codigo);
        const { _categoria, ...valores } = await leerDatosActivo(dbc, empId, {
          ...datos, categoriaId: cat.id, origenAlta: 'SALDO_INICIAL',
        });
        validas.push({ fila, codigo, datos: valores, categoria: cat.nombre });
      } catch (e) {
        if (e.constructor !== Error) throw e;
        errores.push({ fila, nombre: datos.nombre || '', mensaje: e.message });
      }
    }

    const vista = validas.map((v) => ({
      fila: v.fila, codigo: v.codigo, nombre: v.datos.nombre, categoria: v.categoria,
      costo: num(v.datos.costoAdquisicion), depreciacionAcumuladaInicial: num(v.datos.depreciacionAcumuladaInicial),
    }));
    if (req.query.confirmar !== '1') return res.json({ success: true, data: { validas: vista, errores } });
    if (errores.length) return res.status(400).json({ success: false, mensaje: `Hay ${errores.length} fila(s) con errores; corríjalas y vuelva a cargar`, data: { errores } });

    const creados = await dbc.$transaction(async (tx) => {
      let siguiente = Number((await af.siguienteCodigoActivo(tx, empId)).slice(3));
      const salida = [];
      for (const v of validas) {
        let codigo = v.codigo;
        if (!codigo) {
          while (existentes.has(`AF-${String(siguiente).padStart(5, '0')}`) || enArchivo.has(`AF-${String(siguiente).padStart(5, '0')}`)) siguiente += 1;
          codigo = `AF-${String(siguiente).padStart(5, '0')}`;
          siguiente += 1;
        }
        salida.push(await tx.activos_fijos.create({ data: { ...v.datos, empresaId: empId, codigo, usuarioId: usuarioId(req) } }));
      }
      return salida;
    }, { timeout: 60000 });
    res.status(201).json({ success: true, mensaje: `Se importaron ${creados.length} activos como saldo inicial`, data: { importados: creados.length } });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/importacion:');
  }
});

// ─── Búsqueda por código (lectura del QR de la etiqueta) ──────────────
router.get('/por-codigo/:codigo', async (req, res) => {
  try {
    const codigo = op.codigoDesdeLectura(req.params.codigo);
    const activo = await db(req).activos_fijos.findFirst({ where: { empresaId: empresaId(req), codigo }, select: { id: true, codigo: true } });
    if (!activo) return res.status(404).json({ success: false, mensaje: `No existe un activo con el código ${codigo}` });
    res.json({ success: true, data: activo });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/por-codigo:');
  }
});

// ─── Alertas: mantenimientos y garantías ─────────────────────────────
router.get('/alertas', async (req, res) => {
  try {
    const dias = Math.min(Math.max(toInt(req.query.dias) || 30, 1), 365);
    res.json({ success: true, data: await op.alertasActivos({ db: db(req), empresaId: empresaId(req), dias }) });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/alertas:');
  }
});

// ─── Etiquetas QR (PDF) ──────────────────────────────────────────────
// ?ids=1,2,3 o los mismos filtros del listado (estado, categoriaId, q).
router.get('/etiquetas', async (req, res) => {
  try {
    const empId = empresaId(req);
    const ids = String(req.query.ids || '').split(',').map((x) => toInt(x)).filter(Boolean);
    const where = ids.length ? { empresaId: empId, id: { in: ids } } : filtrosListado(req);
    const activos = await db(req).activos_fijos.findMany({ where, select: { codigo: true, nombre: true, ubicacion: true }, orderBy: { codigo: 'asc' }, take: 1000 });
    if (!activos.length) throw new Error('No hay activos para imprimir');
    const empresa = await datosEmpresa(req);
    await enviarEtiquetasPdf({ empresa, activos, baseUrl: (process.env.FRONTEND_URL || '').split(',')[0].trim() }, res);
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/etiquetas:');
  }
});

// ─── Mantenimientos ──────────────────────────────────────────────────
router.get('/mantenimientos', async (req, res) => {
  try {
    const where = { empresaId: empresaId(req) };
    if (req.query.estado && req.query.estado !== 'TODOS') {
      where.estado = req.query.estado === 'PENDIENTES' ? { in: ['PROGRAMADO', 'EN_PROCESO'] } : String(req.query.estado);
    }
    const ordenes = await db(req).activos_fijos_mantenimientos.findMany({
      where,
      include: { activoFijo: { select: { id: true, codigo: true, nombre: true, ubicacion: true } } },
      orderBy: [{ fechaProgramada: 'asc' }, { id: 'desc' }],
      take: 500,
    });
    res.json({ success: true, data: ordenes.map((o) => ({ ...o, costo: num(o.costo) })) });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/mantenimientos:');
  }
});

router.post('/mantenimientos/:mid/completar', async (req, res) => {
  try {
    const b = req.body || {};
    const r = await op.completarMantenimiento({
      db: db(req), empresaId: empresaId(req), mantenimientoId: toInt(req.params.mid),
      fechaRealizada: b.fechaRealizada, trabajoRealizado: b.trabajoRealizado, resultado: b.resultado, costo: b.costo,
      proveedor: b.proveedor, contabilizar: Boolean(b.contabilizar),
      cuentaGastoId: toInt(b.cuentaGastoId), cuentaContrapartidaId: toInt(b.cuentaContrapartidaId), usuarioId: usuarioId(req),
    });
    res.json({ success: true, mensaje: `Mantenimiento ${r.orden.numero} completado${r.asiento ? ` — asiento ${r.asiento.numero}` : ''}`, data: r });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/mantenimientos/:id/completar:');
  }
});

router.post('/mantenimientos/:mid/estado', async (req, res) => {
  try {
    const orden = await op.cambiarEstadoMantenimiento({ db: db(req), empresaId: empresaId(req), mantenimientoId: toInt(req.params.mid), estado: req.body?.estado });
    res.json({ success: true, data: orden });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/mantenimientos/:id/estado:');
  }
});

// ─── Adjuntos ────────────────────────────────────────────────────────
router.get('/adjuntos/:aid', async (req, res) => {
  try {
    const a = await db(req).activos_fijos_adjuntos.findFirst({ where: { id: toInt(req.params.aid), empresaId: empresaId(req) } });
    if (!a) return res.status(404).json({ success: false, mensaje: 'Archivo no encontrado' });
    res.setHeader('Content-Type', a.mime);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(a.nombre)}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(Buffer.from(a.contenido));
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/adjuntos/:id:');
  }
});

router.delete('/adjuntos/:aid', async (req, res) => {
  try {
    const a = await db(req).activos_fijos_adjuntos.findFirst({ where: { id: toInt(req.params.aid), empresaId: empresaId(req) }, select: { id: true } });
    if (!a) return res.status(404).json({ success: false, mensaje: 'Archivo no encontrado' });
    await db(req).activos_fijos_adjuntos.delete({ where: { id: a.id } });
    res.json({ success: true });
  } catch (err) {
    errorCliente(res, err, 'DELETE /activos-fijos/adjuntos/:id:');
  }
});

router.post('/adjuntos/:aid/principal', async (req, res) => {
  try {
    const a = await db(req).activos_fijos_adjuntos.findFirst({ where: { id: toInt(req.params.aid), empresaId: empresaId(req) }, select: { id: true, tipo: true, activoFijoId: true } });
    if (!a) return res.status(404).json({ success: false, mensaje: 'Archivo no encontrado' });
    if (a.tipo !== 'FOTO') throw new Error('Solo una foto puede ser la principal');
    await db(req).$transaction([
      db(req).activos_fijos_adjuntos.updateMany({ where: { activoFijoId: a.activoFijoId }, data: { principal: false } }),
      db(req).activos_fijos_adjuntos.update({ where: { id: a.id }, data: { principal: true } }),
    ]);
    res.json({ success: true });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/adjuntos/:id/principal:');
  }
});

// ─── Toma física de inventario ───────────────────────────────────────
router.get('/tomas', async (req, res) => {
  try {
    const tomas = await db(req).activos_fijos_tomas.findMany({
      where: { empresaId: empresaId(req) },
      include: { items: { select: { resultado: true } } },
      orderBy: { id: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: tomas.map((t) => ({ ...t, items: undefined, resumen: op.resumenToma(t.items) })) });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/tomas:');
  }
});

router.post('/tomas', async (req, res) => {
  try {
    const b = req.body || {};
    const toma = await op.crearToma({
      db: db(req), empresaId: empresaId(req), nombre: b.nombre, fecha: b.fecha,
      filtroUbicacion: b.filtroUbicacion, filtroCategoriaId: toInt(b.filtroCategoriaId), responsable: b.responsable, usuarioId: usuarioId(req),
    });
    res.status(201).json({ success: true, mensaje: `Toma ${toma.numero} abierta con ${toma.totalActivos} activos`, data: toma });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/tomas:');
  }
});

async function cargarToma(req) {
  const toma = await db(req).activos_fijos_tomas.findFirst({
    where: { id: toInt(req.params.tid), empresaId: empresaId(req) },
    include: {
      items: {
        include: { activoFijo: { select: { id: true, codigo: true, nombre: true, serie: true, categoria: { select: { nombre: true } }, condicion: true } } },
        orderBy: { id: 'asc' },
      },
    },
  });
  if (!toma) return null;
  return { ...toma, resumen: op.resumenToma(toma.items) };
}

router.get('/tomas/:tid', async (req, res) => {
  try {
    const toma = await cargarToma(req);
    if (!toma) return res.status(404).json({ success: false, mensaje: 'Toma física no encontrada' });
    if (req.query.formato !== 'xlsx') return res.json({ success: true, data: toma });

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Toma ${toma.numero}`);
    ws.addRow([`Toma física ${toma.numero} — ${toma.nombre} — ${af.fechaSoloDia(toma.fecha).toISOString().slice(0, 10)} — ${toma.estado}`]).font = { bold: true };
    const r = toma.resumen;
    ws.addRow([`Total ${r.total} · Encontrados ${r.ENCONTRADO} · En otra ubicación ${r.OTRA_UBICACION} · No encontrados ${r.NO_ENCONTRADO} · Pendientes ${r.PENDIENTE}`]);
    ws.addRow([]);
    ws.addRow(['Código', 'Activo', 'Categoría', 'Serie', 'Ubicación esperada', 'Responsable', 'Resultado', 'Ubicación encontrada', 'Condición', 'Observación', 'Verificado']).font = { bold: true };
    toma.items.forEach((i) => ws.addRow([
      i.activoFijo.codigo, i.activoFijo.nombre, i.activoFijo.categoria?.nombre || '', i.activoFijo.serie || '',
      i.ubicacionEsperada || '', i.responsableEsperado || '', i.resultado.replace('_', ' '), i.ubicacionEncontrada || '',
      i.condicion || '', i.observacion || '', i.verificadoEn ? new Date(i.verificadoEn) : '',
    ]));
    ws.columns.forEach((c, i) => { c.width = [12, 32, 18, 16, 20, 20, 16, 20, 12, 30, 18][i] || 14; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Toma-fisica-${toma.numero}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/tomas/:id:');
  }
});

router.post('/tomas/:tid/verificar', async (req, res) => {
  try {
    const b = req.body || {};
    const item = await op.verificarItemToma({
      db: db(req), empresaId: empresaId(req), tomaId: toInt(req.params.tid), itemId: toInt(b.itemId), lectura: b.lectura,
      resultado: b.resultado, ubicacionEncontrada: b.ubicacionEncontrada, condicion: b.condicion, observacion: b.observacion,
      usuarioId: usuarioId(req),
    });
    res.json({ success: true, data: item });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/tomas/:id/verificar:');
  }
});

router.post('/tomas/:tid/cerrar', async (req, res) => {
  try {
    const r = await op.cerrarToma({
      db: db(req), empresaId: empresaId(req), tomaId: toInt(req.params.tid),
      aplicarTraslados: req.body?.aplicarTraslados !== false, usuarioId: usuarioId(req),
    });
    res.json({
      success: true,
      mensaje: `Toma ${r.toma.numero} cerrada: ${r.resumen.ENCONTRADO} encontrados, ${r.resumen.OTRA_UBICACION} en otra ubicación (${r.traslados} trasladados), ${r.resumen.NO_ENCONTRADO} no encontrados`,
      data: r,
    });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/tomas/:id/cerrar:');
  }
});

router.post('/tomas/:tid/anular', async (req, res) => {
  try {
    const toma = await db(req).activos_fijos_tomas.findFirst({ where: { id: toInt(req.params.tid), empresaId: empresaId(req) } });
    if (!toma) return res.status(404).json({ success: false, mensaje: 'Toma física no encontrada' });
    if (toma.estado !== 'ABIERTA') throw new Error('Solo se puede anular una toma abierta');
    await db(req).activos_fijos_tomas.update({ where: { id: toma.id }, data: { estado: 'ANULADA', cerradaEn: new Date() } });
    res.json({ success: true, mensaje: `Toma ${toma.numero} anulada` });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/tomas/:id/anular:');
  }
});

// ─── Ajustes de valor ────────────────────────────────────────────────
router.post('/ajustes/:ajusteId/anular', async (req, res) => {
  try {
    const r = await af.anularAjuste({ db: db(req), empresaId: empresaId(req), ajusteId: toInt(req.params.ajusteId), usuarioId: usuarioId(req) });
    res.json({ success: true, mensaje: `Ajuste anulado${r.reverso ? ` — asiento de reverso ${r.reverso.numero}` : ''}`, data: r });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/ajustes/:id/anular:');
  }
});

router.get('/:id', async (req, res) => {
  try {
    const empId = empresaId(req);
    const activo = await db(req).activos_fijos.findFirst({
      where: { id: toInt(req.params.id), empresaId: empId },
      include: {
        categoria: true,
        depreciaciones: { orderBy: [{ periodo: 'asc' }, { id: 'asc' }] },
        ajustes: { orderBy: [{ periodo: 'asc' }, { id: 'asc' }] },
        movimientos: { orderBy: [{ fecha: 'desc' }, { id: 'desc' }] },
        mantenimientos: { orderBy: [{ id: 'desc' }] },
        adjuntos: {
          select: { id: true, tipo: true, nombre: true, mime: true, tamano: true, descripcion: true, principal: true, createdAt: true },
          orderBy: [{ principal: 'desc' }, { id: 'asc' }],
        },
        tomasItems: { include: { toma: { select: { numero: true, fecha: true, estado: true } } }, orderBy: { id: 'desc' } },
      },
    });
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    const vigentes = activo.depreciaciones.filter((d) => !d.anulada);
    const ajustesVig = activo.ajustes.filter((a) => !a.anulado);
    const asientoIds = [
      activo.asientoAltaId, activo.asientoBajaId,
      ...activo.depreciaciones.map((d) => d.asientoId), ...activo.ajustes.map((a) => a.asientoId),
    ].filter(Boolean);
    const asientos = await db(req).asientos_contables.findMany({
      where: { empresaId: empId, id: { in: asientoIds } },
      select: { id: true, numero: true },
    });
    const numeros = new Map(asientos.map((a) => [a.id, a.numero]));
    const base = serializarActivo({ ...activo, depreciaciones: vigentes, ajustes: ajustesVig });
    const ultimoAjuste = af.ajustesVigentes(ajustesVig).pop();
    const depreciable = activo.categoria?.depreciable !== false && activo.vidaUtilMeses > 0;
    res.json({
      success: true,
      data: {
        ...base,
        movimientos: activo.movimientos,
        mantenimientos: activo.mantenimientos.map((m) => ({ ...m, costo: num(m.costo) })),
        adjuntos: activo.adjuntos,
        tomasItems: undefined,
        tomas: activo.tomasItems.filter((t) => t.toma.estado !== 'ANULADA').map((t) => ({
          numero: t.toma.numero, fecha: t.toma.fecha, estadoToma: t.toma.estado, resultado: t.resultado,
          ubicacionEncontrada: t.ubicacionEncontrada, condicion: t.condicion, observacion: t.observacion,
        })),
        asientoAltaNumero: numeros.get(activo.asientoAltaId) || null,
        asientoBajaNumero: numeros.get(activo.asientoBajaId) || null,
        depreciaciones: activo.depreciaciones.map((d) => ({
          ...d, valor: num(d.valor), acumulada: num(d.acumulada), valorLibros: num(d.valorLibros),
          asientoNumero: numeros.get(d.asientoId) || null,
        })),
        ajustes: activo.ajustes.map((a) => ({
          ...a,
          valor: num(a.valor), valorLibrosAntes: num(a.valorLibrosAntes), valorLibrosDespues: num(a.valorLibrosDespues),
          asientoNumero: numeros.get(a.asientoId) || null,
          anulable: !a.anulado && a.id === ultimoAjuste?.id && !vigentes.some((d) => d.periodo > a.periodo),
        })),
        vidaRestanteMeses: depreciable ? af.vidaRestanteActual(activo, vigentes, ajustesVig) : 0,
        proyeccion: af.proyectarDepreciacion(activo, vigentes, { depreciable, ajustes: ajustesVig }),
      },
    });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/:id:');
  }
});

// Campos que determinan la depreciación: se bloquean cuando el activo ya
// tiene depreciaciones o asiento de alta, para no descuadrar lo contabilizado.
const CAMPOS_FINANCIEROS = [
  'categoriaId', 'fechaAdquisicion', 'fechaInicioDepreciacion', 'costoAdquisicion',
  'valorResidual', 'vidaUtilMeses', 'depreciacionAcumuladaInicial', 'origenAlta',
];

// El formulario reenvía todos los campos al editar; solo cuenta como cambio
// un valor realmente distinto (fechas por día, importes por centavos).
function mismoValorFinanciero(campo, nuevo, actual) {
  if (campo.startsWith('fecha')) {
    const a = af.fechaSoloDia(nuevo);
    const b = af.fechaSoloDia(actual);
    return Boolean(a && b) && a.getTime() === b.getTime();
  }
  if (campo === 'origenAlta') return String(nuevo || '') === String(actual || '');
  return af.round2(nuevo) === af.round2(actual);
}

async function leerDatosActivo(dbc, empId, body, actual = null) {
  const datos = {};
  const des = (campo, max) => { if (campo in body) datos[campo] = texto(body[campo], max); };
  des('nombre', 200); des('descripcion', 5000); des('marca', 100); des('modelo', 100); des('serie', 100);
  des('ubicacion', 150); des('responsable', 150); des('proveedorNombre', 300); des('numeroFactura', 20);
  des('observaciones', 5000);
  if ('centroCostoId' in body) datos.centroCostoId = toInt(body.centroCostoId);
  if ('proveedorId' in body) datos.proveedorId = toInt(body.proveedorId);
  if ('compraId' in body) datos.compraId = toInt(body.compraId);

  const nuevo = !actual;
  if (nuevo || 'nombre' in body) {
    if (!datos.nombre) throw new Error('El nombre del activo es obligatorio');
  }

  const cambiaFinanciero = CAMPOS_FINANCIEROS.some((c) => c in body);
  if (nuevo || cambiaFinanciero) {
    const merged = { ...(actual || {}), ...body };
    const categoria = await dbc.activos_fijos_categorias.findFirst({ where: { id: toInt(merged.categoriaId), empresaId: empId } });
    if (!categoria) throw new Error('Seleccione una categoría válida');
    if (nuevo && !categoria.activo) throw new Error('La categoría está inactiva');

    const fechaAdq = af.fechaSoloDia(merged.fechaAdquisicion);
    if (!fechaAdq) throw new Error('La fecha de adquisición es obligatoria');
    const fechaIni = af.fechaSoloDia(merged.fechaInicioDepreciacion) || fechaAdq;
    const costo = af.round2(merged.costoAdquisicion);
    if (costo <= 0) throw new Error('El costo de adquisición debe ser mayor a cero');

    const depreciable = categoria.depreciable !== false;
    const residualDef = af.round2((costo * num(categoria.porcentajeValorResidual)) / 100);
    const residual = merged.valorResidual === '' || merged.valorResidual == null ? residualDef : af.round2(merged.valorResidual);
    if (residual < 0 || residual >= costo) throw new Error('El valor residual debe ser mayor o igual a 0 y menor al costo');

    let vida = merged.vidaUtilMeses === '' || merged.vidaUtilMeses == null
      ? af.vidaUtilMesesDesdeAnios(categoria.vidaUtilAnios)
      : toInt(merged.vidaUtilMeses);
    if (!depreciable) vida = 0;
    else if (!vida || vida <= 0 || vida > 1200) throw new Error('La vida útil debe estar entre 1 y 1200 meses');

    const inicial = depreciable ? af.round2(merged.depreciacionAcumuladaInicial) : 0;
    if (inicial < 0 || inicial > af.round2(costo - residual)) throw new Error('La depreciación acumulada inicial no puede superar el costo menos el valor residual');

    const origen = merged.origenAlta || 'ADQUISICION';
    if (!af.ORIGENES_ALTA.includes(origen)) throw new Error('Origen de alta inválido');
    if (fechaIni < new Date(Date.UTC(fechaAdq.getUTCFullYear(), fechaAdq.getUTCMonth(), 1))) {
      throw new Error('La depreciación no puede iniciar antes del mes de adquisición');
    }

    Object.assign(datos, {
      categoriaId: categoria.id,
      fechaAdquisicion: fechaAdq,
      fechaInicioDepreciacion: fechaIni,
      costoAdquisicion: costo,
      valorResidual: residual,
      vidaUtilMeses: vida,
      depreciacionAcumuladaInicial: inicial,
      origenAlta: origen,
    });
    datos._categoria = categoria;
  }

  if (datos.compraId) {
    const compra = await dbc.facturas_compra.findFirst({ where: { id: datos.compraId, empresaId: empId }, select: { id: true } });
    if (!compra) throw new Error('La compra vinculada no existe');
  }
  if (datos.centroCostoId) {
    const cc = await dbc.centros_costo.findFirst({ where: { id: datos.centroCostoId, empresaId: empId }, select: { id: true } });
    if (!cc) throw new Error('El centro de costo no existe');
  }

  // Ficha técnica (fase 3)
  if ('condicion' in body && body.condicion) {
    if (!op.CONDICIONES.includes(body.condicion)) throw new Error('Condición física inválida');
    datos.condicion = body.condicion;
  }
  const fechaOpcional = (campo, etiqueta) => {
    if (!(campo in body)) return;
    if (!body[campo]) { datos[campo] = null; return; }
    const d = af.fechaSoloDia(body[campo]);
    if (!d) throw new Error(`${etiqueta} inválida`);
    datos[campo] = d;
  };
  fechaOpcional('garantiaHasta', 'Fecha de garantía');
  fechaOpcional('proximoMantenimiento', 'Fecha del próximo mantenimiento');
  if ('frecuenciaMantenimientoMeses' in body) {
    const meses = toInt(body.frecuenciaMantenimientoMeses);
    if (meses != null && (meses < 1 || meses > 120)) throw new Error('La frecuencia de mantenimiento debe estar entre 1 y 120 meses');
    datos.frecuenciaMantenimientoMeses = meses || null;
    if (meses && !datos.proximoMantenimiento && !actual?.proximoMantenimiento) {
      datos.proximoMantenimiento = op.sumarMeses(new Date(), meses);
    }
    if (!meses && !('proximoMantenimiento' in body)) datos.proximoMantenimiento = null;
  }
  if ('especificaciones' in body) {
    const categoria = datos._categoria || await dbc.activos_fijos_categorias.findFirst({
      where: { id: toInt(datos.categoriaId ?? actual?.categoriaId ?? body.categoriaId), empresaId: empId },
    });
    const especificaciones = op.normalizarEspecificaciones(categoria?.camposFicha, body.especificaciones);
    datos.especificaciones = especificaciones ?? Prisma.DbNull;
  }
  return datos;
}

router.post('/', async (req, res) => {
  try {
    const empId = empresaId(req);
    const body = req.body || {};
    const { _categoria: categoria, ...datos } = await leerDatosActivo(db(req), empId, body);
    const contabilizar = Boolean(body.contabilizarAlta) && datos.origenAlta !== 'SALDO_INICIAL';
    if (contabilizar && !toInt(body.cuentaContrapartidaId)) throw new Error('Seleccione la cuenta de contrapartida del asiento de alta');

    let codigo = texto(body.codigo, 20);
    if (codigo) {
      codigo = codigo.toUpperCase();
      const dup = await db(req).activos_fijos.findFirst({ where: { empresaId: empId, codigo } });
      if (dup) throw new Error(`Ya existe un activo con el código ${codigo}`);
    }

    const resultado = await db(req).$transaction(async (tx) => {
      const activo = await tx.activos_fijos.create({
        data: {
          ...datos,
          empresaId: empId,
          codigo: codigo || await af.siguienteCodigoActivo(tx, empId),
          usuarioId: usuarioId(req),
        },
      });
      if (!contabilizar) return { activo, asiento: null };
      const asiento = await af.crearAsientoAlta({
        db: tx, activo, categoria, cuentaContrapartidaId: toInt(body.cuentaContrapartidaId), usuarioId: usuarioId(req),
      });
      const conAsiento = await tx.activos_fijos.update({ where: { id: activo.id }, data: { asientoAltaId: asiento.id } });
      return { activo: conAsiento, asiento };
    });

    res.status(201).json({
      success: true,
      mensaje: resultado.asiento
        ? `Activo ${resultado.activo.codigo} registrado con asiento ${resultado.asiento.numero}`
        : `Activo ${resultado.activo.codigo} registrado`,
      data: serializarActivo({ ...resultado.activo, categoria, depreciaciones: [] }),
    });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos:');
  }
});

router.put('/:id', async (req, res) => {
  try {
    const empId = empresaId(req);
    const actual = await db(req).activos_fijos.findFirst({
      where: { id: toInt(req.params.id), empresaId: empId },
      include: { _count: { select: { depreciaciones: true, ajustes: true } } },
    });
    if (!actual) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    const body = { ...(req.body || {}) };
    delete body.codigo; delete body.estado; delete body.asientoAltaId; delete body.asientoBajaId;
    // Ubicación y responsable cambian solo por traslado (queda historial y acta).
    delete body.ubicacion; delete body.responsable;

    if (!af.ESTADOS_VIGENTES.includes(actual.estado)) {
      // Activo dado de baja: solo se pueden corregir observaciones.
      const permitidos = Object.keys(body).filter((k) => k !== 'observaciones');
      if (permitidos.length) throw new Error('El activo está dado de baja; solo se pueden editar las observaciones');
    }
    const tocaFinanciero = CAMPOS_FINANCIEROS.filter((c) => c in body && !mismoValorFinanciero(c, body[c], actual[c]));
    if (tocaFinanciero.length && (actual._count.depreciaciones > 0 || actual._count.ajustes > 0 || actual.asientoAltaId)) {
      throw new Error('El activo ya tiene depreciaciones, ajustes o asiento de alta: no se pueden cambiar categoría, fechas, costo, residual ni vida útil (use un ajuste de valor)');
    }
    if (!tocaFinanciero.length) CAMPOS_FINANCIEROS.forEach((c) => delete body[c]);

    const { _categoria, ...datos } = await leerDatosActivo(db(req), empId, body, actual);
    const activo = await db(req).activos_fijos.update({ where: { id: actual.id }, data: datos, include: INCLUDE_LISTADO });
    res.json({ success: true, data: serializarActivo(activo) });
  } catch (err) {
    errorCliente(res, err, 'PUT /activos-fijos/:id:');
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const empId = empresaId(req);
    const actual = await db(req).activos_fijos.findFirst({
      where: { id: toInt(req.params.id), empresaId: empId },
      include: { _count: { select: { depreciaciones: true, ajustes: true } } },
    });
    if (!actual) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    if (actual._count.depreciaciones > 0 || actual._count.ajustes > 0 || actual.asientoAltaId || actual.asientoBajaId) {
      throw new Error('El activo tiene movimientos contables; regístrelo como baja en lugar de eliminarlo');
    }
    await db(req).activos_fijos.delete({ where: { id: actual.id } });
    res.json({ success: true });
  } catch (err) {
    errorCliente(res, err, 'DELETE /activos-fijos/:id:');
  }
});

// Vista previa del asiento de baja/venta.
router.get('/:id/baja/calculo', async (req, res) => {
  try {
    const empId = empresaId(req);
    const activo = await db(req).activos_fijos.findFirst({
      where: { id: toInt(req.params.id), empresaId: empId },
      include: { categoria: true, depreciaciones: { where: { anulada: false } }, ajustes: { where: { anulado: false } } },
    });
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    const venta = req.query.tipo === 'VENTA' ? num(req.query.valorVenta) : 0;
    const valor = af.resumenValor(activo, activo.depreciaciones, activo.ajustes);
    const calculo = af.calcularBaja({
      costo: valor.costoTotal,
      acumulada: valor.acumulada,
      deterioro: valor.deterioro,
      valorVenta: venta,
    });
    // Aviso si faltan meses de depreciación hasta el mes anterior a la baja.
    const fecha = af.fechaSoloDia(req.query.fecha);
    let mesesSinDepreciar = 0;
    const siguiente = af.siguientePeriodoActivo(activo, activo.depreciaciones);
    if (fecha && activo.categoria?.depreciable !== false && calculo.valorLibros > num(activo.valorResidual)) {
      const hasta = af.anteriorPeriodo(af.periodoDeFecha(fecha));
      for (let p = siguiente; p <= hasta && mesesSinDepreciar < 1200; p = af.siguientePeriodo(p)) mesesSinDepreciar += 1;
    }
    const superavit = af.superavitRevaluacion(activo.ajustes, activo.categoria?.cuentaSuperavitRevalId);
    res.json({ success: true, data: { ...calculo, superavit, mesesSinDepreciar, siguientePeriodo: siguiente } });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/:id/baja/calculo:');
  }
});

router.post('/:id/ajustes', async (req, res) => {
  try {
    const b = req.body || {};
    const r = await af.registrarAjuste({
      db: db(req),
      empresaId: empresaId(req),
      activoId: toInt(req.params.id),
      tipo: b.tipo,
      fecha: b.fecha,
      valor: b.valor,
      nuevoValor: b.nuevoValor,
      vidaRestanteMeses: b.vidaRestanteMeses,
      descripcion: texto(b.descripcion, 500),
      cuentaContrapartidaId: toInt(b.cuentaContrapartidaId),
      usuarioId: usuarioId(req),
    });
    res.status(201).json({
      success: true,
      mensaje: `Ajuste registrado (${af.ETIQUETA_AJUSTE[b.tipo].toLowerCase()}): valor en libros $${r.valorLibrosAntes.toFixed(2)} → $${r.valorLibrosDespues.toFixed(2)} — asiento ${r.asiento.numero}`,
      data: r,
    });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/:id/ajustes:');
  }
});

// ─── Mantenimiento de un activo ──────────────────────────────────────
router.post('/:id/mantenimientos', async (req, res) => {
  try {
    const b = req.body || {};
    const orden = await op.crearMantenimiento({
      db: db(req), empresaId: empresaId(req), activoId: toInt(req.params.id), tipo: b.tipo, fechaProgramada: b.fechaProgramada,
      descripcion: b.descripcion, proveedor: b.proveedor, responsable: b.responsable, costo: b.costo, usuarioId: usuarioId(req),
    });
    res.status(201).json({ success: true, mensaje: `Orden ${orden.numero} registrada`, data: orden });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/:id/mantenimientos:');
  }
});

// ─── Adjuntos de un activo (multipart: archivo, tipo, descripcion) ────
router.post('/:id/adjuntos', (req, res, next) => {
  conContextoSubida(uploadAdjunto.single('archivo'))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, mensaje: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera 3 MB' : err.message });
    return next();
  });
}, async (req, res) => {
  try {
    const empId = empresaId(req);
    const activo = await db(req).activos_fijos.findFirst({ where: { id: toInt(req.params.id), empresaId: empId }, select: { id: true } });
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    if (!req.file) throw new Error('Adjunte un archivo');
    const tipo = req.body?.tipo === 'DOCUMENTO' ? 'DOCUMENTO' : 'FOTO';
    const permitidos = tipo === 'FOTO' ? MIME_FOTO : MIME_DOCUMENTO;
    if (!permitidos.includes(req.file.mimetype)) {
      throw new Error(tipo === 'FOTO' ? 'La foto debe ser JPG, PNG o WEBP' : 'El documento debe ser PDF o imagen');
    }
    const total = await db(req).activos_fijos_adjuntos.count({ where: { activoFijoId: activo.id } });
    if (total >= 15) throw new Error('Máximo 15 archivos por activo');
    const tieneFotoPrincipal = tipo === 'FOTO' && await db(req).activos_fijos_adjuntos.count({ where: { activoFijoId: activo.id, principal: true } });
    const adjunto = await db(req).activos_fijos_adjuntos.create({
      data: {
        empresaId: empId, activoFijoId: activo.id, tipo,
        nombre: String(req.file.originalname || 'archivo').slice(0, 200), mime: req.file.mimetype, tamano: req.file.size,
        contenido: req.file.buffer, descripcion: texto(req.body?.descripcion, 300),
        principal: tipo === 'FOTO' && !tieneFotoPrincipal, usuarioId: usuarioId(req),
      },
      select: { id: true, tipo: true, nombre: true, mime: true, tamano: true, descripcion: true, principal: true, createdAt: true },
    });
    res.status(201).json({ success: true, data: adjunto });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/:id/adjuntos:');
  }
});

async function activoCompleto(req) {
  const activo = await db(req).activos_fijos.findFirst({
    where: { id: toInt(req.params.id), empresaId: empresaId(req) },
    include: {
      categoria: true,
      depreciaciones: { where: { anulada: false }, orderBy: { periodo: 'asc' } },
      ajustes: { where: { anulado: false }, orderBy: [{ periodo: 'asc' }, { id: 'asc' }] },
      movimientos: { orderBy: [{ fecha: 'asc' }, { id: 'asc' }] },
      mantenimientos: { where: { estado: { not: 'CANCELADO' } }, orderBy: [{ id: 'asc' }] },
      tomasItems: { where: { toma: { estado: { not: 'ANULADA' } } }, include: { toma: { select: { numero: true, fecha: true } } }, orderBy: { id: 'asc' } },
    },
  });
  if (!activo) return null;
  const asiento = activo.asientoBajaId
    ? await db(req).asientos_contables.findFirst({ where: { id: activo.asientoBajaId }, select: { numero: true } })
    : null;
  return {
    ...serializarActivo(activo),
    depreciaciones: activo.depreciaciones,
    ajustes: activo.ajustes,
    movimientos: activo.movimientos,
    mantenimientos: activo.mantenimientos,
    tomas: activo.tomasItems.map((t) => ({ ...t, numero: t.toma.numero, fecha: t.toma.fecha })),
    asientoBajaNumero: asiento?.numero || null,
  };
}

async function datosEmpresa(req) {
  const config = await db(req).configuracion_sri.findFirst({
    where: { empresaId: empresaId(req) }, select: { razonSocial: true, ruc: true, dirMatriz: true, logoUrl: true },
  });
  return {
    razonSocial: config?.razonSocial || req.empresa?.razonSocial,
    ruc: config?.ruc || req.empresa?.ruc,
    direccion: config?.dirMatriz || req.empresa?.direccion,
    logoUrl: config?.logoUrl || null,
  };
}

router.get('/:id/hoja-vida', async (req, res) => {
  try {
    const activo = await activoCompleto(req);
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    const foto = await db(req).activos_fijos_adjuntos.findFirst({
      where: { activoFijoId: activo.id, tipo: 'FOTO', mime: { in: ['image/jpeg', 'image/png'] } },
      orderBy: [{ principal: 'desc' }, { id: 'asc' }],
      select: { contenido: true },
    });
    enviarHojaVidaPdf({ empresa: await datosEmpresa(req), activo, foto: foto ? Buffer.from(foto.contenido) : null }, res);
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/:id/hoja-vida:');
  }
});

router.get('/:id/acta-baja', async (req, res) => {
  try {
    const activo = await activoCompleto(req);
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    if (af.ESTADOS_VIGENTES.includes(activo.estado)) throw new Error('El activo no está dado de baja');
    // Los valores del acta son los del momento de la baja: costo, depreciación
    // y deterioro que retiró el asiento (no cambian después).
    enviarActaBajaPdf({ empresa: await datosEmpresa(req), activo }, res);
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/:id/acta-baja:');
  }
});

// ─── Traslados y acta de entrega-recepción ───────────────────────────
router.post('/:id/traslados', async (req, res) => {
  try {
    const b = req.body || {};
    const movimiento = await af.registrarTraslado({
      db: db(req), empresaId: empresaId(req), activoId: toInt(req.params.id),
      fecha: b.fecha, ubicacionNueva: b.ubicacionNueva, responsableNuevo: b.responsableNuevo, motivo: b.motivo,
      usuarioId: usuarioId(req),
    });
    res.status(201).json({ success: true, mensaje: 'Traslado registrado', data: movimiento });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/:id/traslados:');
  }
});

// GET /:id/acta?movimientoId= — sin movimiento, acta de la asignación vigente.
router.get('/:id/acta', async (req, res) => {
  try {
    const empId = empresaId(req);
    const activo = await db(req).activos_fijos.findFirst({ where: { id: toInt(req.params.id), empresaId: empId }, include: INCLUDE_LISTADO });
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    let movimiento = null;
    if (req.query.movimientoId) {
      movimiento = await db(req).activos_fijos_movimientos.findFirst({
        where: { id: toInt(req.query.movimientoId), activoFijoId: activo.id, empresaId: empId },
      });
      if (!movimiento) return res.status(404).json({ success: false, mensaje: 'Traslado no encontrado' });
    }
    const config = await db(req).configuracion_sri.findFirst({ where: { empresaId: empId }, select: { razonSocial: true, ruc: true, dirMatriz: true } });
    const empresa = {
      razonSocial: config?.razonSocial || req.empresa?.razonSocial,
      ruc: config?.ruc || req.empresa?.ruc,
      direccion: config?.dirMatriz || req.empresa?.direccion,
    };
    enviarActaEntregaPdf({ empresa, activo: serializarActivo(activo), movimiento }, res);
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/:id/acta:');
  }
});

router.post('/:id/baja', async (req, res) => {
  try {
    const b = req.body || {};
    const r = await af.registrarBaja({
      db: db(req),
      empresaId: empresaId(req),
      activoId: toInt(req.params.id),
      tipo: b.tipo,
      fecha: b.fecha,
      motivo: b.motivo,
      valorVenta: b.valorVenta,
      cuentaContrapartidaId: toInt(b.cuentaContrapartidaId),
      cuentaGananciaId: toInt(b.cuentaGananciaId),
      cuentaPerdidaId: toInt(b.cuentaPerdidaId),
      trasladarSuperavit: b.trasladarSuperavit !== false,
      cuentaResultadosAcumuladosId: toInt(b.cuentaResultadosAcumuladosId),
      facturaVentaId: toInt(b.facturaVentaId),
      tarifaIvaVenta: b.tarifaIvaVenta === '' || b.tarifaIvaVenta == null ? null : toInt(b.tarifaIvaVenta),
      usuarioId: usuarioId(req),
    });
    res.json({
      success: true,
      mensaje: `Activo ${r.activo.codigo} ${r.activo.estado === 'VENDIDO' ? 'vendido' : 'dado de baja'} — asiento ${r.asiento.numero}`,
      data: r,
    });
  } catch (err) {
    errorCliente(res, err, 'POST /activos-fijos/:id/baja:');
  }
});

module.exports = router;

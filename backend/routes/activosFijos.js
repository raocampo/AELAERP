/**
 * AELA — Activos Fijos (Propiedad, Planta y Equipo)
 * /api/activos-fijos
 *
 * Registro de activos, categorías con vida útil y cuentas contables,
 * depreciación mensual en línea recta con su asiento, y baja/venta.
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
const af = require('../utils/activosFijos');

const router = express.Router();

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
  };
}

function serializarActivo(a) {
  const deps = a.depreciaciones || [];
  const depreciable = a.categoria?.depreciable !== false;
  const vigente = af.ESTADOS_VIGENTES.includes(a.estado);
  return {
    ...a,
    categoria: serializarCategoria(a.categoria),
    costoAdquisicion: num(a.costoAdquisicion),
    valorResidual: num(a.valorResidual),
    depreciacionAcumuladaInicial: num(a.depreciacionAcumuladaInicial),
    valorVenta: a.valorVenta == null ? null : num(a.valorVenta),
    depreciaciones: undefined,
    depreciacionAcumulada: af.acumuladaActual(a, deps),
    valorLibros: af.valorEnLibros(a, deps),
    siguientePeriodo: vigente && depreciable ? af.siguientePeriodoActivo(a, deps) : null,
  };
}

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
  return {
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
    const mapa = await cuentasDeEmpresa(db(req), empId, categorias.flatMap((c) => [c.cuentaActivoId, c.cuentaDepAcumuladaId, c.cuentaGastoDepId]));
    res.json({
      success: true,
      data: categorias.map((c) => ({
        ...serializarCategoria(c),
        totalActivos: c._count.activos,
        _count: undefined,
        cuentaActivo: mapa.get(c.cuentaActivoId) || null,
        cuentaDepAcumulada: mapa.get(c.cuentaDepAcumuladaId) || null,
        cuentaGastoDep: mapa.get(c.cuentaGastoDepId) || null,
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
      mensaje: r.creadas.length
        ? `Se crearon ${r.creadas.length} categorías (plan de cuentas ${r.plan === 'supercias' ? 'Supercias' : 'base'})`
        : 'Las categorías predeterminadas ya existen',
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
      include: { categoria: true, depreciaciones: { where: { anulada: false }, select: { periodo: true, valor: true, anulada: true } } },
    });
    const porCategoria = new Map();
    const totales = { activos: 0, costo: 0, acumulada: 0, valorLibros: 0 };
    let periodoSugerido = null;
    for (const a of activos) {
      const s = serializarActivo(a);
      const g = porCategoria.get(a.categoriaId) || { categoriaId: a.categoriaId, categoria: a.categoria?.nombre, activos: 0, costo: 0, acumulada: 0, valorLibros: 0 };
      g.activos += 1;
      g.costo = af.round2(g.costo + s.costoAdquisicion);
      g.acumulada = af.round2(g.acumulada + s.depreciacionAcumulada);
      g.valorLibros = af.round2(g.valorLibros + s.valorLibros);
      porCategoria.set(a.categoriaId, g);
      totales.activos += 1;
      totales.costo = af.round2(totales.costo + s.costoAdquisicion);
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

router.get('/cuentas-sugeridas', async (req, res) => {
  try {
    const r = await af.cuentasResultadoBajaSugeridas({ db: db(req), empresaId: empresaId(req) });
    const corta = (c) => (c ? { id: c.id, codigo: c.codigo, nombre: c.nombre } : null);
    res.json({ success: true, data: { ganancia: corta(r.ganancia), perdida: corta(r.perdida) } });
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

const INCLUDE_LISTADO = {
  categoria: true,
  depreciaciones: { where: { anulada: false }, select: { periodo: true, valor: true, anulada: true } },
};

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
      'Costo', 'Valor residual', 'Depreciación acumulada', 'Valor en libros', 'Fecha baja', 'Motivo baja',
    ]);
    encabezado.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FF1E293B' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    });
    const moneda = '"$"#,##0.00';
    const tot = { costo: 0, acumulada: 0, libros: 0 };
    for (const a of activos.map(serializarActivo)) {
      const fila = ws.addRow([
        a.codigo, a.nombre, a.categoria?.nombre || '', a.estado, a.marca || '', a.modelo || '', a.serie || '',
        a.ubicacion || '', a.responsable || '', a.proveedorNombre || '', a.numeroFactura || '',
        new Date(a.fechaAdquisicion), new Date(a.fechaInicioDepreciacion), a.vidaUtilMeses,
        a.costoAdquisicion, a.valorResidual, a.depreciacionAcumulada, a.valorLibros,
        a.fechaBaja ? new Date(a.fechaBaja) : '', a.motivoBaja || '',
      ]);
      [12, 13, 19].forEach((i) => { fila.getCell(i).numFmt = 'dd/mm/yyyy'; });
      [15, 16, 17, 18].forEach((i) => { fila.getCell(i).numFmt = moneda; });
      tot.costo += a.costoAdquisicion;
      tot.acumulada += a.depreciacionAcumulada;
      tot.libros += a.valorLibros;
    }
    const filaTotal = ws.addRow(['', '', '', '', '', '', '', '', '', '', '', '', '', 'TOTALES',
      af.round2(tot.costo), '', af.round2(tot.acumulada), af.round2(tot.libros)]);
    filaTotal.font = { bold: true };
    [15, 17, 18].forEach((i) => { filaTotal.getCell(i).numFmt = moneda; });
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

router.get('/:id', async (req, res) => {
  try {
    const empId = empresaId(req);
    const activo = await db(req).activos_fijos.findFirst({
      where: { id: toInt(req.params.id), empresaId: empId },
      include: { categoria: true, depreciaciones: { orderBy: [{ periodo: 'asc' }, { id: 'asc' }] } },
    });
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    const vigentes = activo.depreciaciones.filter((d) => !d.anulada);
    const asientoIds = [activo.asientoAltaId, activo.asientoBajaId, ...activo.depreciaciones.map((d) => d.asientoId)].filter(Boolean);
    const asientos = await db(req).asientos_contables.findMany({
      where: { empresaId: empId, id: { in: asientoIds } },
      select: { id: true, numero: true },
    });
    const numeros = new Map(asientos.map((a) => [a.id, a.numero]));
    const base = serializarActivo({ ...activo, depreciaciones: vigentes });
    res.json({
      success: true,
      data: {
        ...base,
        asientoAltaNumero: numeros.get(activo.asientoAltaId) || null,
        asientoBajaNumero: numeros.get(activo.asientoBajaId) || null,
        depreciaciones: activo.depreciaciones.map((d) => ({
          ...d, valor: num(d.valor), acumulada: num(d.acumulada), valorLibros: num(d.valorLibros),
          asientoNumero: numeros.get(d.asientoId) || null,
        })),
        proyeccion: af.proyectarDepreciacion(activo, vigentes, { depreciable: activo.categoria?.depreciable !== false }),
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
      include: { _count: { select: { depreciaciones: true } } },
    });
    if (!actual) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    const body = { ...(req.body || {}) };
    delete body.codigo; delete body.estado; delete body.asientoAltaId; delete body.asientoBajaId;

    if (!af.ESTADOS_VIGENTES.includes(actual.estado)) {
      // Activo dado de baja: solo se pueden corregir observaciones.
      const permitidos = Object.keys(body).filter((k) => k !== 'observaciones');
      if (permitidos.length) throw new Error('El activo está dado de baja; solo se pueden editar las observaciones');
    }
    const tocaFinanciero = CAMPOS_FINANCIEROS.filter((c) => c in body && !mismoValorFinanciero(c, body[c], actual[c]));
    if (tocaFinanciero.length && (actual._count.depreciaciones > 0 || actual.asientoAltaId)) {
      throw new Error('El activo ya tiene depreciaciones o asiento de alta: no se pueden cambiar categoría, fechas, costo, residual ni vida útil');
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
      include: { _count: { select: { depreciaciones: true } } },
    });
    if (!actual) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    if (actual._count.depreciaciones > 0 || actual.asientoAltaId || actual.asientoBajaId) {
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
      include: { categoria: true, depreciaciones: { where: { anulada: false } } },
    });
    if (!activo) return res.status(404).json({ success: false, mensaje: 'Activo fijo no encontrado' });
    const venta = req.query.tipo === 'VENTA' ? num(req.query.valorVenta) : 0;
    const calculo = af.calcularBaja({
      costo: activo.costoAdquisicion,
      acumulada: af.acumuladaActual(activo, activo.depreciaciones),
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
    res.json({ success: true, data: { ...calculo, mesesSinDepreciar, siguientePeriodo: siguiente } });
  } catch (err) {
    errorCliente(res, err, 'GET /activos-fijos/:id/baja/calculo:');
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

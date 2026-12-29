const { LIMITES_IMPORTACION } = require('../utils/limitesSubida');
const conContextoSubida = require('../utils/subidaConContexto');
// ====================================
// RUTAS: CATÁLOGO DE PRODUCTOS Y SERVICIOS
// backend/routes/productos.js
// ====================================

const express = require('express');
const multer = require('multer');
const router = express.Router();
const prisma = require('../config/prisma');
const { normalizarActividadTuristica } = require('../utils/ivaTuristico');
const { validarFotoMenu, ErrorMenu } = require('../utils/menuDigital');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { checkLimiteProductos } = require('../middleware/edition');
const { aplicarMovimientoInventario } = require('../utils/inventario');
const { similitudNombres, pareceMismoProductoEmpacado } = require('../utils/comprasInventario');
const {
  crearPlantillaProductosXlsx,
  crearExportacionProductosXlsx,
  leerFilasDesdeExcel,
  mapearFilaProducto,
  parsearProductosDesdeXmlFactura,
  obtenerXmlDesdeAutorizacion,
  importarProductos,
  pareceNotacionCientifica,
} = require('../utils/importacionProductos');

// Alguien pegando un barcode copiado de una celda de Excel sin formato de
// Texto puede pegar literalmente "7.80223E+12" en el formulario — se
// rechaza antes de guardar en vez de crear un producto con un código
// inservible (mismo problema que se corrigió en la importación por Excel y
// en la creación automática desde compras).
function validarCodigosNoCientificos(res, { codigoPrincipal, codigoAuxiliar }) {
  const campo = pareceNotacionCientifica(codigoPrincipal) ? 'Código principal' : pareceNotacionCientifica(codigoAuxiliar) ? 'Código auxiliar' : null;
  if (!campo) return true;
  res.status(400).json({
    error: `${campo} inválido: parece un número en notación científica (ej. "7.80223E+12"), probablemente pegado desde una celda de Excel sin formato de Texto. Pegue el código completo como texto.`,
  });
  return false;
}

router.use(proteger);

const permitirVerProductos = autorizarPermiso('productos.ver');
const permitirGestionarProductos = autorizarPermiso('productos.gestionar');
const permitirEliminarProductos = autorizarPermiso('productos.eliminar');
const upload = multer({ storage: multer.memoryStorage(), limits: LIMITES_IMPORTACION });

// Importar productos recorre fila por fila (varias queries c/u: buscar
// existente, actualizar/crear, movimiento de inventario) dentro de UNA sola
// transacción interactiva — con una plantilla de tamaño real (cientos o
// miles de productos) el timeout por defecto de Prisma (5000 ms) se cumple
// antes de terminar y la transacción se cierra a mitad de camino
// ("Transaction API error: Transaction already closed"). Medido: ~6-7ms por
// fila en el peor caso (fila con movimiento de inventario), así que 1000
// filas toman ~7s — 300s da margen amplio incluso para catálogos de varios
// miles de productos.
const TX_OPTIONS_IMPORTACION = { maxWait: 10000, timeout: 300000 };

// ─── GET /api/productos  (lista con búsqueda y paginación) ───────────────────
router.get('/', permitirVerProductos, async (req, res) => {
  try {
    const { busqueda = '', page = 1, limit = 50, activo, inventariable, stockBajo } = req.query;
    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);

    const where = {
      empresaId: req.empresa.id,
      ...(activo !== undefined ? { activo: activo === 'true' } : {}),
      ...(inventariable !== undefined ? { inventariable: inventariable === 'true' } : {}),
      ...(busqueda ? {
        OR: [
          { codigoPrincipal: { contains: busqueda, mode: 'insensitive' } },
          { codigoAuxiliar: { contains: busqueda, mode: 'insensitive' } },
          { nombre: { contains: busqueda, mode: 'insensitive' } },
        ],
      } : {}),
    };

    const itemsBase = await prisma.productos_servicios.findMany({
      where,
      orderBy: { nombre: 'asc' },
    });

    const itemsFiltrados = stockBajo === 'true'
      ? itemsBase.filter((item) => item.inventariable && Number(item.stockActual) <= Number(item.stockMinimo || 0))
      : itemsBase;

    const total = itemsFiltrados.length;
    const items = itemsFiltrados.slice(skip, skip + parseInt(limit, 10));

    res.json({ data: items, total, page: parseInt(page, 10) });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Error al obtener productos' });
  }
});

// ─── GET /api/productos/resumen ──────────────────────────────────────────────
router.get('/resumen', permitirVerProductos, async (req, res) => {
  try {
    const items = await prisma.productos_servicios.findMany({
      where: { empresaId: req.empresa.id, activo: true },
      select: { inventariable: true, stockActual: true, stockMinimo: true },
    });

    const inventariables = items.filter((item) => item.inventariable);
    const stockBajo = inventariables.filter((item) => Number(item.stockActual) <= Number(item.stockMinimo || 0)).length;
    const sinStock = inventariables.filter((item) => Number(item.stockActual) <= 0).length;

    res.json({
      data: {
        total: items.length,
        inventariables: inventariables.length,
        stockBajo,
        sinStock,
      },
    });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Error al obtener resumen de productos' });
  }
});

// ─── GET /api/productos/buscar?q=  (autocomplete — máx 10) ─────────────────
router.get('/buscar', permitirVerProductos, async (req, res) => {
  try {
    const { q = '' } = req.query;
    if (!q || q.length < 1) return res.json({ data: [] });

    const items = await prisma.productos_servicios.findMany({
      where: {
        empresaId: req.empresa.id,
        activo: true,
        OR: [
          { codigoPrincipal: { contains: q, mode: 'insensitive' } },
          { codigoAuxiliar: { contains: q, mode: 'insensitive' } },
          { nombre: { contains: q, mode: 'insensitive' } },
        ],
      },
      orderBy: { nombre: 'asc' },
      take: 10,
    });

    res.json({ data: items });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: 'Error en búsqueda' });
  }
});

router.get('/importacion/plantilla', permitirGestionarProductos, async (req, res) => {
  try {
    const buffer = crearPlantillaProductosXlsx();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="aela-plantilla-productos.xlsx"');
    res.send(buffer);
  } catch (error) {
    console.error('GET /productos/importacion/plantilla:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo generar la plantilla de productos' });
  }
});

// GET /api/productos/exportar/excel — descarga el catálogo inventariable
// actual en el mismo formato de la plantilla, listo para editar y volver a
// subir por Importación sin tocar columnas.
router.get('/exportar/excel', permitirVerProductos, async (req, res) => {
  try {
    const productos = await prisma.productos_servicios.findMany({
      where: { empresaId: req.empresa.id, inventariable: true },
      orderBy: { nombre: 'asc' },
    });

    const buffer = crearExportacionProductosXlsx(productos);
    const fecha = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="aela-inventario-${fecha}.xlsx"`);
    res.send(buffer);
  } catch (error) {
    console.error('GET /productos/exportar/excel:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo exportar el inventario' });
  }
});

router.post('/importacion/excel', permitirGestionarProductos, checkLimiteProductos, conContextoSubida(upload.single('archivo')), async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, mensaje: 'Debe adjuntar un archivo Excel' });
    }

    const filas = leerFilasDesdeExcel(req.file.buffer);
    const productos = filas
      .map((fila, index) => mapearFilaProducto(fila, index))
      .filter(Boolean);

    if (productos.length === 0) {
      return res.status(400).json({ success: false, mensaje: 'No se encontraron filas válidas en el archivo' });
    }

    const registrarEntradaInventario = String(req.body?.registrarEntradaInventario || 'false') === 'true';

    const resultado = await (req.prisma || prisma).$transaction(async (tx) => importarProductos({
      tx,
      empresaId: req.empresa.id,
      usuarioId: req.usuario.id,
      productos,
      registrarEntradaInventario,
      origen: 'excel',
    }), TX_OPTIONS_IMPORTACION);

    res.status(201).json({
      success: true,
      data: {
        ...resultado,
        totalFilas: filas.length,
        totalProcesadas: productos.length,
      },
      mensaje: 'Importación desde Excel completada',
    });
  } catch (error) {
    console.error('POST /productos/importacion/excel:', error);
    res.status(500).json({ success: false, mensaje: error.message || 'No se pudo importar el archivo Excel' });
  }
});

router.post('/importacion/xml', permitirGestionarProductos, conContextoSubida(upload.single('archivo')), async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, mensaje: 'Debe adjuntar un archivo XML' });
    }

    const xml = req.file.buffer.toString('utf8');
    const margenUtilidad = Number(req.body?.margenUtilidad ?? 0) || 0;
    const productos = parsearProductosDesdeXmlFactura(xml, margenUtilidad);
    if (productos.length === 0) {
      return res.status(400).json({ success: false, mensaje: 'No se encontraron detalles importables en el XML' });
    }

    const registrarEntradaInventario = String(req.body?.registrarEntradaInventario || 'false') === 'true';
    const resultado = await (req.prisma || prisma).$transaction(async (tx) => importarProductos({
      tx,
      empresaId: req.empresa.id,
      usuarioId: req.usuario.id,
      productos,
      registrarEntradaInventario,
      origen: 'xml',
    }), TX_OPTIONS_IMPORTACION);

    res.status(201).json({
      success: true,
      data: {
        ...resultado,
        totalProcesadas: productos.length,
      },
      mensaje: 'Importación desde XML completada',
    });
  } catch (error) {
    console.error('POST /productos/importacion/xml:', error);
    res.status(500).json({ success: false, mensaje: error.message || 'No se pudo importar el XML' });
  }
});

router.post('/importacion/autorizacion', permitirGestionarProductos, async (req, res) => {
  try {
    const claveAcceso = String(req.body?.claveAcceso || req.body?.numeroAutorizacion || '').trim();
    if (!claveAcceso) {
      return res.status(400).json({ success: false, mensaje: 'La autorización o clave de acceso es requerida' });
    }

    const { ambiente, xml } = await obtenerXmlDesdeAutorizacion(claveAcceso);
    const margenUtilidad = Number(req.body?.margenUtilidad ?? 0) || 0;
    const productos = parsearProductosDesdeXmlFactura(xml, margenUtilidad);
    if (productos.length === 0) {
      return res.status(400).json({ success: false, mensaje: 'No se encontraron productos importables en el comprobante autorizado' });
    }

    const registrarEntradaInventario = String(req.body?.registrarEntradaInventario || 'false') === 'true';
    const resultado = await prisma.$transaction(async (tx) => importarProductos({
      tx,
      empresaId: req.empresa.id,
      usuarioId: req.usuario.id,
      productos,
      registrarEntradaInventario,
      origen: `autorizacion-${ambiente}`,
    }), TX_OPTIONS_IMPORTACION);

    res.status(201).json({
      success: true,
      data: {
        ...resultado,
        ambiente,
        claveAcceso,
        totalProcesadas: productos.length,
      },
      mensaje: 'Importación desde autorización SRI completada',
    });
  } catch (error) {
    console.error('POST /productos/importacion/autorizacion:', error);
    res.status(500).json({ success: false, mensaje: error.message || 'No se pudo importar desde la autorización SRI' });
  }
});

// ─── GET /api/productos/:id ──────────────────────────────────────────────────
router.get('/:id', permitirVerProductos, async (req, res) => {
  try {
    const item = await prisma.productos_servicios.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!item) return res.status(404).json({ error: 'Producto no encontrado' });
    res.json({ data: item });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: 'Error al obtener producto' });
  }
});

// ─── POST /api/productos  (crear) ─────────────────────────────────────────────
router.post('/', permitirGestionarProductos, checkLimiteProductos, async (req, res) => {
  try {
    const {
      codigoPrincipal,
      codigoAuxiliar,
      nombre,
      precioUnitario,
      costoUnitario,
      infoAdicional,
      tarifaIva,
      actividadTuristica,
      unidadMedida,
      inventariable,
      stockActual,
      stockMinimo,
      unidadesPorPaquete,
      nombrePaquete,
      precioPaquete,
      activo,
      categoriaMenu,
      descripcionMenu,
      imagenMenuUrl,
      visibleEnMenu,
      ordenMenu,
      controlSerie,
      equipoTipoId,
    } = req.body || {};

    // Validar sobre el valor YA recortado — un código o nombre de solo
    // espacios (" ") pasa la validación de truthiness pero queda vacío
    // después de `.trim()` al guardar, dejando el producto sin nombre real
    // (rompe el POS: la línea del carrito queda sin descripción).
    const codigoPrincipalTrim = String(codigoPrincipal || '').trim();
    const nombreTrim = String(nombre || '').trim();
    if (!codigoPrincipalTrim || !nombreTrim || precioUnitario === undefined) {
      return res.status(400).json({ error: 'Código, nombre y precio son obligatorios' });
    }
    if (!validarCodigosNoCientificos(res, { codigoPrincipal, codigoAuxiliar })) return;

    const item = await prisma.productos_servicios.create({
      data: {
        empresaId: req.empresa.id,
        codigoPrincipal: codigoPrincipalTrim.toUpperCase(),
        codigoAuxiliar: codigoAuxiliar ? codigoAuxiliar.trim() : null,
        nombre: nombreTrim,
        precioUnitario: parseFloat(precioUnitario),
        costoUnitario: parseFloat(costoUnitario ?? 0),
        infoAdicional: infoAdicional ? infoAdicional.trim() : null,
        tarifaIva: parseInt(tarifaIva ?? 0, 10),
        actividadTuristica: normalizarActividadTuristica(actividadTuristica),
        unidadMedida: unidadMedida?.trim() || 'UND',
        inventariable: Boolean(inventariable),
        stockActual: parseFloat(stockActual ?? 0),
        stockMinimo: parseFloat(stockMinimo ?? 0),
        unidadesPorPaquete: Math.max(1, parseInt(unidadesPorPaquete ?? 1, 10) || 1),
        nombrePaquete: nombrePaquete?.trim() || null,
        precioPaquete: precioPaquete !== undefined && precioPaquete !== null && precioPaquete !== ''
          ? parseFloat(precioPaquete) : null,
        activo: activo !== undefined ? Boolean(activo) : true,
        categoriaMenu: categoriaMenu?.trim() || null,
        descripcionMenu: descripcionMenu?.trim() || null,
        imagenMenuUrl: validarFotoMenu(imagenMenuUrl),
        visibleEnMenu: Boolean(visibleEnMenu),
        ordenMenu: parseInt(ordenMenu ?? 0, 10) || 0,
        controlSerie: Boolean(controlSerie),
        equipoTipoId: parseInt(equipoTipoId, 10) || null,
      },
    });
    res.status(201).json({ data: item, mensaje: 'Producto creado' });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === 'P2002') return res.status(409).json({ error: 'El código ya existe' });
    if (err instanceof ErrorMenu) return res.status(400).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Error al crear producto' });
  }
});

// ─── PUT /api/productos/:id  (editar) ─────────────────────────────────────────
router.put('/:id', permitirGestionarProductos, async (req, res) => {
  try {
    const {
      codigoPrincipal,
      codigoAuxiliar,
      nombre,
      precioUnitario,
      costoUnitario,
      infoAdicional,
      tarifaIva,
      actividadTuristica,
      activo,
      unidadMedida,
      inventariable,
      stockActual,
      stockMinimo,
      unidadesPorPaquete,
      nombrePaquete,
      precioPaquete,
      categoriaMenu,
      descripcionMenu,
      imagenMenuUrl,
      visibleEnMenu,
      ordenMenu,
      controlSerie,
      equipoTipoId,
    } = req.body || {};

    const actual = await prisma.productos_servicios.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!actual) return res.status(404).json({ error: 'Producto no encontrado' });
    req.auditoria = { antes: actual, tabla: 'productos', registroId: actual.id };
    if (!validarCodigosNoCientificos(res, { codigoPrincipal, codigoAuxiliar })) return;

    // A diferencia de la creación, aquí cada campo es opcional (solo se
    // actualiza el que venga en el body) — pero si SÍ viene, no puede quedar
    // vacío tras el trim (un código o nombre de solo espacios pasaría un
    // `!nombre` de truthiness). Sin esto, editar cualquier otro campo del
    // producto podía vaciar silenciosamente el nombre y romper el POS (la
    // línea del carrito queda sin descripción, bloqueando "Cobrar y emitir").
    if (nombre !== undefined && !String(nombre).trim()) {
      return res.status(400).json({ error: 'El nombre no puede quedar vacío' });
    }
    if (codigoPrincipal !== undefined && !String(codigoPrincipal).trim()) {
      return res.status(400).json({ error: 'El código no puede quedar vacío' });
    }

    const item = await prisma.productos_servicios.update({
      where: { id: actual.id },
      data: {
        ...(codigoPrincipal !== undefined ? { codigoPrincipal: codigoPrincipal.trim().toUpperCase() } : {}),
        ...(codigoAuxiliar !== undefined ? { codigoAuxiliar: codigoAuxiliar.trim() || null } : {}),
        ...(nombre !== undefined ? { nombre: nombre.trim() } : {}),
        ...(precioUnitario !== undefined ? { precioUnitario: parseFloat(precioUnitario) } : {}),
        ...(costoUnitario !== undefined ? { costoUnitario: parseFloat(costoUnitario) } : {}),
        ...(infoAdicional !== undefined ? { infoAdicional: infoAdicional.trim() || null } : {}),
        ...(actividadTuristica !== undefined ? { actividadTuristica: normalizarActividadTuristica(actividadTuristica) } : {}),
        ...(tarifaIva !== undefined ? { tarifaIva: parseInt(tarifaIva, 10) } : {}),
        ...(activo !== undefined ? { activo: Boolean(activo) } : {}),
        ...(unidadMedida !== undefined ? { unidadMedida: unidadMedida.trim() || 'UND' } : {}),
        ...(inventariable !== undefined ? { inventariable: Boolean(inventariable) } : {}),
        ...(stockActual !== undefined ? { stockActual: parseFloat(stockActual) } : {}),
        ...(stockMinimo !== undefined ? { stockMinimo: parseFloat(stockMinimo) } : {}),
        ...(unidadesPorPaquete !== undefined ? { unidadesPorPaquete: Math.max(1, parseInt(unidadesPorPaquete, 10) || 1) } : {}),
        ...(nombrePaquete !== undefined ? { nombrePaquete: nombrePaquete?.trim() || null } : {}),
        ...(precioPaquete !== undefined ? { precioPaquete: precioPaquete === null || precioPaquete === '' ? null : parseFloat(precioPaquete) } : {}),
        ...(categoriaMenu !== undefined ? { categoriaMenu: categoriaMenu?.trim() || null } : {}),
        ...(descripcionMenu !== undefined ? { descripcionMenu: descripcionMenu?.trim() || null } : {}),
        ...(imagenMenuUrl !== undefined ? { imagenMenuUrl: validarFotoMenu(imagenMenuUrl) } : {}),
        ...(visibleEnMenu !== undefined ? { visibleEnMenu: Boolean(visibleEnMenu) } : {}),
        ...(ordenMenu !== undefined ? { ordenMenu: parseInt(ordenMenu, 10) || 0 } : {}),
        ...(controlSerie !== undefined ? { controlSerie: Boolean(controlSerie) } : {}),
        ...(equipoTipoId !== undefined ? { equipoTipoId: parseInt(equipoTipoId, 10) || null } : {}),
      },
    });

    res.json({ data: item, mensaje: 'Producto actualizado' });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === 'P2025') return res.status(404).json({ error: 'Producto no encontrado' });
    if (err instanceof ErrorMenu) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: 'Error al actualizar' });
  }
});

// ─── GET /api/productos/:id/candidatos-fusion ────────────────────────────────
// Sugiere, entre los demás productos activos de la empresa, cuáles podrían
// ser el mismo ítem que :id bajo otro código (ej. la presentación en
// paquete de un producto que ya existe suelto) — mismas 2 señales que ya
// frenan la creación automática de duplicados al integrar una compra
// (similitudNombres + pareceMismoProductoEmpacado, ver
// utils/comprasInventario.js), pero acá se listan varios candidatos en vez
// de quedarse con el mejor, para que el usuario elija al abrir "Fusionar".
router.get('/:id/candidatos-fusion', permitirGestionarProductos, async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const origen = await prisma.productos_servicios.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId },
    });
    if (!origen) return res.status(404).json({ error: 'Producto no encontrado' });

    const otros = await prisma.productos_servicios.findMany({
      where: { empresaId, activo: true, id: { not: origen.id } },
      select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true },
    });

    const candidatos = otros
      .map((p) => ({
        producto: p,
        score: similitudNombres(origen.nombre, p.nombre),
        empaque: pareceMismoProductoEmpacado(origen.nombre, p.nombre),
      }))
      .filter((c) => c.score > 0 || c.empaque)
      .sort((a, b) => (Number(b.empaque) - Number(a.empaque)) || (b.score - a.score))
      .slice(0, 8)
      .map((c) => c.producto);

    res.json({ data: candidatos });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('GET /productos/:id/candidatos-fusion:', err);
    res.status(500).json({ error: 'Error al buscar candidatos' });
  }
});

// ─── POST /api/productos/:id/fusionar ────────────────────────────────────────
// El producto :id (origen, duplicado — ej. la presentación en paquete que el
// proveedor factura con otro código) se fusiona dentro de productoDestinoId
// (el que sobrevive). Su código de compra queda vinculado en
// codigos_compra_alternos con el factor indicado, para que la próxima compra
// con ese código resuelva directo contra el destino (ver
// buscarProductoCoincidente en utils/comprasInventario.js). El stock actual
// del origen se traspasa (convertido por el factor) y el origen queda
// inactivo — no se borra, para no romper el historial de ventas/compras.
router.post('/:id/fusionar', permitirGestionarProductos, async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const usuarioId = req.usuario?.id || null;
    const origenId = parseInt(req.params.id, 10);
    const { productoDestinoId, unidadesEquivalentes } = req.body || {};

    const destinoId = parseInt(productoDestinoId, 10);
    if (!destinoId) {
      return res.status(400).json({ success: false, mensaje: 'Debe indicar el producto destino (el que sobrevive)' });
    }
    if (destinoId === origenId) {
      return res.status(400).json({ success: false, mensaje: 'El producto origen y destino no pueden ser el mismo' });
    }
    const factor = Math.max(1, parseInt(unidadesEquivalentes ?? 1, 10) || 1);

    const resultado = await prisma.$transaction(async (tx) => {
      const origen = await tx.productos_servicios.findFirst({ where: { id: origenId, empresaId } });
      if (!origen) throw new Error('Producto origen no encontrado');
      const destino = await tx.productos_servicios.findFirst({ where: { id: destinoId, empresaId } });
      if (!destino) throw new Error('Producto destino no encontrado');

      const codigos = [origen.codigoPrincipal, origen.codigoAuxiliar].filter(Boolean);
      for (const codigo of codigos) {
        await tx.codigos_compra_alternos.upsert({
          where: { empresaId_codigo: { empresaId, codigo } },
          create: { empresaId, codigo, productoId: destino.id, unidadesEquivalentes: factor },
          update: { productoId: destino.id, unidadesEquivalentes: factor },
        });
      }

      const stockOrigen = Number(origen.stockActual || 0);
      if (stockOrigen !== 0) {
        await aplicarMovimientoInventario({
          tx, empresaId, productoId: destino.id, usuarioId,
          tipo: 'AJUSTE',
          deltaCantidad: stockOrigen * factor,
          observacion: `Fusión: stock traspasado desde "${origen.nombre}" (${origen.codigoPrincipal})`,
          metadata: { fusionOrigenId: origen.id },
        });
        await aplicarMovimientoInventario({
          tx, empresaId, productoId: origen.id, usuarioId,
          tipo: 'AJUSTE',
          deltaCantidad: -stockOrigen,
          observacion: `Fusión: stock traspasado a "${destino.nombre}" (${destino.codigoPrincipal})`,
          metadata: { fusionDestinoId: destino.id },
        });
      }

      const origenActualizado = await tx.productos_servicios.update({
        where: { id: origen.id },
        data: {
          activo: false,
          infoAdicional: `${origen.infoAdicional ? origen.infoAdicional + ' — ' : ''}Fusionado con "${destino.nombre}" (#${destino.id}) el ${new Date().toISOString().slice(0, 10)}`,
        },
      });

      const destinoActualizado = await tx.productos_servicios.findFirst({ where: { id: destino.id } });

      return { origen: origenActualizado, destino: destinoActualizado };
    });

    res.json({ success: true, data: resultado, mensaje: 'Productos fusionados correctamente' });
  } catch (error) {
    console.error('POST /productos/:id/fusionar:', error);
    res.status(400).json({ success: false, mensaje: error.message || 'No se pudo fusionar el producto' });
  }
});

// ─── DELETE /api/productos/:id ────────────────────────────────────────────────
router.delete('/:id', permitirEliminarProductos, async (req, res) => {
  try {
    const actual = await prisma.productos_servicios.findFirst({
      where: { id: parseInt(req.params.id, 10), empresaId: req.empresa.id },
    });
    if (!actual) return res.status(404).json({ error: 'No encontrado' });

    await prisma.productos_servicios.delete({ where: { id: actual.id } });
    res.json({ mensaje: 'Producto eliminado' });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === 'P2025') return res.status(404).json({ error: 'No encontrado' });
    res.status(500).json({ error: 'Error al eliminar' });
  }
});

module.exports = router;

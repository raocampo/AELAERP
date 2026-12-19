// ====================================
// routes/equipos.js — AELA
// Módulo Equipos y Servicio Técnico: tipos de equipo, registro de unidades
// por IMEI/serie, ficha con historial (trazabilidad) y garantía.
// Solo responde si la empresa activó el módulo (equiposHabilitado), igual
// que routes/mesas.js con restauranteHabilitado.
// ====================================
const express = require('express');
const router  = express.Router();
const prisma  = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const eq = require('../utils/equipos');
const { tienePermiso } = require('../utils/roles');
const { registrarSeriesCompra, identificadoresDesdeTexto } = require('../utils/equiposVenta');
const taller = require('../utils/taller');
const eqInv = require('../utils/equiposInventario');
const tradeIn = require('../utils/equiposTradeIn');

router.use(proteger);
router.use(requiereModulo('equiposHabilitado'));

const P_VER        = ['equipos.ver', 'equipos.gestionar', 'servicio.recepcion', 'servicio.tecnico', 'servicio.entregar'];
const P_GESTIONAR  = 'equipos.gestionar';
const P_ADMIN      = 'equipos.administrar';
// Registrar el equipo de un cliente que llega al taller.
const P_REG_CLIENTE = ['equipos.gestionar', 'servicio.recepcion'];
// Registrar los IMEI de una compra (también quien gestiona compras).
const P_COMPRA_VER = [...P_VER, 'compras.gestionar'];
const P_COMPRA     = ['equipos.gestionar', 'compras.gestionar'];

function responderError(res, error, contexto) {
  if (error instanceof eq.ErrorEquipos) {
    return res.status(error.status).json({ success: false, mensaje: error.message });
  }
  if (error?.code === 'P2002') {
    return res.status(409).json({ success: false, mensaje: 'Ya existe un registro con ese identificador o nombre' });
  }
  console.error(contexto, error);
  return res.status(500).json({ success: false, mensaje: 'No se pudo completar la operación' });
}

const idParam = (req) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) throw new eq.ErrorEquipos('Id no válido');
  return id;
};

// ─── Tipos de equipo ─────────────────────────────────────────────────────────

router.get('/plantillas', autorizarPermiso(P_VER), (req, res) => {
  res.json({
    success: true,
    data: Object.entries(eq.PLANTILLAS).map(([clave, p]) => ({ clave, ...p })),
  });
});

router.get('/tipos', autorizarPermiso(P_VER), async (req, res) => {
  try {
    await eq.asegurarTiposBase(prisma, req.empresa.id);
    const tipos = await prisma.equipos_tipos.findMany({
      where: { empresaId: req.empresa.id, ...(req.query.todos ? {} : { activo: true }) },
      orderBy: { nombre: 'asc' },
    });
    res.json({ success: true, data: tipos });
  } catch (error) {
    responderError(res, error, 'GET /equipos/tipos:');
  }
});

function limpiarDefIdentificadores(lista) {
  if (!Array.isArray(lista) || !lista.length) throw new eq.ErrorEquipos('Defina al menos un identificador (IMEI o serie)');
  if (lista.length > 5) throw new eq.ErrorEquipos('Máximo 5 identificadores por tipo');
  const claves = new Set();
  return lista.map((d) => {
    const clave = String(d?.clave || '').trim();
    if (!/^[a-zA-Z0-9_]{1,30}$/.test(clave)) throw new eq.ErrorEquipos(`Clave de identificador no válida: ${clave || '(vacía)'}`);
    if (claves.has(clave)) throw new eq.ErrorEquipos(`Identificador repetido: ${clave}`);
    claves.add(clave);
    return {
      clave,
      etiqueta: String(d?.etiqueta || clave).trim().slice(0, 40),
      obligatorio: Boolean(d?.obligatorio),
      validacion: ['imei', 'alfanumerico', 'libre'].includes(d?.validacion) ? d.validacion : 'libre',
    };
  });
}

function limpiarDefAtributos(lista) {
  if (!Array.isArray(lista)) return [];
  if (lista.length > 20) throw new eq.ErrorEquipos('Máximo 20 características por tipo');
  const claves = new Set();
  return lista.map((d) => {
    const clave = String(d?.clave || '').trim();
    if (!/^[a-zA-Z0-9_]{1,40}$/.test(clave)) throw new eq.ErrorEquipos(`Clave de característica no válida: ${clave || '(vacía)'}`);
    if (claves.has(clave)) throw new eq.ErrorEquipos(`Característica repetida: ${clave}`);
    claves.add(clave);
    const tipo = ['texto', 'numero', 'opciones'].includes(d?.tipo) ? d.tipo : 'texto';
    const out = { clave, etiqueta: String(d?.etiqueta || clave).trim().slice(0, 40), tipo };
    if (tipo === 'opciones') {
      out.opciones = (Array.isArray(d?.opciones) ? d.opciones : [])
        .map((o) => String(o).trim().slice(0, 40)).filter(Boolean).slice(0, 30);
    }
    return out;
  });
}

function mesesValidos(valor, fallback) {
  const n = parseInt(valor, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(120, Math.max(0, n));
}

// POST /api/equipos/tipos — crea un tipo desde una plantilla (o personalizado).
router.post('/tipos', autorizarPermiso(P_ADMIN), async (req, res) => {
  try {
    const body = req.body || {};
    const base = eq.PLANTILLAS[body.plantilla] || eq.PLANTILLAS.generico;
    const plantilla = eq.PLANTILLAS[body.plantilla] ? body.plantilla : 'generico';
    const nombre = String(body.nombre || base.nombre).trim().slice(0, 80);
    if (!nombre) throw new eq.ErrorEquipos('Indique el nombre del tipo de equipo');
    const tipo = await prisma.equipos_tipos.create({
      data: {
        empresaId: req.empresa.id,
        nombre,
        plantilla,
        identificadores: limpiarDefIdentificadores(body.identificadores || base.identificadores),
        atributos: limpiarDefAtributos(body.atributos || base.atributos),
        garantiaMesesNuevo: mesesValidos(body.garantiaMesesNuevo, base.garantiaMesesNuevo),
        garantiaMesesReacond: mesesValidos(body.garantiaMesesReacond, base.garantiaMesesReacond),
      },
    });
    res.status(201).json({ success: true, data: tipo, mensaje: 'Tipo de equipo creado' });
  } catch (error) {
    responderError(res, error, 'POST /equipos/tipos:');
  }
});

router.put('/tipos/:id', autorizarPermiso(P_ADMIN), async (req, res) => {
  try {
    const id = idParam(req);
    const actual = await prisma.equipos_tipos.findFirst({ where: { id, empresaId: req.empresa.id } });
    if (!actual) throw new eq.ErrorEquipos('Tipo de equipo no encontrado', 404);
    const body = req.body || {};
    const data = {};
    if (body.nombre !== undefined) {
      data.nombre = String(body.nombre).trim().slice(0, 80);
      if (!data.nombre) throw new eq.ErrorEquipos('Indique el nombre del tipo de equipo');
    }
    if (body.identificadores !== undefined) data.identificadores = limpiarDefIdentificadores(body.identificadores);
    if (body.atributos !== undefined) data.atributos = limpiarDefAtributos(body.atributos);
    if (body.garantiaMesesNuevo !== undefined) data.garantiaMesesNuevo = mesesValidos(body.garantiaMesesNuevo, actual.garantiaMesesNuevo);
    if (body.garantiaMesesReacond !== undefined) data.garantiaMesesReacond = mesesValidos(body.garantiaMesesReacond, actual.garantiaMesesReacond);
    if (body.activo !== undefined) data.activo = Boolean(body.activo);
    const tipo = await prisma.equipos_tipos.update({ where: { id }, data });
    res.json({ success: true, data: tipo, mensaje: 'Tipo de equipo actualizado' });
  } catch (error) {
    responderError(res, error, 'PUT /equipos/tipos/:id:');
  }
});

// ─── Equipos (unidades) ──────────────────────────────────────────────────────

const INCLUDE_LISTA = {
  tipo: { select: { id: true, nombre: true, plantilla: true, identificadores: true } },
  cliente: { select: { id: true, razonSocial: true, identificacion: true, telefono: true, email: true } },
};

// GET /api/equipos?q=&estado=&propietario=&clienteId=&pagina=
router.get('/', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const q = String(req.query.q || '').trim();
    const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
    const porPagina = Math.min(100, Math.max(1, parseInt(req.query.porPagina, 10) || 30));
    const where = { empresaId };
    if (eq.ESTADOS_EQUIPO.includes(req.query.estado)) where.estado = req.query.estado;
    if (['EMPRESA', 'CLIENTE'].includes(req.query.propietario)) where.propietario = req.query.propietario;
    if (req.query.clienteId) where.clienteId = parseInt(req.query.clienteId, 10) || -1;
    if (q) {
      const ident = await prisma.equipos_identificadores.findMany({
        where: { empresaId, valor: { contains: q.toUpperCase().replace(/\s/g, '') } },
        select: { equipoId: true },
        take: 200,
      });
      where.OR = [
        { id: { in: ident.map((x) => x.equipoId) } },
        { marca: { contains: q, mode: 'insensitive' } },
        { modelo: { contains: q, mode: 'insensitive' } },
        { cliente: { razonSocial: { contains: q, mode: 'insensitive' } } },
      ];
    }
    const [total, equipos] = await Promise.all([
      prisma.equipos.count({ where }),
      prisma.equipos.findMany({
        where,
        include: INCLUDE_LISTA,
        orderBy: { updatedAt: 'desc' },
        skip: (pagina - 1) * porPagina,
        take: porPagina,
      }),
    ]);
    res.json({ success: true, data: equipos, total, pagina, porPagina });
  } catch (error) {
    responderError(res, error, 'GET /equipos:');
  }
});

// GET /api/equipos/buscar?valor=IMEI — búsqueda exacta (lector de códigos).
router.get('/buscar', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const equipoId = await eq.buscarPorIdentificador(prisma, req.empresa.id, req.query.valor);
    if (!equipoId) return res.status(404).json({ success: false, mensaje: 'No hay ningún equipo con ese IMEI o serie' });
    const equipo = await prisma.equipos.findFirst({ where: { id: equipoId, empresaId: req.empresa.id }, include: INCLUDE_LISTA });
    const info = await taller.infoGarantia(prisma, req.empresa.id, equipo);
    res.json({ success: true, data: { ...equipo, garantia: info.garantia, venta: info.venta, compra: info.compra } });
  } catch (error) {
    responderError(res, error, 'GET /equipos/buscar:');
  }
});

// GET /api/equipos/validar-imei?valor= — ayuda al digitar.
router.get('/validar-imei', autorizarPermiso(P_VER), (req, res) => {
  const valor = eq.normalizarIdentificador(req.query.valor, 'imei');
  res.json({ success: true, data: { valor, valido: eq.imeiValido(valor) } });
});

// GET /api/equipos/disponibles?productoId=&codigo=&q= — unidades en stock
// para elegir el IMEI/serie al vender (POS, factura, nota de venta).
router.get('/disponibles', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    let productoId = parseInt(req.query.productoId, 10) || null;
    const codigo = String(req.query.codigo || '').trim().toUpperCase();
    if (!productoId && codigo) {
      const prod = await prisma.productos_servicios.findFirst({ where: { empresaId, codigoPrincipal: codigo }, select: { id: true } });
      productoId = prod?.id || null;
    }
    const q = String(req.query.q || '').trim();
    const where = {
      empresaId,
      propietario: 'EMPRESA',
      estado: { in: ['EN_STOCK', 'RESERVADO'] },
      ...(productoId ? { productoId } : {}),
      ...(q ? { OR: [
        { identificadorPrincipal: { contains: q.toUpperCase() } },
        { idents: { some: { valor: { contains: q.toUpperCase() } } } },
        { modelo: { contains: q, mode: 'insensitive' } },
      ] } : {}),
    };
    const data = await prisma.equipos.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
      select: {
        id: true, identificadorPrincipal: true, marca: true, modelo: true, condicion: true, grado: true,
        estado: true, productoId: true, atributos: true,
        idents: { select: { tipo: true, valor: true } },
        tipo: { select: { id: true, nombre: true, garantiaMesesNuevo: true, garantiaMesesReacond: true } },
      },
    });
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /equipos/disponibles:');
  }
});

// GET /api/equipos/productos-serie — códigos de los productos que se venden
// con IMEI/serie (las pantallas de venta muestran el botón IMEI en esas líneas,
// también cuando la línea viene de una proforma o de una copia).
router.get('/productos-serie', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const data = await prisma.productos_servicios.findMany({
      where: { empresaId: req.empresa.id, controlSerie: true },
      select: { id: true, codigoPrincipal: true },
    });
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /equipos/productos-serie:');
  }
});

// GET /api/equipos/marcas — marcas ya usadas por la empresa (se suman a la
// lista base del frontend).
router.get('/marcas', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const filas = await prisma.equipos.findMany({
      where: { empresaId: req.empresa.id, marca: { not: null } },
      distinct: ['marca'],
      select: { marca: true },
      take: 500,
    });
    res.json({ success: true, data: filas.map((f) => f.marca).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es')) });
  } catch (error) {
    responderError(res, error, 'GET /equipos/marcas:');
  }
});

// GET /api/equipos/sugerir-modelo?marca=&pn= — modelos conocidos de la marca
// y, si se da el P/N (número de parte), el modelo que ya se registró con ese
// P/N o el producto del catálogo con ese código.
router.get('/sugerir-modelo', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const marca = String(req.query.marca || '').trim();
    const pn = String(req.query.pn || '').trim().toUpperCase().slice(0, 60);
    const modelos = marca
      ? (await prisma.equipos.findMany({
        where: { empresaId, marca: { equals: marca, mode: 'insensitive' }, modelo: { not: null } },
        distinct: ['modelo'],
        select: { modelo: true },
        take: 200,
      })).map((m) => m.modelo).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'))
      : [];
    let porPn = null;
    if (pn) {
      const previo = await prisma.equipos.findFirst({
        where: { empresaId, atributos: { path: ['pn'], equals: pn } },
        orderBy: { id: 'desc' },
        select: { marca: true, modelo: true, equipoTipoId: true },
      });
      if (previo) {
        porPn = { ...previo, fuente: 'equipo' };
      } else {
        const prod = await prisma.productos_servicios.findFirst({
          where: { empresaId, OR: [{ codigoPrincipal: pn }, { codigoAuxiliar: pn }] },
          select: { nombre: true, equipoTipoId: true },
        });
        if (prod) porPn = { marca: null, modelo: prod.nombre, equipoTipoId: prod.equipoTipoId, fuente: 'producto' };
      }
    }
    res.json({ success: true, data: { modelos, porPn } });
  } catch (error) {
    responderError(res, error, 'GET /equipos/sugerir-modelo:');
  }
});

// GET /api/equipos/producto/:productoId — unidades de un producto (para
// registrarlas desde Productos) y cuántas faltan según el stock.
router.get('/producto/:productoId', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const productoId = parseInt(req.params.productoId, 10);
    const producto = await prisma.productos_servicios.findFirst({
      where: { id: productoId || -1, empresaId },
      select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true, inventariable: true, controlSerie: true, equipoTipoId: true },
    });
    if (!producto) throw new eq.ErrorEquipos('Producto no encontrado', 404);
    const unidades = await prisma.equipos.findMany({
      where: { empresaId, productoId, propietario: 'EMPRESA', estado: { in: ['EN_STOCK', 'RESERVADO'] } },
      orderBy: { id: 'asc' },
      select: { id: true, identificadorPrincipal: true, estado: true, condicion: true, grado: true, origen: true, idents: { select: { tipo: true, valor: true } } },
    });
    const tipo = producto.equipoTipoId
      ? await prisma.equipos_tipos.findFirst({ where: { id: producto.equipoTipoId, empresaId }, select: { id: true, nombre: true, identificadores: true } })
      : null;
    const stock = Number(producto.stockActual) || 0;
    res.json({
      success: true,
      data: {
        producto: { ...producto, stockActual: stock },
        tipo,
        unidades,
        faltan: producto.inventariable ? Math.max(0, Math.floor(stock) - unidades.length) : null,
      },
    });
  } catch (error) {
    responderError(res, error, 'GET /equipos/producto/:productoId:');
  }
});

// POST /api/equipos/ingreso-producto — registra los IMEI/series del stock que
// ya existe (inventario inicial o mercadería sin compra registrada):
// { productoId, series: ['IMEI1 / IMEI2', ...], condicion?, grado? }.
// No mueve el inventario: identifica unidades que ya están en el stock.
router.post('/ingreso-producto', autorizarPermiso(P_GESTIONAR), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const productoId = parseInt(req.body?.productoId, 10);
    const lista = (Array.isArray(req.body?.series) ? req.body.series : String(req.body?.series || '').split(/\n+/))
      .map((s) => String(s || '').trim()).filter(Boolean);
    if (!lista.length) throw new eq.ErrorEquipos('Ingrese al menos un IMEI o serie');
    if (lista.length > 200) throw new eq.ErrorEquipos('Máximo 200 unidades por vez');
    const creados = await prisma.$transaction(async (tx) => {
      const producto = await tx.productos_servicios.findFirst({ where: { id: productoId || -1, empresaId } });
      if (!producto) throw new eq.ErrorEquipos('Producto no encontrado', 404);
      if (!producto.controlSerie) throw new eq.ErrorEquipos('Marque el producto como "Se vende con IMEI / serie" primero');
      if (!producto.equipoTipoId) throw new eq.ErrorEquipos('Elija el tipo de equipo del producto primero');
      const tipo = await tx.equipos_tipos.findFirst({ where: { id: producto.equipoTipoId, empresaId } });
      if (producto.inventariable) {
        const registradas = await tx.equipos.count({
          where: { empresaId, productoId: producto.id, propietario: 'EMPRESA', estado: { in: ['EN_STOCK', 'RESERVADO'] } },
        });
        const stock = Math.floor(Number(producto.stockActual) || 0);
        if (registradas + lista.length > stock) {
          throw new eq.ErrorEquipos(`El stock de "${producto.nombre}" es ${stock} y ya hay ${registradas} unidad(es) con IMEI/serie: puede registrar hasta ${Math.max(0, stock - registradas)}. Si llegó mercadería nueva, regístrela desde la compra.`);
        }
      }
      const out = [];
      for (const textoSerie of lista) {
        out.push(await eq.crearEquipo(tx, empresaId, {
          equipoTipoId: tipo?.id || null,
          productoId: producto.id,
          identificadores: identificadoresDesdeTexto(tipo, textoSerie),
          modelo: producto.nombre,
          propietario: 'EMPRESA',
          condicion: req.body?.condicion,
          grado: req.body?.grado,
          costo: Number(producto.costoUnitario) || 0,
          origen: 'INVENTARIO_INICIAL',
          notas: 'Registrado desde Productos (stock existente)',
        }, req.usuario.id));
      }
      return out;
    }, { maxWait: 10000, timeout: 30000 });
    res.status(201).json({ success: true, data: creados, mensaje: `${creados.length} unidad(es) registrada(s)` });
  } catch (error) {
    responderError(res, error, 'POST /equipos/ingreso-producto:');
  }
});

// GET /api/equipos/factura/:facturaId — equipos vendidos en una factura y si
// todavía se pueden devolver con nota de crédito (siguen VENDIDO).
router.get('/factura/:facturaId', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const facturaId = parseInt(req.params.facturaId, 10);
    const factura = await prisma.facturas.findFirst({ where: { id: facturaId || -1, empresaId }, select: { detalles: true } });
    if (!factura) throw new eq.ErrorEquipos('Factura no encontrada', 404);
    const detalles = Array.isArray(factura.detalles) ? factura.detalles : [];
    const porLinea = detalles.map((d, i) => (Array.isArray(d?.equiposVendidos) ? d.equiposVendidos.map((u) => ({ ...u, linea: i })) : [])).flat();
    const ids = porLinea.map((u) => Number(u.id)).filter(Boolean);
    const estados = ids.length
      ? await prisma.equipos.findMany({ where: { empresaId, id: { in: ids } }, select: { id: true, estado: true, identificadorPrincipal: true } })
      : [];
    const estadoDe = new Map(estados.map((e) => [e.id, e]));
    res.json({
      success: true,
      data: porLinea.map((u) => ({
        id: Number(u.id),
        linea: u.linea,
        identificador: estadoDe.get(Number(u.id))?.identificadorPrincipal || u.identificador,
        estado: estadoDe.get(Number(u.id))?.estado || 'NO_EXISTE',
        devolvible: estadoDe.get(Number(u.id))?.estado === 'VENDIDO',
      })),
    });
  } catch (error) {
    responderError(res, error, 'GET /equipos/factura/:facturaId:');
  }
});

// GET /api/equipos/compra/:compraId — unidades registradas desde una compra.
// Además devuelve `lineas`: las líneas de equipos de la compra (también las
// del buzón sin producto enlazado) con unidades, registradas y faltantes.
router.get('/compra/:compraId', autorizarPermiso(P_COMPRA_VER), async (req, res) => {
  try {
    const compraId = parseInt(req.params.compraId, 10);
    if (!compraId) throw new eq.ErrorEquipos('Compra no válida');
    const compra = await prisma.facturas_compra.findFirst({
      where: { id: compraId, empresaId: req.empresa.id },
      select: { id: true, detalles: true, anulada: true },
    });
    if (!compra) throw new eq.ErrorEquipos('Compra no encontrada', 404);
    const lineas = await eqInv.lineasSerieCompra(prisma, req.empresa.id, compra);
    const data = await prisma.equipos.findMany({
      where: { empresaId: req.empresa.id, compraId },
      orderBy: [{ compraLinea: 'asc' }, { id: 'asc' }],
      select: {
        id: true, compraLinea: true, identificadorPrincipal: true, estado: true, condicion: true, grado: true,
        idents: { select: { tipo: true, valor: true } },
      },
    });
    res.json({ success: true, data, lineas, anulada: Boolean(compra.anulada) });
  } catch (error) {
    responderError(res, error, 'GET /equipos/compra/:compraId:');
  }
});

// GET /api/equipos/compras-pendientes?dias=365&origen=BUZON_SRI — compras con
// líneas de equipos a las que les faltan IMEI/series (incluye las del buzón).
router.get('/compras-pendientes', autorizarPermiso(P_COMPRA_VER), async (req, res) => {
  try {
    const data = await eqInv.comprasPendientesImei(prisma, req.empresa.id, {
      dias: req.query.dias,
      soloBuzon: req.query.origen === 'BUZON_SRI',
    });
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /equipos/compras-pendientes:');
  }
});

// POST /api/equipos/ingreso-compra — registra los IMEI/series de una línea
// de compra: { compraId, lineaIndex, series: ['IMEI1 / IMEI2', ...],
// condicion?, grado?, marca?, modelo?, equipoTipoId? }.
router.post('/ingreso-compra', autorizarPermiso(P_COMPRA), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const compraId = parseInt(req.body?.compraId, 10);
    const lineaIndex = parseInt(req.body?.lineaIndex, 10);
    if (!compraId || !Number.isInteger(lineaIndex) || lineaIndex < 0) throw new eq.ErrorEquipos('Indique la compra y la línea');
    const compra = await prisma.facturas_compra.findFirst({ where: { id: compraId, empresaId } });
    if (!compra) throw new eq.ErrorEquipos('Compra no encontrada', 404);
    const creados = await prisma.$transaction((tx) => registrarSeriesCompra(tx, {
      empresaId,
      compra,
      lineaIndex,
      series: req.body?.series,
      datos: {
        condicion: req.body?.condicion,
        grado: req.body?.grado,
        marca: req.body?.marca,
        modelo: req.body?.modelo,
        equipoTipoId: req.body?.equipoTipoId,
      },
      usuarioId: req.usuario.id,
    }), { maxWait: 10000, timeout: 30000 });
    res.status(201).json({ success: true, data: creados, mensaje: `${creados.length} equipo(s) registrado(s)` });
  } catch (error) {
    responderError(res, error, 'POST /equipos/ingreso-compra:');
  }
});

// GET /api/equipos/cuadre — unidades EN_STOCK por producto vs stockActual.
router.get('/cuadre', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const grupos = await prisma.equipos.groupBy({
      by: ['productoId'],
      where: { empresaId, propietario: 'EMPRESA', estado: 'EN_STOCK', productoId: { not: null } },
      _count: { _all: true },
    });
    const ids = grupos.map((g) => g.productoId);
    const productos = ids.length
      ? await prisma.productos_servicios.findMany({
        where: { empresaId, id: { in: ids } },
        select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true },
      })
      : [];
    const data = productos.map((p) => {
      const unidades = grupos.find((g) => g.productoId === p.id)?._count?._all || 0;
      const stock = Number(p.stockActual) || 0;
      return { ...p, stockActual: stock, unidades, diferencia: Number((stock - unidades).toFixed(3)) };
    });
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /equipos/cuadre:');
  }
});

async function nombresUsuarios(ids) {
  const unicos = [...new Set(ids.filter(Boolean))];
  if (!unicos.length) return {};
  const usuarios = await prisma.usuarios.findMany({ where: { id: { in: unicos } }, select: { id: true, nombre: true } });
  return Object.fromEntries(usuarios.map((u) => [u.id, u.nombre]));
}

// GET /api/equipos/:id — ficha completa con historial.
router.get('/:id', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const equipo = await prisma.equipos.findFirst({
      where: { id, empresaId },
      include: {
        tipo: true,
        cliente: { select: { id: true, razonSocial: true, identificacion: true, telefono: true, email: true } },
        idents: { select: { tipo: true, valor: true } },
        eventos: { orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: 200 },
        ordenes: {
          orderBy: { createdAt: 'desc' },
          select: { id: true, numero: true, tipo: true, estado: true, fallaReportada: true, createdAt: true, entregadoEn: true },
        },
      },
    });
    if (!equipo) throw new eq.ErrorEquipos('Equipo no encontrado', 404);
    const producto = equipo.productoId
      ? await prisma.productos_servicios.findFirst({ where: { id: equipo.productoId, empresaId }, select: { id: true, codigoPrincipal: true, nombre: true } })
      : null;
    const nombres = await nombresUsuarios(equipo.eventos.map((e) => e.usuarioId));
    // Fase 4: equipo recibido en trade-in → enlace a su documento.
    const tradeInOrigen = equipo.origen === 'TRADE_IN'
      ? await prisma.equipos_tradein.findFirst({ where: { empresaId, equipoId: equipo.id }, select: { id: true, numero: true, estado: true } })
      : null;
    res.json({
      success: true,
      data: {
        ...equipo,
        producto,
        tradeInOrigen,
        ...(await taller.infoGarantia(prisma, empresaId, equipo)),
        eventos: equipo.eventos.map((e) => ({ ...e, usuarioNombre: nombres[e.usuarioId] || null })),
      },
    });
  } catch (error) {
    responderError(res, error, 'GET /equipos/:id:');
  }
});

// POST /api/equipos — registra una unidad (stock propio o equipo de cliente).
router.post('/', autorizarPermiso(P_REG_CLIENTE), async (req, res) => {
  try {
    const body = req.body || {};
    // Quien solo tiene servicio.recepcion puede registrar equipos de clientes,
    // no ingresar stock propio.
    if (body.propietario !== 'CLIENTE' && !tienePermiso(req.usuario.rol, P_GESTIONAR, req.usuario.permisosExtra)) {
      throw new eq.ErrorEquipos('Su rol solo puede registrar equipos de clientes', 403);
    }
    const equipo = await prisma.$transaction((tx) => eq.crearEquipo(tx, req.empresa.id, body, req.usuario.id));
    res.status(201).json({ success: true, data: equipo, mensaje: 'Equipo registrado' });
  } catch (error) {
    responderError(res, error, 'POST /equipos:');
  }
});

// PUT /api/equipos/:id — corrige datos de la ficha (no el estado).
router.put('/:id', autorizarPermiso(P_REG_CLIENTE), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const body = req.body || {};
    const actualizado = await prisma.$transaction(async (tx) => {
      const actual = await tx.equipos.findFirst({ where: { id, empresaId }, include: { tipo: true } });
      if (!actual) throw new eq.ErrorEquipos('Equipo no encontrado', 404);
        if (actual.propietario !== 'CLIENTE' && !tienePermiso(req.usuario.rol, P_GESTIONAR, req.usuario.permisosExtra)) {
        throw new eq.ErrorEquipos('Su rol solo puede editar equipos de clientes', 403);
      }
      const data = {};
      const cambios = {};
      if (body.identificadores !== undefined) {
        // Equipo de cliente sin serie (fase 5): se conserva su código interno
        // (con él se lo busca) y la serie pasa a ser opcional.
        const codigoInterno = actual.identificadores?.[eq.CLAVE_CODIGO_INTERNO] || null;
        const { principal, lista, valores } = eq.validarIdentificadores(actual.tipo, body.identificadores, { codigoInterno });
        await eq.verificarIdentificadoresLibres(tx, empresaId, lista, id);
        await tx.equipos_identificadores.deleteMany({ where: { equipoId: id } });
        await tx.equipos_identificadores.createMany({
          data: lista.map((x) => ({ empresaId, equipoId: id, tipo: x.tipo, valor: x.valor })),
        });
        data.identificadorPrincipal = principal;
        data.identificadores = valores;
        cambios.identificadores = { antes: actual.identificadores, despues: valores };
      }
      if (body.atributos !== undefined) data.atributos = eq.limpiarAtributos(actual.tipo, body.atributos);
      if (body.marca !== undefined) data.marca = String(body.marca || '').trim().slice(0, 80) || null;
      if (body.modelo !== undefined) data.modelo = String(body.modelo || '').trim().slice(0, 120) || null;
      if (body.notas !== undefined) data.notas = String(body.notas || '').trim().slice(0, 2000) || null;
      if (body.condicion !== undefined && eq.CONDICIONES.includes(body.condicion)) data.condicion = body.condicion;
      if (body.grado !== undefined) data.grado = eq.GRADOS.includes(body.grado) ? body.grado : null;
      if (body.precioSugerido !== undefined) {
        data.precioSugerido = body.precioSugerido === '' || body.precioSugerido === null ? null : eq.redondear(body.precioSugerido);
      }
      if (body.garantiaHasta !== undefined) {
        const f = body.garantiaHasta ? new Date(body.garantiaHasta) : null;
        if (f && Number.isNaN(f.getTime())) throw new eq.ErrorEquipos('Fecha de garantía no válida');
        data.garantiaHasta = f;
        cambios.garantiaHasta = { antes: actual.garantiaHasta, despues: f };
      }
      const eq2 = await tx.equipos.update({ where: { id }, data });
      await eq.registrarEvento(tx, { empresaId, equipoId: id, tipo: 'AJUSTE', usuarioId: req.usuario.id, detalle: { campos: Object.keys(data), ...cambios } });
      return eq2;
    });
    res.json({ success: true, data: actualizado, mensaje: 'Ficha actualizada' });
  } catch (error) {
    responderError(res, error, 'PUT /equipos/:id:');
  }
});

// Cambios manuales de estado de una unidad PROPIA. La venta con factura
// enlazada por IMEI llega en la fase 1; mientras tanto se registra aquí
// "Vendido" con el cliente y la fecha, y se calcula la garantía.
// EN_REACONDICIONAMIENTO tiene su propio flujo (fase 4, más abajo): suma el
// costo de repuestos y servicios y deja la condición y el grado al terminar.
const ESTADOS_MANUALES = ['EN_STOCK', 'RESERVADO', 'VENDIDO', 'DEVUELTO_PROVEEDOR', 'BAJA'];

router.post('/:id/estado', autorizarPermiso(P_GESTIONAR), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const body = req.body || {};
    const nuevo = body.estado;
    if (!ESTADOS_MANUALES.includes(nuevo)) throw new eq.ErrorEquipos('Estado no válido');
    const resultado = await prisma.$transaction(async (tx) => {
      const actual = await tx.equipos.findFirst({ where: { id, empresaId }, include: { tipo: true } });
      if (!actual) throw new eq.ErrorEquipos('Equipo no encontrado', 404);
      if (actual.propietario !== 'EMPRESA') throw new eq.ErrorEquipos('Los equipos de clientes cambian de estado desde la orden de servicio');
      if (actual.estado === 'EN_TALLER') throw new eq.ErrorEquipos('El equipo tiene una orden de servicio abierta; ciérrela primero');
      if (actual.estado === nuevo) throw new eq.ErrorEquipos('El equipo ya está en ese estado');
      if (actual.estado === 'EN_REACONDICIONAMIENTO') {
        throw new eq.ErrorEquipos('El equipo está en reacondicionamiento: use "Terminar reacondicionamiento" en su ficha');
      }
      const data = { estado: nuevo };
      const detalle = { desde: actual.estado, hacia: nuevo, motivo: String(body.motivo || '').trim().slice(0, 500) || null };
      let tipoEvento = 'CAMBIO_ESTADO';
      if (nuevo === 'VENDIDO') {
        const clienteId = parseInt(body.clienteId, 10);
        if (!clienteId) throw new eq.ErrorEquipos('Indique el cliente que compró el equipo');
        const cli = await tx.clientes.findFirst({ where: { id: clienteId, empresaId }, select: { id: true } });
        if (!cli) throw new eq.ErrorEquipos('Cliente no encontrado', 404);
        const fechaVenta = body.fechaVenta ? new Date(body.fechaVenta) : new Date();
        if (Number.isNaN(fechaVenta.getTime())) throw new eq.ErrorEquipos('Fecha de venta no válida');
        const meses = body.garantiaMeses !== undefined && body.garantiaMeses !== ''
          ? Math.max(0, parseInt(body.garantiaMeses, 10) || 0)
          : eq.mesesGarantia(actual.tipo, actual.condicion);
        data.clienteId = clienteId;
        data.fechaVenta = fechaVenta;
        data.garantiaHasta = eq.calcularGarantiaHasta(fechaVenta, meses);
        tipoEvento = 'VENTA';
        Object.assign(detalle, {
          clienteId, garantiaMeses: meses,
          documento: String(body.documento || '').trim().slice(0, 60) || null,
          precio: body.precio !== undefined && body.precio !== '' ? eq.redondear(body.precio) : null,
        });
      } else if (actual.estado === 'VENDIDO') {
        // Devolución o anulación de la venta: el equipo vuelve a ser de la empresa.
        tipoEvento = 'DEVOLUCION';
        data.clienteId = null;
        data.fechaVenta = null;
        data.garantiaHasta = null;
      } else if (nuevo === 'BAJA') {
        tipoEvento = 'BAJA';
        // Un equipo en stock de un producto inventariable se da de baja desde
        // Inventario → Bajas de inventario (descuenta el stock, genera el
        // asiento y el acta). Aquí solo cambiaría el estado y descuadraría.
        if (actual.estado === 'EN_STOCK' && actual.productoId) {
          const [cfg, prod] = await Promise.all([
            tx.configuracion_sistema.findUnique({ where: { empresaId }, select: { inventarioHabilitado: true } }),
            tx.productos_servicios.findFirst({ where: { id: actual.productoId, empresaId }, select: { inventariable: true } }),
          ]);
          if (cfg?.inventarioHabilitado && prod?.inventariable) {
            throw new eq.ErrorEquipos('Este equipo cuenta en el stock del producto. Dé de baja desde Inventario → Bajas de inventario marcando esta unidad, para que el stock, el asiento y el acta cuadren.');
          }
        }
      }
      const eq2 = await tx.equipos.update({ where: { id }, data });
      await eq.registrarEvento(tx, { empresaId, equipoId: id, tipo: tipoEvento, usuarioId: req.usuario.id, detalle });
      return eq2;
    });
    res.json({ success: true, data: resultado, mensaje: 'Estado actualizado' });
  } catch (error) {
    responderError(res, error, 'POST /equipos/:id/estado:');
  }
});

// ─── Reacondicionamiento (fase 4) ────────────────────────────────────────────
// POST /api/equipos/:id/reacondicionamiento/iniciar { nota }
router.post('/:id/reacondicionamiento/iniciar', autorizarPermiso(P_GESTIONAR), async (req, res) => {
  try {
    const id = idParam(req);
    const data = await prisma.$transaction((tx) => tradeIn.iniciarReacondicionamiento(tx, {
      empresaId: req.empresa.id, equipoId: id, usuarioId: req.usuario.id, nota: req.body?.nota,
    }));
    res.json({ success: true, data, mensaje: 'El equipo pasó a reacondicionamiento' });
  } catch (error) {
    responderError(res, error, 'POST /equipos/:id/reacondicionamiento/iniciar:');
  }
});

// POST /api/equipos/:id/reacondicionamiento/costo
// { tipo: 'REPUESTO', productoId, cantidad } | { tipo: 'SERVICIO', descripcion, monto }
router.post('/:id/reacondicionamiento/costo', autorizarPermiso(P_GESTIONAR), async (req, res) => {
  try {
    const id = idParam(req);
    const data = await prisma.$transaction((tx) => tradeIn.agregarCostoReacondicionamiento(tx, {
      empresaId: req.empresa.id, equipoId: id, usuarioId: req.usuario.id, datos: req.body || {},
    }));
    res.json({ success: true, data, mensaje: 'Costo agregado al equipo' });
  } catch (error) {
    if (/Stock insuficiente/.test(error?.message || '')) {
      return res.status(400).json({ success: false, mensaje: error.message });
    }
    responderError(res, error, 'POST /equipos/:id/reacondicionamiento/costo:');
  }
});

// POST /api/equipos/:id/reacondicionamiento/terminar
// { reacondicionado: true, grado: 'A'|'B'|'C', precioSugerido, nota }
router.post('/:id/reacondicionamiento/terminar', autorizarPermiso(P_GESTIONAR), async (req, res) => {
  try {
    const id = idParam(req);
    const data = await prisma.$transaction((tx) => tradeIn.terminarReacondicionamiento(tx, {
      empresaId: req.empresa.id, equipoId: id, usuarioId: req.usuario.id, datos: req.body || {},
    }));
    res.json({ success: true, data, mensaje: 'Reacondicionamiento terminado: el equipo volvió al stock' });
  } catch (error) {
    responderError(res, error, 'POST /equipos/:id/reacondicionamiento/terminar:');
  }
});

// GET /api/equipos/:id/repuestos?q= — productos con inventario para usar
// como repuesto en el reacondicionamiento.
router.get('/:id/repuestos', autorizarPermiso(P_GESTIONAR), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ success: true, data: [] });
    const data = await prisma.productos_servicios.findMany({
      where: {
        empresaId: req.empresa.id, activo: true, inventariable: true, controlSerie: false,
        OR: [{ nombre: { contains: q, mode: 'insensitive' } }, { codigoPrincipal: { contains: q, mode: 'insensitive' } }],
      },
      select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true, costoUnitario: true },
      orderBy: { nombre: 'asc' },
      take: 20,
    });
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /equipos/:id/repuestos:');
  }
});

// POST /api/equipos/:id/nota — agrega una nota al historial.
router.post('/:id/nota', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const texto = String(req.body?.texto || '').trim().slice(0, 1000);
    if (!texto) throw new eq.ErrorEquipos('Escriba la nota');
    const equipo = await prisma.equipos.findFirst({ where: { id, empresaId: req.empresa.id }, select: { id: true } });
    if (!equipo) throw new eq.ErrorEquipos('Equipo no encontrado', 404);
    const evento = await eq.registrarEvento(prisma, { empresaId: req.empresa.id, equipoId: id, tipo: 'NOTA', usuarioId: req.usuario.id, detalle: { texto } });
    res.status(201).json({ success: true, data: evento });
  } catch (error) {
    responderError(res, error, 'POST /equipos/:id/nota:');
  }
});

module.exports = router;

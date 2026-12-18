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
const { registrarSeriesCompra } = require('../utils/equiposVenta');

router.use(proteger);
router.use(requiereModulo('equiposHabilitado'));

const P_VER        = ['equipos.ver', 'equipos.gestionar', 'servicio.recepcion', 'servicio.tecnico', 'servicio.entregar'];
const P_GESTIONAR  = 'equipos.gestionar';
const P_ADMIN      = 'equipos.administrar';
// Registrar el equipo de un cliente que llega al taller.
const P_REG_CLIENTE = ['equipos.gestionar', 'servicio.recepcion'];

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
  tipo: { select: { id: true, nombre: true } },
  cliente: { select: { id: true, razonSocial: true, identificacion: true } },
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
    res.json({ success: true, data: { ...equipo, garantia: eq.estadoGarantia(equipo) } });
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

// GET /api/equipos/compra/:compraId — unidades registradas desde una compra.
router.get('/compra/:compraId', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const compraId = parseInt(req.params.compraId, 10);
    if (!compraId) throw new eq.ErrorEquipos('Compra no válida');
    const data = await prisma.equipos.findMany({
      where: { empresaId: req.empresa.id, compraId },
      orderBy: [{ compraLinea: 'asc' }, { id: 'asc' }],
      select: {
        id: true, compraLinea: true, identificadorPrincipal: true, estado: true, condicion: true, grado: true,
        idents: { select: { tipo: true, valor: true } },
      },
    });
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /equipos/compra/:compraId:');
  }
});

// POST /api/equipos/ingreso-compra — registra los IMEI/series de una línea
// de compra: { compraId, lineaIndex, series: ['IMEI1 / IMEI2', ...],
// condicion?, grado?, marca?, modelo?, equipoTipoId? }.
router.post('/ingreso-compra', autorizarPermiso(P_GESTIONAR), async (req, res) => {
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
    res.json({
      success: true,
      data: {
        ...equipo,
        producto,
        garantia: eq.estadoGarantia(equipo),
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
        const { principal, lista, valores } = eq.validarIdentificadores(actual.tipo, body.identificadores);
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
const ESTADOS_MANUALES = ['EN_STOCK', 'RESERVADO', 'VENDIDO', 'EN_REACONDICIONAMIENTO', 'DEVUELTO_PROVEEDOR', 'BAJA'];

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

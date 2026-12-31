// ============================================================
//  Servidor MCP (Model Context Protocol) de AELA — SOLO LECTURA.
//
//  Permite consultar AELA desde asistentes de IA (Claude, ChatGPT, Cursor…):
//  ventas, facturas y su estado en el SRI, cuentas por cobrar, productos,
//  stock bajo, compras y las facturas que esperan el check del contador.
//
//  Transporte "Streamable HTTP" sin sesión: cada POST trae un mensaje
//  JSON-RPC 2.0 y se responde con JSON (sin SSE). Ninguna herramienta emite,
//  anula ni modifica nada; cada una exige el mismo permiso que la pantalla
//  equivalente, según el rol del dueño de la clave.
// ============================================================
const { tienePermiso } = require('./roles');
const { resumenVentas } = require('./resumenVentas');
const { saldoPendientePorCliente, estadoCuentaCliente } = require('./vendedor');
const { construirWhereCompras, estadoDeclaracionCompra } = require('./comprasFiltro');
const { motivoSinCobro } = require('./cuentasPorCobrar');
const { HERRAMIENTAS_ACCION, ErrorAccion } = require('./mcpAcciones');

const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVIDOR = { name: 'aela-erp', title: 'AELA ERP', version: '1.0.0' };
const ESTADOS_VALIDOS = ['AUTORIZADO', 'HISTORICO'];
const ESTADOS_PENDIENTES = ['PENDIENTE_FIRMA', 'FIRMADO', 'FIRMADO_PENDIENTE_ENVIO', 'ENVIADO', 'ERROR'];

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const fechaISO = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

// "Hoy" en Ecuador (UTC-5, sin horario de verano).
const hoyEcuador = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);

class ErrorHerramienta extends Error {}

function fechaArg(valor, nombre) {
  if (valor === undefined || valor === null || valor === '') return null;
  const s = String(valor).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(s).getTime())) {
    throw new ErrorHerramienta(`"${nombre}" debe tener el formato AAAA-MM-DD (ej. 2026-12-01).`);
  }
  return s;
}

/** Rango de fechas; por defecto el mes en curso hasta hoy. */
function rango(args = {}) {
  const hoy = hoyEcuador();
  const desde = fechaArg(args.desde, 'desde') || `${hoy.slice(0, 8)}01`;
  const hasta = fechaArg(args.hasta, 'hasta') || hoy;
  if (desde > hasta) throw new ErrorHerramienta('"desde" no puede ser posterior a "hasta".');
  return { desde, hasta, where: { gte: new Date(desde), lte: new Date(`${hasta}T23:59:59.999Z`) } };
}

const limiteArg = (v, def, max) => Math.min(Math.max(parseInt(v, 10) || def, 1), max);
const texto = (v) => String(v ?? '').trim().slice(0, 100);

const PROP_FECHAS = {
  desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD. Por defecto, el primer día del mes actual.' },
  hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD. Por defecto, hoy.' },
};

// Saldo por factura (cobros y notas de crédito aplicadas).
async function saldosFacturas(db, empresaId, ids) {
  if (!ids.length) return new Map();
  const [cobros, ncs] = await Promise.all([
    db.cobros_cliente.groupBy({ by: ['facturaId'], where: { empresaId, facturaId: { in: ids }, anulado: false }, _sum: { monto: true } }),
    db.notas_credito.groupBy({ by: ['facturaId'], where: { empresaId, facturaId: { in: ids }, estadoSri: 'AUTORIZADO', anulada: false }, _sum: { importeTotal: true } }),
  ]);
  const m = new Map();
  for (const c of cobros) m.set(c.facturaId, { cobrado: n(c._sum.monto), nc: 0 });
  for (const c of ncs) m.set(c.facturaId, { ...(m.get(c.facturaId) || { cobrado: 0 }), nc: n(c._sum.importeTotal) });
  return m;
}

// ─── Herramientas ──────────────────────────────────────────────────────────
// permisos: basta con uno de la lista. null = cualquier usuario.
const HERRAMIENTAS = [
  {
    name: 'info_empresa',
    title: 'Empresa y usuario conectados',
    description: 'Devuelve la empresa (razón social, RUC) y el usuario/rol con el que el asistente está conectado a AELA, y la fecha de hoy en Ecuador. Úsala primero para saber en qué empresa se está consultando.',
    permisos: null,
    inputSchema: { type: 'object', properties: {} },
    async ejecutar(_a, { empresa, usuario, clave }) {
      return {
        empresa: { razonSocial: empresa.razonSocial, nombreComercial: empresa.nombreComercial || null, ruc: empresa.ruc },
        usuario: { nombre: usuario.nombre, rol: usuario.rol },
        hoy: hoyEcuador(),
        acceso: clave?.permiteAcciones
          ? 'Consultas + acciones con confirmación: puede preparar proformas y cobros, que solo se crean cuando la persona confirma (confirmar_operacion). No puede emitir ni anular facturas.'
          : 'Solo lectura: el asistente no puede crear, emitir, anular ni modificar datos.',
      };
    },
  },
  {
    name: 'resumen_ventas',
    title: 'Resumen de ventas del período',
    description: 'Ventas facturadas en un rango de fechas: número de facturas, base 0%, base con IVA, IVA, total, reparto por forma de cobro, notas de crédito y los 5 clientes que más compraron. Solo cuenta facturas autorizadas y no anuladas.',
    permisos: ['facturacion.ver', 'estadisticas.ver'],
    inputSchema: { type: 'object', properties: { ...PROP_FECHAS } },
    async ejecutar(args, { db, empresa }) {
      const { desde, hasta, where: fecha } = rango(args);
      const [facturas, ncs] = await Promise.all([
        db.facturas.findMany({
          where: { empresaId: empresa.id, fechaEmision: fecha, estadoSri: { in: [...ESTADOS_VALIDOS, 'RECHAZADO', 'ANULADO'] } },
          select: { subtotal0: true, subtotal5: true, subtotal12: true, subtotal15: true, subtotalNoObjetoIva: true, totalIva: true, importeTotal: true, pagos: true, anulada: true, estadoSri: true, identificacionComprador: true, razonSocialComprador: true },
        }),
        db.notas_credito.aggregate({
          where: { empresaId: empresa.id, fechaEmision: fecha, estadoSri: 'AUTORIZADO', anulada: false },
          _count: { _all: true }, _sum: { importeTotal: true },
        }),
      ]);
      const { totales, grupos } = resumenVentas(facturas);
      const porCliente = new Map();
      for (const f of facturas) {
        if (f.anulada || !ESTADOS_VALIDOS.includes(f.estadoSri)) continue;
        const k = f.identificacionComprador;
        const c = porCliente.get(k) || { identificacion: k, cliente: f.razonSocialComprador, facturas: 0, total: 0 };
        c.facturas += 1; c.total += n(f.importeTotal);
        porCliente.set(k, c);
      }
      const pendientesSri = await db.facturas.count({
        where: { empresaId: empresa.id, fechaEmision: fecha, anulada: false, estadoSri: { in: ESTADOS_PENDIENTES } },
      });
      return {
        periodo: { desde, hasta },
        ventas: totales,
        porFormaDeCobro: grupos.map(({ etiqueta, facturas: f, total }) => ({ formaDeCobro: etiqueta, facturas: f, total })),
        notasDeCredito: { cantidad: ncs._count._all, total: r2(ncs._sum.importeTotal) },
        ventasNetas: r2(totales.total - n(ncs._sum.importeTotal)),
        facturasPendientesDeAutorizacionSri: pendientesSri,
        topClientes: [...porCliente.values()].sort((a, b) => b.total - a.total).slice(0, 5).map((c) => ({ ...c, total: r2(c.total) })),
      };
    },
  },
  {
    name: 'listar_facturas',
    title: 'Listar facturas emitidas',
    description: 'Lista facturas de venta por rango de fechas, cliente (nombre o cédula/RUC) y estado en el SRI (AUTORIZADO, RECHAZADO, PENDIENTE, ANULADA). Devuelve número, fecha, cliente, total, estado y si está cobrada.',
    permisos: ['facturacion.ver'],
    inputSchema: {
      type: 'object',
      properties: {
        ...PROP_FECHAS,
        cliente: { type: 'string', description: 'Nombre, cédula o RUC del cliente (búsqueda parcial).' },
        estado: { type: 'string', enum: ['AUTORIZADO', 'RECHAZADO', 'PENDIENTE', 'ANULADA'], description: 'Filtrar por estado.' },
        limite: { type: 'integer', minimum: 1, maximum: 50, description: 'Máximo de facturas (por defecto 20).' },
      },
    },
    async ejecutar(args, { db, empresa }) {
      const { desde, hasta, where: fecha } = rango(args);
      const where = { empresaId: empresa.id, fechaEmision: fecha };
      const cliente = texto(args.cliente);
      if (cliente) {
        where.OR = [
          { razonSocialComprador: { contains: cliente, mode: 'insensitive' } },
          { identificacionComprador: { contains: cliente } },
        ];
      }
      if (args.estado === 'ANULADA') where.anulada = true;
      else if (args.estado === 'AUTORIZADO') Object.assign(where, { anulada: false, estadoSri: { in: ESTADOS_VALIDOS } });
      else if (args.estado === 'RECHAZADO') Object.assign(where, { anulada: false, estadoSri: 'RECHAZADO' });
      else if (args.estado === 'PENDIENTE') Object.assign(where, { anulada: false, estadoSri: { in: ESTADOS_PENDIENTES } });
      const limite = limiteArg(args.limite, 20, 50);
      const [total, filas] = await Promise.all([
        db.facturas.count({ where }),
        db.facturas.findMany({
          where, take: limite, orderBy: { fechaEmision: 'desc' },
          select: { numeroFactura: true, fechaEmision: true, razonSocialComprador: true, identificacionComprador: true, importeTotal: true, estadoSri: true, anulada: true, cobrada: true },
        }),
      ]);
      return {
        periodo: { desde, hasta },
        totalEncontradas: total,
        mostradas: filas.length,
        facturas: filas.map((f) => ({
          numero: f.numeroFactura, fecha: fechaISO(f.fechaEmision), cliente: f.razonSocialComprador,
          identificacion: f.identificacionComprador, total: r2(f.importeTotal),
          estado: f.anulada ? 'ANULADA' : f.estadoSri, cobrada: f.cobrada,
        })),
      };
    },
  },
  {
    name: 'estado_factura',
    title: 'Estado de una factura',
    description: 'Estado completo de una factura de venta: autorización del SRI (con los mensajes de error si fue rechazada), envío por correo al cliente, anulación, cobros, notas de crédito y saldo pendiente. Busca por número (001-001-000000123 o solo el secuencial 123) o por clave de acceso de 49 dígitos.',
    permisos: ['facturacion.ver'],
    inputSchema: {
      type: 'object',
      properties: { numero: { type: 'string', description: 'Número de factura, secuencial o clave de acceso.' } },
      required: ['numero'],
    },
    async ejecutar(args, { db, empresa }) {
      const valor = texto(args.numero).replace(/\s/g, '');
      if (!valor) throw new ErrorHerramienta('Indica el número de factura o la clave de acceso.');
      let where;
      if (/^\d{49}$/.test(valor)) where = { claveAcceso: valor };
      else if (/^\d{3}-\d{3}-\d{1,9}$/.test(valor)) {
        const [e, p, s] = valor.split('-');
        where = { establecimiento: e, puntoEmision: p, secuencial: s.padStart(9, '0') };
      } else if (/^\d{1,9}$/.test(valor)) where = { secuencial: valor.padStart(9, '0') };
      else throw new ErrorHerramienta('Formato no reconocido. Usa 001-001-000000123, el secuencial (123) o la clave de acceso.');
      const facturas = await db.facturas.findMany({ where: { empresaId: empresa.id, ...where }, orderBy: { fechaEmision: 'desc' }, take: 5 });
      if (!facturas.length) return { encontrada: false, mensaje: `No hay ninguna factura ${valor} en esta empresa.` };
      if (facturas.length > 1) {
        return {
          encontrada: false,
          mensaje: 'Hay varias facturas con ese secuencial (distintos puntos de emisión). Indica el número completo.',
          opciones: facturas.map((f) => ({ numero: f.numeroFactura, fecha: fechaISO(f.fechaEmision), cliente: f.razonSocialComprador })),
        };
      }
      const f = facturas[0];
      const s = (await saldosFacturas(db, empresa.id, [f.id])).get(f.id) || { cobrado: 0, nc: 0 };
      const mensajes = Array.isArray(f.mensajesSri) ? f.mensajesSri : (f.mensajesSri ? [f.mensajesSri] : []);
      return {
        encontrada: true,
        numero: f.numeroFactura,
        fecha: fechaISO(f.fechaEmision),
        cliente: { nombre: f.razonSocialComprador, identificacion: f.identificacionComprador, email: f.emailComprador || null },
        montos: { subtotalSinIva: r2(n(f.subtotal0) + n(f.subtotalNoObjetoIva)), subtotalConIva: r2(n(f.subtotal5) + n(f.subtotal12) + n(f.subtotal15)), iva: r2(f.totalIva), total: r2(f.importeTotal) },
        sri: {
          estado: f.estadoSri,
          numeroAutorizacion: f.numeroAutorizacion || null,
          fechaAutorizacion: f.fechaAutorizacion || null,
          claveAcceso: f.claveAcceso,
          mensajes: mensajes.slice(0, 5),
        },
        correo: { estado: f.correoEstado || 'NO_ENVIADO', destinatario: f.correoDestinatario || null, enviadoEn: f.correoEnviadoEn || null, error: f.correoError || null },
        anulacion: f.anulada ? { anulada: true, modo: f.anulacionModo || null, motivo: f.motivoAnulacion || null } : { anulada: false },
        cobro: {
          cobrado: r2(s.cobrado), notasDeCredito: r2(s.nc),
          saldoPendiente: f.anulada || await motivoSinCobro(db, f) ? 0 : Math.max(0, r2(n(f.importeTotal) - s.cobrado - s.nc)),
        },
      };
    },
  },
  {
    name: 'buscar_clientes',
    title: 'Buscar clientes',
    description: 'Busca clientes por nombre, cédula o RUC y devuelve sus datos de contacto y el saldo pendiente de cobro.',
    permisos: ['facturacion.ver', 'cxc.ver', 'clientes.gestionar'],
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Nombre, cédula o RUC (búsqueda parcial).' },
        limite: { type: 'integer', minimum: 1, maximum: 30, description: 'Máximo de resultados (por defecto 10).' },
      },
      required: ['texto'],
    },
    async ejecutar(args, { db, empresa }) {
      const t = texto(args.texto);
      if (t.length < 2) throw new ErrorHerramienta('Escribe al menos 2 caracteres para buscar.');
      const clientes = await db.clientes.findMany({
        where: {
          empresaId: empresa.id, activo: true,
          OR: [
            { razonSocial: { contains: t, mode: 'insensitive' } },
            { nombreComercial: { contains: t, mode: 'insensitive' } },
            { identificacion: { contains: t } },
          ],
        },
        take: limiteArg(args.limite, 10, 30), orderBy: { razonSocial: 'asc' },
        select: { id: true, identificacion: true, razonSocial: true, nombreComercial: true, email: true, telefono: true, direccion: true },
      });
      const saldos = await saldoPendientePorCliente(db, empresa.id, clientes.map((c) => c.id));
      return {
        encontrados: clientes.length,
        clientes: clientes.map(({ id, ...c }) => ({ ...c, saldoPendiente: r2(saldos.get(id) || 0) })),
      };
    },
  },
  {
    name: 'cuentas_por_cobrar',
    title: 'Cuentas por cobrar',
    description: 'Sin parámetros: los clientes que más deben y el total por cobrar. Con "cliente" (cédula o RUC exactos): el estado de cuenta de ese cliente con cada factura pendiente.',
    permisos: ['cxc.ver'],
    inputSchema: {
      type: 'object',
      properties: {
        cliente: { type: 'string', description: 'Cédula o RUC del cliente (opcional).' },
        limite: { type: 'integer', minimum: 1, maximum: 50, description: 'Cuántos clientes mostrar (por defecto 15).' },
      },
    },
    async ejecutar(args, { db, empresa }) {
      const ident = texto(args.cliente);
      if (ident) {
        const cliente = await db.clientes.findFirst({ where: { empresaId: empresa.id, identificacion: ident }, select: { id: true, razonSocial: true, identificacion: true } });
        if (!cliente) return { encontrado: false, mensaje: `No hay un cliente con identificación ${ident}. Usa buscar_clientes si no tienes el número exacto.` };
        const ec = await estadoCuentaCliente(db, empresa.id, cliente.id);
        return { encontrado: true, cliente: cliente.razonSocial, identificacion: cliente.identificacion, ...ec };
      }
      const conDeuda = await db.facturas.findMany({
        where: { empresaId: empresa.id, anulada: false, cobrada: false, estadoSri: { in: ESTADOS_VALIDOS }, clienteId: { not: null } },
        distinct: ['clienteId'], select: { clienteId: true }, take: 5000,
      });
      const saldos = await saldoPendientePorCliente(db, empresa.id, conDeuda.map((f) => f.clienteId));
      const orden = [...saldos.entries()].sort((a, b) => b[1] - a[1]);
      const top = orden.slice(0, limiteArg(args.limite, 15, 50));
      const datos = await db.clientes.findMany({ where: { id: { in: top.map(([id]) => id) } }, select: { id: true, razonSocial: true, identificacion: true, telefono: true } });
      const porId = new Map(datos.map((c) => [c.id, c]));
      return {
        totalPorCobrar: r2(orden.reduce((s, [, v]) => s + v, 0)),
        clientesConSaldo: orden.length,
        mayoresDeudores: top.map(([id, saldo]) => ({ cliente: porId.get(id)?.razonSocial, identificacion: porId.get(id)?.identificacion, telefono: porId.get(id)?.telefono || null, saldo })),
      };
    },
  },
  {
    name: 'buscar_productos',
    title: 'Buscar productos',
    description: 'Busca productos o servicios por nombre o código (principal o de barras) y devuelve precio, IVA y existencias.',
    permisos: ['productos.ver', 'pos.usar', 'facturacion.emitir'],
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Nombre o código del producto.' },
        limite: { type: 'integer', minimum: 1, maximum: 50, description: 'Máximo de resultados (por defecto 15).' },
      },
      required: ['texto'],
    },
    async ejecutar(args, { db, empresa }) {
      const t = texto(args.texto);
      if (!t) throw new ErrorHerramienta('Escribe el nombre o el código del producto.');
      const productos = await db.productos_servicios.findMany({
        where: {
          empresaId: empresa.id, activo: true,
          OR: [
            { nombre: { contains: t, mode: 'insensitive' } },
            { codigoPrincipal: { contains: t, mode: 'insensitive' } },
            { codigoAuxiliar: { contains: t, mode: 'insensitive' } },
          ],
        },
        take: limiteArg(args.limite, 15, 50), orderBy: { nombre: 'asc' },
        select: { codigoPrincipal: true, codigoAuxiliar: true, nombre: true, precioUnitario: true, tarifaIva: true, unidadMedida: true, inventariable: true, stockActual: true, stockMinimo: true },
      });
      return {
        encontrados: productos.length,
        productos: productos.map((p) => ({
          codigo: p.codigoPrincipal, codigoBarras: p.codigoAuxiliar || null, nombre: p.nombre,
          precioSinIva: r2(p.precioUnitario), ivaPorcentaje: p.tarifaIva,
          precioConIva: r2(n(p.precioUnitario) * (1 + n(p.tarifaIva) / 100)),
          unidad: p.unidadMedida,
          stock: p.inventariable ? n(p.stockActual) : 'no controla inventario',
          stockBajo: p.inventariable && n(p.stockMinimo) > 0 && n(p.stockActual) <= n(p.stockMinimo),
        })),
      };
    },
  },
  {
    name: 'productos_stock_bajo',
    title: 'Productos con stock bajo',
    description: 'Productos inventariables cuyo stock está en el mínimo configurado o por debajo (para reponer). Ordenados por los más urgentes.',
    permisos: ['inventario.ver', 'productos.ver'],
    inputSchema: {
      type: 'object',
      properties: { limite: { type: 'integer', minimum: 1, maximum: 100, description: 'Máximo de productos (por defecto 30).' } },
    },
    async ejecutar(args, { db, empresa }) {
      const productos = await db.productos_servicios.findMany({
        where: { empresaId: empresa.id, activo: true, inventariable: true, stockMinimo: { gt: 0 } },
        select: { codigoPrincipal: true, nombre: true, stockActual: true, stockMinimo: true, unidadMedida: true, costoUnitario: true },
        take: 10000,
      });
      const bajos = productos
        .filter((p) => n(p.stockActual) <= n(p.stockMinimo))
        .map((p) => ({
          codigo: p.codigoPrincipal, nombre: p.nombre, stock: n(p.stockActual), minimo: n(p.stockMinimo), unidad: p.unidadMedida,
          faltaParaElMinimo: r2(n(p.stockMinimo) - n(p.stockActual)), costoUnitario: r2(p.costoUnitario),
        }))
        .sort((a, b) => (a.stock / a.minimo) - (b.stock / b.minimo));
      return { productosConStockBajo: bajos.length, productos: bajos.slice(0, limiteArg(args.limite, 30, 100)) };
    },
  },
  {
    name: 'resumen_compras',
    title: 'Resumen de compras del período',
    description: 'Compras (facturas de proveedores) en un rango de fechas: totales, IVA pagado, cuántas cuentan para la declaración (F104/F101), cuántas esperan el check del contador y cuántas no cuentan, y los proveedores principales. Opcional: filtrar por proveedor (nombre o RUC).',
    permisos: ['compras.gestionar', 'tributario.reportes', 'contabilidad.ver'],
    inputSchema: {
      type: 'object',
      properties: { ...PROP_FECHAS, proveedor: { type: 'string', description: 'Nombre o RUC del proveedor (opcional).' } },
    },
    async ejecutar(args, { db, empresa }) {
      const { desde, hasta } = rango(args);
      const filtro = { fechaDesde: desde, fechaHasta: hasta, proveedor: texto(args.proveedor) };
      const where = construirWhereCompras(filtro, empresa.id);
      const contar = (declaracion) => db.facturas_compra.count({ where: construirWhereCompras({ ...filtro, declaracion }, empresa.id) });
      const [compras, cuentan, pendientes, noCuentan] = await Promise.all([
        db.facturas_compra.findMany({
          where, take: 20000,
          select: { identificacionProveedor: true, razonSocialProveedor: true, subtotal0: true, subtotal5: true, subtotal12: true, subtotal15: true, subtotalNoObjeto: true, subtotalExento: true, totalIva: true, importeTotal: true, anulada: true },
        }),
        contar('CUENTA'), contar('PENDIENTE'), contar('NO_CUENTA'),
      ]);
      const tot = { facturas: 0, base0: 0, baseIva: 0, iva: 0, total: 0 };
      const prov = new Map();
      for (const c of compras) {
        if (c.anulada) continue;
        tot.facturas += 1;
        tot.base0 += n(c.subtotal0) + n(c.subtotalNoObjeto) + n(c.subtotalExento);
        tot.baseIva += n(c.subtotal5) + n(c.subtotal12) + n(c.subtotal15);
        tot.iva += n(c.totalIva); tot.total += n(c.importeTotal);
        const p = prov.get(c.identificacionProveedor) || { ruc: c.identificacionProveedor, proveedor: c.razonSocialProveedor, facturas: 0, total: 0 };
        p.facturas += 1; p.total += n(c.importeTotal);
        prov.set(c.identificacionProveedor, p);
      }
      return {
        periodo: { desde, hasta },
        compras: { facturas: tot.facturas, base0: r2(tot.base0), baseIva: r2(tot.baseIva), ivaPagado: r2(tot.iva), total: r2(tot.total) },
        declaracion: { cuentan, faltaCheckDelContador: pendientes, noCuentan },
        nota: pendientes > 0 ? 'Hay compras facturadas a cédula que no cuentan en la declaración hasta que el contador las apruebe (Compras → filtro Declaración → ⏳ Falta check).' : undefined,
        principalesProveedores: [...prov.values()].sort((a, b) => b.total - a.total).slice(0, 8).map((p) => ({ ...p, total: r2(p.total) })),
      };
    },
  },
  {
    name: 'compras_por_revisar',
    title: 'Compras que esperan el check del contador',
    description: 'Facturas de compra emitidas a cédula (desde 2026) que el contador todavía no aprobó, agrupadas por proveedor. No cuentan en la declaración hasta aprobarlas desde la pantalla Compras.',
    permisos: ['compras.gestionar', 'tributario.reportes', 'contabilidad.ver'],
    inputSchema: { type: 'object', properties: { desde: PROP_FECHAS.desde, hasta: PROP_FECHAS.hasta } },
    async ejecutar(args, { db, empresa }) {
      const filtro = { declaracion: 'PENDIENTE' };
      if (args.desde || args.hasta) Object.assign(filtro, { fechaDesde: rango(args).desde, fechaHasta: rango(args).hasta });
      const filas = await db.facturas_compra.findMany({
        where: construirWhereCompras(filtro, empresa.id), take: 20000,
        select: { identificacionProveedor: true, razonSocialProveedor: true, importeTotal: true, totalIva: true, fechaEmision: true, receptorEsRuc: true, aprobadaPorContador: true, anulada: true, esGastoPersonal: true },
      });
      const prov = new Map();
      for (const c of filas) {
        if (estadoDeclaracionCompra(c) !== 'PENDIENTE') continue;
        const p = prov.get(c.identificacionProveedor) || { ruc: c.identificacionProveedor, proveedor: c.razonSocialProveedor, facturas: 0, total: 0, iva: 0, desde: c.fechaEmision, hasta: c.fechaEmision };
        p.facturas += 1; p.total += n(c.importeTotal); p.iva += n(c.totalIva);
        if (c.fechaEmision < p.desde) p.desde = c.fechaEmision;
        if (c.fechaEmision > p.hasta) p.hasta = c.fechaEmision;
        prov.set(c.identificacionProveedor, p);
      }
      const lista = [...prov.values()].sort((a, b) => b.total - a.total)
        .map((p) => ({ ...p, total: r2(p.total), iva: r2(p.iva), desde: fechaISO(p.desde), hasta: fechaISO(p.hasta) }));
      return {
        facturasPendientes: lista.reduce((s, p) => s + p.facturas, 0),
        ivaQueNoSeEstaUsando: r2(lista.reduce((s, p) => s + p.iva, 0)),
        porProveedor: lista,
        comoAprobar: 'Con una clave que permite acciones: preparar_aprobacion_compras (por proveedor o fechas) y luego confirmar. '
          + 'En AELA: Compras → buscar el RUC del proveedor → casilla del encabezado → "Seleccionar las N facturas del filtro" → ✅ Aprobar para declaración.',
      };
    },
  },
];

const TODAS = [...HERRAMIENTAS, ...HERRAMIENTAS_ACCION];

const puedeUsar = (h, usuario, clave) => (!h.accion || clave?.permiteAcciones === true)
  && (!h.permisos || h.permisos[h.todosLosPermisos ? 'every' : 'some']((p) => tienePermiso(usuario.rol, p, usuario.permisosExtra)));

function herramientasPara(usuario, clave) {
  return TODAS.filter((h) => puedeUsar(h, usuario, clave)).map((h) => ({
    name: h.name,
    title: h.title,
    description: h.description,
    inputSchema: h.inputSchema,
    annotations: h.accion
      ? { title: h.title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
      : { title: h.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }));
}

const INSTRUCCIONES = 'AELA ERP (Ecuador): facturación electrónica SRI, compras, inventario y cobros. '
  + 'Consultas de solo lectura; si la clave lo permite, preparar_proforma y preparar_cobro crean operaciones PENDIENTES que '
  + 'solo se ejecutan con confirmar_operacion DESPUÉS de que la persona apruebe el resumen. Montos en USD. Fechas en formato AAAA-MM-DD; si no se indican, se usa el mes en curso. '
  + 'Empieza con info_empresa para saber qué empresa estás consultando.';

const respuesta = (id, result) => ({ jsonrpc: '2.0', id, result });
const errorRpc = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function llamarHerramienta(params, ctx) {
  const nombre = params?.name;
  const h = TODAS.find((x) => x.name === nombre);
  if (!h) return { error: [-32602, `Herramienta desconocida: ${nombre}`] };
  if (h.accion && !ctx.clave?.permiteAcciones) {
    return { result: { content: [{ type: 'text', text: 'Esta clave es de solo lectura. Para preparar proformas o cobros, crea en AELA → 🤖 Asistente IA una clave con "Permitir acciones con confirmación".' }], isError: true } };
  }
  if (!puedeUsar(h, ctx.usuario, ctx.clave)) {
    return { result: { content: [{ type: 'text', text: `Tu rol (${ctx.usuario.rol}) no tiene permiso para "${h.title}".` }], isError: true } };
  }
  try {
    const datos = await h.ejecutar(params.arguments || {}, ctx);
    return { result: { content: [{ type: 'text', text: JSON.stringify(datos, null, 2) }], structuredContent: datos, isError: false } };
  } catch (e) {
    if (e instanceof ErrorHerramienta || e instanceof ErrorAccion || (e.status && e.status < 500)) return { result: { content: [{ type: 'text', text: e.message }], isError: true } };
    console.error(`[mcp] ${nombre}:`, e.message);
    return { result: { content: [{ type: 'text', text: 'No se pudo completar la consulta en AELA. Intenta de nuevo en unos minutos.' }], isError: true } };
  }
}

/** Procesa UN mensaje JSON-RPC. Devuelve la respuesta o null (notificaciones). */
async function procesarMensaje(msg, ctx) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return msg && typeof msg === 'object' && ('result' in msg || 'error' in msg) ? null : errorRpc(msg?.id, -32600, 'Solicitud JSON-RPC inválida');
  }
  const esNotificacion = msg.id === undefined || msg.id === null;
  if (esNotificacion) return null;
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize': {
      const pedida = params?.protocolVersion;
      return respuesta(id, {
        protocolVersion: VERSIONES.includes(pedida) ? pedida : VERSIONES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVIDOR,
        instructions: INSTRUCCIONES,
      });
    }
    case 'ping':
      return respuesta(id, {});
    case 'tools/list':
      return respuesta(id, { tools: herramientasPara(ctx.usuario, ctx.clave) });
    case 'tools/call': {
      const r = await llamarHerramienta(params, ctx);
      return r.error ? errorRpc(id, r.error[0], r.error[1]) : respuesta(id, r.result);
    }
    case 'resources/list':
      return respuesta(id, { resources: [] });
    case 'prompts/list':
      return respuesta(id, { prompts: [] });
    default:
      return errorRpc(id, -32601, `Método no soportado: ${method}`);
  }
}

/** Cuerpo HTTP (mensaje o lote) → { status, body } */
async function procesarCuerpo(cuerpo, ctx) {
  if (Array.isArray(cuerpo)) {
    if (!cuerpo.length) return { status: 400, body: errorRpc(null, -32600, 'Lote vacío') };
    const salidas = (await Promise.all(cuerpo.slice(0, 20).map((m) => procesarMensaje(m, ctx)))).filter(Boolean);
    return salidas.length ? { status: 200, body: salidas } : { status: 202, body: null };
  }
  const salida = await procesarMensaje(cuerpo, ctx);
  return salida ? { status: 200, body: salida } : { status: 202, body: null };
}

module.exports = { VERSIONES, HERRAMIENTAS, herramientasPara, procesarMensaje, procesarCuerpo, rango, hoyEcuador };

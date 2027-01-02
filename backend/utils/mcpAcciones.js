// ============================================================
//  Acciones del asistente IA (MCP fase 2) — SIEMPRE con confirmación.
//
//  Flujo en dos pasos:
//    1. preparar_proforma / preparar_cobro: valida todo, calcula y guarda la
//       operación como PENDIENTE (no crea nada). Devuelve el resumen y un
//       código de confirmación que vence en 15 minutos.
//    2. confirmar_operacion { codigo }: solo después de que la persona diga
//       que sí. Se ejecuta una única vez, con la misma lógica que las
//       pantallas (utils/proformas.js, utils/cobrosCliente.js), y queda en
//       auditoría y en el historial de la pantalla "Asistente IA".
//
//  Requisitos: la clave debe tener "permitir acciones" activado y el rol del
//  usuario el permiso de la pantalla equivalente. El código solo lo puede
//  confirmar la misma clave que lo preparó.
// ============================================================
const crypto = require('crypto');
const { tienePermiso } = require('./roles');
const { calcularTotales, crearProforma, vincularFacturaAProforma } = require('./proformas');
const { tieneCertificado } = require('./certUtils');
const { validarDatosCobro, saldoFactura, registrarCobroFactura } = require('./cobrosCliente');
const { obtenerConfiguracionSistemaOperativa } = require('./configuracionSistema');
const { motivoSinCobro } = require('./cuentasPorCobrar');
const { construirWhereCompras, aplicarCambioLote, MAX_LOTE } = require('./comprasFiltro');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Envío de la proforma: misma función que el botón "Enviar por correo" de la
// pantalla (routes/proformas.js). Se carga al usarla para no acoplar el arranque.
const enviarProforma = (...a) => require('../routes/proformas').enviarProformaPorCorreo(...a);

const MINUTOS_VIGENCIA = 15;
const MAX_ITEMS = 50;

class ErrorAccion extends Error {}

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const txt = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const hoyEc = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);

// Tablas mcp_operaciones y columna permiteAcciones: SQL_TABLA en utils/mcpTokens.js.

// Letras/dígitos sin ambigüedades (sin 0/O, 1/I/L).
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function nuevoCodigo() {
  const bytes = crypto.randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i += 1) s += ALFABETO[bytes[i] % ALFABETO.length];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

function inferirTipoIdentificacion(ident) {
  if (ident === '9999999999999') return '07';
  if (/^\d{13}$/.test(ident)) return '04';
  if (/^\d{10}$/.test(ident)) return '05';
  return '06';
}

// Con una lista de permisos se exigen todos.
const permite = (usuario, permiso) => [].concat(permiso).every((p) => tienePermiso(usuario.rol, p, usuario.permisosExtra));

async function exigirModuloCobros(empresa) {
  const plan = empresa.plan || process.env.AELA_EDITION || 'pro';
  if (plan === 'lite') throw new ErrorAccion('Los cobros de cartera no están disponibles en AELA Lite.');
  const config = await obtenerConfiguracionSistemaOperativa(empresa.id);
  if (!config?.contabilidadHabilitada) throw new ErrorAccion('El módulo de contabilidad/cartera está deshabilitado en la configuración del sistema.');
}

// ─── Preparar proforma ──────────────────────────────────────────────────────
async function resolverItem(db, empresaId, item, i) {
  const etiqueta = `Ítem ${i + 1}`;
  const cantidad = n(item.cantidad ?? 1);
  if (!(cantidad > 0)) throw new ErrorAccion(`${etiqueta}: la cantidad debe ser mayor a 0.`);
  const buscado = txt(item.producto, 100);
  let producto = null;
  if (buscado) {
    producto = await db.productos_servicios.findFirst({
      where: { empresaId, activo: true, OR: [{ codigoPrincipal: { equals: buscado, mode: 'insensitive' } }, { codigoAuxiliar: buscado }] },
    });
    if (!producto) {
      const parecidos = await db.productos_servicios.findMany({
        where: { empresaId, activo: true, nombre: { contains: buscado, mode: 'insensitive' } },
        take: 6, orderBy: { nombre: 'asc' },
        select: { codigoPrincipal: true, nombre: true, precioUnitario: true },
      });
      if (parecidos.length === 1) [producto] = await db.productos_servicios.findMany({ where: { empresaId, codigoPrincipal: parecidos[0].codigoPrincipal }, take: 1 });
      else if (parecidos.length > 1) {
        throw new ErrorAccion(`${etiqueta}: "${buscado}" coincide con varios productos. Indica el código de uno: `
          + parecidos.map((p) => `${p.codigoPrincipal} (${p.nombre}, $${r2(p.precioUnitario)})`).join('; '));
      }
    }
  }
  if (!producto && !(item.precio !== undefined && txt(item.descripcion || buscado))) {
    throw new ErrorAccion(`${etiqueta}: no encontré el producto "${buscado}". Usa buscar_productos, o envía descripcion y precio para una línea libre.`);
  }
  const precio = item.precio !== undefined && item.precio !== null ? n(item.precio) : n(producto.precioUnitario);
  if (!(precio > 0)) throw new ErrorAccion(`${etiqueta}: el precio debe ser mayor a 0.`);
  const descuento = r2(item.descuento || 0);
  if (descuento < 0 || descuento > cantidad * precio) throw new ErrorAccion(`${etiqueta}: el descuento (en dólares) no puede ser negativo ni mayor al subtotal de la línea.`);
  const iva = producto ? producto.tarifaIva : (item.iva === undefined ? 15 : parseInt(item.iva, 10));
  if (![0, 5, 15].includes(iva)) throw new ErrorAccion(`${etiqueta}: el IVA debe ser 0, 5 o 15.`);
  return {
    codigoPrincipal: producto?.codigoPrincipal || '',
    descripcion: txt(item.descripcion, 300) || producto?.nombre || buscado,
    cantidad: String(cantidad),
    precioUnitario: String(r2(precio) === precio ? precio : Number(precio.toFixed(4))),
    descuento: String(descuento),
    ivaPorcentaje: iva,
  };
}

async function prepararProforma(args, { db, empresa }) {
  const items = Array.isArray(args.items) ? args.items : [];
  if (!items.length) throw new ErrorAccion('Incluye al menos un ítem en "items".');
  if (items.length > MAX_ITEMS) throw new ErrorAccion(`Máximo ${MAX_ITEMS} ítems por proforma.`);

  const ident = txt(args.cliente, 20) || '9999999999999';
  const cliente = ident === '9999999999999' ? null
    : await db.clientes.findFirst({ where: { empresaId: empresa.id, identificacion: ident, activo: true } });
  const razonSocial = cliente?.razonSocial || txt(args.nombreCliente, 300) || (ident === '9999999999999' ? 'CONSUMIDOR FINAL' : '');
  if (!razonSocial) throw new ErrorAccion(`El cliente ${ident} no está registrado: envía también "nombreCliente".`);

  const detalles = [];
  for (let i = 0; i < items.length; i += 1) detalles.push(await resolverItem(db, empresa.id, items[i] || {}, i));
  const totales = calcularTotales(detalles);
  const dias = Math.min(Math.max(parseInt(args.diasVigencia, 10) || 15, 1), 180);
  const desde = hoyEc();
  const hasta = new Date(new Date(desde).getTime() + dias * 86400000).toISOString().slice(0, 10);

  const datos = {
    tipoIdentificacion: cliente?.tipoIdentificacion || inferirTipoIdentificacion(ident),
    identificacion: ident, razonSocial,
    direccion: cliente?.direccion || null, email: cliente?.email || null, telefono: cliente?.telefono || null,
    clienteId: cliente?.id || null,
    detalles,
    observaciones: [txt(args.observaciones, 900), 'Preparada con el asistente IA.'].filter(Boolean).join(' '),
    vigenciaDesde: desde, vigenciaHasta: hasta,
    formaPago: txt(args.formaPago, 60) || null,
  };
  const enviarA = txt(args.enviarA, 150);
  if (enviarA) {
    if (!EMAIL_RE.test(enviarA)) throw new ErrorAccion(`"${enviarA}" no parece un correo válido.`);
    datos.enviarA = enviarA;
  }
  const resumen = {
    accion: enviarA ? 'Crear proforma en borrador y enviarla por correo' : 'Crear proforma (cotización) en borrador',
    cliente: `${razonSocial} (${ident})${cliente ? '' : ' — no registrado en clientes'}`,
    lineas: detalles.map((d) => `${d.cantidad} × ${d.descripcion} a $${d.precioUnitario}${n(d.descuento) ? ` (desc. $${d.descuento})` : ''} · IVA ${d.ivaPorcentaje}%`),
    subtotalSinIva: r2(totales.subtotal0), subtotalConIva: r2(totales.subtotal5 + totales.subtotal15),
    descuento: totales.totalDescuento, iva: totales.totalIva, total: totales.importeTotal,
    vigencia: `${desde} a ${hasta}`,
    ...(enviarA ? { seEnviaraA: enviarA } : {}),
    nota: 'No es un comprobante tributario: no se envía al SRI. Se podrá editar, enviar o convertir en factura desde AELA.',
  };
  return { tipo: 'PROFORMA', datos, resumen };
}

// Cuenta bancaria donde ingresa el dinero (transferencia/tarjeta), por nombre,
// banco o número de cuenta. Debe coincidir exactamente una.
async function resolverBanco(db, empresaId, valor) {
  const cuentas = await db.bancos.findMany({ where: { empresaId, activo: true }, select: { id: true, nombre: true, banco: true, numeroCuenta: true } });
  const b = txt(valor, 100).toLowerCase();
  const coinciden = b ? cuentas.filter((c) => [c.nombre, c.banco, c.numeroCuenta].some((v) => String(v || '').toLowerCase().includes(b))) : [];
  if (coinciden.length !== 1) {
    const lista = cuentas.map((c) => `"${c.nombre}" (cta. ${c.numeroCuenta})`).join('; ') || 'no hay cuentas bancarias registradas';
    throw new ErrorAccion(`${b ? 'No identifiqué una única cuenta con ese dato.' : 'Indica en "banco" la cuenta donde ingresó el dinero.'} Cuentas disponibles: ${lista}.`);
  }
  return coinciden[0];
}

// ─── Preparar cobro ─────────────────────────────────────────────────────────
async function prepararCobro(args, { db, empresa }) {
  await exigirModuloCobros(empresa);
  const numero = txt(args.factura, 20).replace(/\s/g, '');
  let where;
  if (/^\d{3}-\d{3}-\d{1,9}$/.test(numero)) {
    const [e, p, s] = numero.split('-');
    where = { establecimiento: e, puntoEmision: p, secuencial: s.padStart(9, '0') };
  } else if (/^\d{1,9}$/.test(numero)) where = { secuencial: numero.padStart(9, '0') };
  else throw new ErrorAccion('Indica la factura como 001-001-000000123 o solo el secuencial (123).');
  const facturas = await db.facturas.findMany({ where: { empresaId: empresa.id, ...where }, take: 5 });
  if (!facturas.length) throw new ErrorAccion(`No existe la factura ${numero}.`);
  if (facturas.length > 1) throw new ErrorAccion(`Hay varias facturas con ese secuencial: ${facturas.map((f) => f.numeroFactura).join(', ')}. Indica el número completo.`);
  const f = facturas[0];
  if (f.anulada) throw new ErrorAccion(`La factura ${f.numeroFactura} está anulada.`);
  if (f.estadoSri !== 'AUTORIZADO') throw new ErrorAccion(`La factura ${f.numeroFactura} no está autorizada por el SRI (estado ${f.estadoSri}).`);

  const sinCobro = await motivoSinCobro(db, f);
  if (sinCobro) throw new ErrorAccion(sinCobro);
  const saldo = await saldoFactura(db, empresa.id, f.id, f.importeTotal);
  if (saldo <= 0.009) throw new ErrorAccion(`La factura ${f.numeroFactura} ya está cobrada por completo.`);
  const monto = args.monto === undefined || args.monto === null || args.monto === '' ? saldo : r2(args.monto);
  if (monto > saldo + 0.01) throw new ErrorAccion(`El monto ($${monto}) excede el saldo pendiente ($${saldo}).`);

  const metodo = txt(args.metodo, 20).toLowerCase() || 'efectivo';
  if (!['efectivo', 'transferencia', 'tarjeta'].includes(metodo)) {
    throw new ErrorAccion('Método no soportado por el asistente: usa efectivo, transferencia o tarjeta (los cheques se registran desde AELA).');
  }
  const banco = metodo === 'efectivo' ? null : await resolverBanco(db, empresa.id, args.banco);
  const fecha = args.fecha ? txt(args.fecha, 10) : hoyEc();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(new Date(fecha).getTime())) throw new ErrorAccion('"fecha" debe tener el formato AAAA-MM-DD.');
  if (fecha > hoyEc()) throw new ErrorAccion('La fecha del cobro no puede ser futura.');
  await validarDatosCobro(db, { empresaId: empresa.id, facturaId: f.id, monto, metodoPago: metodo, bancoId: banco?.id || null });

  const datos = {
    facturaId: f.id, monto, metodoPago: metodo, bancoId: banco?.id || null, fecha,
    referencia: txt(args.referencia, 100) || null,
  };
  const resumen = {
    accion: 'Registrar cobro de cliente (genera recibo y asiento contable)',
    factura: `${f.numeroFactura} — ${f.razonSocialComprador} (${f.identificacionComprador})`,
    totalFactura: r2(f.importeTotal),
    saldoAntes: saldo,
    monto,
    saldoDespues: r2(saldo - monto),
    metodo: metodo + (banco ? ` → ${banco.nombre} (cta. ${banco.numeroCuenta})` : ''),
    fecha,
    referencia: datos.referencia,
  };
  return { tipo: 'COBRO', datos, resumen };
}

// ─── Preparar envío de proforma por correo ──────────────────────────────────
async function buscarProforma(db, empresaId, valor) {
  const v = txt(valor, 30).toUpperCase().replace(/\s/g, '');
  let filas;
  if (/^PRF-\d{3}-\d{1,9}$/.test(v)) {
    const sec = parseInt(v.split('-')[2], 10);
    filas = await db.$queryRawUnsafe('SELECT * FROM proformas WHERE "empresaId" = $1 AND "secuencial" = $2', empresaId, sec);
  } else if (/^\d{1,9}$/.test(v)) {
    filas = await db.$queryRawUnsafe('SELECT * FROM proformas WHERE "empresaId" = $1 AND "secuencial" = $2', empresaId, parseInt(v, 10));
  } else {
    throw new ErrorAccion('Indica la proforma como PRF-001-000000012 o solo su número (12).');
  }
  if (!filas.length) throw new ErrorAccion(`No existe la proforma ${v}.`);
  return filas[0];
}

async function prepararEnvioProforma(args, { db, empresa }) {
  const p = await buscarProforma(db, empresa.id, args.proforma);
  if (String(p.estado).toUpperCase() === 'ANULADA') throw new ErrorAccion(`La proforma ${p.numero} está anulada.`);
  const destino = txt(args.email, 150) || p.email || '';
  if (!destino) throw new ErrorAccion(`El cliente de la proforma ${p.numero} no tiene correo registrado: indica "email".`);
  if (!EMAIL_RE.test(destino)) throw new ErrorAccion(`"${destino}" no parece un correo válido.`);
  const detalles = typeof p.detalles === 'string' ? JSON.parse(p.detalles) : (p.detalles || []);
  return {
    tipo: 'ENVIO_PROFORMA',
    datos: { proformaId: p.id, email: destino },
    resumen: {
      accion: 'Enviar proforma por correo (con PDF adjunto)',
      proforma: p.numero,
      cliente: `${p.razonSocial} (${p.identificacion})`,
      total: r2(p.importeTotal),
      lineas: detalles.length,
      vigenteHasta: p.vigenciaHasta ? new Date(p.vigenciaHasta).toISOString().slice(0, 10) : null,
      destinatario: destino,
      nota: destino === p.email ? 'Es el correo registrado del cliente.' : 'Ojo: es un correo distinto al registrado en la proforma.',
    },
  };
}

// ─── Preparar aprobación de compras para la declaración ─────────────────────
async function exigirModuloCompras(empresa) {
  const config = await obtenerConfiguracionSistemaOperativa(empresa.id);
  if (!config?.comprasHabilitadas) throw new ErrorAccion('El módulo de compras está deshabilitado en la configuración del sistema.');
}

async function prepararAprobacionCompras(args, { db, empresa }) {
  await exigirModuloCompras(empresa);
  const proveedor = txt(args.proveedor, 100);
  const desde = args.desde ? txt(args.desde, 10) : '';
  const hasta = args.hasta ? txt(args.hasta, 10) : '';
  for (const [k, v] of [['desde', desde], ['hasta', hasta]]) {
    if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(v).getTime()))) throw new ErrorAccion(`"${k}" debe tener el formato AAAA-MM-DD.`);
  }
  if (desde && hasta && desde > hasta) throw new ErrorAccion('"desde" no puede ser posterior a "hasta".');
  if (!proveedor && !desde && !hasta) {
    throw new ErrorAccion('Indica un proveedor (RUC o nombre) o un rango de fechas: así la persona sabe exactamente qué facturas aprueba.');
  }
  const where = construirWhereCompras({ proveedor, fechaDesde: desde || undefined, fechaHasta: hasta || undefined, declaracion: 'PENDIENTE' }, empresa.id);
  const filas = await db.facturas_compra.findMany({
    where, take: MAX_LOTE + 1, orderBy: { fechaEmision: 'asc' },
    select: { id: true, identificacionProveedor: true, razonSocialProveedor: true, numeroFactura: true, fechaEmision: true, importeTotal: true, totalIva: true },
  });
  if (!filas.length) throw new ErrorAccion('No hay facturas de compra esperando el check del contador con esos datos.');
  if (filas.length > MAX_LOTE) throw new ErrorAccion(`Son más de ${MAX_LOTE} facturas: acota por proveedor o fechas.`);
  const prov = new Map();
  for (const c of filas) {
    const p = prov.get(c.identificacionProveedor) || { ruc: c.identificacionProveedor, proveedor: c.razonSocialProveedor, facturas: 0, total: 0, iva: 0 };
    p.facturas += 1; p.total += n(c.importeTotal); p.iva += n(c.totalIva);
    prov.set(c.identificacionProveedor, p);
  }
  const fechaISO = (d) => new Date(d).toISOString().slice(0, 10);
  return {
    tipo: 'APROBAR_COMPRAS',
    // Se guardan los ids exactos: al confirmar se aprueban justo las facturas del resumen.
    datos: { ids: filas.map((c) => c.id) },
    resumen: {
      accion: 'Aprobar compras para la declaración (check del contador)',
      facturas: filas.length,
      total: r2(filas.reduce((a, c) => a + n(c.importeTotal), 0)),
      ivaQueSeVaAUsar: r2(filas.reduce((a, c) => a + n(c.totalIva), 0)),
      periodo: `${fechaISO(filas[0].fechaEmision)} a ${fechaISO(filas[filas.length - 1].fechaEmision)}`,
      porProveedor: [...prov.values()].sort((a, b) => b.total - a.total).slice(0, 10)
        .map((p) => `${p.proveedor} (${p.ruc}): ${p.facturas} factura(s), $${r2(p.total)}, IVA $${r2(p.iva)}`),
      ...(prov.size > 10 ? { otrosProveedores: prov.size - 10 } : {}),
      nota: 'Son facturas emitidas a cédula: al aprobarlas pasan a contar en el F104/F101. Se puede quitar la aprobación desde Compras.',
    },
  };
}

// ─── Preparar factura desde una proforma ────────────────────────────────────
// Emisión: misma función que la pantalla "Nueva factura" (routes/facturas.js).
const emitirFactura = (...a) => require('../routes/facturas').emitirFacturaVenta(...a);

// Límite del SRI para facturar a consumidor final sin identificar al comprador.
const { LIMITE_CONSUMIDOR_FINAL } = require('./consumidorFinal');

// Códigos de la tabla de formas de pago del SRI, con el mismo uid que usa
// FormFactura (así caja/bancos categorizan igual que desde la pantalla).
const FORMAS_FACTURA = {
  efectivo: { formaPago: '01', uid: '01', etiqueta: 'Efectivo' },
  transferencia: { formaPago: '20', uid: 'TRF', etiqueta: 'Transferencia / depósito', banco: true },
  tarjeta_credito: { formaPago: '19', uid: '19', etiqueta: 'Tarjeta de crédito', banco: true },
  tarjeta_debito: { formaPago: '16', uid: '16', etiqueta: 'Tarjeta de débito', banco: true },
  credito: { formaPago: '20', uid: '20', etiqueta: 'A crédito', plazo: true },
};

async function exigirModuloFacturacion(empresa) {
  const config = await obtenerConfiguracionSistemaOperativa(empresa.id);
  if (!config?.facturacionHabilitada) throw new ErrorAccion('El módulo de facturación está deshabilitado en la configuración del sistema.');
  return config;
}

async function prepararFacturaProforma(args, { db, empresa }) {
  const sistema = await exigirModuloFacturacion(empresa);
  const sri = await db.configuracion_sri.findFirst({ where: { empresaId: empresa.id, activo: true } });
  if (!sri?.ruc) throw new ErrorAccion('Configura primero los datos del SRI (RUC, razón social, etc.) en AELA.');
  if (require('./estadoRuc').estadoRucDe(sri) === 'SUSPENDIDO') throw new ErrorAccion(require('./estadoRuc').MENSAJE_RUC_SUSPENDIDO);
  if (sri.negocioPopular) throw new ErrorAccion('Este contribuyente es Negocio Popular (RIMPE): no puede emitir facturas, solo notas de venta.');
  if (!tieneCertificado(sri)) throw new ErrorAccion('No hay firma electrónica cargada: la factura no podría enviarse al SRI. Súbela en Configuración → SRI.');

  const p = await buscarProforma(db, empresa.id, args.proforma);
  const estado = String(p.estado || '').toUpperCase();
  if (estado === 'CONVERTIDA') throw new ErrorAccion(`La proforma ${p.numero} ya fue convertida en factura.`);
  if (estado === 'ANULADA') throw new ErrorAccion(`La proforma ${p.numero} está anulada.`);
  const lineas = typeof p.detalles === 'string' ? JSON.parse(p.detalles) : (p.detalles || []);
  if (!lineas.length) throw new ErrorAccion(`La proforma ${p.numero} no tiene ítems.`);

  // Mismo armado de líneas que "Convertir a factura" en la pantalla (FormFactura).
  const detalles = lineas.map((d) => ({
    codigoPrincipal: d.codigoPrincipal || d.codigo_principal || 'SRV001',
    descripcion: d.descripcion || '',
    cantidad: n(d.cantidad ?? 1) || 1,
    precioUnitario: n(d.precioUnitario ?? d.precio_unitario),
    descuento: n(d.descuento),
    ivaPorcentaje: parseInt(d.ivaPorcentaje ?? d.iva_porcentaje, 10) || 0,
  }));
  const totales = calcularTotales(detalles);

  const tipoId = p.tipoIdentificacion || inferirTipoIdentificacion(p.identificacion);
  if (tipoId === '07' && totales.importeTotal > LIMITE_CONSUMIDOR_FINAL) {
    throw new ErrorAccion(`El total ($${totales.importeTotal}) supera los $${LIMITE_CONSUMIDOR_FINAL} permitidos a consumidor final: el SRI exige identificar al comprador. Actualiza la proforma con la cédula o RUC del cliente en AELA.`);
  }
  if (tipoId === '05' && !/^\d{10}$/.test(p.identificacion)) throw new ErrorAccion(`La cédula de la proforma (${p.identificacion}) no tiene 10 dígitos: corrígela en AELA.`);
  if (tipoId === '04' && !/^\d{13}$/.test(p.identificacion)) throw new ErrorAccion(`El RUC de la proforma (${p.identificacion}) no tiene 13 dígitos: corrígelo en AELA.`);

  const placa = txt(args.placa, 10).toUpperCase().replace(/\s+/g, '');
  if (sri.sectorTransporte && !placa) throw new ErrorAccion('Tu empresa es de transporte comercial: indica la placa del vehículo en "placa".');

  // Forma de pago (una sola, por el total).
  const clave = txt(args.formaPago, 20).toLowerCase().replace(/[\s-]+/g, '_') || 'efectivo';
  const forma = FORMAS_FACTURA[clave === 'tarjeta' ? '' : clave];
  if (!forma) throw new ErrorAccion(`Forma de pago no soportada: usa ${Object.keys(FORMAS_FACTURA).join(', ')}.`);
  const pago = { formaPago: forma.formaPago, uid: forma.uid, total: totales.importeTotal, plazo: 0, unidadTiempo: 'dias' };
  let detallePago = forma.etiqueta;
  if (forma.banco) {
    const banco = await resolverBanco(db, empresa.id, args.banco);
    pago.bancoId = banco.id;
    detallePago += ` → ${banco.nombre} (cta. ${banco.numeroCuenta})`;
  }
  if (forma.plazo) {
    const dias = parseInt(args.plazoDias, 10);
    if (!(dias >= 1 && dias <= 365)) throw new ErrorAccion('Para una venta a crédito indica "plazoDias" (1 a 365).');
    pago.plazo = dias;
    detallePago += ` a ${dias} días`;
  }

  const email = txt(args.email, 150) || p.email || '';
  if (email && !EMAIL_RE.test(email)) throw new ErrorAccion(`"${email}" no parece un correo válido.`);

  // Inventario: se revisa antes, para no consumir un número de factura en una venta que fallaría.
  const advertencias = [];
  const porCodigo = new Map();
  for (const d of detalles) porCodigo.set(d.codigoPrincipal, (porCodigo.get(d.codigoPrincipal) || 0) + d.cantidad);
  const productos = await db.productos_servicios.findMany({
    where: { empresaId: empresa.id, inventariable: true, codigoPrincipal: { in: [...porCodigo.keys()] } },
    select: { codigoPrincipal: true, nombre: true, stockActual: true },
  });
  const faltantes = productos.filter((pr) => n(pr.stockActual) < porCodigo.get(pr.codigoPrincipal))
    .map((pr) => `${pr.nombre}: hay ${n(pr.stockActual)}, se facturan ${porCodigo.get(pr.codigoPrincipal)}`);
  if (faltantes.length && !sistema.permitirStockNegativo) throw new ErrorAccion(`Stock insuficiente — ${faltantes.join('; ')}. Ingresa la mercadería o ajusta la proforma antes de facturar.`);
  if (faltantes.length) advertencias.push(`El stock quedará negativo: ${faltantes.join('; ')}.`);
  const hoy = hoyEc();
  const vence = p.vigenciaHasta ? new Date(p.vigenciaHasta).toISOString().slice(0, 10) : null;
  if (vence && vence < hoy) advertencias.push(`La proforma venció el ${vence}: se facturará con sus precios originales.`);
  if (Math.abs(totales.importeTotal - r2(p.importeTotal)) > 0.01) advertencias.push(`El total recalculado ($${totales.importeTotal}) difiere del guardado en la proforma ($${r2(p.importeTotal)}).`);
  if (!email) advertencias.push('El cliente no tiene correo: no se le enviará la factura (RIDE).');

  // Marca de versión: si alguien edita la proforma antes de confirmar, se exige preparar de nuevo.
  const [{ version }] = await db.$queryRawUnsafe('SELECT "updatedAt"::text AS version FROM proformas WHERE id = $1', p.id);
  const produccion = Number(sri.ambiente) === 2;
  return {
    tipo: 'FACTURA_PROFORMA',
    datos: {
      proformaId: p.id, numeroProforma: p.numero, version, estadoPrevio: estado || 'BORRADOR', vendedorId: p.vendedorId || null,
      factura: {
        tipoIdentificacionComprador: tipoId,
        identificacionComprador: p.identificacion,
        razonSocialComprador: p.razonSocial,
        direccionComprador: p.direccion || undefined,
        emailComprador: email || undefined,
        telefonoComprador: p.telefono || undefined,
        clienteId: p.clienteId || undefined,
        detalles,
        pagos: [pago],
        observaciones: p.observaciones || undefined,
        ...(placa ? { placaVehiculo: placa } : {}),
      },
    },
    resumen: {
      accion: 'EMITIR FACTURA ELECTRÓNICA desde la proforma (se envía al SRI)',
      ambienteSri: produccion ? 'PRODUCCIÓN — comprobante con validez tributaria' : 'PRUEBAS — sin validez tributaria',
      puntoEmision: `${sri.establecimiento || '001'}-${sri.puntoEmision || '001'}`,
      proforma: p.numero,
      cliente: `${p.razonSocial} (${p.identificacion})`,
      lineas: detalles.map((d) => `${d.cantidad} × ${d.descripcion} a $${d.precioUnitario}${d.descuento ? ` (desc. $${d.descuento})` : ''} · IVA ${d.ivaPorcentaje}%`),
      subtotalSinIva: r2(totales.subtotal0), subtotalConIva: r2(totales.subtotal5 + totales.subtotal15),
      descuento: totales.totalDescuento, iva: totales.totalIva, total: totales.importeTotal,
      formaPago: detallePago,
      fechaEmision: hoy,
      facturaSeEnviaraA: email || 'sin correo',
      ...(advertencias.length ? { advertencias } : {}),
      nota: 'Al confirmar se usa el siguiente número de factura, se descuenta el inventario, se registra la venta en caja/bancos y la proforma queda CONVERTIDA. '
        + (produccion ? 'Una factura autorizada solo se anula con nota de crédito o en el portal del SRI.' : ''),
    },
  };
}

async function ejecutarFacturaProforma(op, { db, empresa, usuario, tenantSlug }) {
  const datos = op.datos;
  await exigirModuloFacturacion(empresa);
  // Se toma la proforma de forma atómica: nunca dos facturas por la misma proforma.
  const tomada = await db.$queryRawUnsafe(
    `UPDATE proformas SET estado = 'CONVERTIDA', "updatedAt" = NOW()
     WHERE id = $1 AND "empresaId" = $2 AND estado NOT IN ('CONVERTIDA', 'ANULADA') AND "updatedAt"::text = $3
     RETURNING id`, datos.proformaId, empresa.id, datos.version);
  if (!tomada.length) {
    const [actual] = await db.$queryRawUnsafe('SELECT estado FROM proformas WHERE id = $1 AND "empresaId" = $2', datos.proformaId, empresa.id);
    if (!actual) throw new ErrorAccion('La proforma ya no existe.');
    if (['CONVERTIDA', 'ANULADA'].includes(actual.estado)) throw new ErrorAccion(`La proforma ya está ${String(actual.estado).toLowerCase()}`);
    throw new ErrorAccion('La proforma se modificó después de preparar la factura. Prepárala de nuevo para revisar los datos actuales');
  }
  let r;
  try {
    r = await emitirFactura({
      empresaId: empresa.id,
      usuario: { id: usuario.id, nombre: usuario.nombre },
      tenantSlug: tenantSlug || null,
      // Clave de idempotencia: el mismo código jamás genera dos facturas.
      datos: { ...datos.factura, idempotencyKey: `mcp-${empresa.id}-${op.codigo}` },
    });
  } catch (e) {
    await db.$queryRawUnsafe(
      `UPDATE proformas SET estado = $3, "updatedAt" = $4::timestamp WHERE id = $1 AND "empresaId" = $2 AND "facturaId" IS NULL`,
      datos.proformaId, empresa.id, datos.estadoPrevio, datos.version,
    ).catch((e2) => console.error('[mcp] revertir proforma:', e2.message));
    throw e;
  }
  const f = r.factura;
  let aviso = '';
  try {
    await vincularFacturaAProforma(db, { empresaId: empresa.id, proformaId: datos.proformaId, facturaId: f.id, vendedorId: datos.vendedorId });
  } catch (e) {
    console.error('[mcp] vincular proforma:', e.message);
    aviso = ' Ojo: no se pudo enlazar la factura en la proforma; revísalo en AELA.';
  }
  return {
    tabla: 'facturas', id: f.id, numero: f.numeroFactura, total: r2(f.importeTotal), estadoSri: f.estadoSri,
    mensaje: `Factura ${f.numeroFactura} emitida por $${r2(f.importeTotal)} desde la proforma ${datos.numeroProforma}. `
      + 'Se está firmando y enviando al SRI: consulta su estado en unos segundos con estado_factura.' + aviso,
  };
}

// ─── Guardar / confirmar / cancelar ─────────────────────────────────────────
const TIPOS = {
  PROFORMA: { permiso: 'proformas.gestionar', preparar: prepararProforma, auditoria: 'IA_CREAR_PROFORMA' },
  COBRO: { permiso: 'cxc.gestionar', preparar: prepararCobro, auditoria: 'IA_REGISTRAR_COBRO' },
  ENVIO_PROFORMA: { permiso: 'proformas.gestionar', preparar: prepararEnvioProforma, auditoria: 'IA_ENVIAR_PROFORMA' },
  APROBAR_COMPRAS: { permiso: 'compras.gestionar', preparar: prepararAprobacionCompras, auditoria: 'IA_APROBAR_COMPRAS' },
  // Requiere los dos permisos (emitir facturas y convertir proformas).
  FACTURA_PROFORMA: { permiso: ['facturacion.emitir', 'proformas.convertir'], preparar: prepararFacturaProforma, auditoria: 'IA_FACTURAR_PROFORMA' },
};

async function guardarPendiente(ctx, tipo, datos, resumen) {
  const codigo = nuevoCodigo();
  const expira = new Date(Date.now() + MINUTOS_VIGENCIA * 60000);
  await ctx.db.$executeRaw`
    INSERT INTO "mcp_operaciones" ("codigo", "tokenId", "usuarioId", "empresaId", "tipo", "datos", "resumen", "expiraEn")
    VALUES (${codigo}, ${ctx.clave.id}, ${ctx.usuario.id}, ${ctx.empresa.id}, ${tipo}, ${JSON.stringify(datos)}::jsonb, ${JSON.stringify(resumen)}::jsonb, ${expira})`;
  return {
    estado: 'PENDIENTE DE CONFIRMACIÓN — todavía no se creó nada',
    resumen,
    codigoConfirmacion: codigo,
    venceEn: `${MINUTOS_VIGENCIA} minutos`,
    instruccionParaElAsistente: 'Muestra este resumen a la persona y pregúntale explícitamente si lo confirma. '
      + 'Solo si responde que sí, llama a confirmar_operacion con este código. Si quiere cambios, prepara de nuevo; '
      + 'si no la quiere, llama a cancelar_operacion. Nunca confirmes por tu cuenta.',
  };
}

async function ejecutar(op, ctx) {
  const { db, empresa, usuario, clave } = ctx;
  const datos = op.datos;
  if (op.tipo === 'PROFORMA') {
    const p = await crearProforma(db, empresa.id, usuario.id, datos);
    const base = { tabla: 'proformas', id: p.id, numero: p.numero, total: r2(p.importeTotal) };
    let mensaje = `Proforma ${p.numero} creada en borrador por $${r2(p.importeTotal)}.`;
    if (datos.enviarA) {
      // La proforma ya quedó creada: si el correo falla se informa, no se deshace.
      try {
        await enviarProforma(db, empresa.id, p.id, datos.enviarA);
        mensaje += ` Enviada a ${datos.enviarA}.`;
      } catch (e) {
        mensaje += ` No se pudo enviar el correo (${e.message}); puedes reenviarla con preparar_envio_proforma o desde AELA.`;
      }
    }
    return { ...base, mensaje };
  }
  if (op.tipo === 'ENVIO_PROFORMA') {
    let r;
    try {
      r = await enviarProforma(db, empresa.id, datos.proformaId, datos.email);
    } catch (e) {
      if (e.status) throw e;
      throw new ErrorAccion(/sin método|resend|smtp/i.test(e.message) ? 'No hay configuración de correo activa en el servidor' : 'Falló el envío del correo');
    }
    return { tabla: 'proformas', id: datos.proformaId, mensaje: `Proforma ${r.numero} enviada a ${r.destino}${r.conPdf ? ' con PDF adjunto' : ''}.` };
  }
  if (op.tipo === 'FACTURA_PROFORMA') return ejecutarFacturaProforma(op, ctx);
  if (op.tipo === 'APROBAR_COMPRAS') {
    await exigirModuloCompras(empresa);
    const r = await aplicarCambioLote(db, { empresaId: empresa.id, id: { in: datos.ids } }, 'aprobar');
    return { tabla: 'facturas_compra', id: null, mensaje: `${r.mensaje}. Ya cuentan en la declaración.`, actualizadas: r.actualizadas };
  }
  if (op.tipo === 'COBRO') {
    await exigirModuloCobros(empresa);
    const c = await registrarCobroFactura(db, {
      empresaId: empresa.id, usuarioId: usuario.id, facturaId: datos.facturaId, monto: datos.monto,
      metodoPago: datos.metodoPago, fecha: datos.fecha, bancoId: datos.bancoId, referencia: datos.referencia,
      observaciones: `Registrado con el asistente IA (clave «${clave.nombre}», código ${op.codigo}).`,
    });
    const f = await db.facturas.findUnique({ where: { id: datos.facturaId }, select: { numeroFactura: true, importeTotal: true } });
    const saldo = await saldoFactura(db, empresa.id, datos.facturaId, f.importeTotal);
    return { tabla: 'cobros_cliente', id: c.id, mensaje: `Cobro ${c.numero} registrado: $${r2(c.monto)} a la factura ${f.numeroFactura}. Saldo pendiente: $${saldo}.`, recibo: c.numero, saldoPendiente: saldo };
  }
  throw new ErrorAccion('Tipo de operación desconocido.');
}

async function confirmar(args, ctx) {
  const codigo = txt(args.codigo, 12).toUpperCase();
  if (!codigo) throw new ErrorAccion('Indica el código de confirmación.');
  const tomadas = await ctx.db.$queryRaw`
    UPDATE "mcp_operaciones" SET "estado" = 'EJECUTANDO'
    WHERE "codigo" = ${codigo} AND "tokenId" = ${ctx.clave.id} AND "estado" = 'PENDIENTE' AND "expiraEn" > CURRENT_TIMESTAMP
    RETURNING *`;
  const op = tomadas[0];
  if (!op) {
    const [previa] = await ctx.db.$queryRaw`SELECT "estado", "expiraEn" FROM "mcp_operaciones" WHERE "codigo" = ${codigo} AND "tokenId" = ${ctx.clave.id}`;
    if (!previa) throw new ErrorAccion('Código inexistente (o preparado con otra clave).');
    if (previa.estado === 'PENDIENTE') throw new ErrorAccion('El código venció. Prepara la operación de nuevo.');
    throw new ErrorAccion(`Esta operación ya fue ${String(previa.estado).toLowerCase()}; no se repite.`);
  }
  if (!permite(ctx.usuario, TIPOS[op.tipo]?.permiso)) {
    await ctx.db.$executeRaw`UPDATE "mcp_operaciones" SET "estado" = 'FALLIDA', "resueltoEn" = CURRENT_TIMESTAMP, "error" = 'Sin permiso' WHERE "id" = ${op.id}`;
    throw new ErrorAccion('Tu rol ya no tiene permiso para esta operación.');
  }
  try {
    const resultado = await ejecutar(op, ctx);
    await ctx.db.$executeRaw`
      UPDATE "mcp_operaciones" SET "estado" = 'CONFIRMADA', "resueltoEn" = CURRENT_TIMESTAMP, "resultado" = ${JSON.stringify(resultado)}::jsonb
      WHERE "id" = ${op.id}`;
    await ctx.db.auditoria.create({
      data: {
        empresaId: ctx.empresa.id, usuarioId: ctx.usuario.id,
        accion: TIPOS[op.tipo].auditoria,
        tabla: resultado.tabla, registroId: resultado.id,
        datosNuevos: { codigo: op.codigo, clave: ctx.clave.nombre, resumen: op.resumen },
        userAgent: 'Asistente IA (MCP)',
      },
    }).catch((e) => console.error('[mcp] auditoría:', e.message));
    return { estado: 'CONFIRMADA', ...resultado };
  } catch (e) {
    const mensaje = e instanceof ErrorAccion || e.status ? e.message : 'Error interno al ejecutar la operación';
    if (!(e instanceof ErrorAccion) && !e.status) console.error('[mcp] confirmar:', e);
    await ctx.db.$executeRaw`UPDATE "mcp_operaciones" SET "estado" = 'FALLIDA', "resueltoEn" = CURRENT_TIMESTAMP, "error" = ${mensaje} WHERE "id" = ${op.id}`;
    throw new ErrorAccion(`No se pudo completar: ${mensaje}. No se creó nada; puedes preparar la operación de nuevo.`);
  }
}

async function cancelar(args, ctx) {
  const codigo = txt(args.codigo, 12).toUpperCase();
  const n2 = await ctx.db.$executeRaw`
    UPDATE "mcp_operaciones" SET "estado" = 'CANCELADA', "resueltoEn" = CURRENT_TIMESTAMP
    WHERE "codigo" = ${codigo} AND "tokenId" = ${ctx.clave.id} AND "estado" = 'PENDIENTE'`;
  if (!n2) throw new ErrorAccion('No hay una operación pendiente con ese código.');
  return { estado: 'CANCELADA', mensaje: 'Operación cancelada: no se creó nada.' };
}

async function historial(db, usuarioId, limite = 30) {
  if (require('./accesoSuscripcion').soloLecturaActual()) {
    const [r] = await db.$queryRaw`SELECT to_regclass('mcp_operaciones') AS tabla`;
    if (!r.tabla) return [];
  }
  return db.$queryRaw`
    SELECT o."id", o."codigo", o."tipo",
      CASE WHEN o."estado" = 'PENDIENTE' AND o."expiraEn" <= CURRENT_TIMESTAMP THEN 'VENCIDA' ELSE o."estado" END AS "estado", o."resumen", o."resultado", o."error", o."creadoEn", o."resueltoEn", t."nombre" AS "clave"
    FROM "mcp_operaciones" o LEFT JOIN "mcp_tokens" t ON t."id" = o."tokenId"
    WHERE o."usuarioId" = ${usuarioId}
    ORDER BY o."creadoEn" DESC LIMIT ${limite}`;
}

// ─── Definición de herramientas para mcpServidor ────────────────────────────
const AVISO = ' NO crea nada: devuelve un resumen y un código. Muestra el resumen a la persona y, solo si confirma, llama a confirmar_operacion.';

const HERRAMIENTAS_ACCION = [
  {
    name: 'preparar_proforma',
    title: 'Preparar una proforma (requiere confirmación)',
    description: 'Prepara una proforma/cotización en borrador para un cliente con productos del catálogo (por código, código de barras o nombre) o líneas libres.' + AVISO,
    permisos: ['proformas.gestionar'],
    accion: true,
    inputSchema: {
      type: 'object',
      properties: {
        cliente: { type: 'string', description: 'Cédula o RUC del cliente. Vacío = consumidor final.' },
        nombreCliente: { type: 'string', description: 'Nombre o razón social, solo si el cliente no está registrado.' },
        items: {
          type: 'array', minItems: 1, maxItems: MAX_ITEMS,
          items: {
            type: 'object',
            properties: {
              producto: { type: 'string', description: 'Código, código de barras o nombre del producto.' },
              cantidad: { type: 'number', description: 'Cantidad (por defecto 1).' },
              precio: { type: 'number', description: 'Precio unitario SIN IVA. Por defecto, el del catálogo.' },
              descuento: { type: 'number', description: 'Descuento en dólares para la línea.' },
              descripcion: { type: 'string', description: 'Texto de la línea (obligatorio para una línea libre sin producto).' },
              iva: { type: 'integer', enum: [0, 5, 15], description: 'IVA % solo para líneas libres (por defecto 15).' },
            },
          },
        },
        observaciones: { type: 'string' },
        enviarA: { type: 'string', description: 'Opcional: correo al que se enviará la proforma (con PDF) al confirmarla.' },
        diasVigencia: { type: 'integer', minimum: 1, maximum: 180, description: 'Días de validez (por defecto 15).' },
        formaPago: { type: 'string', description: 'Condición de pago (ej. "Contado", "Crédito 30 días").' },
      },
      required: ['items'],
    },
    tipo: 'PROFORMA',
  },
  {
    name: 'preparar_cobro',
    title: 'Preparar el registro de un cobro (requiere confirmación)',
    description: 'Prepara el registro de un pago recibido de un cliente sobre una factura (abono o pago total): genera recibo y asiento contable al confirmarse. Sin monto, cobra todo el saldo.' + AVISO,
    permisos: ['cxc.gestionar'],
    accion: true,
    inputSchema: {
      type: 'object',
      properties: {
        factura: { type: 'string', description: 'Número de factura (001-001-000000123) o secuencial (123).' },
        monto: { type: 'number', description: 'Monto recibido. Por defecto, el saldo pendiente completo.' },
        metodo: { type: 'string', enum: ['efectivo', 'transferencia', 'tarjeta'], description: 'Por defecto efectivo.' },
        banco: { type: 'string', description: 'Para transferencia/tarjeta: nombre o número de la cuenta donde ingresó.' },
        fecha: { type: 'string', description: 'Fecha del cobro AAAA-MM-DD (por defecto hoy).' },
        referencia: { type: 'string', description: 'N.º de transferencia/voucher (opcional).' },
      },
      required: ['factura'],
    },
    tipo: 'COBRO',
  },
  {
    name: 'preparar_envio_proforma',
    title: 'Preparar el envío de una proforma por correo (requiere confirmación)',
    description: 'Prepara el envío de una proforma existente por correo, con su PDF, al correo del cliente o a otro indicado.' + AVISO,
    permisos: ['proformas.gestionar'],
    accion: true,
    inputSchema: {
      type: 'object',
      properties: {
        proforma: { type: 'string', description: 'Número de proforma (PRF-001-000000012) o solo el número (12).' },
        email: { type: 'string', description: 'Correo de destino. Por defecto, el registrado en la proforma.' },
      },
      required: ['proforma'],
    },
    tipo: 'ENVIO_PROFORMA',
  },
  {
    name: 'preparar_aprobacion_compras',
    title: 'Preparar la aprobación de compras para la declaración (requiere confirmación)',
    description: 'Prepara el check del contador para las facturas de compra emitidas a cédula que aún no cuentan en la declaración (F104/F101), filtrando por proveedor (RUC o nombre) y/o fechas. Usa compras_por_revisar para ver cuáles hay.' + AVISO,
    permisos: ['compras.gestionar'],
    accion: true,
    inputSchema: {
      type: 'object',
      properties: {
        proveedor: { type: 'string', description: 'RUC o nombre del proveedor.' },
        desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD (opcional).' },
        hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD (opcional).' },
      },
    },
    tipo: 'APROBAR_COMPRAS',
  },
  {
    name: 'preparar_factura_desde_proforma',
    title: 'Preparar la factura electrónica de una proforma (requiere confirmación)',
    description: 'Prepara la emisión de una FACTURA ELECTRÓNICA real (se envía al SRI) a partir de una proforma, con una forma de pago por el total. '
      + 'Revisa ambiente SRI, cliente, totales, inventario y correo. Una vez autorizada en producción solo se anula con nota de crédito.' + AVISO,
    permisos: ['facturacion.emitir', 'proformas.convertir'],
    todosLosPermisos: true,
    accion: true,
    inputSchema: {
      type: 'object',
      properties: {
        proforma: { type: 'string', description: 'Número de proforma (PRF-001-000000012) o solo el número (12).' },
        formaPago: { type: 'string', enum: Object.keys(FORMAS_FACTURA), description: 'Cómo paga el cliente (por defecto efectivo).' },
        banco: { type: 'string', description: 'Para transferencia/tarjeta: nombre o número de la cuenta donde ingresa el dinero.' },
        plazoDias: { type: 'integer', minimum: 1, maximum: 365, description: 'Solo para formaPago "credito": días de plazo.' },
        email: { type: 'string', description: 'Correo al que se enviará la factura. Por defecto, el de la proforma.' },
        placa: { type: 'string', description: 'Solo empresas de transporte comercial: placa del vehículo.' },
      },
      required: ['proforma'],
    },
    tipo: 'FACTURA_PROFORMA',
  },
  {
    name: 'confirmar_operacion',
    title: 'Confirmar una operación preparada',
    description: 'Ejecuta una operación preparada (proforma, cobro, envío por correo, aprobación de compras o factura desde proforma) con su código. ÚSALA SOLO después de que la persona haya aprobado explícitamente el resumen en esta conversación. Cada código se ejecuta una sola vez y vence en 15 minutos.',
    permisos: null,
    accion: true,
    confirmacion: true,
    inputSchema: { type: 'object', properties: { codigo: { type: 'string', description: 'Código devuelto por preparar_* (ej. ABCD-2345).' } }, required: ['codigo'] },
  },
  {
    name: 'cancelar_operacion',
    title: 'Cancelar una operación preparada',
    description: 'Descarta una operación preparada que la persona no quiere confirmar.',
    permisos: null,
    accion: true,
    inputSchema: { type: 'object', properties: { codigo: { type: 'string' } }, required: ['codigo'] },
  },
];

for (const h of HERRAMIENTAS_ACCION) {
  if (h.tipo) {
    h.ejecutar = async (args, ctx) => {
      const { tipo, datos, resumen } = await TIPOS[h.tipo].preparar(args, ctx);
      return guardarPendiente(ctx, tipo, datos, resumen);
    };
  } else if (h.name === 'confirmar_operacion') h.ejecutar = confirmar;
  else h.ejecutar = cancelar;
}

module.exports = {
  MINUTOS_VIGENCIA, HERRAMIENTAS_ACCION, ErrorAccion,
  nuevoCodigo, inferirTipoIdentificacion, historial,
};

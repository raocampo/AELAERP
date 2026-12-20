// ====================================
// utils/equiposTradeIn.js — AELA
// Módulo Equipos, fase 4 (docs/plan-2026-12-17-modulo-equipos-servicio-tecnico.md §6.6
// y §6.7): trade-in (equipo usado recibido como parte de pago) y
// reacondicionamiento de unidades propias con costo acumulado.
//
// Trade-in, en una sola transacción:
//   1. el equipo entra al stock como USADO (o EN_REACONDICIONAMIENTO), con
//      origen TRADE_IN y costo = valor acordado (kárdex: ENTRADA de 1 unidad);
//   2. el valor queda como ANTICIPO del cliente (anticipos_cliente, metodoPago
//      'tradein') con asiento Inventario / Anticipos de clientes;
//   3. al facturarle, el pago "Equipo recibido" (forma de pago SRI 15,
//      compensación de deudas) crea un cobro 'compensacion' sobre la factura
//      (Anticipos de clientes / Cuentas por cobrar) y baja el saldo.
// ⚠️ Tratamiento tributario pendiente de validar con el contador (IVA de bienes
// usados, forma de pago 15, cuentas): ver el documento de la sesión.
// ====================================
const eq = require('./equipos');
const { aplicarMovimientoInventario } = require('./inventario');
const contab = require('./contabilidad');
const { TEXTO_DECLARACION_TRADEIN_DEFAULT } = require('./equiposOpciones');

const { ErrorEquipos, redondear } = eq;

// Lista de revisión del equipo recibido. `critico`: con FALLA no se recibe.
const REVISION_TRADEIN = [
  { clave: 'enciende', etiqueta: 'Enciende y funciona' },
  { clave: 'pantalla', etiqueta: 'Pantalla y táctil' },
  { clave: 'bateria', etiqueta: 'Batería' },
  { clave: 'camaras', etiqueta: 'Cámaras' },
  { clave: 'biometria', etiqueta: 'Face ID / huella' },
  { clave: 'audio', etiqueta: 'Audio y micrófono' },
  { clave: 'carga', etiqueta: 'Puerto de carga' },
  { clave: 'botones', etiqueta: 'Botones' },
  { clave: 'conectividad', etiqueta: 'Señal, Wi-Fi y Bluetooth' },
  { clave: 'cuentaLiberada', etiqueta: 'Cuenta iCloud / Google cerrada', critico: true },
];
const RESPUESTAS_REVISION = ['OK', 'FALLA', 'NA'];

const TEXTO_DECLARACION_DEFAULT = TEXTO_DECLARACION_TRADEIN_DEFAULT;

const CONSUMIDOR_FINAL = '9999999999999';
const MIME_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FOTO_BYTES = 6 * 1024 * 1024;
const MAX_FOTOS_TRADEIN = 20;

const texto = (v, max) => String(v ?? '').trim().slice(0, max);

function tieneImei(tipo) {
  const defs = Array.isArray(tipo?.identificadores) ? tipo.identificadores : [];
  return defs.some((d) => d.validacion === 'imei');
}

// ─── Validación de lo que llega del formulario ───────────────────────────────
function validarRevision(revision = {}) {
  const out = {};
  for (const item of REVISION_TRADEIN) {
    const v = String(revision?.[item.clave] || '').toUpperCase();
    if (!RESPUESTAS_REVISION.includes(v)) throw new ErrorEquipos(`Revisión: indique el estado de "${item.etiqueta}"`);
    if (item.critico && v === 'FALLA') {
      throw new ErrorEquipos('El equipo tiene una cuenta iCloud / Google activa. Pida al cliente que la cierre y lo desvincule antes de recibirlo: con la cuenta activa no se puede vender.');
    }
    out[item.clave] = v;
  }
  return out;
}

function validarVerificacion(verificacion = {}, tipo) {
  const resultado = String(verificacion?.resultado || '').toUpperCase();
  if (resultado === 'REPORTADO') {
    throw new ErrorEquipos('El IMEI figura como reportado (robado, perdido o bloqueado). No se puede recibir el equipo.');
  }
  if (!['LIMPIO', 'NO_APLICA'].includes(resultado)) {
    throw new ErrorEquipos('Registre la consulta del IMEI en la lista de equipos bloqueados y su resultado');
  }
  if (resultado === 'NO_APLICA' && tieneImei(tipo)) {
    throw new ErrorEquipos('Este tipo de equipo tiene IMEI: la consulta en la lista de equipos bloqueados es obligatoria');
  }
  const fuente = texto(verificacion?.fuente, 150);
  if (resultado === 'LIMPIO' && !fuente) throw new ErrorEquipos('Indique dónde consultó el IMEI (por ejemplo, la lista de ARCOTEL)');
  return {
    resultado,
    fuente: fuente || null,
    referencia: texto(verificacion?.referencia, 150) || null,
    fecha: new Date().toISOString(),
  };
}

function validarDeclaracion(declaracion = {}, cliente, textoDeclaracion) {
  if (declaracion?.aceptada !== true) {
    throw new ErrorEquipos('Quien entrega el equipo debe aceptar la declaración de procedencia lícita');
  }
  return {
    aceptada: true,
    nombre: texto(declaracion?.nombre, 200) || cliente.razonSocial,
    identificacion: texto(declaracion?.identificacion, 20) || cliente.identificacion,
    texto: textoDeclaracion || TEXTO_DECLARACION_DEFAULT,
    fecha: new Date().toISOString(),
  };
}

// Costo promedio del producto al sumar una unidad con otro costo (el
// kárdex sobrescribe el costo; aquí se pondera para no distorsionar el de
// las unidades que ya estaban).
function costoPromedio(stockAnterior, costoAnterior, cantidad, costoNuevo) {
  const s = Math.max(0, Number(stockAnterior) || 0);
  const total = s + cantidad;
  if (total <= 0) return redondear(costoNuevo);
  return Number(((s * (Number(costoAnterior) || 0) + cantidad * Number(costoNuevo)) / total).toFixed(4));
}

async function siguienteNumero(tx, empresaId) {
  const ultimo = await tx.equipos_tradein.findFirst({
    where: { empresaId },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  });
  return (ultimo?.numero || 0) + 1;
}

const etiquetaTradeIn = (numero) => `Trade-in N.° ${numero}`;

/**
 * Registra el trade-in dentro de `tx` (la ruta abre la transacción).
 * datos: { clienteId, productoId, identificadores, atributos, marca, modelo,
 *   grado, valorAcordado, destino, revision, verificacion, declaracion,
 *   observaciones }
 */
async function registrarTradeIn(tx, { empresaId, usuarioId = null, datos = {}, textoDeclaracion = null }) {
  const clienteId = parseInt(datos.clienteId, 10);
  if (!clienteId) throw new ErrorEquipos('Indique el cliente que entrega el equipo');
  const cliente = await tx.clientes.findFirst({
    where: { id: clienteId, empresaId },
    select: { id: true, razonSocial: true, identificacion: true, tipoIdentificacion: true },
  });
  if (!cliente) throw new ErrorEquipos('Cliente no encontrado', 404);
  if (!cliente.identificacion || cliente.identificacion === CONSUMIDOR_FINAL) {
    throw new ErrorEquipos('Registre al cliente con su cédula, RUC o pasaporte: el trade-in exige identificar a quien entrega el equipo');
  }

  const productoId = parseInt(datos.productoId, 10);
  const producto = productoId
    ? await tx.productos_servicios.findFirst({ where: { id: productoId, empresaId } })
    : null;
  if (!producto) throw new ErrorEquipos('Elija el producto con el que entrará el equipo al stock', 404);
  if (!producto.controlSerie) throw new ErrorEquipos(`"${producto.nombre}" no se vende con IMEI / serie: márquelo así en Productos o elija otro`);
  if (!producto.equipoTipoId) throw new ErrorEquipos(`Elija el tipo de equipo de "${producto.nombre}" en Productos`);
  const tipo = await tx.equipos_tipos.findFirst({ where: { id: producto.equipoTipoId, empresaId } });

  const valor = redondear(datos.valorAcordado);
  if (!(valor > 0)) throw new ErrorEquipos('Indique el valor acordado por el equipo (mayor a cero)');
  if (valor > 100000) throw new ErrorEquipos('El valor acordado no es válido');
  const destino = datos.destino === 'REACONDICIONAMIENTO' ? 'REACONDICIONAMIENTO' : 'STOCK';

  const revision = validarRevision(datos.revision);
  const verificacion = validarVerificacion(datos.verificacion, tipo);
  const declaracion = validarDeclaracion(datos.declaracion, cliente, textoDeclaracion);
  const observaciones = texto(datos.observaciones, 2000) || null;

  const numero = await siguienteNumero(tx, empresaId);
  const fecha = new Date();

  // 1. Unidad en el stock (valida el IMEI y que no esté ya registrado).
  const equipo = await eq.crearEquipo(tx, empresaId, {
    equipoTipoId: tipo?.id || null,
    productoId: producto.id,
    identificadores: datos.identificadores,
    atributos: datos.atributos,
    marca: datos.marca,
    modelo: datos.modelo || producto.nombre,
    propietario: 'EMPRESA',
    condicion: 'USADO',
    grado: datos.grado,
    costo: valor,
    precioSugerido: datos.precioSugerido,
    origen: 'TRADE_IN',
    notas: `Recibido en parte de pago (${etiquetaTradeIn(numero)}) de ${cliente.razonSocial}`,
  }, usuarioId);

  // 2. Kárdex: entra 1 unidad al valor acordado; el costo del producto queda
  // ponderado con las que ya había.
  const stockAntes = Number(producto.stockActual) || 0;
  const mov = await aplicarMovimientoInventario({
    tx,
    empresaId,
    productoId: producto.id,
    usuarioId,
    tipo: 'ENTRADA',
    deltaCantidad: 1,
    referencia: `TI-${numero}`,
    observacion: `Equipo recibido en parte de pago (${etiquetaTradeIn(numero)}) — ${cliente.razonSocial}`,
    metadata: { tipo: 'TRADE_IN', equipoId: equipo.id },
    costoUnitario: valor,
  });
  if (mov?.producto) {
    await tx.productos_servicios.update({
      where: { id: producto.id },
      data: { costoUnitario: costoPromedio(stockAntes, producto.costoUnitario, 1, valor) },
    });
  }

  // 3. Saldo a favor del cliente (anticipo) con su asiento.
  const numeroAnticipo = await contab.siguienteNumeroGenerico({
    modelo: 'anticipos_cliente', prefijo: 'ANT-CLI', empresaId, fecha, tx,
  });
  const anticipo = await tx.anticipos_cliente.create({
    data: {
      empresaId,
      clienteId: cliente.id,
      nombreCliente: cliente.razonSocial,
      numero: numeroAnticipo,
      fecha,
      monto: valor,
      saldoPendiente: valor,
      metodoPago: 'tradein',
      referencia: etiquetaTradeIn(numero),
      observaciones: `Equipo recibido: ${equipo.modelo || producto.nombre} — ${equipo.identificadorPrincipal}`,
      usuarioId,
    },
  });
  await contab.crearAsientoTradeIn({ anticipoId: anticipo.id, usuarioId, fecha, db: tx });

  // 4. Documento del trade-in.
  const tradeIn = await tx.equipos_tradein.create({
    data: {
      empresaId,
      numero,
      clienteId: cliente.id,
      equipoId: equipo.id,
      productoId: producto.id,
      fecha,
      valorAcordado: valor,
      revision,
      verificacion,
      declaracion,
      destino,
      estado: 'REGISTRADO',
      anticipoId: anticipo.id,
      observaciones,
      usuarioId,
    },
  });

  await eq.registrarEvento(tx, {
    empresaId, equipoId: equipo.id, tipo: 'TRADE_IN', usuarioId,
    documentoTipo: 'TRADE_IN', documentoId: tradeIn.id,
    detalle: { numero, cliente: cliente.razonSocial, valor },
    costo: valor,
  });
  if (destino === 'REACONDICIONAMIENTO') {
    await tx.equipos.update({ where: { id: equipo.id }, data: { estado: 'EN_REACONDICIONAMIENTO' } });
    await eq.registrarEvento(tx, {
      empresaId, equipoId: equipo.id, tipo: 'REACOND_INICIO', usuarioId,
      detalle: { desde: 'EN_STOCK', hacia: 'EN_REACONDICIONAMIENTO', nota: 'Al recibirlo en trade-in' },
    });
  }

  return { ...tradeIn, equipo, anticipo };
}

/**
 * Anula un trade-in que todavía no se usó: el equipo sale del stock (BAJA,
 * IMEI liberado), se reversa el kárdex y el anticipo con su asiento.
 */
async function anularTradeIn(tx, { empresaId, id, motivo, usuarioId = null }) {
  const m = texto(motivo, 500);
  if (!m) throw new ErrorEquipos('Indique el motivo de la anulación');
  const ti = await tx.equipos_tradein.findFirst({ where: { id, empresaId } });
  if (!ti) throw new ErrorEquipos('Trade-in no encontrado', 404);
  if (ti.estado === 'ANULADO') throw new ErrorEquipos('El trade-in ya está anulado', 409);

  const anticipo = ti.anticipoId ? await tx.anticipos_cliente.findFirst({ where: { id: ti.anticipoId, empresaId } }) : null;
  if (anticipo && redondear(anticipo.saldoPendiente) < redondear(anticipo.monto)) {
    const cobro = await tx.cobros_cliente.findFirst({
      where: { empresaId, tradeInId: ti.id, anulado: false },
      select: { facturaId: true },
    });
    const factura = cobro ? await tx.facturas.findFirst({ where: { id: cobro.facturaId }, select: { numeroFactura: true } }) : null;
    throw new ErrorEquipos(`El valor de este equipo ya se aplicó en ${factura ? `la factura ${factura.numeroFactura}` : 'una venta'}. Anule primero esa venta.`, 409);
  }
  if (ti.liquidacionId) {
    const liq = await tx.liquidaciones_compra.findFirst({ where: { id: ti.liquidacionId, empresaId }, select: { anulada: true, numeroLiquidacion: true } });
    if (liq && !liq.anulada) throw new ErrorEquipos(`Anule primero la liquidación de compra ${liq.numeroLiquidacion}`, 409);
  }

  const equipo = ti.equipoId ? await tx.equipos.findFirst({ where: { id: ti.equipoId, empresaId } }) : null;
  if (equipo) {
    if (!['EN_STOCK', 'EN_REACONDICIONAMIENTO'].includes(equipo.estado)) {
      throw new ErrorEquipos(`No se puede anular: el equipo ya no está en stock (${equipo.estado}).`, 409);
    }
    if (Number(equipo.costoReparaciones) > 0) {
      throw new ErrorEquipos('No se puede anular: el equipo ya tiene repuestos o servicios de reacondicionamiento registrados.', 409);
    }
    const r = await tx.equipos.updateMany({
      where: { id: equipo.id, empresaId, estado: equipo.estado },
      data: { estado: 'BAJA' },
    });
    if (r.count !== 1) throw new ErrorEquipos('El equipo cambió de estado mientras se anulaba. Intente de nuevo.', 409);
    await tx.equipos_identificadores.deleteMany({ where: { equipoId: equipo.id, empresaId } });
    await eq.registrarEvento(tx, {
      empresaId, equipoId: equipo.id, tipo: 'TRADE_IN_ANULADO', usuarioId,
      documentoTipo: 'TRADE_IN', documentoId: ti.id,
      detalle: { numero: ti.numero, motivo: m, identificadorLiberado: equipo.identificadorPrincipal },
    });
    await aplicarMovimientoInventario({
      tx,
      empresaId,
      productoId: ti.productoId,
      usuarioId,
      tipo: 'SALIDA',
      deltaCantidad: -1,
      referencia: `TI-${ti.numero}`,
      observacion: `Anulación ${etiquetaTradeIn(ti.numero)}: ${m}`,
      metadata: { tipo: 'TRADE_IN_ANULADO', equipoId: equipo.id },
    });
  }

  if (anticipo && !anticipo.anulado) {
    await contab.crearAsientoReversoAnticipoCliente({ anticipoId: anticipo.id, usuarioId, db: tx });
    await tx.anticipos_cliente.update({
      where: { id: anticipo.id },
      data: { anulado: true, saldoPendiente: 0, motivoAnulacion: `Trade-in anulado: ${m}` },
    });
  }

  return tx.equipos_tradein.update({
    where: { id: ti.id },
    data: { estado: 'ANULADO', motivoAnulacion: m, anuladoPorId: usuarioId, anuladoEn: new Date() },
  });
}

// ─── Aplicación en la venta (factura) ────────────────────────────────────────

/**
 * Antes de reservar el secuencial: valida las líneas de pago con saldo a
 * favor del cliente. Dos orígenes (2026-12-20):
 *   - { tradeInId, total }: valor de un equipo recibido en trade-in;
 *   - { anticipoId, total }: anticipo del cliente (p. ej. el que dejó al
 *     entregar su equipo en el taller, o uno registrado en Anticipos).
 * Sin ninguna, devuelve { hay: false } y la factura sigue exactamente igual
 * que siempre. Las líneas válidas quedan con formaPago '15' (compensación de
 * deudas): el dinero ya entró cuando se recibió el anticipo, así que no
 * vuelven a tocar la caja ni los bancos.
 */
const tieneValor = (v) => v !== undefined && v !== null && v !== '';

async function prepararCompensacionTradeIn(db, empresaId, pagos, { identificacionComprador } = {}) {
  const lista = Array.isArray(pagos) ? pagos : [];
  const conTradeIn = lista.filter((p) => p && tieneValor(p.tradeInId));
  const conAnticipo = lista.filter((p) => p && !tieneValor(p.tradeInId) && tieneValor(p.anticipoId));
  if (!conTradeIn.length && !conAnticipo.length) return { hay: false, pagos, compensaciones: [] };

  // El trade-in es del módulo Equipos; los anticipos se aplican en cualquier
  // empresa (2026-12-20).
  if (conTradeIn.length) {
    const config = await db.configuracion_sistema.findUnique({ where: { empresaId }, select: { equiposHabilitado: true } });
    if (!config?.equiposHabilitado) throw new ErrorEquipos('El módulo Equipos no está activo: no se puede aplicar un equipo recibido como pago');
  }

  const comprador = String(identificacionComprador || '').trim();
  const vistos = new Set();
  const vistosAnticipo = new Set();
  const compensaciones = [];
  for (const p of conTradeIn) {
    const id = parseInt(p.tradeInId, 10);
    if (!id) throw new ErrorEquipos('Trade-in no válido');
    if (vistos.has(id)) throw new ErrorEquipos('El mismo equipo recibido está dos veces en las formas de pago');
    vistos.add(id);
    const monto = redondear(p.total);
    if (!(monto > 0)) throw new ErrorEquipos('El valor del equipo recibido debe ser mayor a cero');
    const ti = await db.equipos_tradein.findFirst({ where: { id, empresaId } });
    if (!ti) throw new ErrorEquipos('Trade-in no encontrado', 404);
    if (ti.estado === 'ANULADO') throw new ErrorEquipos(`El ${etiquetaTradeIn(ti.numero)} está anulado`, 409);
    const anticipo = ti.anticipoId ? await db.anticipos_cliente.findFirst({ where: { id: ti.anticipoId, empresaId } }) : null;
    if (!anticipo || anticipo.anulado) throw new ErrorEquipos(`El ${etiquetaTradeIn(ti.numero)} no tiene saldo`, 409);
    const saldo = redondear(anticipo.saldoPendiente);
    if (monto > saldo + 0.001) {
      throw new ErrorEquipos(`El saldo del ${etiquetaTradeIn(ti.numero)} es $${saldo.toFixed(2)}; no alcanza para $${monto.toFixed(2)}`, 409);
    }
    const cliente = await db.clientes.findFirst({ where: { id: ti.clienteId, empresaId }, select: { id: true, identificacion: true, razonSocial: true } });
    if (!cliente || String(cliente.identificacion) !== comprador) {
      throw new ErrorEquipos(`El ${etiquetaTradeIn(ti.numero)} es de ${cliente?.razonSocial || 'otro cliente'}: solo se aplica en una factura a su nombre`, 409);
    }
    vistosAnticipo.add(anticipo.id);
    compensaciones.push({ tradeInId: ti.id, numero: ti.numero, anticipoId: anticipo.id, clienteId: cliente.id, monto });
  }
  for (const p of conAnticipo) {
    const id = parseInt(p.anticipoId, 10);
    if (!id) throw new ErrorEquipos('Anticipo no válido');
    if (vistosAnticipo.has(id)) throw new ErrorEquipos('El mismo anticipo está dos veces en las formas de pago');
    vistosAnticipo.add(id);
    const monto = redondear(p.total);
    if (!(monto > 0)) throw new ErrorEquipos('El valor del anticipo aplicado debe ser mayor a cero');
    const anticipo = await db.anticipos_cliente.findFirst({ where: { id, empresaId } });
    if (!anticipo) throw new ErrorEquipos('Anticipo no encontrado', 404);
    // El saldo de un trade-in se aplica por su trade-in (cambia su estado).
    if (anticipo.metodoPago === 'tradein') throw new ErrorEquipos(`El anticipo ${anticipo.numero} es de un equipo recibido: aplíquelo como trade-in`, 409);
    if (anticipo.anulado) throw new ErrorEquipos(`El anticipo ${anticipo.numero} está anulado`, 409);
    const saldo = redondear(anticipo.saldoPendiente);
    if (monto > saldo + 0.001) {
      throw new ErrorEquipos(`El saldo del anticipo ${anticipo.numero} es $${saldo.toFixed(2)}; no alcanza para $${monto.toFixed(2)}`, 409);
    }
    const cliente = anticipo.clienteId
      ? await db.clientes.findFirst({ where: { id: anticipo.clienteId, empresaId }, select: { id: true, identificacion: true, razonSocial: true } })
      : null;
    if (!cliente || String(cliente.identificacion) !== comprador) {
      throw new ErrorEquipos(`El anticipo ${anticipo.numero} es de ${cliente?.razonSocial || anticipo.nombreCliente || 'otro cliente'}: solo se aplica en una factura a su nombre`, 409);
    }
    compensaciones.push({ tradeInId: null, numero: anticipo.numero, anticipoId: anticipo.id, clienteId: cliente.id, monto });
  }

  const nuevosPagos = lista.map((p) => {
    if (p && tieneValor(p.tradeInId) && vistos.has(parseInt(p.tradeInId, 10))) {
      return { ...p, formaPago: '15', uid: 'TI', tradeInId: parseInt(p.tradeInId, 10), plazo: 0, unidadTiempo: 'dias', bancoId: undefined };
    }
    if (p && !tieneValor(p.tradeInId) && tieneValor(p.anticipoId) && vistosAnticipo.has(parseInt(p.anticipoId, 10))) {
      return { ...p, formaPago: '15', uid: 'ANT', anticipoId: parseInt(p.anticipoId, 10), plazo: 0, unidadTiempo: 'dias', bancoId: undefined };
    }
    return p;
  });
  return { hay: true, pagos: nuevosPagos, compensaciones };
}

const referenciaCompensacion = (c) => (c.tradeInId ? etiquetaTradeIn(c.numero) : `Anticipo ${c.numero}`);

/**
 * Dentro de la transacción de la factura: baja el saldo de cada trade-in o
 * anticipo (condicional, a prueba de dos cajas a la vez) y registra el cobro
 * 'compensacion' con su asiento (Anticipos de clientes / Cuentas por cobrar).
 */
async function aplicarCompensacionTradeIn(tx, { empresaId, factura, compensaciones, usuarioId = null }) {
  if (!compensaciones?.length) return [];
  const suma = redondear(compensaciones.reduce((s, c) => s + c.monto, 0));
  if (suma > redondear(factura.importeTotal) + 0.01) {
    throw new ErrorEquipos(`El saldo a favor aplicado ($${suma.toFixed(2)}) supera el total de la factura ($${Number(factura.importeTotal).toFixed(2)})`);
  }
  const fecha = factura.fechaEmision ? new Date(factura.fechaEmision) : new Date();
  const cobros = [];
  for (const c of compensaciones) {
    const r = await tx.anticipos_cliente.updateMany({
      where: { id: c.anticipoId, empresaId, anulado: false, saldoPendiente: { gte: c.monto } },
      data: { saldoPendiente: { decrement: c.monto } },
    });
    if (r.count !== 1) {
      throw new ErrorEquipos(`El saldo del ${c.tradeInId ? etiquetaTradeIn(c.numero) : `anticipo ${c.numero}`} cambió mientras se emitía la factura (¿otra caja lo usó?). Revise y emita de nuevo.`, 409);
    }
    if (c.tradeInId) {
      const anticipo = await tx.anticipos_cliente.findFirst({ where: { id: c.anticipoId }, select: { saldoPendiente: true } });
      if (redondear(anticipo?.saldoPendiente) <= 0.001) {
        await tx.equipos_tradein.update({ where: { id: c.tradeInId }, data: { estado: 'APLICADO' } });
      }
    }
    const numero = await contab.siguienteNumeroGenerico({ modelo: 'cobros_cliente', prefijo: 'REC', empresaId, fecha, tx });
    const cobro = await tx.cobros_cliente.create({
      data: {
        empresaId,
        facturaId: factura.id,
        clienteId: factura.clienteId || c.clienteId || null,
        numero,
        fecha,
        monto: c.monto,
        metodoPago: 'compensacion',
        referencia: referenciaCompensacion(c),
        observaciones: c.tradeInId
          ? `Equipo recibido en parte de pago — factura ${factura.numeroFactura}`
          : `Anticipo ${c.numero} aplicado — factura ${factura.numeroFactura}`,
        usuarioId,
        tradeInId: c.tradeInId || null,
        anticipoId: c.anticipoId,
      },
    });
    await contab.crearAsientoCobroCliente({ cobroId: cobro.id, usuarioId, fecha, db: tx });
    cobros.push(cobro);
  }
  return cobros;
}

/**
 * Al anular la factura: anula los cobros 'compensacion' (con su asiento
 * reverso) y devuelve el saldo a cada trade-in o anticipo.
 */
async function revertirCompensacionTradeIn(tx, { empresaId, facturaId, usuarioId = null, motivo = 'Factura anulada' }) {
  const cobros = await tx.cobros_cliente.findMany({
    where: { empresaId, facturaId, metodoPago: 'compensacion', anulado: false },
  });
  for (const cobro of cobros) {
    await contab.crearAsientoReversoCobroCliente({ cobroId: cobro.id, usuarioId, db: tx });
    await tx.cobros_cliente.update({
      where: { id: cobro.id },
      data: { anulado: true, motivoAnulacion: texto(motivo, 500) || 'Factura anulada', fechaAnulacion: new Date(), usuarioAnulacionId: usuarioId },
    });
    if (cobro.tradeInId) {
      const ti = await tx.equipos_tradein.findFirst({ where: { id: cobro.tradeInId, empresaId } });
      if (!ti?.anticipoId) continue;
      await tx.anticipos_cliente.update({
        where: { id: ti.anticipoId },
        data: { saldoPendiente: { increment: redondear(cobro.monto) } },
      });
      if (ti.estado === 'APLICADO') {
        await tx.equipos_tradein.update({ where: { id: ti.id }, data: { estado: 'REGISTRADO' } });
      }
      continue;
    }
    if (cobro.anticipoId) {
      // Si el anticipo se anuló entretanto, su saldo queda en 0 (ya se
      // devolvió al cliente al anularlo).
      await tx.anticipos_cliente.updateMany({
        where: { id: cobro.anticipoId, empresaId, anulado: false },
        data: { saldoPendiente: { increment: redondear(cobro.monto) } },
      });
    }
  }
  return cobros.length;
}

// ─── Reacondicionamiento (unidades propias) ──────────────────────────────────

async function unidadPropia(tx, empresaId, equipoId) {
  const equipo = await tx.equipos.findFirst({ where: { id: equipoId, empresaId } });
  if (!equipo) throw new ErrorEquipos('Equipo no encontrado', 404);
  if (equipo.propietario !== 'EMPRESA') throw new ErrorEquipos('Solo se reacondicionan equipos propios; los de clientes van por orden de servicio');
  return equipo;
}

async function iniciarReacondicionamiento(tx, { empresaId, equipoId, usuarioId = null, nota = '' }) {
  const equipo = await unidadPropia(tx, empresaId, equipoId);
  if (equipo.estado !== 'EN_STOCK') throw new ErrorEquipos(`Solo un equipo en stock pasa a reacondicionamiento (está ${equipo.estado})`, 409);
  const r = await tx.equipos.updateMany({
    where: { id: equipo.id, empresaId, estado: 'EN_STOCK' },
    data: { estado: 'EN_REACONDICIONAMIENTO' },
  });
  if (r.count !== 1) throw new ErrorEquipos('El equipo cambió de estado. Intente de nuevo.', 409);
  await eq.registrarEvento(tx, {
    empresaId, equipoId: equipo.id, tipo: 'REACOND_INICIO', usuarioId,
    detalle: { desde: 'EN_STOCK', hacia: 'EN_REACONDICIONAMIENTO', nota: texto(nota, 500) || null },
  });
  return { ...equipo, estado: 'EN_REACONDICIONAMIENTO' };
}

/**
 * Suma un costo al equipo en reacondicionamiento:
 *  - REPUESTO: sale del inventario (kárdex) a su costo y ese valor pasa al
 *    costo del producto del equipo (el valor del inventario no cambia: se
 *    traslada de un producto al otro);
 *  - SERVICIO: mano de obra o servicio externo; solo suma al costo de la
 *    unidad (margen), sin asiento: el gasto se registra con su factura.
 */
async function agregarCostoReacondicionamiento(tx, { empresaId, equipoId, usuarioId = null, datos = {} }) {
  const equipo = await unidadPropia(tx, empresaId, equipoId);
  if (equipo.estado !== 'EN_REACONDICIONAMIENTO') throw new ErrorEquipos('Primero pase el equipo a reacondicionamiento', 409);
  const tipo = datos.tipo === 'REPUESTO' ? 'REPUESTO' : 'SERVICIO';
  let costo = 0;
  const detalle = { tipo };

  if (tipo === 'REPUESTO') {
    const productoId = parseInt(datos.productoId, 10);
    const cantidad = Number(datos.cantidad);
    if (!(cantidad > 0) || cantidad > 1000) throw new ErrorEquipos('Cantidad no válida');
    const repuesto = productoId ? await tx.productos_servicios.findFirst({ where: { id: productoId, empresaId } }) : null;
    if (!repuesto) throw new ErrorEquipos('Repuesto no encontrado', 404);
    if (repuesto.controlSerie) throw new ErrorEquipos('Ese producto se controla por IMEI / serie: no se usa como repuesto aquí');
    if (repuesto.id === equipo.productoId) throw new ErrorEquipos('El repuesto no puede ser el mismo producto del equipo');
    if (!repuesto.inventariable) throw new ErrorEquipos(`"${repuesto.nombre}" no lleva inventario: regístrelo como servicio con su costo`);
    costo = redondear(cantidad * (Number(repuesto.costoUnitario) || 0));
    const mov = await aplicarMovimientoInventario({
      tx,
      empresaId,
      productoId: repuesto.id,
      usuarioId,
      tipo: 'SALIDA',
      deltaCantidad: -cantidad,
      referencia: `REACOND-EQ${equipo.id}`,
      observacion: `Repuesto usado en el reacondicionamiento de ${equipo.identificadorPrincipal}`,
      metadata: { tipo: 'REACONDICIONAMIENTO', equipoId: equipo.id },
    });
    Object.assign(detalle, {
      productoId: repuesto.id, codigo: repuesto.codigoPrincipal, descripcion: repuesto.nombre, cantidad,
      costoUnitario: Number(repuesto.costoUnitario) || 0, descontadoDelInventario: Boolean(mov),
    });
    // El valor del repuesto pasa al producto del equipo (mismo total en el
    // inventario): su costo promedio sube lo que costó el repuesto.
    if (mov && costo > 0 && equipo.productoId) {
      const prodEquipo = await tx.productos_servicios.findFirst({ where: { id: equipo.productoId, empresaId } });
      const stock = Number(prodEquipo?.stockActual) || 0;
      if (prodEquipo?.inventariable && stock > 0) {
        await tx.productos_servicios.update({
          where: { id: prodEquipo.id },
          data: { costoUnitario: Number(((stock * (Number(prodEquipo.costoUnitario) || 0) + costo) / stock).toFixed(4)) },
        });
      }
    }
  } else {
    costo = redondear(datos.monto);
    if (!(costo > 0)) throw new ErrorEquipos('Indique el costo del servicio (mayor a cero)');
    const descripcion = texto(datos.descripcion, 200);
    if (!descripcion) throw new ErrorEquipos('Describa el servicio (mano de obra, cambio de pantalla externo…)');
    detalle.descripcion = descripcion;
  }

  const actualizado = await tx.equipos.update({
    where: { id: equipo.id },
    data: {
      costo: redondear(Number(equipo.costo) + costo),
      costoReparaciones: redondear(Number(equipo.costoReparaciones || 0) + costo),
    },
  });
  await eq.registrarEvento(tx, { empresaId, equipoId: equipo.id, tipo: 'REACOND_COSTO', usuarioId, detalle, costo });
  return actualizado;
}

async function terminarReacondicionamiento(tx, { empresaId, equipoId, usuarioId = null, datos = {} }) {
  const equipo = await unidadPropia(tx, empresaId, equipoId);
  if (equipo.estado !== 'EN_REACONDICIONAMIENTO') throw new ErrorEquipos('El equipo no está en reacondicionamiento', 409);
  const reacondicionado = datos.reacondicionado !== false;
  const data = { estado: 'EN_STOCK' };
  if (reacondicionado) {
    if (!eq.GRADOS.includes(datos.grado)) throw new ErrorEquipos('Indique el grado del equipo reacondicionado (A, B o C)');
    data.condicion = 'REACONDICIONADO';
    data.grado = datos.grado;
  }
  if (datos.precioSugerido !== undefined && datos.precioSugerido !== '' && datos.precioSugerido !== null) {
    const p = redondear(datos.precioSugerido);
    if (!(p >= 0)) throw new ErrorEquipos('Precio sugerido no válido');
    data.precioSugerido = p;
  }
  const r = await tx.equipos.updateMany({ where: { id: equipo.id, empresaId, estado: 'EN_REACONDICIONAMIENTO' }, data });
  if (r.count !== 1) throw new ErrorEquipos('El equipo cambió de estado. Intente de nuevo.', 409);
  await eq.registrarEvento(tx, {
    empresaId, equipoId: equipo.id, tipo: 'REACOND_FIN', usuarioId,
    detalle: {
      desde: 'EN_REACONDICIONAMIENTO', hacia: 'EN_STOCK',
      condicion: data.condicion || equipo.condicion, grado: data.grado || equipo.grado || null,
      precio: data.precioSugerido ?? null, costoReparaciones: Number(equipo.costoReparaciones || 0),
      nota: texto(datos.nota, 500) || null,
    },
  });
  return { ...equipo, ...data };
}

// ─── Fotos ───────────────────────────────────────────────────────────────────
async function guardarFotoTradeIn(db, { empresaId, tradeInId, archivo, usuarioId = null }) {
  if (!archivo?.buffer?.length) throw new ErrorEquipos('Seleccione una foto');
  if (!MIME_FOTO.includes(archivo.mimetype)) throw new ErrorEquipos('Solo se aceptan fotos JPG, PNG o WEBP');
  const ti = await db.equipos_tradein.findFirst({ where: { id: tradeInId, empresaId }, select: { id: true } });
  if (!ti) throw new ErrorEquipos('Trade-in no encontrado', 404);
  const total = await db.equipos_tradein_fotos.count({ where: { tradeInId } });
  if (total >= MAX_FOTOS_TRADEIN) throw new ErrorEquipos(`Máximo ${MAX_FOTOS_TRADEIN} fotos por trade-in`);
  return db.equipos_tradein_fotos.create({
    data: {
      empresaId,
      tradeInId,
      nombre: String(archivo.originalname || 'foto.jpg').slice(0, 200),
      mime: archivo.mimetype,
      tamano: archivo.size || archivo.buffer.length,
      contenido: archivo.buffer,
      usuarioId,
    },
    select: { id: true, nombre: true, mime: true, tamano: true, createdAt: true },
  });
}

module.exports = {
  REVISION_TRADEIN,
  RESPUESTAS_REVISION,
  TEXTO_DECLARACION_DEFAULT,
  MAX_FOTO_BYTES,
  etiquetaTradeIn,
  costoPromedio,
  validarRevision,
  validarVerificacion,
  registrarTradeIn,
  anularTradeIn,
  prepararCompensacionTradeIn,
  aplicarCompensacionTradeIn,
  revertirCompensacionTradeIn,
  iniciarReacondicionamiento,
  agregarCostoReacondicionamiento,
  terminarReacondicionamiento,
  guardarFotoTradeIn,
};

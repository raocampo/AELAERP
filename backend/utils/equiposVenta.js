// ====================================
// utils/equiposVenta.js — AELA
// Fase 1 del módulo Equipos: IMEI/serie en compras y ventas.
//
// Base legal (revisada el 2026-12-18):
// - Reglamento de Comprobantes de Venta (RCVRCD) Art. 19 num. 2 (facturas)
//   y Art. 21 num. 1 (notas de venta): "Tratándose de bienes que están
//   identificados mediante códigos, número de serie o número de motor,
//   deberá consignarse obligatoriamente dicha información".
// - Ficha Técnica de comprobantes electrónicos: cada <detalle> admite
//   <detallesAdicionales> con hasta 3 <detAdicional nombre valor/> de hasta
//   300 caracteres; <infoAdicional> admite hasta 15 campos de 300.
// - Ley Orgánica de Defensa del Consumidor Art. 11 (garantía de bienes
//   durables: qué cubre, plazo, quién la otorga y dónde se hace efectiva) y
//   Art. 12 (productos usados/reconstruidos deben indicarse en la factura).
//
// Si la empresa no tiene el módulo activo, o la venta no lleva equipos, todo
// esto devuelve los detalles SIN CAMBIOS: el XML queda idéntico al de antes.
// ====================================

const {
  ErrorEquipos,
  sumarMeses,
  mesesGarantia,
  normalizarIdentificador,
  registrarEvento,
  crearEquipo,
  redondear,
} = require('./equipos');
const { normalizarOpcionesEquipos } = require('./equiposOpciones');

const LIMITE_SRI = 300;
const ESTADOS_VENDIBLES = ['EN_STOCK', 'RESERVADO'];
const ORDEN_IDENT = { imei1: 1, imei2: 2, serie: 3 };

// ─── Utilidades ──────────────────────────────────────────────────────────────

// Lista de series que llega en una línea: arreglo o texto separado por comas
// o saltos de línea. Se limpia igual que al registrar el equipo.
function leerSeries(valor) {
  const crudo = Array.isArray(valor) ? valor : (typeof valor === 'string' ? valor.split(/[,;\n]+/) : []);
  return crudo
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .map((v) => v.toUpperCase());
}

function candidatosDe(valor) {
  return [...new Set([
    valor,
    normalizarIdentificador(valor, 'alfanumerico'),
    normalizarIdentificador(valor, 'imei'),
  ].filter(Boolean))];
}

// Día calendario de Ecuador (Railway corre en UTC: a las 21:00 de Quito ya es
// el día siguiente en UTC).
function diaEcuador(fecha = new Date()) {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date(fecha));
  return new Date(`${ymd}T12:00:00Z`);
}

function fechaCorta(fecha) {
  const d = new Date(fecha);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

function textoMeses(meses) {
  return `${meses} ${Number(meses) === 1 ? 'mes' : 'meses'}`;
}

function textoCondicion(equipo) {
  if (equipo.condicion === 'REACONDICIONADO') return `Reacondicionado${equipo.grado ? ` grado ${equipo.grado}` : ''}`;
  if (equipo.condicion === 'USADO') return `Usado${equipo.grado ? ` grado ${equipo.grado}` : ''}`;
  return 'Nuevo';
}

// Identificadores de una unidad para la factura: los IMEI si los tiene; si
// no, la serie. Varios IMEI de un mismo equipo van separados por " / ".
function identificadoresUnidad(equipo) {
  const idents = [...(equipo.idents || [])]
    .sort((a, b) => (ORDEN_IDENT[a.tipo] || 9) - (ORDEN_IDENT[b.tipo] || 9));
  const imeis = idents.filter((i) => String(i.tipo).startsWith('imei')).map((i) => i.valor);
  if (imeis.length) return { esImei: true, texto: imeis.join(' / ') };
  const otros = idents.map((i) => i.valor);
  return { esImei: false, texto: (otros.length ? otros : [equipo.identificadorPrincipal]).join(' / ') };
}

// Garantía del texto de la factura: {empresa} y {direccion} se reemplazan;
// si queda más largo que 300 se recorta la dirección y luego el texto.
function textoGarantiaFactura(plantilla, { empresa, direccion }) {
  const base = String(plantilla || '').trim();
  if (!base) return '';
  const empresaTxt = String(empresa || '').trim() || 'el vendedor';
  let direccionTxt = String(direccion || '').trim() || 'nuestro local';
  const armar = () => base.replace(/\{empresa\}/g, empresaTxt).replace(/\{direccion\}/g, direccionTxt);
  let texto = armar();
  if (texto.length > LIMITE_SRI && base.includes('{direccion}')) {
    const sobra = texto.length - LIMITE_SRI;
    direccionTxt = direccionTxt.slice(0, Math.max(10, direccionTxt.length - sobra - 1)).trim() + '…';
    texto = armar();
  }
  return texto.slice(0, LIMITE_SRI);
}

async function opcionesEquiposEmpresa(db, empresaId) {
  const cfg = await db.configuracion_sistema.findUnique({
    where: { empresaId },
    select: { equiposHabilitado: true, equiposOpciones: true },
  });
  return {
    habilitado: Boolean(cfg?.equiposHabilitado),
    opciones: normalizarOpcionesEquipos(cfg?.equiposOpciones),
  };
}

// ─── Venta: validar y armar los datos del comprobante ────────────────────────

/**
 * Antes de reservar el secuencial: valida los IMEI/series de cada línea y arma
 * los <detallesAdicionales> (IMEI, garantía, condición) y el campo "Garantia"
 * de la Información Adicional.
 *
 * Cada línea puede traer `series: ['IMEI…', …]` (uno por unidad) y, opcional,
 * `garantiaMeses` para cambiar el plazo de esa venta.
 *
 * @returns {{ detalles, camposAdicionales, hayEquipos }}
 */
async function prepararSeriesVenta(db, empresaId, detalles, { config = {}, fecha = new Date(), contexto = null } = {}) {
  if (!Array.isArray(detalles) || !detalles.length) return { detalles, camposAdicionales: [], hayEquipos: false };
  // Lo que marca unidades como vendidas lo calcula SOLO el servidor: se
  // descarta cualquier equiposVendidos/detallesAdicionales que venga del
  // cliente (p. ej. al copiar una factura anterior).
  const traeMarcas = (d) => d && typeof d === 'object' && ('equiposVendidos' in d || 'detallesAdicionales' in d);
  if (detalles.some(traeMarcas)) {
    detalles = detalles.map((d) => {
      if (!traeMarcas(d)) return d;
      const { equiposVendidos, detallesAdicionales, ...resto } = d; // eslint-disable-line no-unused-vars
      return resto;
    });
  }
  const sinCambios = { detalles, camposAdicionales: [], hayEquipos: false };

  const { habilitado, opciones } = contexto || await opcionesEquiposEmpresa(db, empresaId);
  if (!habilitado) return sinCambios;

  const codigos = [...new Set(detalles.map((d) => String(d?.codigoPrincipal || '').trim().toUpperCase()).filter(Boolean))];
  const productos = codigos.length
    ? await db.productos_servicios.findMany({
      where: { empresaId, codigoPrincipal: { in: codigos } },
      select: { id: true, codigoPrincipal: true, nombre: true, controlSerie: true },
    })
    : [];
  const productoPorCodigo = new Map(productos.map((p) => [String(p.codigoPrincipal).toUpperCase(), p]));

  const lineas = detalles.map((d, idx) => {
    const producto = productoPorCodigo.get(String(d?.codigoPrincipal || '').trim().toUpperCase()) || null;
    return { idx, d, producto, series: leerSeries(d?.series) };
  });
  const conSeries = lineas.filter((l) => l.series.length || (l.producto?.controlSerie && !l.d.esPaquete));
  if (!conSeries.length) return sinCambios;

  // Reglas por línea antes de ir a la BD.
  for (const l of conSeries) {
    const nombre = l.d.descripcion || l.producto?.nombre || l.d.codigoPrincipal;
    const cantidad = Number(l.d.cantidad);
    if (!l.series.length) {
      throw new ErrorEquipos(`"${nombre}" se vende con IMEI/serie: registre el IMEI o la serie de cada unidad vendida.`);
    }
    if (!Number.isInteger(cantidad) || cantidad !== l.series.length) {
      throw new ErrorEquipos(`"${nombre}": la cantidad (${l.d.cantidad}) debe ser igual al número de IMEI/series registrados (${l.series.length}).`);
    }
  }

  // Resolver cada serie a su unidad (una sola consulta).
  const todos = [...new Set(conSeries.flatMap((l) => l.series.flatMap(candidatosDe)))];
  const idents = await db.equipos_identificadores.findMany({
    where: { empresaId, valor: { in: todos } },
    select: { valor: true, equipoId: true },
  });
  const equipoPorValor = new Map(idents.map((i) => [i.valor, i.equipoId]));
  const ids = [...new Set(idents.map((i) => i.equipoId))];
  const equipos = ids.length
    ? await db.equipos.findMany({
      where: { empresaId, id: { in: ids } },
      include: { tipo: true, idents: true },
    })
    : [];
  const equipoPorId = new Map(equipos.map((e) => [e.id, e]));

  const usados = new Set();
  const base = diaEcuador(fecha);
  let hayGarantia = false;
  const nuevos = [...detalles];

  for (const l of conSeries) {
    const nombre = l.d.descripcion || l.producto?.nombre || l.d.codigoPrincipal;
    const unidades = [];
    for (const serie of l.series) {
      const equipoId = candidatosDe(serie).map((c) => equipoPorValor.get(c)).find(Boolean);
      const eq = equipoId ? equipoPorId.get(equipoId) : null;
      if (!eq) throw new ErrorEquipos(`El IMEI/serie ${serie} no está registrado en Equipos. Regístrelo primero (Equipos → Nuevo o desde la compra).`, 404);
      if (eq.propietario !== 'EMPRESA') throw new ErrorEquipos(`El IMEI/serie ${serie} pertenece a un equipo de cliente (taller), no a su inventario.`, 409);
      if (!ESTADOS_VENDIBLES.includes(eq.estado)) {
        throw new ErrorEquipos(`El IMEI/serie ${serie} no está disponible para la venta (estado: ${eq.estado}).`, 409);
      }
      if (eq.productoId && l.producto && eq.productoId !== l.producto.id) {
        throw new ErrorEquipos(`El IMEI/serie ${serie} corresponde a otro producto, no a "${nombre}".`, 409);
      }
      if (usados.has(eq.id)) throw new ErrorEquipos(`El IMEI/serie ${serie} está repetido en la venta.`);
      usados.add(eq.id);

      const mesesLinea = l.d.garantiaMeses !== undefined && l.d.garantiaMeses !== null && l.d.garantiaMeses !== ''
        ? Math.max(0, Math.min(120, parseInt(l.d.garantiaMeses, 10) || 0))
        : null;
      const meses = opciones.garantiasHabilitado
        ? (mesesLinea !== null ? mesesLinea : mesesGarantia(eq.tipo, eq.condicion))
        : 0;
      const hasta = meses > 0 ? sumarMeses(base, meses) : null;
      if (hasta) hayGarantia = true;
      unidades.push({ eq, meses, hasta, ...identificadoresUnidad(eq) });
    }

    // <detallesAdicionales>: máximo 3 por línea, cada valor ≤ 300.
    const adicionales = [];
    const etiqueta = unidades.every((u) => u.esImei) ? 'IMEI' : (unidades.some((u) => u.esImei) ? 'IMEI/Serie' : 'Serie');
    const identTexto = unidades.map((u) => u.texto).join(', ');
    if (identTexto.length > LIMITE_SRI) {
      throw new ErrorEquipos(`"${nombre}": los IMEI/series no caben en el comprobante (máx. ${LIMITE_SRI} caracteres por línea según el SRI). Divida las unidades en varias líneas.`);
    }
    adicionales.push({ nombre: etiqueta, valor: identTexto });

    const garantias = [...new Set(unidades.filter((u) => u.hasta).map((u) => `${textoMeses(u.meses)}, hasta ${fechaCorta(u.hasta)}`))];
    if (garantias.length) {
      const sinGarantia = unidades.some((u) => !u.hasta);
      const texto = garantias.join('; ') + (sinGarantia ? '; algunas unidades sin garantía' : '');
      adicionales.push({ nombre: 'Garantia', valor: texto.slice(0, LIMITE_SRI) });
    }

    const condiciones = [...new Set(unidades.filter((u) => u.eq.condicion !== 'NUEVO').map((u) => textoCondicion(u.eq)))];
    if (condiciones.length) {
      adicionales.push({ nombre: 'Condicion', valor: condiciones.join(', ').slice(0, LIMITE_SRI) });
    }

    nuevos[l.idx] = {
      ...l.d,
      series: unidades.map((u) => u.eq.identificadorPrincipal),
      equiposVendidos: unidades.map((u) => ({
        id: u.eq.id,
        identificador: u.eq.identificadorPrincipal,
        garantiaMeses: u.meses,
        garantiaHasta: u.hasta ? u.hasta.toISOString() : null,
      })),
      detallesAdicionales: adicionales,
    };
  }

  const camposAdicionales = [];
  if (hayGarantia && opciones.garantiasHabilitado) {
    const valor = textoGarantiaFactura(opciones.textoGarantiaFactura, {
      empresa: config.nombreComercial || config.razonSocial,
      direccion: config.dirEstablecimiento || config.dirMatriz,
    });
    if (valor) camposAdicionales.push({ nombre: 'Garantia', valor });
  }

  return { detalles: nuevos, camposAdicionales, hayEquipos: true };
}

function equiposDeDetalles(detalles) {
  if (!Array.isArray(detalles)) return [];
  return detalles.flatMap((d) => (Array.isArray(d?.equiposVendidos) ? d.equiposVendidos : []));
}

/**
 * Dentro de la transacción de la venta: marca cada unidad como VENDIDA. El
 * UPDATE es condicional (solo si sigue EN_STOCK/RESERVADO), así dos cajas no
 * pueden vender el mismo IMEI: la segunda falla y su transacción se revierte.
 */
async function aplicarVentaSeries(tx, {
  empresaId, detalles, documentoTipo, documentoId, numero, fecha = new Date(),
  clienteId = null, comprador = null, usuarioId = null,
}) {
  const unidades = equiposDeDetalles(detalles);
  if (!unidades.length) return 0;

  let cliente = clienteId ? parseInt(clienteId, 10) || null : null;
  if (cliente) {
    const existe = await tx.clientes.findFirst({ where: { id: cliente, empresaId }, select: { id: true } });
    if (!existe) cliente = null;
  }
  if (!cliente && comprador?.identificacion && !/^9{10,13}$/.test(String(comprador.identificacion))) {
    const porIdent = await tx.clientes.findFirst({
      where: { empresaId, identificacion: String(comprador.identificacion) },
      select: { id: true },
    });
    cliente = porIdent?.id || null;
  }

  // Precio de venta de cada unidad, SIN IVA y NETO de descuentos (2026-12-20):
  // el descuento de la línea, que ya incluye la parte prorrateada del
  // descuento general de la venta (POS/FormFactura lo reparten por línea),
  // se divide entre las unidades. Antes se guardaba el precio de lista y el
  // margen por unidad salía inflado cuando había descuento.
  const precioPorEquipo = new Map();
  for (const d of detalles || []) {
    const cantidad = parseFloat(d?.cantidad) || 0;
    const lista = parseFloat(d?.precioUnitario) || 0;
    const descuentoUnidad = cantidad > 0 ? (parseFloat(d?.descuento) || 0) / cantidad : 0;
    for (const u of d?.equiposVendidos || []) {
      precioPorEquipo.set(u.id, { neto: redondear(Math.max(0, lista - descuentoUnidad)), lista: redondear(lista), descuento: redondear(descuentoUnidad) });
    }
  }

  for (const u of unidades) {
    const r = await tx.equipos.updateMany({
      where: { id: u.id, empresaId, propietario: 'EMPRESA', estado: { in: ESTADOS_VENDIBLES } },
      data: {
        estado: 'VENDIDO',
        clienteId: cliente,
        fechaVenta: new Date(fecha),
        garantiaHasta: u.garantiaHasta ? new Date(u.garantiaHasta) : null,
      },
    });
    if (!r.count) {
      throw new ErrorEquipos(`El IMEI/serie ${u.identificador} ya no está disponible (¿se vendió en otra caja?). Revise la venta.`, 409);
    }
    await registrarEvento(tx, {
      empresaId,
      equipoId: u.id,
      tipo: 'VENTA',
      usuarioId,
      documentoTipo,
      documentoId,
      detalle: {
        numero: numero || null,
        garantiaMeses: u.garantiaMeses || 0,
        garantiaHasta: u.garantiaHasta || null,
        ...(comprador ? { comprador: { identificacion: comprador.identificacion || null, razonSocial: comprador.razonSocial || null } } : {}),
        ...(precioPorEquipo.get(u.id)?.descuento > 0 ? { precioLista: precioPorEquipo.get(u.id).lista, descuentoUnidad: precioPorEquipo.get(u.id).descuento } : {}),
      },
      // En el evento VENTA, `costo` guarda el precio de venta neto sin IVA
      // (lo usa el reporte de margen).
      costo: precioPorEquipo.has(u.id) ? precioPorEquipo.get(u.id).neto : null,
    });
  }
  return unidades.length;
}

/**
 * Al anular la venta (o editar una nota de venta): las unidades vuelven a
 * stock. Solo se tocan las que siguen VENDIDO (si ya entraron al taller por
 * garantía, se dejan como están y solo se anota el evento).
 */
async function revertirVentaSeries(tx, { empresaId, detalles, documentoTipo, documentoId, numero, usuarioId = null, motivo = null }) {
  const unidades = equiposDeDetalles(detalles);
  if (!unidades.length) return 0;
  let revertidas = 0;
  for (const u of unidades) {
    const r = await tx.equipos.updateMany({
      where: { id: u.id, empresaId, estado: 'VENDIDO' },
      data: { estado: 'EN_STOCK', clienteId: null, fechaVenta: null, garantiaHasta: null },
    });
    revertidas += r.count;
    const existe = r.count ? true : Boolean(await tx.equipos.findFirst({ where: { id: u.id, empresaId }, select: { id: true } }));
    if (existe) {
      await registrarEvento(tx, {
        empresaId,
        equipoId: u.id,
        tipo: 'ANULACION_VENTA',
        usuarioId,
        documentoTipo,
        documentoId,
        detalle: { numero: numero || null, motivo: motivo || null, devueltoAStock: Boolean(r.count) },
      });
    }
  }
  return revertidas;
}

// ─── Nota de crédito: devolución parcial de equipos ──────────────────────────

const CLAVES_NC_SERVIDOR = ['equiposVendidos', 'equiposDevueltos', 'detallesAdicionales', 'devolverEquipos', 'series'];

/**
 * Antes de emitir la NC: cada línea puede traer `devolverEquipos: [equipoId…]`
 * (las unidades que el cliente devuelve). Se valida que se vendieron en esa
 * factura y que siguen vendidas, y se arma el <detAdicional> con sus IMEI.
 * Lo que mande el cliente en equiposDevueltos/detallesAdicionales se descarta.
 * Sin devoluciones, las líneas quedan igual (el XML no cambia).
 */
async function prepararDevolucionNC(db, { empresaId, factura, detalles }) {
  const lista = Array.isArray(detalles) ? detalles : [];
  const pedidas = lista.map((d) => (Array.isArray(d?.devolverEquipos)
    ? [...new Set(d.devolverEquipos.map((x) => parseInt(x, 10)).filter((x) => x > 0))]
    : []));
  const traeClaves = lista.some((d) => d && typeof d === 'object' && CLAVES_NC_SERVIDOR.some((k) => k in d));
  const limpio = traeClaves
    ? lista.map((d) => {
      if (!d || typeof d !== 'object') return d;
      const copia = { ...d };
      CLAVES_NC_SERVIDOR.forEach((k) => { delete copia[k]; });
      return copia;
    })
    : lista;
  const ids = pedidas.flat();
  if (!ids.length) return { detalles: limpio, unidades: [] };
  if (new Set(ids).size !== ids.length) throw new ErrorEquipos('Un mismo equipo está repetido en la nota de crédito');

  const vendidosEnFactura = new Set(equiposDeDetalles(factura?.detalles).map((u) => Number(u.id)));
  const equipos = await db.equipos.findMany({
    where: { empresaId, id: { in: ids } },
    include: { idents: { select: { tipo: true, valor: true } } },
  });
  const porId = new Map(equipos.map((e) => [e.id, e]));
  const unidades = [];
  const salida = limpio.map((d, i) => {
    const idsLinea = pedidas[i];
    if (!idsLinea.length) return d;
    const cantidad = Number(d?.cantidad);
    if (!Number.isInteger(cantidad) || cantidad !== idsLinea.length) {
      throw new ErrorEquipos(`"${d?.descripcion || 'Línea'}": la cantidad (${d?.cantidad}) debe ser igual al número de equipos devueltos (${idsLinea.length})`);
    }
    const textos = [];
    let todosImei = true;
    let algunImei = false;
    const devueltos = idsLinea.map((id) => {
      const e = porId.get(id);
      if (!e || !vendidosEnFactura.has(id)) throw new ErrorEquipos('Uno de los equipos no se vendió en esta factura', 409);
      if (e.estado !== 'VENDIDO') {
        throw new ErrorEquipos(`El equipo ${e.identificadorPrincipal} ya no figura como vendido (estado: ${e.estado}); quizá ya se devolvió`, 409);
      }
      const ident = identificadoresUnidad(e);
      textos.push(ident.texto);
      if (ident.esImei) algunImei = true; else todosImei = false;
      unidades.push(e);
      return { id: e.id, identificador: e.identificadorPrincipal };
    });
    const valor = textos.join(', ');
    if (valor.length > LIMITE_SRI) {
      throw new ErrorEquipos(`"${d?.descripcion || 'Línea'}": los IMEI/series no caben en la nota de crédito (máx. ${LIMITE_SRI} caracteres por línea). Divida las unidades en varias líneas.`);
    }
    const etiqueta = todosImei ? 'IMEI devuelto' : (algunImei ? 'IMEI/Serie devuelto' : 'Serie devuelta');
    return { ...d, equiposDevueltos: devueltos, detallesAdicionales: [{ nombre: etiqueta, valor }] };
  });
  return { detalles: salida, unidades };
}

/**
 * Dentro de la transacción de la NC: las unidades devueltas vuelven a stock
 * (sin cliente ni garantía) y su producto suma esas unidades al inventario.
 */
async function aplicarDevolucionNC(tx, { empresaId, unidades, notaCreditoId, numero, usuarioId = null, motivo = null }) {
  if (!unidades?.length) return 0;
  const { aplicarMovimientoInventario } = require('./inventario');
  const porProducto = new Map();
  for (const u of unidades) {
    const r = await tx.equipos.updateMany({
      where: { id: u.id, empresaId, estado: 'VENDIDO' },
      data: { estado: 'EN_STOCK', clienteId: null, fechaVenta: null, garantiaHasta: null },
    });
    if (r.count !== 1) throw new ErrorEquipos(`El equipo ${u.identificadorPrincipal} cambió de estado mientras tanto; revise y vuelva a intentar`, 409);
    await registrarEvento(tx, {
      empresaId, equipoId: u.id, tipo: 'DEVOLUCION', usuarioId,
      documentoTipo: 'NOTA_CREDITO', documentoId: notaCreditoId,
      detalle: { numero: numero || null, motivo: motivo || null, clienteAnteriorId: u.clienteId || null },
    });
    if (u.productoId) porProducto.set(u.productoId, (porProducto.get(u.productoId) || 0) + 1);
  }
  for (const [productoId, cantidad] of porProducto) {
    await aplicarMovimientoInventario({
      tx, empresaId, productoId, usuarioId,
      tipo: 'DEVOLUCION_NC',
      deltaCantidad: cantidad,
      referencia: numero ? `NC ${numero}` : null,
      observacion: 'Equipos devueltos por el cliente (nota de crédito)',
      metadata: { notaCreditoId },
    });
  }
  return unidades.length;
}

// ─── Compras: registrar los IMEI/series de una línea ─────────────────────────

// "351234567890123 / 351234567890131" → { imei1, imei2 } según el tipo.
function identificadoresDesdeTexto(tipo, texto) {
  const partes = String(texto || '').split('/').map((p) => p.trim()).filter(Boolean);
  const defs = Array.isArray(tipo?.identificadores) && tipo.identificadores.length
    ? tipo.identificadores
    : [{ clave: 'serie' }];
  const out = {};
  partes.forEach((p, i) => { if (defs[i]) out[defs[i].clave] = p; });
  return out;
}

/**
 * Crea las unidades de una línea de compra (origen COMPRA, costo = costo
 * unitario de la línea). `series` es un arreglo de textos, uno por unidad;
 * dentro de cada uno, varios identificadores separados por "/" (IMEI 1 / IMEI 2).
 */
async function registrarSeriesCompra(tx, { empresaId, compra, lineaIndex, series, datos = {}, usuarioId = null }) {
  const detalles = Array.isArray(compra?.detalles) ? compra.detalles : [];
  const linea = detalles[lineaIndex];
  if (!linea) throw new ErrorEquipos('Línea de compra no encontrada', 404);
  if (compra.anulada) throw new ErrorEquipos('La compra está anulada', 409);

  const lista = (Array.isArray(series) ? series : String(series || '').split(/\n+/))
    .map((s) => String(s || '').trim()).filter(Boolean);
  if (!lista.length) throw new ErrorEquipos('Ingrese al menos un IMEI o serie');

  // Las líneas que llegan del buzón del SRI pueden no tener productoId: se
  // resuelve en el servidor por código, código auxiliar o alias del proveedor.
  const producto = linea.productoId
    ? await tx.productos_servicios.findFirst({ where: { id: Number(linea.productoId), empresaId }, select: { id: true, nombre: true, equipoTipoId: true } })
    : await require('./equiposInventario').productoDeLinea(tx, empresaId, linea);
  if (!producto) throw new ErrorEquipos('Esta línea no corresponde a ningún producto del catálogo. Asigne primero el producto (Compras → Ítems por revisar) y vuelva a intentar.');

  // Cuentan todas las unidades de la línea, también las que luego se dieron de
  // baja del inventario (la compra no se anuló: esas unidades sí llegaron).
  const yaRegistradas = await tx.equipos.count({
    where: { empresaId, origen: 'COMPRA', compraId: compra.id, compraLinea: lineaIndex },
  });
  // Venta por paquete: la línea puede venir en cajas de N unidades.
  const porPaquete = Math.max(1, parseInt(linea.unidadesPorPaquete ?? 1, 10) || 1);
  const cantidad = Math.floor((Number(linea.cantidad) || 0) * porPaquete);
  if (cantidad > 0 && yaRegistradas + lista.length > cantidad) {
    throw new ErrorEquipos(`La línea tiene ${cantidad} unidad(es) y ya hay ${yaRegistradas} registrada(s); no se pueden agregar ${lista.length} más.`);
  }

  const tipoId = datos.equipoTipoId || producto?.equipoTipoId || null;
  const tipo = tipoId ? await tx.equipos_tipos.findFirst({ where: { id: Number(tipoId), empresaId } }) : null;
  // Costo de cada unidad: subtotal de la línea (con descuento, sin IVA)
  // repartido entre las unidades.
  const subtotalLinea = Number(linea.subtotal ?? ((Number(linea.cantidad) || 0) * (Number(linea.precioUnitario) || 0) - (Number(linea.descuento) || 0)));
  const costo = cantidad > 0 ? redondear(subtotalLinea / cantidad) : (Number(linea.precioUnitario) || 0);

  const creados = [];
  for (const texto of lista) {
    const equipo = await crearEquipo(tx, empresaId, {
      equipoTipoId: tipo?.id || null,
      productoId: producto?.id || null,
      identificadores: identificadoresDesdeTexto(tipo, texto),
      marca: datos.marca,
      modelo: datos.modelo || producto?.nombre || linea.descripcion,
      propietario: 'EMPRESA',
      condicion: datos.condicion,
      grado: datos.grado,
      costo,
      origen: 'COMPRA',
      notas: `Compra ${compra.numeroFactura || `#${compra.id}`} — ${compra.razonSocialProveedor || 'proveedor'}`,
    }, usuarioId);
    const enlazado = await tx.equipos.update({ where: { id: equipo.id }, data: { compraId: compra.id, compraLinea: lineaIndex } });
    // El evento INGRESO que crea crearEquipo queda enlazado a la compra.
    await tx.equipos_eventos.updateMany({
      where: { empresaId, equipoId: equipo.id, tipo: 'INGRESO' },
      data: {
        documentoTipo: 'COMPRA',
        documentoId: compra.id,
        detalle: { origen: 'COMPRA', numero: compra.numeroFactura || null, proveedor: compra.razonSocialProveedor || null, linea: lineaIndex },
      },
    });
    creados.push(enlazado);
  }
  return creados;
}

/**
 * Al anular una compra: si alguna unidad ya se vendió o salió del stock, se
 * bloquea; si no, las unidades quedan de BAJA y sus IMEI se liberan (para
 * poder volver a registrarlos en la compra corregida).
 */
async function verificarAnulacionCompra(tx, { empresaId, compraId }) {
  const unidades = await tx.equipos.findMany({
    where: { empresaId, compraId, estado: { not: 'BAJA' } },
    select: { id: true, estado: true, identificadorPrincipal: true },
  });
  const ocupada = unidades.find((u) => u.estado !== 'EN_STOCK');
  if (ocupada) {
    throw new ErrorEquipos(`No se puede anular: el equipo ${ocupada.identificadorPrincipal} de esta compra ya no está en stock (${ocupada.estado}).`, 409);
  }
  return unidades;
}

async function darDeBajaUnidadesCompra(tx, { empresaId, compraId, usuarioId = null, motivo = 'Compra anulada' }) {
  const unidades = await verificarAnulacionCompra(tx, { empresaId, compraId });
  for (const u of unidades) {
    await tx.equipos.update({ where: { id: u.id }, data: { estado: 'BAJA' } });
    await tx.equipos_identificadores.deleteMany({ where: { equipoId: u.id, empresaId } });
    await registrarEvento(tx, {
      empresaId, equipoId: u.id, tipo: 'BAJA', usuarioId,
      documentoTipo: 'COMPRA', documentoId: compraId,
      detalle: { motivo, identificadorLiberado: u.identificadorPrincipal },
    });
  }
  return unidades.length;
}

module.exports = {
  LIMITE_SRI,
  leerSeries,
  textoGarantiaFactura,
  opcionesEquiposEmpresa,
  prepararSeriesVenta,
  equiposDeDetalles,
  aplicarVentaSeries,
  revertirVentaSeries,
  prepararDevolucionNC,
  aplicarDevolucionNC,
  identificadoresDesdeTexto,
  registrarSeriesCompra,
  verificarAnulacionCompra,
  darDeBajaUnidadesCompra,
};

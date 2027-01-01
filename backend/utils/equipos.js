// ====================================
// utils/equipos.js — AELA
// Lógica del módulo Equipos y Servicio Técnico
// (docs/plan-2026-12-17-modulo-equipos-servicio-tecnico.md).
// Todo lo de aquí solo se usa desde routes/equipos.js y
// routes/servicioTecnico.js, que exigen equiposHabilitado: con el módulo
// apagado nada de este archivo se ejecuta.
// ====================================
const crypto = require('crypto');

class ErrorEquipos extends Error {
  constructor(mensaje, status = 400) {
    super(mensaje);
    this.status = status;
  }
}

// ─── Plantillas de tipos de equipo ───────────────────────────────────────────
// Cada empresa crea sus tipos a partir de estas plantillas y puede editarlos.
const PLANTILLAS = {
  celulares: {
    nombre: 'Celulares y tablets',
    identificadores: [
      { clave: 'imei1', etiqueta: 'IMEI 1', obligatorio: true, validacion: 'imei' },
      { clave: 'imei2', etiqueta: 'IMEI 2', obligatorio: false, validacion: 'imei' },
      { clave: 'serie', etiqueta: 'Serie', obligatorio: false, validacion: 'alfanumerico' },
    ],
    atributos: [
      { clave: 'capacidad', etiqueta: 'Capacidad', tipo: 'opciones', opciones: ['32 GB', '64 GB', '128 GB', '256 GB', '512 GB', '1 TB'] },
      { clave: 'color', etiqueta: 'Color', tipo: 'texto' },
      { clave: 'ram', etiqueta: 'RAM', tipo: 'texto' },
      { clave: 'bateria', etiqueta: 'Salud de batería (%)', tipo: 'numero' },
    ],
    garantiaMesesNuevo: 12,
    garantiaMesesReacond: 3,
  },
  computadoras: {
    nombre: 'Computadoras y laptops',
    identificadores: [
      { clave: 'serie', etiqueta: 'Serie', obligatorio: true, validacion: 'alfanumerico' },
    ],
    atributos: [
      { clave: 'procesador', etiqueta: 'Procesador', tipo: 'texto' },
      { clave: 'ram', etiqueta: 'RAM', tipo: 'texto' },
      { clave: 'disco', etiqueta: 'Disco', tipo: 'texto' },
      { clave: 'pantalla', etiqueta: 'Pantalla', tipo: 'texto' },
    ],
    garantiaMesesNuevo: 12,
    garantiaMesesReacond: 3,
  },
  electrodomesticos: {
    nombre: 'Impresoras y electrodomésticos',
    identificadores: [
      { clave: 'serie', etiqueta: 'Serie', obligatorio: true, validacion: 'alfanumerico' },
    ],
    atributos: [
      { clave: 'tipoEquipo', etiqueta: 'Tipo de equipo', tipo: 'texto' },
    ],
    garantiaMesesNuevo: 12,
    garantiaMesesReacond: 3,
  },
  generico: {
    nombre: 'Otros equipos',
    identificadores: [
      { clave: 'serie', etiqueta: 'Serie', obligatorio: true, validacion: 'libre' },
    ],
    atributos: [],
    garantiaMesesNuevo: 12,
    garantiaMesesReacond: 3,
  },
};

const ESTADOS_EQUIPO = [
  'EN_STOCK', 'RESERVADO', 'VENDIDO', 'EN_TALLER', 'EN_REACONDICIONAMIENTO',
  'DEVUELTO_PROVEEDOR', 'BAJA', 'ENTREGADO',
];
const CONDICIONES = ['NUEVO', 'REACONDICIONADO', 'USADO'];
const GRADOS = ['A', 'B', 'C'];

// ─── Identificadores ─────────────────────────────────────────────────────────

// IMEI: 15 dígitos, el último es el dígito verificador (algoritmo de Luhn).
function imeiValido(valor) {
  const s = String(valor || '');
  if (!/^\d{15}$/.test(s)) return false;
  let suma = 0;
  for (let i = 0; i < 15; i++) {
    let d = Number(s[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    suma += d;
  }
  return suma % 10 === 0;
}

function normalizarIdentificador(valor, validacion = 'libre') {
  const s = String(valor ?? '').trim();
  if (!s) return '';
  if (validacion === 'imei') return s.replace(/\D/g, '');
  if (validacion === 'alfanumerico') return s.replace(/[\s-]/g, '').toUpperCase();
  return s.toUpperCase().slice(0, 60);
}

function definicionIdentificadores(tipo) {
  const lista = Array.isArray(tipo?.identificadores) ? tipo.identificadores : [];
  if (lista.length) return lista;
  return PLANTILLAS.generico.identificadores;
}

// Valida los identificadores recibidos contra la definición del tipo.
// Devuelve { principal, lista: [{tipo, valor}], valores: {clave: valor} }.
// `codigoInterno` (fase 5): equipo de cliente sin número de serie legible
// (se borró la etiqueta o nunca tuvo). Ningún identificador es obligatorio, se
// validan los que sí se escribieron y el código interno va al final.
function validarIdentificadores(tipo, recibidos = {}, { codigoInterno = null } = {}) {
  const defs = definicionIdentificadores(tipo);
  const valores = {};
  const lista = [];
  for (const def of defs) {
    const valor = normalizarIdentificador(recibidos?.[def.clave], def.validacion);
    if (!valor) {
      if (def.obligatorio && !codigoInterno) throw new ErrorEquipos(`Falta ${def.etiqueta}`);
      continue;
    }
    if (valor.length > 60) throw new ErrorEquipos(`${def.etiqueta} es demasiado largo`);
    if (def.validacion === 'imei' && !imeiValido(valor)) {
      throw new ErrorEquipos(`${def.etiqueta} no es válido: debe tener 15 dígitos y su dígito verificador debe cuadrar. Revise que esté bien digitado.`);
    }
    if (def.validacion === 'alfanumerico' && !/^[A-Z0-9./_]+$/.test(valor)) {
      throw new ErrorEquipos(`${def.etiqueta} solo admite letras y números`);
    }
    valores[def.clave] = valor;
    lista.push({ tipo: def.clave, valor });
  }
  if (codigoInterno) {
    valores[CLAVE_CODIGO_INTERNO] = codigoInterno;
    lista.push({ tipo: CLAVE_CODIGO_INTERNO, valor: codigoInterno });
  }
  if (!lista.length) throw new ErrorEquipos('Ingrese al menos un identificador (IMEI o serie)');
  const repetidos = lista.map((x) => x.valor).filter((v, i, arr) => arr.indexOf(v) !== i);
  if (repetidos.length) throw new ErrorEquipos(`El identificador ${repetidos[0]} está repetido en el mismo equipo`);
  return { principal: lista[0].valor, lista, valores };
}

function limpiarAtributos(tipo, recibidos = {}) {
  const defs = Array.isArray(tipo?.atributos) ? tipo.atributos : [];
  const out = {};
  // Atributos definidos por el tipo + cualquier otro que envíen (texto libre),
  // limitados en cantidad y largo para no guardar basura.
  const claves = new Set([...defs.map((d) => d.clave), ...Object.keys(recibidos || {})]);
  let n = 0;
  for (const clave of claves) {
    if (n >= 30) break;
    if (!/^[a-zA-Z0-9_]{1,40}$/.test(clave)) continue;
    const v = recibidos?.[clave];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    out[clave] = String(v).trim().slice(0, 120);
    n++;
  }
  return out;
}

// ─── Garantía ────────────────────────────────────────────────────────────────
function sumarMeses(fecha, meses) {
  const d = new Date(fecha);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + Number(meses || 0));
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return d;
}

function mesesGarantia(tipo, condicion) {
  if (!tipo) return 0;
  if (condicion === 'NUEVO') return Number(tipo.garantiaMesesNuevo) || 0;
  return Number(tipo.garantiaMesesReacond) || 0;
}

function calcularGarantiaHasta(fechaVenta, meses) {
  if (!fechaVenta || !(Number(meses) > 0)) return null;
  return sumarMeses(fechaVenta, meses);
}

function estadoGarantia(equipo, ahora = new Date()) {
  if (!equipo?.garantiaHasta) return { vigente: false, texto: 'Sin garantía registrada' };
  const hasta = new Date(equipo.garantiaHasta);
  const dias = Math.ceil((hasta - ahora) / 86400000);
  if (dias < 0) return { vigente: false, dias, texto: `Vencida hace ${-dias} día(s)` };
  return { vigente: true, dias, texto: `Vigente: quedan ${dias} día(s)` };
}

// ─── Órdenes de servicio ─────────────────────────────────────────────────────
const TIPOS_ORDEN = ['REPARACION', 'MANTENIMIENTO', 'GARANTIA'];
const PRIORIDADES = ['BAJA', 'NORMAL', 'ALTA', 'URGENTE'];
const ESTADOS_ORDEN = [
  'RECIBIDO', 'EN_DIAGNOSTICO', 'ESPERA_APROBACION', 'EN_REPARACION',
  'ESPERA_REPUESTO', 'LISTO', 'ENTREGADO', 'NO_REPARADO', 'ANULADA',
];
const ESTADOS_ORDEN_CERRADOS = ['ENTREGADO', 'ANULADA'];

// Cambios de estado permitidos desde el tablero. ENTREGADO y ANULADA tienen
// sus propios endpoints (entregar / anular) porque hacen más cosas.
const TRANSICIONES_ORDEN = {
  RECIBIDO:          ['EN_DIAGNOSTICO', 'EN_REPARACION', 'NO_REPARADO'],
  EN_DIAGNOSTICO:    ['ESPERA_APROBACION', 'EN_REPARACION', 'NO_REPARADO', 'RECIBIDO'],
  ESPERA_APROBACION: ['EN_REPARACION', 'NO_REPARADO', 'EN_DIAGNOSTICO'],
  EN_REPARACION:     ['ESPERA_REPUESTO', 'LISTO', 'NO_REPARADO', 'EN_DIAGNOSTICO'],
  ESPERA_REPUESTO:   ['EN_REPARACION', 'NO_REPARADO'],
  LISTO:             ['EN_REPARACION'],
  NO_REPARADO:       ['EN_DIAGNOSTICO'],
  ENTREGADO:         [],
  ANULADA:           [],
};

function transicionPermitida(desde, hacia) {
  return (TRANSICIONES_ORDEN[desde] || []).includes(hacia);
}

function redondear(n) {
  return Number((Number(n) || 0).toFixed(2));
}

function normalizarItems(items) {
  if (!Array.isArray(items)) throw new ErrorEquipos('Los ítems deben ser una lista');
  if (items.length > 100) throw new ErrorEquipos('Demasiados ítems en la orden');
  return items.map((it, i) => {
    const tipo = it?.tipo === 'REPUESTO' ? 'REPUESTO' : 'MANO_OBRA';
    const descripcion = String(it?.descripcion || '').trim().slice(0, 300);
    const cantidad = Number(it?.cantidad);
    const precioUnitario = Number(it?.precioUnitario);
    const ivaPorcentaje = Number(it?.ivaPorcentaje ?? 0);
    if (!descripcion) throw new ErrorEquipos(`Ítem ${i + 1}: falta la descripción`);
    if (!(cantidad > 0)) throw new ErrorEquipos(`Ítem ${i + 1}: la cantidad debe ser mayor a cero`);
    if (!(precioUnitario >= 0)) throw new ErrorEquipos(`Ítem ${i + 1}: precio no válido`);
    if (!(ivaPorcentaje >= 0 && ivaPorcentaje <= 100)) throw new ErrorEquipos(`Ítem ${i + 1}: IVA no válido`);
    return {
      tipo,
      codigoPrincipal: String(it?.codigoPrincipal || '').trim().slice(0, 50) || null,
      descripcion,
      cantidad: Number(cantidad.toFixed(4)),
      precioUnitario: Number(precioUnitario.toFixed(4)),
      ivaPorcentaje,
    };
  });
}

function calcularTotalesItems(items = []) {
  let subtotal = 0;
  let iva = 0;
  for (const it of items) {
    const base = (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0);
    subtotal += base;
    iva += base * ((Number(it.ivaPorcentaje) || 0) / 100);
  }
  subtotal = redondear(subtotal);
  iva = redondear(iva);
  return { subtotal, iva, total: redondear(subtotal + iva) };
}

// Equipos de clientes sin serie: código interno único "SS-XXXXXXXX" que se
// imprime en la orden (y en una etiqueta para pegar en el equipo).
const CLAVE_CODIGO_INTERNO = 'interno';
async function generarCodigoInterno(tx, empresaId) {
  for (let i = 0; i < 6; i++) {
    const codigo = `SS-${generarCodigoConsulta(8)}`;
    const existe = await tx.equipos_identificadores.findFirst({ where: { empresaId, valor: codigo }, select: { id: true } });
    if (!existe) return codigo;
  }
  throw new ErrorEquipos('No se pudo generar el código interno: intente de nuevo', 409);
}

// Código corto para que el cliente consulte su orden (sin letras confusas).
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generarCodigoConsulta(largo = 10) {
  const bytes = crypto.randomBytes(largo);
  let s = '';
  for (let i = 0; i < largo; i++) s += ALFABETO[bytes[i] % ALFABETO.length];
  return s;
}

// ─── Persistencia ────────────────────────────────────────────────────────────
async function registrarEvento(tx, { empresaId, equipoId, tipo, usuarioId = null, documentoTipo = null, documentoId = null, detalle = null, costo = null }) {
  return tx.equipos_eventos.create({
    data: {
      empresaId, equipoId, tipo,
      usuarioId: usuarioId || null,
      documentoTipo, documentoId,
      detalle: detalle || undefined,
      costo: costo === null || costo === undefined ? null : redondear(costo),
    },
  });
}

// Revisa en la BD que ningún identificador ya exista en otra unidad.
async function verificarIdentificadoresLibres(tx, empresaId, lista, excluirEquipoId = null) {
  const valores = lista.map((x) => x.valor);
  const existentes = await tx.equipos_identificadores.findMany({
    where: {
      empresaId,
      valor: { in: valores },
      ...(excluirEquipoId ? { NOT: { equipoId: excluirEquipoId } } : {}),
    },
    select: { valor: true, equipoId: true },
  });
  if (existentes.length) {
    throw new ErrorEquipos(`El identificador ${existentes[0].valor} ya está registrado en otro equipo (ficha #${existentes[0].equipoId})`, 409);
  }
}

// Crea una unidad con sus identificadores y el evento inicial, dentro de `tx`.
async function crearEquipo(tx, empresaId, datos, usuarioId) {
  let tipo = null;
  if (datos.equipoTipoId) {
    tipo = await tx.equipos_tipos.findFirst({ where: { id: Number(datos.equipoTipoId), empresaId } });
    if (!tipo) throw new ErrorEquipos('Tipo de equipo no encontrado', 404);
  }
  const propietario = datos.propietario === 'CLIENTE' ? 'CLIENTE' : 'EMPRESA';
  // Solo los equipos de clientes (taller) pueden ingresar sin serie: el stock
  // propio siempre necesita su IMEI/serie real para venderse.
  const codigoInterno = propietario === 'CLIENTE' && datos.sinSerie ? await generarCodigoInterno(tx, empresaId) : null;
  // Si además se escribió un IMEI (celular con la etiqueta borrada), ese queda
  // como principal; si no, el código interno.
  const { principal, lista, valores } = validarIdentificadores(tipo, datos.identificadores, { codigoInterno });
  await verificarIdentificadoresLibres(tx, empresaId, lista);

  const clienteId = datos.clienteId ? Number(datos.clienteId) : null;
  if (propietario === 'CLIENTE' && !clienteId) throw new ErrorEquipos('Indique el cliente dueño del equipo');
  if (clienteId) {
    const cli = await tx.clientes.findFirst({ where: { id: clienteId, empresaId }, select: { id: true } });
    if (!cli) throw new ErrorEquipos('Cliente no encontrado', 404);
  }
  let productoId = null;
  if (propietario === 'EMPRESA' && datos.productoId) {
    const prod = await tx.productos_servicios.findFirst({ where: { id: Number(datos.productoId), empresaId }, select: { id: true } });
    if (!prod) throw new ErrorEquipos('Producto no encontrado', 404);
    productoId = prod.id;
  }

  const condicion = CONDICIONES.includes(datos.condicion) ? datos.condicion : (propietario === 'CLIENTE' ? 'USADO' : 'NUEVO');
  const grado = GRADOS.includes(datos.grado) ? datos.grado : null;
  const estado = propietario === 'CLIENTE'
    ? (datos.estado === 'EN_TALLER' ? 'EN_TALLER' : 'ENTREGADO')
    : 'EN_STOCK';
  const origen = propietario === 'CLIENTE' ? 'TALLER' : (['INVENTARIO_INICIAL', 'COMPRA', 'TRADE_IN'].includes(datos.origen) ? datos.origen : 'INGRESO_MANUAL');

  const equipo = await tx.equipos.create({
    data: {
      empresaId,
      equipoTipoId: tipo?.id || null,
      productoId,
      identificadorPrincipal: principal,
      identificadores: valores,
      atributos: limpiarAtributos(tipo, datos.atributos),
      marca: String(datos.marca || '').trim().slice(0, 80) || null,
      modelo: String(datos.modelo || '').trim().slice(0, 120) || null,
      propietario,
      clienteId,
      condicion,
      grado,
      estado,
      costo: propietario === 'EMPRESA' ? redondear(datos.costo) : 0,
      precioSugerido: datos.precioSugerido !== undefined && datos.precioSugerido !== '' && datos.precioSugerido !== null
        ? redondear(datos.precioSugerido) : null,
      origen,
      notas: String(datos.notas || '').trim().slice(0, 2000) || null,
    },
  });
  await tx.equipos_identificadores.createMany({
    data: lista.map((x) => ({ empresaId, equipoId: equipo.id, tipo: x.tipo, valor: x.valor })),
  });
  await registrarEvento(tx, {
    empresaId,
    equipoId: equipo.id,
    tipo: propietario === 'CLIENTE' ? 'REGISTRO_CLIENTE' : 'INGRESO',
    usuarioId,
    detalle: { origen, condicion },
    costo: propietario === 'EMPRESA' ? equipo.costo : null,
  });
  return equipo;
}

// Busca por IMEI/serie exacto (lo que entrega un lector de código de barras).
async function buscarPorIdentificador(tx, empresaId, valor) {
  const crudo = String(valor || '').trim();
  if (!crudo) return null;
  const candidatos = [...new Set([
    crudo.toUpperCase(),
    normalizarIdentificador(crudo, 'alfanumerico'),
    normalizarIdentificador(crudo, 'imei'),
  ].filter(Boolean))];
  const ident = await tx.equipos_identificadores.findFirst({
    where: { empresaId, valor: { in: candidatos } },
    select: { equipoId: true },
  });
  return ident?.equipoId || null;
}

// Tipos base de la empresa (2026-12-18): un negocio puede vender a la vez
// celulares, computadoras y electrodomésticos, así que no se elige un "rubro":
// se crean los cuatro tipos de las plantillas y cada PRODUCTO indica el suyo
// (de ahí salen los identificadores —IMEI o serie— y los meses de garantía).
// Solo si la empresa aún no tiene ninguno; el índice único (empresaId,
// nombre) + skipDuplicates evita duplicados si dos pantallas llegan a la vez.
async function asegurarTiposBase(db, empresaId) {
  if (require('./accesoSuscripcion').soloLecturaActual()) return 0;
  const existentes = await db.equipos_tipos.count({ where: { empresaId } });
  if (existentes > 0) return 0;
  const data = Object.entries(PLANTILLAS).map(([plantilla, p]) => ({
    empresaId,
    nombre: p.nombre,
    plantilla,
    identificadores: p.identificadores,
    atributos: p.atributos,
    garantiaMesesNuevo: p.garantiaMesesNuevo,
    garantiaMesesReacond: p.garantiaMesesReacond,
  }));
  const r = await db.equipos_tipos.createMany({ data, skipDuplicates: true });
  return r?.count ?? data.length;
}

module.exports = {
  asegurarTiposBase,
  ErrorEquipos,
  PLANTILLAS,
  ESTADOS_EQUIPO,
  CONDICIONES,
  GRADOS,
  TIPOS_ORDEN,
  PRIORIDADES,
  ESTADOS_ORDEN,
  ESTADOS_ORDEN_CERRADOS,
  TRANSICIONES_ORDEN,
  imeiValido,
  normalizarIdentificador,
  validarIdentificadores,
  limpiarAtributos,
  sumarMeses,
  mesesGarantia,
  calcularGarantiaHasta,
  estadoGarantia,
  transicionPermitida,
  normalizarItems,
  calcularTotalesItems,
  generarCodigoConsulta,
  CLAVE_CODIGO_INTERNO,
  generarCodigoInterno,
  registrarEvento,
  verificarIdentificadoresLibres,
  crearEquipo,
  buscarPorIdentificador,
  redondear,
};

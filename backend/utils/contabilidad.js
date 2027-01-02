const prisma = require('../config/prisma');
const { CONCEPTOS_NOMINA } = require('./catalogosCuentasReferencia');
const { parsearNotaCreditoRecibidaXml } = require('./sri');
const { diaCalendarioEC } = require('./fechas');
const { categoriaFormaPago } = require('./formasPago');
const { motivoSinCobro } = require('./cuentasPorCobrar');

const round2 = (n) => Number((Number(n || 0)).toFixed(2));

function toInt(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function endOfMonth(value) {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
}

function startOfMonth(value) {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
}

function extractSequence(numero) {
  const match = String(numero || '').match(/(\d+)$/);
  return match ? Number.parseInt(match[1], 10) : 0;
}

async function siguienteNumeroAsiento({ empresaId, fecha = diaCalendarioEC(), tx = prisma }) {
  const empresaIdNum = toInt(empresaId);
  if (!empresaIdNum) throw new Error('empresaId es requerido para numerar el asiento');

  const inicio = startOfMonth(fecha);
  const fin = endOfMonth(fecha);
  // El consecutivo debe ser el MÁXIMO realmente usado en el período, no el
  // del asiento con la fecha más reciente ni el creado más recientemente
  // por separado — un asiento correctivo con fecha atrasada (ej. una
  // corrección de 2026 para un comprobante de enero/2024) se crea DESPUÉS
  // en el tiempo real pero con una fecha contable ANTERIOR a otros
  // asientos del mismo mes, así que "el de fecha más reciente" podía tener
  // un consecutivo menor y producir un número YA USADO (bug real: 2
  // correcciones seguidas del mismo mes generaron el mismo "202401-0007").
  const asientosDelPeriodo = await tx.asientos_contables.findMany({
    where: { empresaId: empresaIdNum, fecha: { gte: inicio, lte: fin } },
    select: { numero: true },
  });
  const maxSecuencia = asientosDelPeriodo.reduce((max, a) => Math.max(max, extractSequence(a.numero)), 0);

  const consecutivo = maxSecuencia + 1;
  const date = new Date(fecha);
  const periodo = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;
  return `${periodo}-${String(consecutivo).padStart(4, '0')}`;
}

// Numeración genérica "PREFIJO-AAAAMM-NNNN" para documentos de otros módulos
// (cobros, pagos a proveedor, comprobantes bancarios) — mismo criterio que
// siguienteNumeroAsiento (busca el máximo del mes vía regex, sin tabla de
// secuencias separada), parametrizado por modelo Prisma y prefijo.
async function siguienteNumeroGenerico({ modelo, prefijo, empresaId, fecha = diaCalendarioEC(), tx = prisma }) {
  const empresaIdNum = toInt(empresaId);
  if (!empresaIdNum) throw new Error('empresaId es requerido para numerar el documento');

  const inicio = startOfMonth(fecha);
  const fin = endOfMonth(fecha);
  // Mismo fix que siguienteNumeroAsiento: el consecutivo debe ser el MÁXIMO
  // realmente usado en el período, no el del registro con la fecha más
  // reciente (un registro con fecha atrasada creado después en el tiempo
  // real podía calcular un consecutivo ya usado por otro).
  const registrosDelPeriodo = await tx[modelo].findMany({
    where: {
      empresaId: empresaIdNum,
      fecha: { gte: inicio, lte: fin },
      numero: { startsWith: `${prefijo}-` },
    },
    select: { numero: true },
  });
  const maxSecuencia = registrosDelPeriodo.reduce((max, r) => Math.max(max, extractSequence(r.numero)), 0);

  const consecutivo = maxSecuencia + 1;
  const date = new Date(fecha);
  const periodo = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;
  return `${prefijo}-${periodo}-${String(consecutivo).padStart(4, '0')}`;
}

async function ensureCuentaMovimiento({
  empresaId,
  codigo,
  nombre,
  tipo,
  naturaleza,
  nivel = 4,
  codigoPadre = null,
  tx = prisma,
}) {
  const empresaIdNum = toInt(empresaId);
  if (!empresaIdNum) throw new Error('empresaId es requerido para asegurar cuentas contables');
  if (!codigo || !nombre || !tipo || !naturaleza) {
    throw new Error('El código, el nombre, el tipo y la naturaleza de la cuenta contable son obligatorios');
  }

  const existente = await tx.plan_cuentas.findFirst({
    where: { empresaId: empresaIdNum, codigo },
  });

  if (existente) {
    return tx.plan_cuentas.update({
      where: { id: existente.id },
      data: {
        nombre,
        tipo,
        naturaleza,
        nivel: Number.isFinite(Number(nivel)) ? Number(nivel) : existente.nivel,
        codigoPadre: codigoPadre || existente.codigoPadre || null,
        aceptaMovimiento: true,
        activo: true,
      },
    });
  }

  return tx.plan_cuentas.create({
    data: {
      empresaId: empresaIdNum,
      codigo,
      nombre,
      nivel: Number.isFinite(Number(nivel)) ? Number(nivel) : 4,
      tipo,
      naturaleza,
      codigoPadre: codigoPadre || null,
      aceptaMovimiento: true,
      activo: true,
    },
  });
}

function normalizarDetalles(detalles = []) {
  if (!Array.isArray(detalles) || detalles.length < 2) {
    throw new Error('El asiento necesita una descripción y al menos 2 líneas');
  }

  const normalizados = detalles.map((d) => ({
    cuentaId: toInt(d.cuentaId),
    centroCostoId: toInt(d.centroCostoId) || null,
    descripcion: d.descripcion || null,
    debe: round2(d.debe || 0),
    haber: round2(d.haber || 0),
  }));

  if (normalizados.some((d) => !d.cuentaId || (d.debe <= 0 && d.haber <= 0) || (d.debe > 0 && d.haber > 0))) {
    throw new Error('Cada detalle debe tener cuentaId y solo un valor positivo (debe o haber)');
  }

  const totalDebe = round2(normalizados.reduce((acc, d) => acc + d.debe, 0));
  const totalHaber = round2(normalizados.reduce((acc, d) => acc + d.haber, 0));
  if (totalDebe !== totalHaber) {
    throw new Error(`Partida descuadrada: debe=${totalDebe} haber=${totalHaber}`);
  }

  return { normalizados, totalDebe, totalHaber };
}

async function validarCuentasMovimiento({ empresaId, detalles, tx = prisma }) {
  const empresaIdNum = toInt(empresaId);
  const cuentaIds = [...new Set(detalles.map((d) => d.cuentaId))];
  const cuentas = await tx.plan_cuentas.findMany({
    where: {
      empresaId: empresaIdNum,
      id: { in: cuentaIds },
    },
  });

  if (cuentas.length !== cuentaIds.length) {
    throw new Error('Una o más cuentas no existen para la empresa actual');
  }

  if (cuentas.some((c) => !c.aceptaMovimiento || !c.activo)) {
    throw new Error('Solo cuentas activas y de movimiento pueden usarse en asientos');
  }

  return cuentas;
}

async function validarCentrosCostoMovimiento({ empresaId, detalles, tx = prisma }) {
  const empresaIdNum = toInt(empresaId);
  const centroCostoIds = [...new Set(detalles.map((d) => d.centroCostoId).filter(Boolean))];
  if (centroCostoIds.length === 0) return;

  const centros = await tx.centros_costo.findMany({
    where: { empresaId: empresaIdNum, id: { in: centroCostoIds } },
  });

  if (centros.length !== centroCostoIds.length) {
    throw new Error('Uno o más centros de costo no existen para la empresa actual');
  }
  if (centros.some((c) => !c.activo)) {
    throw new Error('Solo centros de costo activos pueden usarse en asientos');
  }
}

async function crearAsientoContable({
  empresaId,
  fecha = new Date(),
  descripcion,
  tipo = 'MANUAL',
  referencia = null,
  facturaId = null,
  cajaId = null,
  usuarioId = null,
  detalles = [],
  cerrado = false,
  tx = prisma,
}) {
  const empresaIdNum = toInt(empresaId);
  if (!empresaIdNum) throw new Error('empresaId es requerido para crear el asiento');
  if (!descripcion) throw new Error('La descripción es obligatoria');

  const { normalizados, totalDebe, totalHaber } = normalizarDetalles(detalles);
  await validarCuentasMovimiento({ empresaId: empresaIdNum, detalles: normalizados, tx });
  await validarCentrosCostoMovimiento({ empresaId: empresaIdNum, detalles: normalizados, tx });

  const numero = await siguienteNumeroAsiento({ empresaId: empresaIdNum, fecha, tx });

  return tx.asientos_contables.create({
    data: {
      empresaId: empresaIdNum,
      numero,
      fecha: new Date(fecha),
      descripcion,
      tipo,
      referencia,
      facturaId: toInt(facturaId),
      cajaId: toInt(cajaId),
      totalDebe,
      totalHaber,
      cerrado: Boolean(cerrado),
      usuarioId: toInt(usuarioId),
      detalles: { create: normalizados },
    },
    include: {
      detalles: {
        include: { cuenta: true, centroCosto: true },
        orderBy: { id: 'asc' },
      },
    },
  });
}

function _parsePeriodoNomina(periodo) {
  const match = /^(\d{2})\/(\d{4})$/.exec(String(periodo || ''));
  if (!match) throw new Error('periodo debe tener formato MM/YYYY');
  return { mes: Number(match[1]), anio: Number(match[2]) };
}

function _calcularTotalesNomina(detallesNomina) {
  const sumar = (campo) => round2(detallesNomina.reduce((acc, d) => acc + Number(d[campo] || 0), 0));

  const totalIngresos = sumar('totalIngresos');
  const totalAportePersonal = sumar('aportePersonalIESS');
  const totalImpuestoRenta = sumar('impuestoRenta');
  const totalPrestamosIESS = sumar('prestamosIESS');
  const totalAnticipos = sumar('anticipos');
  const totalOtrosDescuentos = sumar('otrosDescuentos');
  const totalDescuentos = round2(totalAportePersonal + totalImpuestoRenta + totalPrestamosIESS + totalAnticipos + totalOtrosDescuentos);

  return {
    totalIngresos,
    totalDecimoTercero: sumar('decimoTerceroProp'),
    totalDecimoCuarto: sumar('decimoCuartoProp'),
    totalFondosReserva: sumar('fondosReservaProp'),
    totalVacaciones: sumar('vacacionesProp'),
    totalAportePatronal: sumar('aportePatronal'),
    totalAportePersonal,
    totalImpuestoRenta,
    totalPrestamosIESS,
    totalAnticipos,
    totalOtrosDescuentos,
    // Derivado de la ecuación contable (ingresos - descuentos), no de sumar la columna
    // netoApagar directamente — así el asiento cuadra exacto sin importar redondeos
    // fila a fila ya calculados por el módulo de nómina.
    totalNeto: round2(totalIngresos - totalDescuentos),
  };
}

async function crearAsientoNominaPeriodo({ empresaId, periodo, usuarioId, fecha = new Date(), db = prisma }) {
  const empresaIdNum = toInt(empresaId);
  const { mes, anio } = _parsePeriodoNomina(periodo);

  const nomina = await db.nominas.findFirst({ where: { empresaId: empresaIdNum, mes, anio } });
  if (!nomina) throw new Error(`No existe una nómina para el período ${periodo}`);

  const referencia = `NOMINA-${nomina.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: empresaIdNum, tipo: 'NOMINA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const detallesNomina = await db.nomina_detalles.findMany({ where: { nominaId: nomina.id } });
  if (detallesNomina.length === 0) throw new Error('La nómina no tiene detalles de empleados calculados');

  const t = _calcularTotalesNomina(detallesNomina);
  if (t.totalIngresos <= 0) return { asiento: null, creado: false };

  const mapaConfig = await obtenerCuentasReferenciaConfiguradas({ empresaId: empresaIdNum, categoria: 'NOMINA', tx: db });
  const cuentaPorConcepto = (codigoReferencia) => {
    const c = CONCEPTOS_NOMINA.find((x) => x.codigoReferencia === codigoReferencia);
    return _resolverCuentaPorCodigo({
      empresaId: empresaIdNum, mapaConfig, codigoReferencia,
      codigoDefault: c.codigoDefault, nombreDefault: c.nombreDefault, tipoDefault: c.tipoDefault, naturalezaDefault: c.naturalezaDefault, tx: db,
    });
  };

  const detalles = [];

  const cuentaGastoSueldos = await cuentaPorConcepto('GASTO_SUELDOS');
  detalles.push({ cuentaId: cuentaGastoSueldos.id, descripcion: `Sueldos ${periodo}`, debe: t.totalIngresos, haber: 0 });

  if (t.totalAportePatronal > 0) {
    const cuenta = await cuentaPorConcepto('GASTO_APORTE_PATRONAL');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Aporte patronal IESS ${periodo}`, debe: t.totalAportePatronal, haber: 0 });
  }
  if (t.totalDecimoTercero > 0) {
    const cuenta = await cuentaPorConcepto('GASTO_PROV_DECIMO_TERCERO');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión décimo tercero ${periodo}`, debe: t.totalDecimoTercero, haber: 0 });
  }
  if (t.totalDecimoCuarto > 0) {
    const cuenta = await cuentaPorConcepto('GASTO_PROV_DECIMO_CUARTO');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión décimo cuarto ${periodo}`, debe: t.totalDecimoCuarto, haber: 0 });
  }
  if (t.totalFondosReserva > 0) {
    const cuenta = await cuentaPorConcepto('GASTO_PROV_FONDOS_RESERVA');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión fondos de reserva ${periodo}`, debe: t.totalFondosReserva, haber: 0 });
  }
  if (t.totalVacaciones > 0) {
    const cuenta = await cuentaPorConcepto('GASTO_PROV_VACACIONES');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión vacaciones ${periodo}`, debe: t.totalVacaciones, haber: 0 });
  }

  const cuentaSueldosPagar = await cuentaPorConcepto('SUELDOS_POR_PAGAR');
  detalles.push({ cuentaId: cuentaSueldosPagar.id, descripcion: `Neto a pagar ${periodo}`, debe: 0, haber: t.totalNeto });

  const totalIess = round2(t.totalAportePersonal + t.totalAportePatronal + t.totalPrestamosIESS);
  if (totalIess > 0) {
    const cuenta = await cuentaPorConcepto('IESS_POR_PAGAR');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Aportes IESS ${periodo}`, debe: 0, haber: totalIess });
  }
  if (t.totalImpuestoRenta > 0) {
    const cuenta = await cuentaPorConcepto('RETENCION_IR_POR_PAGAR');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Retención IR ${periodo}`, debe: 0, haber: t.totalImpuestoRenta });
  }
  if (t.totalDecimoTercero > 0) {
    const cuenta = await cuentaPorConcepto('PROV_DECIMO_TERCERO_PAGAR');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión décimo tercero ${periodo}`, debe: 0, haber: t.totalDecimoTercero });
  }
  if (t.totalDecimoCuarto > 0) {
    const cuenta = await cuentaPorConcepto('PROV_DECIMO_CUARTO_PAGAR');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión décimo cuarto ${periodo}`, debe: 0, haber: t.totalDecimoCuarto });
  }
  if (t.totalFondosReserva > 0) {
    const cuenta = await cuentaPorConcepto('PROV_FONDOS_RESERVA_PAGAR');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión fondos de reserva ${periodo}`, debe: 0, haber: t.totalFondosReserva });
  }
  if (t.totalVacaciones > 0) {
    const cuenta = await cuentaPorConcepto('PROV_VACACIONES_PAGAR');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Provisión vacaciones ${periodo}`, debe: 0, haber: t.totalVacaciones });
  }
  if (t.totalAnticipos > 0) {
    const cuenta = await cuentaPorConcepto('ANTICIPOS_EMPLEADOS');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Descuento anticipos ${periodo}`, debe: 0, haber: t.totalAnticipos });
  }
  if (t.totalOtrosDescuentos > 0) {
    const cuenta = await cuentaPorConcepto('OTROS_DESCUENTOS_NOMINA');
    detalles.push({ cuentaId: cuenta.id, descripcion: `Otros descuentos ${periodo}`, debe: 0, haber: t.totalOtrosDescuentos });
  }

  const asiento = await crearAsientoContable({
    empresaId: empresaIdNum,
    fecha,
    descripcion: `Provisión de nómina — ${periodo}`,
    tipo: 'NOMINA',
    referencia,
    usuarioId,
    tx: db,
    detalles,
  });

  return { asiento, creado: true };
}

async function crearAsientoPagoNominaPeriodo({ empresaId, periodo, usuarioId, fecha = new Date(), db = prisma }) {
  const empresaIdNum = toInt(empresaId);
  const { mes, anio } = _parsePeriodoNomina(periodo);

  const nomina = await db.nominas.findFirst({ where: { empresaId: empresaIdNum, mes, anio } });
  if (!nomina) throw new Error(`No existe una nómina para el período ${periodo}`);

  const referenciaProvision = `NOMINA-${nomina.id}`;
  const asientoProvision = await db.asientos_contables.findFirst({
    where: { empresaId: empresaIdNum, tipo: 'NOMINA', referencia: referenciaProvision },
  });
  if (!asientoProvision) {
    throw new Error('No se puede registrar el pago: primero debe generarse la provisión de la nómina (estado PROCESADA)');
  }

  const referencia = `NOMINA-PAGO-${nomina.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: empresaIdNum, tipo: 'NOMINA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const detallesNomina = await db.nomina_detalles.findMany({ where: { nominaId: nomina.id } });
  const { totalNeto } = _calcularTotalesNomina(detallesNomina);
  if (totalNeto <= 0) return { asiento: null, creado: false };

  // Misma cuenta configurable que la provisión (crearAsientoNominaPeriodo) —
  // deben coincidir siempre, si no el saldo de "Sueldos por Pagar" queda
  // descuadrado entre dos cuentas distintas del mayor.
  const mapaConfig = await obtenerCuentasReferenciaConfiguradas({ empresaId: empresaIdNum, categoria: 'NOMINA', tx: db });
  const conceptoSueldosPagar = CONCEPTOS_NOMINA.find((x) => x.codigoReferencia === 'SUELDOS_POR_PAGAR');
  const cuentaSueldosPagar = await _resolverCuentaPorCodigo({
    empresaId: empresaIdNum, mapaConfig, codigoReferencia: 'SUELDOS_POR_PAGAR',
    codigoDefault: conceptoSueldosPagar.codigoDefault, nombreDefault: conceptoSueldosPagar.nombreDefault,
    tipoDefault: conceptoSueldosPagar.tipoDefault, naturalezaDefault: conceptoSueldosPagar.naturalezaDefault, tx: db,
  });
  const cuentaCaja = await ensureCuentaMovimiento({
    empresaId: empresaIdNum, tx: db,
    codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO',
  });

  const asiento = await crearAsientoContable({
    empresaId: empresaIdNum,
    fecha,
    descripcion: `Pago de nómina — ${periodo}`,
    tipo: 'NOMINA',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaSueldosPagar.id, descripcion: `Pago neto ${periodo}`, debe: totalNeto, haber: 0 },
      { cuentaId: cuentaCaja.id, descripcion: `Pago neto ${periodo}`, debe: 0, haber: totalNeto },
    ],
  });

  return { asiento, creado: true };
}

// Pago de una ausencia de tipo vacación ya aprobada — descarga la provisión
// mensual de vacaciones (PROV_VACACIONES_PAGAR) acumulada en crearAsientoNominaPeriodo.
async function crearAsientoPagoVacaciones({ empresaId, ausenciaId, valor, usuarioId, fecha = new Date(), db = prisma }) {
  const empresaIdNum = toInt(empresaId);
  const referencia = `VACACIONES-${ausenciaId}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: empresaIdNum, tipo: 'NOMINA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const montoValor = round2(valor);
  if (montoValor <= 0) return { asiento: null, creado: false };

  const mapaConfig = await obtenerCuentasReferenciaConfiguradas({ empresaId: empresaIdNum, categoria: 'NOMINA', tx: db });
  const conceptoLiab = CONCEPTOS_NOMINA.find((x) => x.codigoReferencia === 'PROV_VACACIONES_PAGAR');
  const cuentaLiab = await _resolverCuentaPorCodigo({
    empresaId: empresaIdNum, mapaConfig, codigoReferencia: 'PROV_VACACIONES_PAGAR',
    codigoDefault: conceptoLiab.codigoDefault, nombreDefault: conceptoLiab.nombreDefault,
    tipoDefault: conceptoLiab.tipoDefault, naturalezaDefault: conceptoLiab.naturalezaDefault, tx: db,
  });
  const cuentaCaja = await ensureCuentaMovimiento({
    empresaId: empresaIdNum, tx: db,
    codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO',
  });

  const asiento = await crearAsientoContable({
    empresaId: empresaIdNum,
    fecha,
    descripcion: 'Pago de vacaciones',
    tipo: 'NOMINA',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaLiab.id, descripcion: 'Pago vacaciones', debe: montoValor, haber: 0 },
      { cuentaId: cuentaCaja.id, descripcion: 'Pago vacaciones', debe: 0, haber: montoValor },
    ],
  });

  return { asiento, creado: true };
}

// Pago de una corrida de nomina_pagos_especiales (décimo tercero/cuarto,
// utilidades 15% o liquidación de haberes). Décimo tercero/cuarto descargan
// la provisión mensual ya expensada mes a mes; utilidades y los componentes
// nuevos de liquidación (sueldo pendiente, indemnización/desahucio) se
// expensan recién en este asiento, ya que no tuvieron provisión previa.
async function crearAsientoPagoEspecialNomina({ empresaId, pagoEspecialId, usuarioId, fecha = new Date(), db = prisma }) {
  const empresaIdNum = toInt(empresaId);
  const pago = await db.nomina_pagos_especiales.findFirst({
    where: { id: toInt(pagoEspecialId), empresaId: empresaIdNum },
    include: { detalles: true },
  });
  if (!pago) throw new Error('Pago especial no encontrado');

  const referencia = `PAGOESP-${pago.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: empresaIdNum, tipo: 'NOMINA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const total = round2(pago.totalPagado);
  if (total <= 0) throw new Error('El pago no tiene un monto válido para generar el asiento');

  const mapaConfig = await obtenerCuentasReferenciaConfiguradas({ empresaId: empresaIdNum, categoria: 'NOMINA', tx: db });
  const cuentaPorConcepto = async (codigoReferencia) => {
    const c = CONCEPTOS_NOMINA.find((x) => x.codigoReferencia === codigoReferencia);
    return _resolverCuentaPorCodigo({
      empresaId: empresaIdNum, mapaConfig, codigoReferencia,
      codigoDefault: c.codigoDefault, nombreDefault: c.nombreDefault, tipoDefault: c.tipoDefault, naturalezaDefault: c.naturalezaDefault, tx: db,
    });
  };
  const cuentaCaja = await ensureCuentaMovimiento({
    empresaId: empresaIdNum, tx: db,
    codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO',
  });

  const detalles = [];

  if (pago.tipo === 'DECIMO_TERCERO' || pago.tipo === 'DECIMO_CUARTO') {
    const codigoRef = pago.tipo === 'DECIMO_TERCERO' ? 'PROV_DECIMO_TERCERO_PAGAR' : 'PROV_DECIMO_CUARTO_PAGAR';
    const etiqueta = pago.tipo === 'DECIMO_TERCERO' ? 'Décimo Tercero' : 'Décimo Cuarto';
    const cuentaLiab = await cuentaPorConcepto(codigoRef);
    detalles.push({ cuentaId: cuentaLiab.id, descripcion: `Pago ${etiqueta} ${pago.anio}`, debe: total, haber: 0 });
    detalles.push({ cuentaId: cuentaCaja.id, descripcion: `Pago ${etiqueta} ${pago.anio}`, debe: 0, haber: total });
  } else if (pago.tipo === 'UTILIDADES') {
    const cuentaGasto = await cuentaPorConcepto('GASTO_UTILIDADES_TRABAJADORES');
    detalles.push({ cuentaId: cuentaGasto.id, descripcion: `Utilidades 15% trabajadores ${pago.anio}`, debe: total, haber: 0 });
    detalles.push({ cuentaId: cuentaCaja.id, descripcion: `Pago utilidades ${pago.anio}`, debe: 0, haber: total });
  } else if (pago.tipo === 'LIQUIDACION') {
    const provisionCuentas = {
      vacacionesPendientes: 'PROV_VACACIONES_PAGAR',
      decimoTerceroPendiente: 'PROV_DECIMO_TERCERO_PAGAR',
      decimoCuartoPendiente: 'PROV_DECIMO_CUARTO_PAGAR',
      fondosReservaPendiente: 'PROV_FONDOS_RESERVA_PAGAR',
    };
    const acumProvision = {};
    let sueldoPendienteTotal = 0;
    let indemnizacionTotal = 0;
    for (const d of pago.detalles) {
      let comp = {};
      try { comp = JSON.parse(d.detalleJson || '{}'); } catch { comp = {}; }
      for (const [campo, codigoRef] of Object.entries(provisionCuentas)) {
        const v = round2(comp[campo] || 0);
        if (v > 0) acumProvision[codigoRef] = round2((acumProvision[codigoRef] || 0) + v);
      }
      sueldoPendienteTotal = round2(sueldoPendienteTotal + round2(comp.sueldoPendiente || 0));
      indemnizacionTotal = round2(indemnizacionTotal + round2(comp.bonifDesahucio || 0) + round2(comp.indemnizacion || 0));
    }
    for (const [codigoRef, monto] of Object.entries(acumProvision)) {
      if (monto > 0) {
        const cuenta = await cuentaPorConcepto(codigoRef);
        detalles.push({ cuentaId: cuenta.id, descripcion: `Liquidación de haberes — ${codigoRef}`, debe: monto, haber: 0 });
      }
    }
    if (sueldoPendienteTotal > 0) {
      const cuentaGastoSueldos = await cuentaPorConcepto('GASTO_SUELDOS');
      detalles.push({ cuentaId: cuentaGastoSueldos.id, descripcion: 'Liquidación — sueldo pendiente', debe: sueldoPendienteTotal, haber: 0 });
    }
    if (indemnizacionTotal > 0) {
      const cuentaGastoIndem = await cuentaPorConcepto('GASTO_INDEMNIZACION_LABORAL');
      detalles.push({ cuentaId: cuentaGastoIndem.id, descripcion: 'Liquidación — bonificación desahucio / indemnización', debe: indemnizacionTotal, haber: 0 });
    }
    detalles.push({ cuentaId: cuentaCaja.id, descripcion: 'Pago liquidación de haberes', debe: 0, haber: total });
  } else {
    throw new Error(`Tipo de pago especial desconocido: ${pago.tipo}`);
  }

  const asiento = await crearAsientoContable({
    empresaId: empresaIdNum,
    fecha,
    descripcion: `Pago ${pago.tipo} ${pago.anio}`,
    tipo: 'NOMINA',
    referencia,
    usuarioId,
    tx: db,
    detalles,
  });

  return { asiento, creado: true };
}

// Dónde quedó el dinero de la venta: Caja o Bancos si se pagó al emitir;
// Cuentas por Cobrar si se debe (o si se compensó con un anticipo, cuyo cobro
// acredita esa cuenta).
async function _debitosDeVenta({ factura, total, cuentaCxC, db }) {
  const porCobrar = [{ cuentaId: cuentaCxC.id, descripcion: `Factura ${factura.numeroFactura}`, debe: total, haber: 0 }];
  if (await motivoSinCobro(db, factura) === null) return porCobrar;

  const pagos = factura.pagos;
  const suma = round2(pagos.reduce((acc, p) => acc + Number(p.total || 0), 0));
  if (Math.abs(suma - total) > 0.02) return porCobrar; // formas de pago que no cuadran: no adivinar

  const lineas = [];
  let resto = total;
  for (const [i, pago] of pagos.entries()) {
    const monto = i === pagos.length - 1 ? resto : round2(pago.total);
    resto = round2(resto - monto);
    const categoria = categoriaFormaPago(pago);
    let cuenta = cuentaCxC;
    if (categoria === 'EFECTIVO') {
      cuenta = await ensureCuentaMovimiento({ empresaId: factura.empresaId, tx: db, codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
    } else if (categoria !== 'COMPENSACION') {
      const banco = pago.bancoId
        ? await db.bancos.findFirst({ where: { id: toInt(pago.bancoId), empresaId: factura.empresaId }, include: { cuentaContable: true } })
        : null;
      cuenta = banco?.cuentaContable
        || await ensureCuentaMovimiento({ empresaId: factura.empresaId, tx: db, codigo: '1.1.02.001', nombre: 'Bancos', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
    }
    lineas.push({ cuentaId: cuenta.id, descripcion: `Factura ${factura.numeroFactura}`, debe: monto, haber: 0 });
  }
  return lineas;
}

async function crearAsientoFacturaAutorizada({ facturaId, usuarioId, fecha = new Date(), db = prisma }) {
  const facturaIdNum = toInt(facturaId);
  const factura = await db.facturas.findUnique({ where: { id: facturaIdNum } });
  if (!factura) throw new Error('Factura no encontrada');

  const referencia = `FAC-${factura.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: factura.empresaId, tipo: 'FACTURA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const total        = round2(factura.importeTotal);
  const totalIva     = round2(factura.totalIva || 0);
  const subtotal0    = round2(factura.subtotal0 || 0);
  const subtotalGrav = round2(Number(factura.subtotal5 || 0) + Number(factura.subtotal8 || 0) + Number(factura.subtotal12 || 0) + Number(factura.subtotal15 || 0));
  // absorb rounding, propina, noObjeto, etc. into gravadas
  const ventasGrav   = round2(subtotalGrav + round2(total - subtotal0 - subtotalGrav - totalIva));

  const mapaVentas = await obtenerCuentasReferenciaConfiguradas({
    empresaId: factura.empresaId, categoria: 'VENTAS', tx: db,
  });

  const resolver = (ref, codDef, nomDef, tipoDef, natDef) =>
    _resolverCuentaPorCodigo({ empresaId: factura.empresaId, mapaConfig: mapaVentas, codigoReferencia: ref, codigoDefault: codDef, nombreDefault: nomDef, tipoDefault: tipoDef, naturalezaDefault: natDef, tx: db });

  const cuentaCxC        = await resolver('CXC_CLIENTES',    '1.1.03.001', 'Cuentas por Cobrar Clientes', 'ACTIVO',  'DEBITO');
  const cuentaVentas0    = await resolver('VENTAS_0',        '4.1.01.002', 'Ventas Tarifa 0%',            'INGRESO', 'CREDITO');
  const cuentaVentasGrav = await resolver('VENTAS_GRAVADAS', '4.1.01.001', 'Ventas Netas Gravadas',       'INGRESO', 'CREDITO');
  const cuentaIvaVentas  = await resolver('IVA_VENTAS',      '2.1.01.001', 'IVA Ventas por Pagar',        'PASIVO',  'CREDITO');

  const nf = factura.numeroFactura;
  const rawDetalles = [
    ...await _debitosDeVenta({ factura, total, cuentaCxC, db }),
    { cuentaId: cuentaVentas0.id,    descripcion: `Ventas 0% factura ${nf}`, debe: 0,         haber: subtotal0  },
    { cuentaId: cuentaVentasGrav.id, descripcion: `Ventas factura ${nf}`,    debe: 0,         haber: ventasGrav },
    { cuentaId: cuentaIvaVentas.id,  descripcion: `IVA factura ${nf}`,       debe: 0,         haber: totalIva   },
  ];
  const detalles = _agruparDetallesPorCuenta(rawDetalles);

  const asiento = await crearAsientoContable({
    empresaId: factura.empresaId,
    fecha,
    descripcion: `Asiento automático factura ${factura.numeroFactura}`,
    tipo: 'FACTURA',
    referencia,
    facturaId: factura.id,
    usuarioId,
    tx: db,
    detalles,
  });

  return { asiento, creado: true };
}

// ─── Costo de ventas (inventario permanente) ─────────────────────────
// Segundo asiento de la venta: Costo de Ventas (gasto) vs Inventario (activo),
// por la mercadería inventariable efectivamente vendida. Usa el costoUnitario
// congelado en movimientos_inventario al momento de la venta (aplicarMovimientosVentaDesdeDetalles),
// no el costoUnitario actual del producto — así el asiento refleja el costo real
// de lo que salió de bodega en ese momento, aunque el costo del producto cambie después.
// Si la factura no tiene ítems inventariables (solo servicios) no genera nada.
async function crearAsientoCostoVentaFactura({ facturaId, usuarioId, fecha = new Date() }) {
  const facturaIdNum = toInt(facturaId);
  const factura = await prisma.facturas.findUnique({ where: { id: facturaIdNum } });
  if (!factura) throw new Error('Factura no encontrada');

  const referencia = `FAC-COSTO-${factura.id}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: { empresaId: factura.empresaId, tipo: 'COSTO_VENTA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const movimientos = await prisma.movimientos_inventario.findMany({
    where: { empresaId: factura.empresaId, referencia: factura.numeroFactura, tipo: 'VENTA_FACTURA' },
  });
  const costoTotal = round2(movimientos.reduce(
    (acc, m) => acc + (Number(m.cantidad) * Number(m.costoUnitario || 0)), 0,
  ));
  if (costoTotal <= 0) return { asiento: null, creado: false };

  const config = await obtenerConfiguracionContable(factura.empresaId);

  const cuentaCostoVentas = await _resolverCuenta({
    empresaId: factura.empresaId,
    codigoConfigurado: config?.codigoCuentaCostoVentas,
    codigoDefault: '5.1.01.001',
    nombreDefault: 'Costo de Ventas',
    tipoDefault: 'COSTO',
    naturalezaDefault: 'DEBITO',
  });

  const cuentaInventario = await _resolverCuenta({
    empresaId: factura.empresaId,
    codigoConfigurado: config?.codigoCuentaInventario,
    codigoDefault: '1.1.04.001',
    nombreDefault: 'Inventario Mercaderias',
    tipoDefault: 'ACTIVO',
    naturalezaDefault: 'DEBITO',
  });

  const asiento = await crearAsientoContable({
    empresaId: factura.empresaId,
    fecha,
    descripcion: `Costo de ventas factura ${factura.numeroFactura}`,
    tipo: 'COSTO_VENTA',
    referencia,
    facturaId: factura.id,
    usuarioId,
    detalles: [
      { cuentaId: cuentaCostoVentas.id, descripcion: `Costo de ventas factura ${factura.numeroFactura}`, debe: costoTotal, haber: 0 },
      { cuentaId: cuentaInventario.id, descripcion: `Salida de inventario por factura ${factura.numeroFactura}`, debe: 0, haber: costoTotal },
    ],
  });

  return { asiento, creado: true };
}

// ─── Notas de Venta (RIMPE Negocio Popular — no llevan IVA) ──────────
// A diferencia de facturas, no hay autorización SRI: el documento es válido
// desde su creación, así que el asiento se genera en el mismo momento del
// registro (no hay estado "borrador" que lo bloquee).
// Dónde quedó el dinero de una nota de venta, línea por línea de pago: Caja solo
// para el efectivo; el banco elegido (o Bancos) para el resto; Cuentas por
// Cobrar para el crédito; un anticipo cancela la obligación con el cliente.
async function _debitosDeNotaVenta({ nota, total, db }) {
  const pagos = Array.isArray(nota.pagos) && nota.pagos.length ? nota.pagos : [{ formaPago: nota.formaPago, total }];
  const cuadra = Math.abs(round2(pagos.reduce((s, p) => s + Number(p.total || 0), 0)) - total) <= 0.02;
  const cuenta = (codigo, nombre, tipo, naturaleza) => ensureCuentaMovimiento({
    empresaId: nota.empresaId, tx: db, codigo, nombre, tipo, naturaleza,
  });
  const lineas = [];
  let resto = total;
  for (const [i, pago] of pagos.entries()) {
    const monto = cuadra && i < pagos.length - 1 ? round2(pago.total) : cuadra ? resto : Math.min(resto, round2(pago.total));
    resto = round2(resto - monto);
    if (monto <= 0) continue;
    const categoria = categoriaFormaPago(pago);
    let destino;
    if (pago.anticipoId) destino = await cuenta('2.1.05.001', 'Anticipos de Clientes', 'PASIVO', 'CREDITO');
    else if (categoria === 'EFECTIVO') destino = await cuenta('1.1.01.001', 'Caja', 'ACTIVO', 'DEBITO');
    else if (categoria === 'CREDITO' || categoria === 'COMPENSACION') destino = await cuenta('1.1.03.001', 'Cuentas por Cobrar Clientes', 'ACTIVO', 'DEBITO');
    else {
      const banco = pago.bancoId
        ? await db.bancos.findFirst({ where: { id: toInt(pago.bancoId), empresaId: nota.empresaId }, include: { cuentaContable: true } })
        : null;
      destino = banco?.cuentaContable || await cuenta('1.1.02.001', 'Bancos', 'ACTIVO', 'DEBITO');
    }
    lineas.push({ cuentaId: destino.id, descripcion: `Nota de venta ${nota.numeroNota}`, debe: monto, haber: 0 });
  }
  // Formas de pago que no suman el total: lo que falta queda por cobrar.
  if (resto > 0.004) {
    const porCobrar = await cuenta('1.1.03.001', 'Cuentas por Cobrar Clientes', 'ACTIVO', 'DEBITO');
    lineas.push({ cuentaId: porCobrar.id, descripcion: `Nota de venta ${nota.numeroNota}`, debe: resto, haber: 0 });
  }
  return lineas;
}

async function crearAsientoVentaNotaVenta({ notaVentaId, usuarioId, fecha = new Date(), db = prisma }) {
  const notaIdNum = toInt(notaVentaId);
  const nota = await db.notas_venta.findUnique({ where: { id: notaIdNum } });
  if (!nota) throw new Error('Nota de venta no encontrada');

  const referencia = `NV-${nota.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: nota.empresaId, tipo: 'NOTA_VENTA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const total = round2(nota.total);
  if (total <= 0) return { asiento: null, creado: false };

  const cuentaVentas = await ensureCuentaMovimiento({
    empresaId: nota.empresaId, tx: db,
    codigo: '4.1.01.001', nombre: 'Ventas Servicios', tipo: 'INGRESO', naturaleza: 'CREDITO',
  });

  const debitos = await _debitosDeNotaVenta({ nota, total, db });

  const asiento = await crearAsientoContable({
    empresaId: nota.empresaId,
    fecha,
    descripcion: `Asiento automático nota de venta ${nota.numeroNota}`,
    tipo: 'NOTA_VENTA',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      ...debitos,
      { cuentaId: cuentaVentas.id, descripcion: `Ventas nota ${nota.numeroNota}`, debe: 0, haber: total },
    ],
  });

  return { asiento, creado: true };
}

async function crearAsientoCostoVentaNotaVenta({ notaVentaId, usuarioId, fecha = new Date(), db = prisma }) {
  const notaIdNum = toInt(notaVentaId);
  const nota = await db.notas_venta.findUnique({ where: { id: notaIdNum } });
  if (!nota) throw new Error('Nota de venta no encontrada');

  const referencia = `NV-COSTO-${nota.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: nota.empresaId, tipo: 'COSTO_VENTA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  // Neteado VENTA_NOTA - ANULACION_NOTA (no solo VENTA_NOTA): al EDITAR una
  // nota de venta (ver PUT /notas-venta/:id) se revierten los movimientos
  // anteriores con tipo ANULACION_NOTA y se aplican los nuevos con tipo
  // VENTA_NOTA bajo la MISMA referencia — sin este neteo, regenerar este
  // asiento tras una edición sumaría también el costo de la venta anterior.
  const movimientos = await db.movimientos_inventario.findMany({
    where: { empresaId: nota.empresaId, referencia: nota.numeroNota, tipo: { in: ['VENTA_NOTA', 'ANULACION_NOTA'] } },
  });
  const costoTotal = round2(movimientos.reduce((acc, m) => {
    const signo = m.tipo === 'ANULACION_NOTA' ? -1 : 1;
    return acc + signo * (Number(m.cantidad) * Number(m.costoUnitario || 0));
  }, 0));
  if (costoTotal <= 0) return { asiento: null, creado: false };

  const config = await obtenerConfiguracionContable(nota.empresaId, db);

  const cuentaCostoVentas = await _resolverCuenta({
    empresaId: nota.empresaId,
    codigoConfigurado: config?.codigoCuentaCostoVentas,
    codigoDefault: '5.1.01.001',
    nombreDefault: 'Costo de Ventas',
    tipoDefault: 'COSTO',
    naturalezaDefault: 'DEBITO',
    tx: db,
  });

  const cuentaInventario = await _resolverCuenta({
    empresaId: nota.empresaId,
    codigoConfigurado: config?.codigoCuentaInventario,
    codigoDefault: '1.1.04.001',
    nombreDefault: 'Inventario Mercaderias',
    tipoDefault: 'ACTIVO',
    naturalezaDefault: 'DEBITO',
    tx: db,
  });

  const asiento = await crearAsientoContable({
    empresaId: nota.empresaId,
    fecha,
    descripcion: `Costo de ventas nota de venta ${nota.numeroNota}`,
    tipo: 'COSTO_VENTA',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaCostoVentas.id, descripcion: `Costo de ventas nota ${nota.numeroNota}`, debe: costoTotal, haber: 0 },
      { cuentaId: cuentaInventario.id, descripcion: `Salida de inventario por nota ${nota.numeroNota}`, debe: 0, haber: costoTotal },
    ],
  });

  return { asiento, creado: true };
}

// Reversa (por anulación) los asientos de venta y costo de una nota de venta,
// invirtiendo débito/crédito de cada línea del asiento original — mismo patrón
// que crearAsientoReversoFacturaAnulada.
async function crearAsientoReversoNotaVentaAnulada({ notaVentaId, usuarioId, fecha = new Date(), db = prisma }) {
  const notaIdNum = toInt(notaVentaId);
  const nota = await db.notas_venta.findUnique({ where: { id: notaIdNum } });
  if (!nota) throw new Error('Nota de venta no encontrada');

  const asientosOriginales = await db.asientos_contables.findMany({
    where: {
      empresaId: nota.empresaId,
      tipo: { in: ['NOTA_VENTA', 'COSTO_VENTA'] },
      referencia: { in: [`NV-${nota.id}`, `NV-COSTO-${nota.id}`] },
    },
    include: { detalles: true },
  });

  const resultados = [];
  for (const original of asientosOriginales) {
    const referencia = `NV-ANUL-${original.tipo}-${nota.id}`;
    const existente = await db.asientos_contables.findFirst({
      where: { empresaId: nota.empresaId, tipo: 'ANULACION_NOTA', referencia },
    });
    if (existente) { resultados.push({ asiento: existente, creado: false }); continue; }

    const detalles = original.detalles.map((d) => ({
      cuentaId: d.cuentaId,
      descripcion: `Reverso anulación nota ${nota.numeroNota}`,
      debe: round2(d.haber),
      haber: round2(d.debe),
    }));

    const asiento = await crearAsientoContable({
      empresaId: nota.empresaId,
      fecha,
      descripcion: `Reverso por anulación — nota de venta ${nota.numeroNota}`,
      tipo: 'ANULACION_NOTA',
      referencia,
      usuarioId,
      tx: db,
      detalles,
    });
    resultados.push({ asiento, creado: true });
  }

  return resultados;
}

// Corrección de un comprobante de Bancos ya contabilizado (2026-09-21):
// nunca se edita el asiento original — se reversa (debe/haber invertidos,
// mismo patrón que las demás Reverso*Anulada) y el caller crea uno nuevo
// con los datos ya corregidos. `motivo` queda en la descripción del
// reverso para que el porqué de la corrección sea visible en el Diario.
async function crearAsientoReversoComprobanteBancario({ asientoId, motivo, usuarioId, fecha = new Date(), db = prisma }) {
  const asientoIdNum = toInt(asientoId);
  const asientoOriginal = await db.asientos_contables.findUnique({
    where: { id: asientoIdNum },
    include: { detalles: true },
  });
  if (!asientoOriginal) throw new Error('Asiento original no encontrado');

  const detalles = asientoOriginal.detalles.map((d) => ({
    cuentaId: d.cuentaId,
    descripcion: `Reverso por corrección: ${motivo}`,
    debe: round2(d.haber),
    haber: round2(d.debe),
  }));

  const asiento = await crearAsientoContable({
    empresaId: asientoOriginal.empresaId,
    fecha,
    descripcion: `Reverso por corrección de comprobante — ${motivo}`,
    tipo: 'ANULACION',
    referencia: `COMPROBANTE-REV-${asientoIdNum}-${Date.now()}`,
    usuarioId,
    tx: db,
    detalles,
  });

  return asiento;
}

// ─── Movimientos bancarios manuales (depósitos, retiros, transferencias, etc.) ──
// A diferencia de compras/ventas, un movimiento bancario manual no tiene una
// contrapartida contable predecible (puede ser un aporte de capital, el pago de
// un gasto puntual, un cobro a un cliente, etc.) — por eso NO se adivina la
// cuenta: el usuario la elige al registrar el movimiento. Si no la elige, el
// movimiento se registra igual (como hasta ahora) pero sin asiento contable.
// Requiere que la cuenta bancaria ya esté vinculada a una cuenta del Plan de
// Cuentas (bancos.cuentaContableId).
async function crearAsientoMovimientoBancario({ movimientoId, cuentaContrapartidaId, usuarioId, fecha = new Date(), db = prisma }) {
  const movimientoIdNum = toInt(movimientoId);
  const movimiento = await db.movimientos_bancarios.findUnique({ where: { id: movimientoIdNum }, include: { banco: true } });
  if (!movimiento) throw new Error('Movimiento bancario no encontrado');
  if (movimiento.asientoId) return { asiento: null, creado: false };
  if (!movimiento.banco.cuentaContableId) {
    throw new Error('La cuenta bancaria no tiene una cuenta contable vinculada (Bancos → editar cuenta → Cuenta contable)');
  }

  const debe  = round2(movimiento.debe);
  const haber = round2(movimiento.haber);
  const monto = debe > 0 ? debe : haber;
  if (monto <= 0) return { asiento: null, creado: false };

  const detalles = debe > 0
    ? [
        { cuentaId: movimiento.banco.cuentaContableId, descripcion: movimiento.concepto, debe: monto, haber: 0 },
        { cuentaId: toInt(cuentaContrapartidaId), descripcion: movimiento.concepto, debe: 0, haber: monto },
      ]
    : [
        { cuentaId: toInt(cuentaContrapartidaId), descripcion: movimiento.concepto, debe: monto, haber: 0 },
        { cuentaId: movimiento.banco.cuentaContableId, descripcion: movimiento.concepto, debe: 0, haber: monto },
      ];

  const asiento = await crearAsientoContable({
    empresaId: movimiento.empresaId,
    fecha,
    descripcion: `Movimiento bancario (${movimiento.tipo}): ${movimiento.concepto}`,
    tipo: 'MOVIMIENTO_BANCO',
    referencia: `MOVBANCO-${movimiento.id}`,
    usuarioId,
    tx: db,
    detalles,
  });

  await db.movimientos_bancarios.update({ where: { id: movimiento.id }, data: { asientoId: asiento.id } });

  return { asiento, creado: true };
}

// Prefijo de comprobante por categoría — mismo criterio que
// routes/bancos.js:PREFIJO_COMPROBANTE (duplicado a propósito: ese es local
// a las rutas de Bancos, y utils/ no debe depender de routes/).
const PREFIJO_MOVBANCO = {
  DEPOSITO: 'ING', TRANSFERENCIA_IN: 'ING',
  RETIRO: 'EGR', TRANSFERENCIA_OUT: 'EGR', CHEQUE: 'EGR',
  NOTA_CREDITO: 'NC', NOTA_DEBITO: 'ND', AJUSTE: 'AJU',
};

// ─── Movimiento bancario ligado a un asiento YA creado por otra operación ──
// A diferencia de crearAsientoMovimientoBancario (arriba, que crea el asiento
// de un movimiento manual ya existente), esta función es para operaciones que
// YA generaron su propio asiento correcto (pago a proveedor, apertura/
// incremento/reposición de caja chica) y solo necesitan que ese pago/egreso
// también aparezca en Libro de Bancos para poder conciliarlo — no crea un
// asiento nuevo, solo enlaza el mismo `asientoId` a la fila del movimiento.
async function registrarMovimientoBancarioLigado({
  bancoId, empresaId, fecha = new Date(), tipo, concepto, referencia = null,
  monto, esIngreso = false, asientoId = null, chequeId = null, db = prisma,
}) {
  const bancoIdNum = toInt(bancoId);
  if (!bancoIdNum) throw new Error('bancoId es requerido para registrar el movimiento bancario');
  const montoRedondeado = round2(monto);
  if (!(montoRedondeado > 0)) throw new Error('El monto del movimiento bancario debe ser mayor a cero');

  const tipoNorm = String(tipo || '').toUpperCase();
  const numero = await siguienteNumeroGenerico({
    modelo: 'movimientos_bancarios',
    prefijo: PREFIJO_MOVBANCO[tipoNorm] || 'MOV',
    empresaId, fecha, tx: db,
  });

  return db.movimientos_bancarios.create({
    data: {
      bancoId: bancoIdNum,
      empresaId: toInt(empresaId),
      fecha,
      tipo: tipoNorm,
      numero,
      concepto,
      referencia,
      debe: esIngreso ? montoRedondeado : 0,
      haber: esIngreso ? 0 : montoRedondeado,
      asientoId: asientoId ? toInt(asientoId) : null,
      chequeId: chequeId ? toInt(chequeId) : null,
    },
  });
}

async function crearAsientoCobroFactura({ facturaId, metodoPago = 'efectivo', usuarioId, fecha = new Date(), cajaId = null }) {
  const facturaIdNum = toInt(facturaId);
  const factura = await prisma.facturas.findUnique({ where: { id: facturaIdNum } });
  if (!factura) throw new Error('Factura no encontrada');

  const referencia = `FAC-COBRO-${factura.id}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: factura.empresaId,
      tipo: 'CAJA',
      referencia,
    },
  });
  if (existente) return { asiento: existente, creado: false };

  const total = round2(factura.importeTotal);
  const cuentaCxC = await ensureCuentaMovimiento({
    empresaId: factura.empresaId,
    codigo: '1.1.03.001',
    nombre: 'Cuentas por Cobrar',
    tipo: 'ACTIVO',
    naturaleza: 'DEBITO',
  });

  const cuentaCobro = (metodoPago || '').toLowerCase() === 'efectivo'
    ? await ensureCuentaMovimiento({
        empresaId: factura.empresaId,
        codigo: '1.1.01.001',
        nombre: 'Caja',
        tipo: 'ACTIVO',
        naturaleza: 'DEBITO',
      })
    : await ensureCuentaMovimiento({
        empresaId: factura.empresaId,
        codigo: '1.1.02.001',
        nombre: 'Bancos',
        tipo: 'ACTIVO',
        naturaleza: 'DEBITO',
      });

  const asiento = await crearAsientoContable({
    empresaId: factura.empresaId,
    fecha,
    descripcion: `Cobro factura ${factura.numeroFactura} (${metodoPago})`,
    tipo: 'CAJA',
    referencia,
    facturaId: factura.id,
    cajaId,
    usuarioId,
    detalles: [
      { cuentaId: cuentaCobro.id, descripcion: 'Cobro recibido', debe: total, haber: 0 },
      { cuentaId: cuentaCxC.id, descripcion: 'Cancelación cuenta por cobrar', debe: 0, haber: total },
    ],
  });

  return { asiento, creado: true };
}

// ─── Cuentas por Cobrar / Cuentas por Pagar — subledger de cobros y pagos ──
// A diferencia de crearAsientoCobroFactura (arriba, huérfana — nunca invocada
// desde ningún route, asienta SIEMPRE el total de la factura de una sola vez
// y su referencia es única POR FACTURA, incompatible con abonos parciales),
// estas funciones se referencian por el ID del registro de cobro/pago —
// permiten múltiples cobros/pagos parciales sobre el mismo documento.
// metodoPago del cobro -> tipo de movimiento de INGRESO en Libro de Bancos.
const TIPO_MOVBANCO_POR_METODO_COBRO = {
  transferencia: 'TRANSFERENCIA_IN',
  tarjeta: 'TRANSFERENCIA_IN',
  app: 'TRANSFERENCIA_IN',
  cheque: 'DEPOSITO',
};

// CORREGIDO 2026-11-10: el cobro de CxC con transferencia/cheque/tarjeta
// guardaba bancoId pero (a) debitaba una cuenta "Bancos" genérica en vez de
// la cuenta contable del banco elegido y (b) no dejaba fila en Libro de
// Bancos, así que el ingreso no aparecía ni conciliaba. Mismo criterio que
// crearAsientoPagoProveedor, en sentido inverso (ingreso).
async function crearAsientoCobroCliente({ cobroId, usuarioId, fecha = new Date(), db = prisma }) {
  const cobro = await db.cobros_cliente.findUnique({ where: { id: toInt(cobroId) }, include: { factura: true, banco: true } });
  if (!cobro) throw new Error('Cobro no encontrado');

  const referencia = `COBRO-${cobro.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: cobro.empresaId, tipo: 'COBRO', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const monto = round2(cobro.monto);
  const metodo = (cobro.metodoPago || '').toLowerCase();
  const cuentaCxC = await ensureCuentaMovimiento({
    empresaId: cobro.empresaId, tx: db,
    codigo: '1.1.03.001', nombre: 'Cuentas por Cobrar', tipo: 'ACTIVO', naturaleza: 'DEBITO',
  });
  let cuentaCobro = null;
  if (metodo === 'compensacion') {
    // Módulo Equipos (fase 4): el cliente paga con el valor del equipo que
    // entregó en trade-in, registrado antes como anticipo suyo — se cancela
    // la obligación con él contra la cuenta por cobrar de la factura.
    cuentaCobro = await ensureCuentaMovimiento({
      empresaId: cobro.empresaId, tx: db,
      codigo: '2.1.05.001', nombre: 'Anticipos de Clientes', tipo: 'PASIVO', naturaleza: 'CREDITO',
    });
  } else if (metodo === 'efectivo') {
    cuentaCobro = await ensureCuentaMovimiento({ empresaId: cobro.empresaId, tx: db, codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
  } else if (cobro.banco?.cuentaContableId) {
    cuentaCobro = await db.plan_cuentas.findUnique({ where: { id: cobro.banco.cuentaContableId } });
  }
  if (!cuentaCobro) {
    cuentaCobro = await ensureCuentaMovimiento({ empresaId: cobro.empresaId, tx: db, codigo: '1.1.02.001', nombre: 'Bancos', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
  }

  const asiento = await crearAsientoContable({
    empresaId: cobro.empresaId,
    fecha,
    descripcion: `Cobro ${cobro.numero} factura ${cobro.factura.numeroFactura} (${cobro.metodoPago})`,
    tipo: 'COBRO',
    referencia,
    facturaId: cobro.facturaId,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaCobro.id, descripcion: metodo === 'compensacion' ? 'Compensación con anticipo (equipo recibido)' : 'Cobro recibido', debe: monto, haber: 0 },
      { cuentaId: cuentaCxC.id, descripcion: 'Abono cuenta por cobrar', debe: 0, haber: monto },
    ],
  });

  const dataActualizacion = { asientoId: asiento.id };
  if (metodo !== 'efectivo' && cobro.bancoId) {
    // El cobro en ruta del vendedor ya dejó su movimiento al registrarse
    // (referencia = número del cobro) — se enlaza en vez de duplicarlo.
    let mov = cobro.movimientoBancarioId
      ? await db.movimientos_bancarios.findUnique({ where: { id: cobro.movimientoBancarioId } })
      : await db.movimientos_bancarios.findFirst({
          where: { empresaId: cobro.empresaId, bancoId: cobro.bancoId, referencia: cobro.numero, debe: monto, cobroCliente: { is: null } },
        });
    if (mov) {
      if (!mov.asientoId) await db.movimientos_bancarios.update({ where: { id: mov.id }, data: { asientoId: asiento.id } });
    } else {
      mov = await registrarMovimientoBancarioLigado({
        bancoId: cobro.bancoId,
        empresaId: cobro.empresaId,
        fecha,
        tipo: TIPO_MOVBANCO_POR_METODO_COBRO[metodo] || 'TRANSFERENCIA_IN',
        concepto: `Cobro ${cobro.numero} factura ${cobro.factura.numeroFactura}`,
        referencia: cobro.referencia || cobro.numero,
        monto,
        esIngreso: true,
        asientoId: asiento.id,
        chequeId: cobro.chequeId || null,
        db,
      });
    }
    dataActualizacion.movimientoBancarioId = mov.id;
  }

  await db.cobros_cliente.update({ where: { id: cobro.id }, data: dataActualizacion });
  return { asiento, creado: true };
}

// metodoPago -> tipo de movimientos_bancarios cuando el pago se liga a un
// banco específico (ver registrarMovimientoBancarioLigado más abajo).
const TIPO_MOVBANCO_POR_METODO_PAGO = {
  transferencia: 'TRANSFERENCIA_OUT',
  cheque: 'CHEQUE',
  tarjeta: 'TRANSFERENCIA_OUT',
  app: 'TRANSFERENCIA_OUT',
};

async function crearAsientoPagoProveedor({ pagoId, usuarioId, fecha = new Date(), db = prisma }) {
  const pago = await db.pagos_proveedor.findUnique({
    where: { id: toInt(pagoId) },
    include: { compra: true, cajaChica: true, banco: true },
  });
  if (!pago) throw new Error('Pago no encontrado');

  const referencia = `PAGO-${pago.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: pago.empresaId, tipo: 'PAGO', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const config = await obtenerConfiguracionContable(pago.empresaId, db);
  const monto = round2(pago.monto);
  const cuentaCxP = await _resolverCuenta({
    empresaId: pago.empresaId,
    codigoConfigurado: config?.codigoCuentaCxP,
    codigoDefault: '2.1.04.001', nombreDefault: 'Cuentas por Pagar Proveedores', tipoDefault: 'PASIVO', naturalezaDefault: 'CREDITO',
    tx: db,
  });
  const metodoPagoLower = (pago.metodoPago || '').toLowerCase();
  let cuentaPago;
  if (metodoPagoLower === 'caja_chica') {
    // Se acredita la cuenta DEL FONDO específico (no una genérica) — mismo
    // criterio que ya usa crearAsientoAperturaCajaChica con
    // cuentaContrapartidaId/cuentaFondoId, con el mismo fallback.
    const codigoFondo = pago.cajaChica?.cuentaFondoId ? null : '1.1.01.002';
    cuentaPago = pago.cajaChica?.cuentaFondoId
      ? await db.plan_cuentas.findUnique({ where: { id: pago.cajaChica.cuentaFondoId } })
      : null;
    if (!cuentaPago) {
      cuentaPago = await ensureCuentaMovimiento({ empresaId: pago.empresaId, tx: db, codigo: codigoFondo || '1.1.01.002', nombre: 'Caja Chica', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
    }
  } else if (metodoPagoLower === 'anticipo') {
    // No sale dinero: se consume el anticipo ya entregado.
    cuentaPago = await ensureCuentaMovimiento({ empresaId: pago.empresaId, tx: db, codigo: '1.1.04.002', nombre: 'Anticipos a Proveedores', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
  } else if (metodoPagoLower === 'efectivo') {
    cuentaPago = await ensureCuentaMovimiento({ empresaId: pago.empresaId, tx: db, codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
  } else if (pago.banco?.cuentaContableId) {
    // Se acredita la cuenta contable DEL BANCO específico elegido — antes
    // siempre se usaba una cuenta "Bancos" genérica sin importar qué banco
    // se hubiera seleccionado, lo que impedía que el pago conciliara contra
    // el banco correcto en Libro de Bancos.
    cuentaPago = await db.plan_cuentas.findUnique({ where: { id: pago.banco.cuentaContableId } });
  }
  if (!cuentaPago) {
    cuentaPago = await ensureCuentaMovimiento({ empresaId: pago.empresaId, tx: db, codigo: '1.1.02.001', nombre: 'Bancos', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
  }

  const asiento = await crearAsientoContable({
    empresaId: pago.empresaId,
    fecha,
    descripcion: `Pago ${pago.numero} compra ${pago.compra.numeroFactura} (${pago.metodoPago})`,
    tipo: 'PAGO',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaCxP.id, descripcion: 'Cancelación cuenta por pagar', debe: monto, haber: 0 },
      { cuentaId: cuentaPago.id, descripcion: 'Pago realizado', debe: 0, haber: monto },
    ],
  });

  const dataActualizacion = { asientoId: asiento.id };

  // Si el pago se ligó a un banco específico, deja también un movimiento en
  // Libro de Bancos (enlazado al mismo asiento, no crea uno nuevo) para que
  // el pago aparezca ahí y se pueda conciliar.
  if (pago.bancoId) {
    const movBancario = await registrarMovimientoBancarioLigado({
      bancoId: pago.bancoId,
      empresaId: pago.empresaId,
      fecha,
      tipo: TIPO_MOVBANCO_POR_METODO_PAGO[metodoPagoLower] || 'TRANSFERENCIA_OUT',
      concepto: `Pago ${pago.numero} compra ${pago.compra.numeroFactura}`,
      referencia: pago.referencia || pago.numero,
      monto,
      esIngreso: false,
      asientoId: asiento.id,
      chequeId: pago.chequeId || null,
      db,
    });
    dataActualizacion.movimientoBancarioId = movBancario.id;
  }

  await db.pagos_proveedor.update({ where: { id: pago.id }, data: dataActualizacion });
  return { asiento, creado: true };
}

async function crearAsientoReversoCobroCliente({ cobroId, usuarioId, fecha = new Date(), db = prisma }) {
  const cobro = await db.cobros_cliente.findUnique({ where: { id: toInt(cobroId) } });
  if (!cobro) throw new Error('Cobro no encontrado');
  if (!cobro.asientoId) return { asiento: null, creado: false };

  const referencia = `COBRO-ANUL-${cobro.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: cobro.empresaId, tipo: 'REVERSO_COBRO', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const original = await db.asientos_contables.findUnique({ where: { id: cobro.asientoId }, include: { detalles: true } });
  if (!original) return { asiento: null, creado: false };

  const detalles = original.detalles.map((d) => ({
    cuentaId: d.cuentaId,
    descripcion: `Reverso cobro ${cobro.numero}`,
    debe: round2(d.haber),
    haber: round2(d.debe),
  }));

  const asiento = await crearAsientoContable({
    empresaId: cobro.empresaId,
    fecha,
    descripcion: `Anulación cobro ${cobro.numero}`,
    tipo: 'REVERSO_COBRO',
    referencia,
    usuarioId,
    tx: db,
    detalles,
  });

  // Si el cobro dejó un movimiento en Libro de Bancos, se reversa con una
  // fila de signo contrario (nunca se edita/borra la original).
  if (cobro.movimientoBancarioId) {
    const movOriginal = await db.movimientos_bancarios.findUnique({ where: { id: cobro.movimientoBancarioId } });
    if (movOriginal && round2(movOriginal.debe) > 0) {
      await registrarMovimientoBancarioLigado({
        bancoId: movOriginal.bancoId,
        empresaId: cobro.empresaId,
        fecha,
        tipo: 'RETIRO',
        concepto: `Reverso cobro ${cobro.numero}`,
        referencia: `COBRO-ANUL-${cobro.id}`,
        monto: round2(movOriginal.debe),
        esIngreso: false,
        asientoId: asiento.id,
        db,
      });
    }
  }

  return { asiento, creado: true };
}

async function crearAsientoReversoPagoProveedor({ pagoId, usuarioId, fecha = new Date(), db = prisma }) {
  const pago = await db.pagos_proveedor.findUnique({ where: { id: toInt(pagoId) } });
  if (!pago) throw new Error('Pago no encontrado');
  if (!pago.asientoId) return { asiento: null, creado: false };

  const referencia = `PAGO-ANUL-${pago.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: pago.empresaId, tipo: 'REVERSO_PAGO', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const original = await db.asientos_contables.findUnique({ where: { id: pago.asientoId }, include: { detalles: true } });
  if (!original) return { asiento: null, creado: false };

  const detalles = original.detalles.map((d) => ({
    cuentaId: d.cuentaId,
    descripcion: `Reverso pago ${pago.numero}`,
    debe: round2(d.haber),
    haber: round2(d.debe),
  }));

  const asiento = await crearAsientoContable({
    empresaId: pago.empresaId,
    fecha,
    descripcion: `Anulación pago ${pago.numero}`,
    tipo: 'REVERSO_PAGO',
    referencia,
    usuarioId,
    tx: db,
    detalles,
  });

  // Si el pago original dejó un movimiento en Libro de Bancos, revertirlo
  // con un movimiento de signo contrario ligado al asiento de reverso —
  // nunca se edita/borra el movimiento original (mismo criterio que el
  // asiento: reverso vía nueva fila, no edición).
  if (pago.movimientoBancarioId) {
    const original = await db.movimientos_bancarios.findUnique({ where: { id: pago.movimientoBancarioId } });
    if (original) {
      await registrarMovimientoBancarioLigado({
        bancoId: original.bancoId,
        empresaId: pago.empresaId,
        fecha,
        tipo: round2(original.debe) > 0 ? 'RETIRO' : 'TRANSFERENCIA_IN',
        concepto: `Reverso pago ${pago.numero}`,
        referencia: `PAGO-ANUL-${pago.id}`,
        monto: round2(original.debe) > 0 ? round2(original.debe) : round2(original.haber),
        esIngreso: round2(original.debe) === 0,
        asientoId: asiento.id,
        db,
      });
    }
  }

  return { asiento, creado: true };
}

async function crearAsientoAnticipoCliente({ anticipoId, usuarioId, fecha = new Date(), db = prisma }) {
  const anticipo = await db.anticipos_cliente.findUnique({ where: { id: toInt(anticipoId) } });
  if (!anticipo) throw new Error('Anticipo no encontrado');

  const referencia = `ANT-CLI-${anticipo.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: anticipo.empresaId, tipo: 'ANTICIPO_CLIENTE', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const monto = round2(anticipo.monto);
  const metodo = (anticipo.metodoPago || '').toLowerCase();
  // Con cuenta bancaria elegida (2026-12-20): su cuenta contable real, como
  // los cobros de CxC; sin ella, la genérica de siempre.
  const banco = metodo !== 'efectivo' && anticipo.bancoId
    ? await db.bancos.findFirst({ where: { id: anticipo.bancoId, empresaId: anticipo.empresaId } })
    : null;
  let cuentaCobro = null;
  if (metodo === 'efectivo') {
    cuentaCobro = await ensureCuentaMovimiento({ empresaId: anticipo.empresaId, tx: db, codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
  } else if (banco?.cuentaContableId) {
    cuentaCobro = await db.plan_cuentas.findUnique({ where: { id: banco.cuentaContableId } });
  }
  if (!cuentaCobro) {
    cuentaCobro = await ensureCuentaMovimiento({ empresaId: anticipo.empresaId, tx: db, codigo: '1.1.02.001', nombre: 'Bancos', tipo: 'ACTIVO', naturaleza: 'DEBITO' });
  }
  const cuentaAnticipo = await ensureCuentaMovimiento({
    empresaId: anticipo.empresaId, tx: db,
    codigo: '2.1.05.001', nombre: 'Anticipos de Clientes', tipo: 'PASIVO', naturaleza: 'CREDITO',
  });

  const asiento = await crearAsientoContable({
    empresaId: anticipo.empresaId,
    fecha,
    descripcion: `Anticipo cliente ${anticipo.numero} — ${anticipo.nombreCliente} (${anticipo.metodoPago})`,
    tipo: 'ANTICIPO_CLIENTE',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaCobro.id,    descripcion: 'Anticipo recibido',        debe: monto, haber: 0 },
      { cuentaId: cuentaAnticipo.id, descripcion: 'Obligación anticipo cliente', debe: 0,  haber: monto },
    ],
  });

  const dataAnticipo = { asientoId: asiento.id };
  if (banco) {
    const mov = await registrarMovimientoBancarioLigado({
      bancoId: banco.id,
      empresaId: anticipo.empresaId,
      fecha,
      tipo: TIPO_MOVBANCO_POR_METODO_COBRO[metodo] || 'TRANSFERENCIA_IN',
      concepto: `Anticipo ${anticipo.numero} — ${anticipo.nombreCliente}`.slice(0, 300),
      referencia: anticipo.referencia || anticipo.numero,
      monto,
      esIngreso: true,
      asientoId: asiento.id,
      db,
    });
    dataAnticipo.movimientoBancarioId = mov.id;
  }
  await db.anticipos_cliente.update({ where: { id: anticipo.id }, data: dataAnticipo });
  return { asiento, creado: true };
}

// Módulo Equipos (fase 4): equipo usado recibido en trade-in. Entra al
// inventario por el valor acordado y ese valor queda como obligación con el
// cliente (anticipo), que se compensa al facturarle (crearAsientoCobroCliente
// con metodoPago 'compensacion'). Mismo tipo y referencia que un anticipo
// normal, así crearAsientoReversoAnticipoCliente lo reversa al anular.
// ⚠️ Pendiente de validar con el contador (IVA de bienes usados y cuentas).
async function crearAsientoTradeIn({ anticipoId, usuarioId, fecha = new Date(), db = prisma }) {
  const anticipo = await db.anticipos_cliente.findUnique({ where: { id: toInt(anticipoId) } });
  if (!anticipo) throw new Error('Anticipo no encontrado');

  const referencia = `ANT-CLI-${anticipo.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: anticipo.empresaId, tipo: 'ANTICIPO_CLIENTE', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const monto = round2(anticipo.monto);
  const config = await obtenerConfiguracionContable(anticipo.empresaId, db);
  const cuentaInventario = await _resolverCuenta({
    empresaId: anticipo.empresaId,
    codigoConfigurado: config?.codigoCuentaInventario,
    codigoDefault: '1.1.04.001',
    nombreDefault: 'Inventario Mercaderias',
    tipoDefault: 'ACTIVO',
    naturalezaDefault: 'DEBITO',
    tx: db,
  });
  const cuentaAnticipo = await ensureCuentaMovimiento({
    empresaId: anticipo.empresaId, tx: db,
    codigo: '2.1.05.001', nombre: 'Anticipos de Clientes', tipo: 'PASIVO', naturaleza: 'CREDITO',
  });
  const asiento = await crearAsientoContable({
    empresaId: anticipo.empresaId,
    fecha,
    descripcion: `Equipo recibido en parte de pago — ${anticipo.referencia || anticipo.numero} — ${anticipo.nombreCliente}`,
    tipo: 'ANTICIPO_CLIENTE',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaInventario.id, descripcion: 'Ingreso de equipo usado (trade-in)', debe: monto, haber: 0 },
      { cuentaId: cuentaAnticipo.id,   descripcion: 'Saldo a favor del cliente por el equipo', debe: 0, haber: monto },
    ],
  });
  await db.anticipos_cliente.update({ where: { id: anticipo.id }, data: { asientoId: asiento.id } });
  return { asiento, creado: true };
}

async function crearAsientoAnticipoProveedor({ anticipoId, usuarioId, fecha = new Date(), db = prisma }) {
  const anticipo = await db.anticipos_proveedor.findUnique({ where: { id: toInt(anticipoId) } });
  if (!anticipo) throw new Error('Anticipo proveedor no encontrado');

  const referencia = `ANT-PRV-${anticipo.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: anticipo.empresaId, tipo: 'ANTICIPO_PROVEEDOR', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const config = await obtenerConfiguracionContable(anticipo.empresaId, db);
  const monto = round2(anticipo.monto);
  const cuentaAnticipo = await ensureCuentaMovimiento({
    empresaId: anticipo.empresaId, tx: db,
    codigo: '1.1.04.002', nombre: 'Anticipos a Proveedores', tipo: 'ACTIVO', naturaleza: 'DEBITO',
  });
  const cuentaPago = (anticipo.metodoPago || '').toLowerCase() === 'efectivo'
    ? await ensureCuentaMovimiento({ empresaId: anticipo.empresaId, tx: db, codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO' })
    : await ensureCuentaMovimiento({ empresaId: anticipo.empresaId, tx: db, codigo: '1.1.02.001', nombre: 'Bancos', tipo: 'ACTIVO', naturaleza: 'DEBITO' });

  const asiento = await crearAsientoContable({
    empresaId: anticipo.empresaId,
    fecha,
    descripcion: `Anticipo proveedor ${anticipo.numero} — ${anticipo.nombreProveedor} (${anticipo.metodoPago})`,
    tipo: 'ANTICIPO_PROVEEDOR',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaAnticipo.id, descripcion: 'Derecho por anticipo pagado', debe: monto, haber: 0 },
      { cuentaId: cuentaPago.id,     descripcion: 'Pago de anticipo',           debe: 0,     haber: monto },
    ],
  });

  await db.anticipos_proveedor.update({ where: { id: anticipo.id }, data: { asientoId: asiento.id } });
  return { asiento, creado: true };
}

async function crearAsientoReversoAnticipoCliente({ anticipoId, usuarioId, fecha = new Date(), db = prisma }) {
  const anticipo = await db.anticipos_cliente.findUnique({ where: { id: toInt(anticipoId) } });
  if (!anticipo) throw new Error('Anticipo no encontrado');
  if (!anticipo.asientoId) return { asiento: null, creado: false };

  const referencia = `ANT-CLI-ANUL-${anticipo.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: anticipo.empresaId, tipo: 'REVERSO_ANTICIPO_CLIENTE', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const original = await db.asientos_contables.findUnique({ where: { id: anticipo.asientoId }, include: { detalles: true } });
  if (!original) return { asiento: null, creado: false };

  const asiento = await crearAsientoContable({
    empresaId: anticipo.empresaId,
    fecha,
    descripcion: `Anulación anticipo cliente ${anticipo.numero}`,
    tipo: 'REVERSO_ANTICIPO_CLIENTE',
    referencia,
    usuarioId,
    tx: db,
    detalles: original.detalles.map((d) => ({
      cuentaId: d.cuentaId,
      descripcion: `Reverso anticipo ${anticipo.numero}`,
      debe: round2(d.haber),
      haber: round2(d.debe),
    })),
  });

  // Devolución por banco: fila de signo contrario en el Libro de Bancos.
  if (anticipo.movimientoBancarioId) {
    const movOriginal = await db.movimientos_bancarios.findUnique({ where: { id: anticipo.movimientoBancarioId } });
    if (movOriginal && round2(movOriginal.debe) > 0) {
      await registrarMovimientoBancarioLigado({
        bancoId: movOriginal.bancoId,
        empresaId: anticipo.empresaId,
        fecha,
        tipo: 'RETIRO',
        concepto: `Devolución anticipo ${anticipo.numero}`,
        referencia: `ANT-ANUL-${anticipo.id}`,
        monto: round2(movOriginal.debe),
        esIngreso: false,
        asientoId: asiento.id,
        db,
      });
    }
  }

  return { asiento, creado: true };
}

async function crearAsientoReversoAnticipoProveedor({ anticipoId, usuarioId, fecha = new Date(), db = prisma }) {
  const anticipo = await db.anticipos_proveedor.findUnique({ where: { id: toInt(anticipoId) } });
  if (!anticipo) throw new Error('Anticipo proveedor no encontrado');
  if (!anticipo.asientoId) return { asiento: null, creado: false };

  const referencia = `ANT-PRV-ANUL-${anticipo.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: anticipo.empresaId, tipo: 'REVERSO_ANTICIPO_PROVEEDOR', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const original = await db.asientos_contables.findUnique({ where: { id: anticipo.asientoId }, include: { detalles: true } });
  if (!original) return { asiento: null, creado: false };

  const asiento = await crearAsientoContable({
    empresaId: anticipo.empresaId,
    fecha,
    descripcion: `Anulación anticipo proveedor ${anticipo.numero}`,
    tipo: 'REVERSO_ANTICIPO_PROVEEDOR',
    referencia,
    usuarioId,
    tx: db,
    detalles: original.detalles.map((d) => ({
      cuentaId: d.cuentaId,
      descripcion: `Reverso anticipo ${anticipo.numero}`,
      debe: round2(d.haber),
      haber: round2(d.debe),
    })),
  });

  return { asiento, creado: true };
}

async function crearAsientoCompraFarmacia({ empresaId, medicamentoId, cantidad, precioUnit, usuarioId, fecha = new Date(), metodoPago = null, referencia = null }) {
  const empresaIdNum = toInt(empresaId);
  if (!empresaIdNum) throw new Error('empresaId es requerido para registrar compra de farmacia');

  const total = round2(Number(cantidad || 0) * Number(precioUnit || 0));
  if (total <= 0) throw new Error('Total de compra inválido');

  const ref = referencia || `FAR-COMPRA-${medicamentoId}-${Date.now()}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: empresaIdNum,
      tipo: 'COMPRA',
      referencia: ref,
    },
  });
  if (existente) return { asiento: existente, creado: false };

  const cuentaInventario = await ensureCuentaMovimiento({
    empresaId: empresaIdNum,
    codigo: '1.1.04.001',
    nombre: 'Inventario Farmacia',
    tipo: 'ACTIVO',
    naturaleza: 'DEBITO',
  });

  const cuentaContrapartida = ((metodoPago || '').toLowerCase() === 'credito' || !metodoPago)
    ? await ensureCuentaMovimiento({
        empresaId: empresaIdNum,
        codigo: '2.1.04.001',
        nombre: 'Cuentas por Pagar Proveedores',
        tipo: 'PASIVO',
        naturaleza: 'CREDITO',
      })
    : await ensureCuentaMovimiento({
        empresaId: empresaIdNum,
        codigo: '1.1.02.001',
        nombre: 'Bancos',
        tipo: 'ACTIVO',
        naturaleza: 'DEBITO',
      });

  const asiento = await crearAsientoContable({
    empresaId: empresaIdNum,
    fecha,
    descripcion: `Compra farmacia medicamento ID ${medicamentoId}`,
    tipo: 'COMPRA',
    referencia: ref,
    usuarioId,
    detalles: [
      { cuentaId: cuentaInventario.id, descripcion: 'Ingreso inventario farmacia', debe: total, haber: 0 },
      { cuentaId: cuentaContrapartida.id, descripcion: 'Contrapartida compra farmacia', debe: 0, haber: total },
    ],
  });

  return { asiento, creado: true };
}

async function crearAsientoLiquidacionCompraAutorizada({ liquidacionId, usuarioId, fecha = new Date() }) {
  const liquidacionIdNum = toInt(liquidacionId);
  const liquidacion = await prisma.liquidaciones_compra.findUnique({ where: { id: liquidacionIdNum } });
  if (!liquidacion) throw new Error('Liquidación no encontrada');

  const referencia = `LIQ-${liquidacion.id}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: liquidacion.empresaId,
      tipo: 'COMPRA',
      referencia,
    },
  });
  if (existente) return { asiento: existente, creado: false };

  const total = round2(liquidacion.importeTotal);
  const iva = round2(liquidacion.totalIva || 0);
  const subtotal = round2(total - iva);

  const cuentaCompras = await ensureCuentaMovimiento({
    empresaId: liquidacion.empresaId,
    codigo: '5.2.01.001',
    nombre: 'Compras Locales',
    tipo: 'GASTO',
    naturaleza: 'DEBITO',
  });

  const cuentaIvaCompras = await ensureCuentaMovimiento({
    empresaId: liquidacion.empresaId,
    codigo: '1.1.05.001',
    nombre: 'IVA Crédito Tributario Compras',
    tipo: 'ACTIVO',
    naturaleza: 'DEBITO',
  });

  const cuentaCxP = await ensureCuentaMovimiento({
    empresaId: liquidacion.empresaId,
    codigo: '2.1.04.001',
    nombre: 'Cuentas por Pagar Proveedores',
    tipo: 'PASIVO',
    naturaleza: 'CREDITO',
  });

  const detalles = [
    { cuentaId: cuentaCompras.id, descripcion: `Compra liquidación ${liquidacion.numeroLiquidacion}`, debe: subtotal, haber: 0 },
    { cuentaId: cuentaCxP.id, descripcion: 'Cuenta por pagar proveedor', debe: 0, haber: total },
  ];

  if (iva > 0) {
    detalles.splice(1, 0, { cuentaId: cuentaIvaCompras.id, descripcion: 'IVA crédito tributario', debe: iva, haber: 0 });
  }

  const asiento = await crearAsientoContable({
    empresaId: liquidacion.empresaId,
    fecha,
    descripcion: `Asiento automático liquidación ${liquidacion.numeroLiquidacion}`,
    tipo: 'COMPRA',
    referencia,
    usuarioId,
    detalles,
  });

  return { asiento, creado: true };
}

// ─── Configuración contable — cuentas enlazadas por el contador ──────
// Permite que el contador elija, desde su propio Plan de Cuentas, a qué cuenta
// se contabilizan los asientos automáticos (en vez de usar siempre las cuentas
// genéricas por defecto). Si no hay configuración o la cuenta configurada ya no
// existe/no acepta movimiento, cae al valor por defecto sin romper el asiento.
async function obtenerConfiguracionContable(empresaId, db = prisma) {
  return db.configuracion_contable.findUnique({ where: { empresaId: toInt(empresaId) } });
}

async function _resolverCuenta({ empresaId, codigoConfigurado, codigoDefault, nombreDefault, tipoDefault, naturalezaDefault, tx = prisma }) {
  if (codigoConfigurado) {
    const cuenta = await tx.plan_cuentas.findFirst({
      where: { empresaId, codigo: codigoConfigurado, activo: true, aceptaMovimiento: true },
    });
    if (cuenta) return cuenta;
    console.warn(`[Contabilidad] Cuenta configurada "${codigoConfigurado}" no existe o no acepta movimiento — usando cuenta por defecto ${codigoDefault}`);
  }
  return ensureCuentaMovimiento({
    empresaId, codigo: codigoDefault, nombre: nombreDefault, tipo: tipoDefault, naturaleza: naturalezaDefault, tx,
  });
}

// ─── Configuración de cuentas por referencia — catálogos largos ─────
// Complementa a obtenerConfiguracionContable/_resolverCuenta (que son de
// Compras/Costo de Ventas, 6 campos fijos). Este mapeo es para catálogos que
// crecen sin tocar el esquema: retenciones por código SRI y conceptos de
// nómina. El catálogo de referencias posibles vive en código (ver
// catalogosCuentasReferencia.js) — aquí solo se resuelve el mapeo guardado.
async function obtenerCuentasReferenciaConfiguradas({ empresaId, categoria, tx = prisma }) {
  const filas = await tx.configuracion_cuentas_referencia.findMany({
    where: { empresaId: toInt(empresaId), categoria },
    include: { cuenta: true },
  });
  const mapa = new Map();
  for (const f of filas) {
    if (f.cuenta?.activo && f.cuenta?.aceptaMovimiento) {
      mapa.set(f.codigoReferencia, f.cuenta);
    } else {
      console.warn(`[Contabilidad] Cuenta configurada para ${categoria}/${f.codigoReferencia} no está activa o no acepta movimiento — se usa el default`);
    }
  }
  return mapa;
}

function _resolverCuentaPorCodigo({ empresaId, mapaConfig, codigoReferencia, codigoDefault, nombreDefault, tipoDefault, naturalezaDefault, tx = prisma }) {
  const configurada = mapaConfig.get(codigoReferencia);
  if (configurada) return Promise.resolve(configurada);
  return ensureCuentaMovimiento({ empresaId, codigo: codigoDefault, nombre: nombreDefault, tipo: tipoDefault, naturaleza: naturalezaDefault, tx });
}

// Colapsa líneas que terminaron apuntando a la misma cuenta (varios códigos
// sin configurar caen todos en la cuenta genérica) — evita N líneas idénticas
// cuando nada está configurado, preservando el comportamiento actual.
function _agruparDetallesPorCuenta(detalles) {
  const mapa = new Map();
  for (const d of detalles) {
    const acc = mapa.get(d.cuentaId) || { cuentaId: d.cuentaId, descripcion: d.descripcion, debe: 0, haber: 0 };
    acc.debe = round2(acc.debe + (d.debe || 0));
    acc.haber = round2(acc.haber + (d.haber || 0));
    mapa.set(d.cuentaId, acc);
  }
  return [...mapa.values()].filter((d) => d.debe > 0 || d.haber > 0);
}

// Asiento de una compra de importación (DIM/DAU) — se paga en dos partes que
// nunca son el mismo monto que "importeTotal" de una compra doméstica: lo
// debido al proveedor del exterior (FOB) por un lado, y todo lo pagado a
// terceros en Ecuador para nacionalizar la mercadería por otro — flete y
// seguro (si se pagaron aparte, a un transportista/aseguradora, no al
// proveedor) más los tributos aduaneros propios (DAI + FODINFA + ICE + IVA +
// ISD) pagados a la SENAE. El IVA de importación SÍ es crédito tributario
// recuperable, igual que en una compra doméstica; el resto (CIF completo +
// DAI + FODINFA + ICE + ISD) se capitaliza al costo del inventario (NIC 2).
async function _crearAsientoCompraImportacion({ compra, referencia, usuarioId, fecha, db }) {
  const iva = round2(compra.totalIva || 0);
  const fob = round2(compra.valorFob || compra.importeTotal || 0);
  const flete = round2(compra.valorFlete || 0);
  const seguro = round2(compra.valorSeguro || 0);
  const cif = round2(compra.valorCif || (fob + flete + seguro));
  const dai = round2(compra.valorDai || 0);
  const fodinfa = round2(compra.valorFodinfa || 0);
  const ice = round2(compra.valorIce || 0);
  const isd = round2(compra.valorIsd || 0);
  const costoCapitalizable = round2(cif + dai + fodinfa + ice + isd);
  // Todo lo pagado a terceros ecuatorianos (SENAE + flete/seguro si no se le
  // pagaron directo al proveedor exterior) para poder nacionalizar la carga.
  const totalTributosAduaneros = round2(flete + seguro + dai + fodinfa + ice + iva + isd);

  const mapaCompras = await obtenerCuentasReferenciaConfiguradas({ empresaId: compra.empresaId, categoria: 'COMPRAS', tx: db });
  const resolverCompra = (ref, codigoDefault, nombreDefault, tipoDefault, natDef) =>
    _resolverCuentaPorCodigo({ empresaId: compra.empresaId, mapaConfig: mapaCompras, codigoReferencia: ref, codigoDefault, nombreDefault, tipoDefault, naturalezaDefault: natDef, tx: db });

  const cuentaInventario = await resolverCompra('INVENTARIO_COMPRAS', '1.1.04.001', 'Inventario Mercaderias', 'ACTIVO', 'DEBITO');
  let cuentaCosto = null;
  if (compra.cuentaGastoId) {
    cuentaCosto = await db.plan_cuentas.findFirst({ where: { id: compra.cuentaGastoId, empresaId: compra.empresaId, activo: true } });
  }
  if (!cuentaCosto) cuentaCosto = cuentaInventario;

  const cuentaIvaCompras = await resolverCompra('IVA_COMPRAS', '1.1.05.001', 'IVA Credito Tributario Compras', 'ACTIVO', 'DEBITO');
  const cuentaProveedorExterior = compra.egresoCajaRegistrado
    ? await resolverCompra('CAJA_PAGO_COMPRAS', '1.1.01.001', 'Caja', 'ACTIVO', 'DEBITO')
    : await resolverCompra('CXP_PROVEEDOR_EXTERIOR', '2.1.04.002', 'Cuentas por Pagar Proveedores del Exterior', 'PASIVO', 'CREDITO');
  // Si aún no se pagan a la SENAE, es un pasivo transitorio, no una salida de Bancos.
  const cuentaTributosAduaneros = compra.tributosAduanerosPagados
    ? await resolverCompra('TRIBUTOS_ADUANEROS_PAGO', '1.1.02.001', 'Bancos', 'ACTIVO', 'DEBITO')
    : await resolverCompra('TRIBUTOS_ADUANEROS_PAGAR', '2.1.04.003', 'Tributos Aduaneros por Pagar', 'PASIVO', 'CREDITO');

  const movimientos = [];
  if (costoCapitalizable > 0) {
    movimientos.push({
      cuentaId: cuentaCosto.id,
      descripcion: `Costo de importación (FOB+DAI+FODINFA+ICE+ISD) — DIM ${compra.numeroDim || compra.numeroFactura}`,
      debe: costoCapitalizable, haber: 0,
    });
  }
  if (iva > 0) {
    movimientos.push({
      cuentaId: cuentaIvaCompras.id,
      descripcion: `IVA crédito tributario importación — DIM ${compra.numeroDim || compra.numeroFactura}`,
      debe: iva, haber: 0,
    });
  }
  if (fob > 0) {
    movimientos.push({
      cuentaId: cuentaProveedorExterior.id,
      descripcion: compra.egresoCajaRegistrado ? 'Pago registrado desde caja — proveedor exterior' : 'Cuenta por pagar proveedor del exterior (FOB)',
      debe: 0, haber: fob,
    });
  }
  if (totalTributosAduaneros > 0) {
    movimientos.push({
      cuentaId: cuentaTributosAduaneros.id,
      descripcion: `Flete+seguro+tributos aduaneros (DAI+FODINFA+ICE+IVA+ISD) — DIM ${compra.numeroDim || compra.numeroFactura}`,
      debe: 0, haber: totalTributosAduaneros,
    });
  }

  const asiento = await crearAsientoContable({
    empresaId: compra.empresaId,
    fecha,
    descripcion: `Asiento automático compra de importación — DIM ${compra.numeroDim || compra.numeroFactura}`,
    tipo: 'COMPRA',
    referencia,
    usuarioId,
    detalles: _agruparDetallesPorCuenta(movimientos),
    tx: db,
  });

  return { asiento, creado: true };
}

async function crearAsientoFacturaCompraRegistrada({ compraId, usuarioId, fecha = new Date(), db = prisma, actualizarExistente = false }) {
  const compraIdNum = toInt(compraId);
  const compra = await db.facturas_compra.findUnique({ where: { id: compraIdNum } });
  if (!compra) throw new Error('Factura de compra no encontrada');

  const referencia = `COMP-${compra.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: {
      empresaId: compra.empresaId,
      tipo: 'COMPRA',
      referencia,
    },
  });
  if (existente && !actualizarExistente) return { asiento: existente, creado: false };

  if (compra.tipoComprobante === 'IMPORTACION') {
    return _crearAsientoCompraImportacion({ compra, referencia, usuarioId, fecha, db });
  }

  const iva = round2(compra.totalIva || 0);
  const total = round2(compra.importeTotal || 0);
  const baseSinIva = round2(total - iva);

  // Cuando el usuario asigna explícitamente una cuenta de gasto (cuentaGastoId), TODO
  // el importe va a esa cuenta — ignoramos si los ítems son inventariables o no.
  // Sin cuenta explícita, separamos inventariable vs gasto por línea de detalle.
  const detallesCompra = Array.isArray(compra.detalles) ? compra.detalles : [];
  let subtotalInventario = compra.cuentaGastoId ? 0 : round2(detallesCompra
    .filter((detalle) => Boolean(detalle?.inventariable))
    .reduce((acc, detalle) => acc + Number(detalle.subtotal || ((Number(detalle.cantidad || 0) * Number(detalle.precioUnitario || 0)) - Number(detalle.descuento || 0)) || 0), 0));

  // subtotalGasto es la cifra de cuadre (lo que no es inventario, dentro del
  // subtotal sin IVA). El desglose por línea puede tener 1 centavo de drift
  // de redondeo frente a los totales guardados de la compra — si eso deja
  // subtotalGasto negativo, ese centavo se absorbe en inventario en vez de
  // descartarse con Math.max(...,0), que dejaba el asiento descuadrado.
  let subtotalGasto = round2(baseSinIva - subtotalInventario);
  if (subtotalGasto < 0) {
    subtotalInventario = round2(subtotalInventario + subtotalGasto);
    subtotalGasto = 0;
  }
  if (subtotalInventario < 0) subtotalInventario = 0;

  // Nuevo sistema: catalog COMPRAS (configuracion_cuentas_referencia) tiene prioridad;
  // si nada configurado ahí, se cae al viejo config (configuracion_contable).
  const mapaCompras = await obtenerCuentasReferenciaConfiguradas({ empresaId: compra.empresaId, categoria: 'COMPRAS', tx: db });
  const config = await obtenerConfiguracionContable(compra.empresaId, db);

  const resolverCompra = (ref, codigoOldConfig, codigoDefault, nombreDefault, tipoDefault, natDef) => {
    if (mapaCompras.has(ref)) return Promise.resolve(mapaCompras.get(ref));
    return _resolverCuenta({ empresaId: compra.empresaId, codigoConfigurado: codigoOldConfig, codigoDefault, nombreDefault, tipoDefault, naturalezaDefault: natDef, tx: db });
  };

  const cuentaInventario = await resolverCompra('INVENTARIO_COMPRAS', config?.codigoCuentaInventario, '1.1.04.001', 'Inventario Mercaderias', 'ACTIVO', 'DEBITO');

  // Si la factura tiene cuenta de gasto específica configurada, usarla en lugar del default global
  let cuentaCompras = null;
  if (compra.cuentaGastoId) {
    cuentaCompras = await db.plan_cuentas.findFirst({
      where: { id: compra.cuentaGastoId, empresaId: compra.empresaId, activo: true },
    });
    if (!cuentaCompras) console.warn(`[Contabilidad] cuentaGastoId ${compra.cuentaGastoId} no encontrada — usando cuenta default`);
  }
  if (!cuentaCompras) {
    cuentaCompras = await resolverCompra('COMPRAS_GASTO', config?.codigoCuentaComprasGasto, '5.2.01.001', 'Compras Locales', 'GASTO', 'DEBITO');
  }

  const cuentaIvaCompras = await resolverCompra('IVA_COMPRAS', config?.codigoCuentaIvaCompras, '1.1.05.001', 'IVA Credito Tributario Compras', 'ACTIVO', 'DEBITO');

  const cuentaContrapartida = compra.egresoCajaRegistrado
    ? await resolverCompra('CAJA_PAGO_COMPRAS', config?.codigoCuentaCajaCompras, '1.1.01.001', 'Caja', 'ACTIVO', 'DEBITO')
    : await resolverCompra('CXP_PROVEEDORES', config?.codigoCuentaCxP, '2.1.04.001', 'Cuentas por Pagar Proveedores', 'PASIVO', 'CREDITO');

  const movimientos = [];
  if (subtotalInventario > 0) {
    movimientos.push({
      cuentaId: cuentaInventario.id,
      descripcion: `Ingreso de inventario por compra ${compra.numeroFactura}`,
      debe: subtotalInventario,
      haber: 0,
    });
  }
  if (subtotalGasto > 0) {
    movimientos.push({
      cuentaId: cuentaCompras.id,
      descripcion: `Compra / gasto por factura ${compra.numeroFactura}`,
      debe: subtotalGasto,
      haber: 0,
    });
  }
  if (iva > 0) {
    movimientos.push({
      cuentaId: cuentaIvaCompras.id,
      descripcion: `IVA credito tributario compra ${compra.numeroFactura}`,
      debe: iva,
      haber: 0,
    });
  }
  movimientos.push({
    cuentaId: cuentaContrapartida.id,
    descripcion: compra.egresoCajaRegistrado ? 'Pago registrado desde caja' : 'Cuenta por pagar proveedor',
    debe: 0,
    haber: total,
  });

  if (existente) {
    const { normalizados, totalDebe, totalHaber } = normalizarDetalles(movimientos);
    await validarCuentasMovimiento({ empresaId: compra.empresaId, detalles: normalizados, tx: db });
    const asiento = await db.asientos_contables.update({
      where: { id: existente.id, cerrado: false, bloqueado: false },
      data: { totalDebe, totalHaber, detalles: { deleteMany: {}, create: normalizados } },
    });
    return { asiento, creado: false };
  }

  const asiento = await crearAsientoContable({
    empresaId: compra.empresaId,
    fecha,
    descripcion: `Asiento automático compra ${compra.numeroFactura}`,
    tipo: 'COMPRA',
    referencia,
    usuarioId,
    detalles: movimientos,
    tx: db,
  });

  return { asiento, creado: true };
}

// ─── Retenciones y NC/ND recibidas por el Buzón SRI ──────────────────
// Documentos que un tercero nos envía (no los emitimos nosotros): retenciones
// que un cliente nos hizo al pagarnos, y notas de crédito/débito que un
// proveedor nos envía sobre una compra ya registrada. No tenían asiento
// contable propio — quedaban visibles solo en el Historial del Buzón.

async function crearAsientoRetencionRecibida({ retencionRecibidaId, usuarioId, fecha = new Date(), db = prisma }) {
  const idNum = toInt(retencionRecibidaId);
  const retencion = await db.retenciones_recibidas.findUnique({ where: { id: idNum } });
  if (!retencion) throw new Error('Retención recibida no encontrada');

  const referencia = `RETREC-${retencion.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: retencion.empresaId, tipo: 'RETENCION_RECIBIDA', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const iva   = round2(retencion.totalRetencionIva);
  const renta = round2(retencion.totalRetencionRenta);

  const cuentaCxC = await ensureCuentaMovimiento({
    empresaId: retencion.empresaId, tx: db,
    codigo: '1.1.03.001', nombre: 'Cuentas por Cobrar', tipo: 'ACTIVO', naturaleza: 'DEBITO',
  });

  // Desglose por código de retención SRI (detalles JSON), con cuenta
  // configurable por código (categoría RETENCION_VENTA). Sin detalle o sin
  // nada configurado: caen las 2 líneas agregadas IVA/Renta de siempre.
  const mapaConfig = await obtenerCuentasReferenciaConfiguradas({ empresaId: retencion.empresaId, categoria: 'RETENCION_VENTA', tx: db });
  const detallesJson = Array.isArray(retencion.detalles) ? retencion.detalles : [];

  const porCodigo = new Map(); // codigo -> { valor, esIva }
  for (const d of detallesJson) {
    const codigo = String(d.codigoRetencion || '').trim();
    const valor = round2(d.valorRetener || 0);
    if (!codigo || valor <= 0) continue;
    const esIva = ['2', '4', '6'].includes(String(d.codigo));
    const prev = porCodigo.get(codigo) || { valor: 0, esIva };
    porCodigo.set(codigo, { valor: round2(prev.valor + valor), esIva });
  }

  let detalles;
  if (porCodigo.size === 0) {
    detalles = [];
    if (iva > 0) {
      const cuentaIvaRet = await ensureCuentaMovimiento({
        empresaId: retencion.empresaId, tx: db,
        codigo: '1.1.07.001', nombre: 'Retención IVA (Crédito Tributario)', tipo: 'ACTIVO', naturaleza: 'DEBITO',
      });
      detalles.push({ cuentaId: cuentaIvaRet.id, descripcion: `Retención IVA — ${retencion.razonSocialAgente}`, debe: iva, haber: 0 });
    }
    if (renta > 0) {
      const cuentaRentaRet = await ensureCuentaMovimiento({
        empresaId: retencion.empresaId, tx: db,
        codigo: '1.1.07.002', nombre: 'Retención Impuesto a la Renta (Anticipo)', tipo: 'ACTIVO', naturaleza: 'DEBITO',
      });
      detalles.push({ cuentaId: cuentaRentaRet.id, descripcion: `Retención Renta — ${retencion.razonSocialAgente}`, debe: renta, haber: 0 });
    }
  } else {
    detalles = [];
    for (const [codigo, info] of porCodigo) {
      const cuenta = await _resolverCuentaPorCodigo({
        empresaId: retencion.empresaId, mapaConfig, codigoReferencia: codigo,
        codigoDefault: info.esIva ? '1.1.07.001' : '1.1.07.002',
        nombreDefault: info.esIva ? 'Retención IVA (Crédito Tributario)' : 'Retención Impuesto a la Renta (Anticipo)',
        tipoDefault: 'ACTIVO', naturalezaDefault: 'DEBITO', tx: db,
      });
      detalles.push({ cuentaId: cuenta.id, descripcion: `Retención ${codigo} — ${retencion.razonSocialAgente}`, debe: info.valor, haber: 0 });
    }
    detalles = _agruparDetallesPorCuenta(detalles);
  }

  const total = round2(detalles.reduce((acc, d) => acc + d.debe, 0));
  if (total <= 0) return { asiento: null, creado: false };

  detalles.push({ cuentaId: cuentaCxC.id, descripcion: `Retención recibida de ${retencion.razonSocialAgente}`, debe: 0, haber: total });

  const asiento = await crearAsientoContable({
    empresaId: retencion.empresaId,
    fecha,
    descripcion: `Retención recibida — ${retencion.razonSocialAgente}`,
    tipo: 'RETENCION_RECIBIDA',
    referencia,
    facturaId: retencion.facturaId,
    usuarioId,
    tx: db,
    detalles,
  });

  return { asiento, creado: true };
}

async function crearAsientoDocRecibidoOtro({ docRecibidoId, usuarioId, fecha = new Date(), db = prisma }) {
  const idNum = toInt(docRecibidoId);
  const doc = await db.docs_recibidos_otros.findUnique({ where: { id: idNum } });
  if (!doc) throw new Error('Documento recibido no encontrado');

  const referencia = `DOCREC-${doc.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: doc.empresaId, tipo: 'DOC_RECIBIDO', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const total = round2(doc.importeTotal);
  if (total <= 0) return { asiento: null, creado: false };

  // '04' Nota de Crédito recibida → reduce lo que le debemos al proveedor.
  // '05' Nota de Débito recibida → aumenta lo que le debemos.
  // docs_recibidos_otros no guarda detalle de línea, pero para la NC (04) sí
  // guarda el xmlAutorizado completo — se parsea para separar el IVA en la
  // cuenta de crédito tributario en vez de contabilizar el ajuste íntegro
  // contra Gasto (que sobreestimaría la reducción de gasto y dejaría el saldo
  // de IVA Crédito Tributario Compras desalineado con el ATS/Declaraciones,
  // que sí restan solo el IVA real). Sin XML parseable (ND, o NC ingresada
  // manualmente sin importar), se conserva el comportamiento anterior:
  // ajuste íntegro contra Gasto.
  const esNotaCredito = doc.tipoDocumento === '04';
  const config = await obtenerConfiguracionContable(doc.empresaId, db);

  const cuentaGasto = await _resolverCuenta({
    empresaId: doc.empresaId,
    codigoConfigurado: config?.codigoCuentaComprasGasto,
    codigoDefault: '5.2.01.001', nombreDefault: 'Compras Locales', tipoDefault: 'GASTO', naturalezaDefault: 'DEBITO',
    tx: db,
  });
  const cuentaCxP = await _resolverCuenta({
    empresaId: doc.empresaId,
    codigoConfigurado: config?.codigoCuentaCxP,
    codigoDefault: '2.1.04.001', nombreDefault: 'Cuentas por Pagar Proveedores', tipoDefault: 'PASIVO', naturalezaDefault: 'CREDITO',
    tx: db,
  });

  const ivaNC = esNotaCredito ? round2(parsearNotaCreditoRecibidaXml(doc.xmlAutorizado).iva) : 0;
  const baseNC = round2(total - ivaNC);

  let detalles;
  if (esNotaCredito && ivaNC > 0 && baseNC >= 0) {
    const cuentaIvaCompras = await _resolverCuenta({
      empresaId: doc.empresaId,
      codigoConfigurado: config?.codigoCuentaIvaCompras,
      codigoDefault: '1.1.05.001', nombreDefault: 'IVA Credito Tributario Compras', tipoDefault: 'ACTIVO', naturalezaDefault: 'DEBITO',
      tx: db,
    });
    detalles = [
      { cuentaId: cuentaCxP.id, descripcion: `${doc.tipoDescripcion} de ${doc.razonSocialEmisor}`, debe: total, haber: 0 },
      { cuentaId: cuentaGasto.id, descripcion: `${doc.tipoDescripcion} de ${doc.razonSocialEmisor}`, debe: 0, haber: baseNC },
      { cuentaId: cuentaIvaCompras.id, descripcion: `IVA en ${doc.tipoDescripcion.toLowerCase()} de ${doc.razonSocialEmisor}`, debe: 0, haber: ivaNC },
    ].filter((d) => d.debe > 0 || d.haber > 0);
  } else if (esNotaCredito) {
    detalles = [
      { cuentaId: cuentaCxP.id, descripcion: `${doc.tipoDescripcion} de ${doc.razonSocialEmisor}`, debe: total, haber: 0 },
      { cuentaId: cuentaGasto.id, descripcion: `${doc.tipoDescripcion} de ${doc.razonSocialEmisor}`, debe: 0, haber: total },
    ];
  } else {
    detalles = [
      { cuentaId: cuentaGasto.id, descripcion: `${doc.tipoDescripcion} de ${doc.razonSocialEmisor}`, debe: total, haber: 0 },
      { cuentaId: cuentaCxP.id, descripcion: `${doc.tipoDescripcion} de ${doc.razonSocialEmisor}`, debe: 0, haber: total },
    ];
  }

  const asiento = await crearAsientoContable({
    empresaId: doc.empresaId,
    fecha,
    descripcion: `${doc.tipoDescripcion} recibida de ${doc.razonSocialEmisor}`,
    tipo: 'DOC_RECIBIDO',
    referencia,
    usuarioId,
    tx: db,
    detalles,
  });

  return { asiento, creado: true };
}

async function crearAsientoRetencionAutorizada({ retencionId, usuarioId, fecha = new Date(), db = prisma }) {
  const retencionIdNum = toInt(retencionId);
  const retencion = await db.retenciones.findUnique({ where: { id: retencionIdNum } });
  if (!retencion) throw new Error('Retención no encontrada');

  const referencia = `RET-${retencion.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: {
      empresaId: retencion.empresaId,
      tipo: 'RETENCION',
      referencia,
    },
  });
  if (existente) return { asiento: existente, creado: false };

  const total = round2(retencion.totalRetenido || 0);
  if (total <= 0) throw new Error('Total retenido inválido');

  const cuentaCxP = await ensureCuentaMovimiento({
    empresaId: retencion.empresaId,
    codigo: '2.1.04.001',
    nombre: 'Cuentas por Pagar Proveedores',
    tipo: 'PASIVO',
    naturaleza: 'CREDITO',
    tx: db,
  });

  // Desglose por código de retención SRI (impuestos JSON), con cuenta
  // configurable por código (categoría RETENCION_COMPRA). Sin detalle o sin
  // nada configurado: cae en la única cuenta genérica de siempre.
  const mapaConfig = await obtenerCuentasReferenciaConfiguradas({ empresaId: retencion.empresaId, categoria: 'RETENCION_COMPRA', tx: db });
  const impuestos = Array.isArray(retencion.impuestos) ? retencion.impuestos : [];

  const porCodigo = new Map();
  for (const imp of impuestos) {
    const codigo = String(imp.codigoPorcentaje || '').trim();
    const valor = round2(imp.valorRetenido || 0);
    if (!codigo || valor <= 0) continue;
    porCodigo.set(codigo, round2((porCodigo.get(codigo) || 0) + valor));
  }

  let lineasRetencion;
  if (porCodigo.size === 0) {
    const cuentaGenerica = await ensureCuentaMovimiento({
      empresaId: retencion.empresaId, tx: db,
      codigo: '2.1.05.001', nombre: 'Retenciones por Pagar', tipo: 'PASIVO', naturaleza: 'CREDITO',
    });
    lineasRetencion = [{ cuentaId: cuentaGenerica.id, descripcion: 'Obligación por retenciones emitidas', debe: 0, haber: total }];
  } else {
    lineasRetencion = [];
    for (const [codigo, valor] of porCodigo) {
      const cuenta = await _resolverCuentaPorCodigo({
        empresaId: retencion.empresaId, mapaConfig, codigoReferencia: codigo,
        codigoDefault: '2.1.05.001', nombreDefault: 'Retenciones por Pagar', tipoDefault: 'PASIVO', naturalezaDefault: 'CREDITO', tx: db,
      });
      lineasRetencion.push({ cuentaId: cuenta.id, descripcion: `Retención ${codigo} — ${retencion.numeroRetencion}`, debe: 0, haber: valor });
    }
    lineasRetencion = _agruparDetallesPorCuenta(lineasRetencion);
  }

  // El debe de CxP se deriva de la suma real de las líneas de retención (no de
  // `total`) para que el asiento siempre cuadre exacto pase lo que pase con
  // redondeos del JSON de impuestos.
  const sumaRetenciones = round2(lineasRetencion.reduce((acc, l) => acc + l.haber, 0));

  const asiento = await crearAsientoContable({
    empresaId: retencion.empresaId,
    fecha,
    descripcion: `Asiento automático retención ${retencion.numeroRetencion}`,
    tipo: 'RETENCION',
    referencia,
    usuarioId,
    tx: db,
    detalles: [
      { cuentaId: cuentaCxP.id, descripcion: 'Disminución cuenta por pagar por retención', debe: sumaRetenciones, haber: 0 },
      ...lineasRetencion,
    ],
  });

  return { asiento, creado: true };
}

async function crearAsientoNotaCreditoEmitida({ notaCreditoId, usuarioId, fecha = new Date() }) {
  const notaCreditoIdNum = toInt(notaCreditoId);
  const notaCredito = await prisma.notas_credito.findUnique({ where: { id: notaCreditoIdNum } });
  if (!notaCredito) throw new Error('Nota de crédito no encontrada');

  const referencia = `NC-${notaCredito.id}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: { empresaId: notaCredito.empresaId, tipo: 'NC', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const total    = round2(notaCredito.importeTotal);
  const iva      = round2(notaCredito.totalIva || 0);
  const subtotal = round2(notaCredito.totalSinImpuestos || (total - iva));

  const mapaVentas = await obtenerCuentasReferenciaConfiguradas({
    empresaId: notaCredito.empresaId, categoria: 'VENTAS',
  });
  const resolver = (ref, codDef, nomDef, tipoDef, natDef) =>
    _resolverCuentaPorCodigo({ empresaId: notaCredito.empresaId, mapaConfig: mapaVentas, codigoReferencia: ref, codigoDefault: codDef, nombreDefault: nomDef, tipoDefault: tipoDef, naturalezaDefault: natDef });

  const cuentaCxC       = await resolver('CXC_CLIENTES',    '1.1.03.001', 'Cuentas por Cobrar Clientes', 'ACTIVO',  'DEBITO');
  const cuentaVentas    = await resolver('VENTAS_GRAVADAS',  '4.1.01.001', 'Ventas Netas Gravadas',       'INGRESO', 'CREDITO');
  const cuentaIvaVentas = await resolver('IVA_VENTAS',       '2.1.01.001', 'IVA Ventas por Pagar',        'PASIVO',  'CREDITO');

  const nn = notaCredito.numeroNC;
  const detalles = [
    { cuentaId: cuentaVentas.id,    descripcion: `Reverso ventas NC ${nn}`,       debe: subtotal, haber: 0     },
    { cuentaId: cuentaCxC.id,       descripcion: `Disminución CxC por NC ${nn}`,  debe: 0,        haber: total },
  ];
  if (iva > 0) {
    detalles.splice(1, 0, { cuentaId: cuentaIvaVentas.id, descripcion: `Reverso IVA NC ${nn}`, debe: iva, haber: 0 });
  }

  const asiento = await crearAsientoContable({
    empresaId: notaCredito.empresaId,
    fecha,
    descripcion: `Asiento automático nota de crédito ${notaCredito.numeroNC}`,
    tipo: 'NC',
    referencia,
    facturaId: notaCredito.facturaId,
    usuarioId,
    detalles,
  });

  return { asiento, creado: true };
}

async function crearAsientoReversoFacturaAnulada({ facturaId, usuarioId, fecha = new Date() }) {
  const facturaIdNum = toInt(facturaId);
  const factura = await prisma.facturas.findUnique({ where: { id: facturaIdNum } });
  if (!factura) throw new Error('Factura no encontrada');

  const referencia = `FAC-ANUL-${factura.id}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: factura.empresaId,
      tipo: 'ANULACION',
      referencia,
    },
  });
  if (existente) return { asiento: existente, creado: false };

  const asientoOriginal = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: factura.empresaId,
      OR: [
        { tipo: 'FACTURA', referencia: `FAC-${factura.id}` },
        { tipo: 'FACTURA', facturaId: factura.id },
      ],
    },
    include: { detalles: true },
    orderBy: { id: 'desc' },
  });

  let detalles;
  if (asientoOriginal?.detalles?.length >= 2) {
    detalles = asientoOriginal.detalles.map((detalle) => ({
      cuentaId: detalle.cuentaId,
      descripcion: `Reverso anulación factura ${factura.numeroFactura}`,
      debe: round2(detalle.haber),
      haber: round2(detalle.debe),
    }));
  } else {
    const total = round2(factura.importeTotal);
    const iva = round2(factura.totalIva || 0);
    const subtotal = round2(total - iva);

    const cuentaCxC = await ensureCuentaMovimiento({
      empresaId: factura.empresaId,
      codigo: '1.1.03.001',
      nombre: 'Cuentas por Cobrar',
      tipo: 'ACTIVO',
      naturaleza: 'DEBITO',
    });

    const cuentaVentas = await ensureCuentaMovimiento({
      empresaId: factura.empresaId,
      codigo: '4.1.01.001',
      nombre: 'Ventas Servicios',
      tipo: 'INGRESO',
      naturaleza: 'CREDITO',
    });

    const cuentaIvaVentas = await ensureCuentaMovimiento({
      empresaId: factura.empresaId,
      codigo: '2.1.01.001',
      nombre: 'IVA Ventas por Pagar',
      tipo: 'PASIVO',
      naturaleza: 'CREDITO',
    });

    detalles = [
      { cuentaId: cuentaVentas.id, descripcion: `Reverso ventas factura ${factura.numeroFactura}`, debe: subtotal, haber: 0 },
      { cuentaId: cuentaCxC.id, descripcion: `Reverso CxC factura ${factura.numeroFactura}`, debe: 0, haber: total },
    ];

    if (iva > 0) {
      detalles.splice(1, 0, { cuentaId: cuentaIvaVentas.id, descripcion: `Reverso IVA factura ${factura.numeroFactura}`, debe: iva, haber: 0 });
    }
  }

  const asiento = await crearAsientoContable({
    empresaId: factura.empresaId,
    fecha,
    descripcion: `Asiento reverso anulación factura ${factura.numeroFactura}`,
    tipo: 'ANULACION',
    referencia,
    facturaId: factura.id,
    usuarioId,
    detalles,
  });

  return { asiento, creado: true };
}

async function crearAsientoReversoLiquidacionAnulada({ liquidacionId, usuarioId, fecha = new Date() }) {
  const liquidacionIdNum = toInt(liquidacionId);
  const liquidacion = await prisma.liquidaciones_compra.findUnique({ where: { id: liquidacionIdNum } });
  if (!liquidacion) throw new Error('Liquidación no encontrada');

  const referencia = `LIQ-ANUL-${liquidacion.id}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: liquidacion.empresaId,
      tipo: 'ANULACION',
      referencia,
    },
  });
  if (existente) return { asiento: existente, creado: false };

  const asientoOriginal = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: liquidacion.empresaId,
      tipo: 'COMPRA',
      referencia: `LIQ-${liquidacion.id}`,
    },
    include: { detalles: true },
    orderBy: { id: 'desc' },
  });

  if (!asientoOriginal?.detalles?.length) {
    return { asiento: null, creado: false, motivo: 'SIN_ASIENTO_ORIGINAL' };
  }

  const detalles = asientoOriginal.detalles.map((detalle) => ({
    cuentaId: detalle.cuentaId,
    descripcion: `Reverso anulación liquidación ${liquidacion.numeroLiquidacion}`,
    debe: round2(detalle.haber),
    haber: round2(detalle.debe),
  }));

  const asiento = await crearAsientoContable({
    empresaId: liquidacion.empresaId,
    fecha,
    descripcion: `Asiento reverso anulación liquidación ${liquidacion.numeroLiquidacion}`,
    tipo: 'ANULACION',
    referencia,
    usuarioId,
    detalles,
  });

  return { asiento, creado: true };
}

// Reverso contable al anular una compra que ya tenía asiento generado (fix de
// cobertura: antes, PATCH /compras/:id/anular marcaba `anulada:true` y
// revertía inventario/caja, pero nunca reversaba el asiento COMPRA — quedaba
// contabilizada la compra pese a estar anulada).
async function crearAsientoReversoCompraAnulada({ compraId, usuarioId, fecha = new Date(), db = prisma }) {
  const compraIdNum = toInt(compraId);
  const compra = await db.facturas_compra.findUnique({ where: { id: compraIdNum } });
  if (!compra) throw new Error('Compra no encontrada');

  const referencia = `COMP-ANUL-${compra.id}`;
  const existente = await db.asientos_contables.findFirst({
    where: { empresaId: compra.empresaId, tipo: 'ANULACION', referencia },
  });
  if (existente) return { asiento: existente, creado: false };

  const asientoOriginal = await db.asientos_contables.findFirst({
    where: { empresaId: compra.empresaId, tipo: 'COMPRA', referencia: `COMP-${compra.id}` },
    include: { detalles: true },
    orderBy: { id: 'desc' },
  });
  if (!asientoOriginal?.detalles?.length) {
    return { asiento: null, creado: false, motivo: 'SIN_ASIENTO_ORIGINAL' };
  }

  const detalles = asientoOriginal.detalles.map((detalle) => ({
    cuentaId: detalle.cuentaId,
    descripcion: `Reverso anulación compra ${compra.numeroFactura}`,
    debe: round2(detalle.haber),
    haber: round2(detalle.debe),
  }));

  const asiento = await crearAsientoContable({
    empresaId: compra.empresaId,
    fecha,
    descripcion: `Asiento reverso anulación compra ${compra.numeroFactura}`,
    tipo: 'ANULACION',
    referencia,
    usuarioId,
    tx: db,
    detalles,
  });

  return { asiento, creado: true };
}

async function crearAsientoReversoRetencionAnulada({ retencionId, usuarioId, fecha = new Date() }) {
  const retencionIdNum = toInt(retencionId);
  const retencion = await prisma.retenciones.findUnique({ where: { id: retencionIdNum } });
  if (!retencion) throw new Error('Retención no encontrada');

  const referencia = `RET-ANUL-${retencion.id}`;
  const existente = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: retencion.empresaId,
      tipo: 'ANULACION',
      referencia,
    },
  });
  if (existente) return { asiento: existente, creado: false };

  const asientoOriginal = await prisma.asientos_contables.findFirst({
    where: {
      empresaId: retencion.empresaId,
      tipo: 'RETENCION',
      referencia: `RET-${retencion.id}`,
    },
    include: { detalles: true },
    orderBy: { id: 'desc' },
  });

  if (!asientoOriginal?.detalles?.length) {
    return { asiento: null, creado: false, motivo: 'SIN_ASIENTO_ORIGINAL' };
  }

  const detalles = asientoOriginal.detalles.map((detalle) => ({
    cuentaId: detalle.cuentaId,
    descripcion: `Reverso anulación retención ${retencion.numeroRetencion}`,
    debe: round2(detalle.haber),
    haber: round2(detalle.debe),
  }));

  const asiento = await crearAsientoContable({
    empresaId: retencion.empresaId,
    fecha,
    descripcion: `Asiento reverso anulación retención ${retencion.numeroRetencion}`,
    tipo: 'ANULACION',
    referencia,
    usuarioId,
    detalles,
  });

  return { asiento, creado: true };
}

// ============================================================
// CAJA CHICA — asientos contables automáticos
// ============================================================

// APERTURA: Debe Caja Chica / Haber Caja o Banco
async function crearAsientoAperturaCajaChica(db = prisma, {
  empresaId, cajaChicaId, monto,
  cuentaFondoId, cuentaContrapartidaId,
  descripcion, fecha, usuarioId,
}) {
  const ref = `CC-APER-${cajaChicaId}`;
  const existe = await db.asientos_contables.findFirst({ where: { empresaId, referencia: ref } });
  if (existe) return existe;

  const [cuentaFondo, cuentaContra] = await Promise.all([
    cuentaFondoId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaFondoId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.002', nombre: 'Caja Chica', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
    cuentaContrapartidaId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaContrapartidaId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.001', nombre: 'Caja General', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
  ]);
  if (!cuentaFondo) throw new Error('Cuenta de caja chica no encontrada');
  if (!cuentaContra) throw new Error('Cuenta contrapartida no encontrada');

  const montoN = round2(monto);
  const fechaAsiento = fecha ? new Date(fecha) : new Date();
  const numero = await siguienteNumeroAsiento({ empresaId, fecha: fechaAsiento, tx: db });

  return db.asientos_contables.create({
    data: {
      empresaId, numero, fecha: fechaAsiento,
      descripcion: descripcion || `Apertura fondo caja chica`,
      tipo: 'CAJA_CHICA_APERTURA', referencia: ref,
      totalDebe: montoN, totalHaber: montoN, usuarioId,
      detalles: {
        create: [
          { cuentaId: cuentaFondo.id, descripcion: 'Apertura fondo caja chica', debe: montoN, haber: 0 },
          { cuentaId: cuentaContra.id, descripcion: 'Entrega de fondos a custodio', debe: 0, haber: montoN },
        ],
      },
    },
  });
}

// REPOSICIÓN: Debe [Gastos por cuenta] / Haber Caja o Banco
// gastos: array de { codigoCuenta, nombreCuenta, concepto, monto }
async function crearAsientoReposicionCajaChica(db = prisma, {
  empresaId, reposicionId,
  gastos,                   // [{ codigoCuenta, nombreCuenta, concepto, monto }]
  cuentaContrapartidaId,
  descripcion, fecha, usuarioId,
}) {
  const ref = `CC-REP-${reposicionId}`;
  const existe = await db.asientos_contables.findFirst({ where: { empresaId, referencia: ref } });
  if (existe) return existe;

  const cuentaContra = cuentaContrapartidaId
    ? await db.plan_cuentas.findUnique({ where: { id: cuentaContrapartidaId } })
    : await ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.001', nombre: 'Caja General', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db });
  if (!cuentaContra) throw new Error('Cuenta contrapartida no encontrada');

  // Agrupar gastos por cuenta para deduplicar líneas
  const porCuenta = new Map();
  for (const g of gastos) {
    const key = g.codigoCuenta || '5.2.01.001';
    if (!porCuenta.has(key)) {
      porCuenta.set(key, { nombre: g.nombreCuenta || 'Gastos Varios Caja Chica', monto: 0, conceptos: [] });
    }
    porCuenta.get(key).monto += round2(g.monto);
    porCuenta.get(key).conceptos.push(g.concepto);
  }

  const lineasDebe = [];
  for (const [codigo, info] of porCuenta.entries()) {
    const cuenta = await ensureCuentaMovimiento({
      empresaId, codigo, nombre: info.nombre,
      tipo: 'GASTO', naturaleza: 'DEUDORA', nivel: 4,
      codigoPadre: codigo.split('.').slice(0, -1).join('.') || null,
      tx: db,
    });
    lineasDebe.push({
      cuentaId: cuenta.id,
      descripcion: info.conceptos.slice(0, 3).join(' / '),
      debe: round2(info.monto),
      haber: 0,
    });
  }

  const totalN = round2(lineasDebe.reduce((a, l) => a + l.debe, 0));
  const fechaAsiento = fecha ? new Date(fecha) : new Date();
  const numero = await siguienteNumeroAsiento({ empresaId, fecha: fechaAsiento, tx: db });

  return db.asientos_contables.create({
    data: {
      empresaId, numero, fecha: fechaAsiento,
      descripcion: descripcion || `Reposición caja chica`,
      tipo: 'CAJA_CHICA_REPOSICION', referencia: ref,
      totalDebe: totalN, totalHaber: totalN, usuarioId,
      detalles: {
        create: [
          ...lineasDebe,
          { cuentaId: cuentaContra.id, descripcion: 'Reposición fondos', debe: 0, haber: totalN },
        ],
      },
    },
  });
}

// INCREMENTO: Debe Caja Chica / Haber Caja o Banco
async function crearAsientoIncrementoCajaChica(db = prisma, {
  empresaId, movimientoId, monto,
  cuentaFondoId, cuentaContrapartidaId,
  descripcion, fecha, usuarioId,
}) {
  const ref = `CC-INC-${movimientoId}`;
  const existe = await db.asientos_contables.findFirst({ where: { empresaId, referencia: ref } });
  if (existe) return existe;

  const [cuentaFondo, cuentaContra] = await Promise.all([
    cuentaFondoId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaFondoId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.002', nombre: 'Caja Chica', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
    cuentaContrapartidaId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaContrapartidaId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.001', nombre: 'Caja General', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
  ]);
  if (!cuentaFondo) throw new Error('Cuenta de caja chica no encontrada');
  if (!cuentaContra) throw new Error('Cuenta contrapartida no encontrada');

  const montoN = round2(monto);
  const fechaAsiento = fecha ? new Date(fecha) : new Date();
  const numero = await siguienteNumeroAsiento({ empresaId, fecha: fechaAsiento, tx: db });

  return db.asientos_contables.create({
    data: {
      empresaId, numero, fecha: fechaAsiento,
      descripcion: descripcion || `Incremento fondo caja chica`,
      tipo: 'CAJA_CHICA_INCREMENTO', referencia: ref,
      totalDebe: montoN, totalHaber: montoN, usuarioId,
      detalles: {
        create: [
          { cuentaId: cuentaFondo.id, descripcion: 'Incremento fondo', debe: montoN, haber: 0 },
          { cuentaId: cuentaContra.id, descripcion: 'Entrega adicional de fondos', debe: 0, haber: montoN },
        ],
      },
    },
  });
}

// DISMINUCIÓN: Debe Caja o Banco / Haber Caja Chica
async function crearAsientoDisminucionCajaChica(db = prisma, {
  empresaId, movimientoId, monto,
  cuentaFondoId, cuentaContrapartidaId,
  descripcion, fecha, usuarioId,
}) {
  const ref = `CC-DEC-${movimientoId}`;
  const existe = await db.asientos_contables.findFirst({ where: { empresaId, referencia: ref } });
  if (existe) return existe;

  const [cuentaFondo, cuentaContra] = await Promise.all([
    cuentaFondoId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaFondoId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.002', nombre: 'Caja Chica', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
    cuentaContrapartidaId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaContrapartidaId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.001', nombre: 'Caja General', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
  ]);
  if (!cuentaFondo) throw new Error('Cuenta de caja chica no encontrada');
  if (!cuentaContra) throw new Error('Cuenta contrapartida no encontrada');

  const montoN = round2(monto);
  const fechaAsiento = fecha ? new Date(fecha) : new Date();
  const numero = await siguienteNumeroAsiento({ empresaId, fecha: fechaAsiento, tx: db });

  return db.asientos_contables.create({
    data: {
      empresaId, numero, fecha: fechaAsiento,
      descripcion: descripcion || `Disminución fondo caja chica`,
      tipo: 'CAJA_CHICA_DISMINUCION', referencia: ref,
      totalDebe: montoN, totalHaber: montoN, usuarioId,
      detalles: {
        create: [
          { cuentaId: cuentaContra.id, descripcion: 'Devolución parcial de fondos', debe: montoN, haber: 0 },
          { cuentaId: cuentaFondo.id, descripcion: 'Reducción fondo caja chica', debe: 0, haber: montoN },
        ],
      },
    },
  });
}

// CIERRE: Debe Caja o Banco / Haber Caja Chica (por el saldo que queda en caja)
async function crearAsientoCierreCajaChica(db = prisma, {
  empresaId, cajaChicaId, saldoActual,
  cuentaFondoId, cuentaContrapartidaId,
  descripcion, fecha, usuarioId,
}) {
  const ref = `CC-CIERRE-${cajaChicaId}`;
  const existe = await db.asientos_contables.findFirst({ where: { empresaId, referencia: ref } });
  if (existe) return existe;

  const [cuentaFondo, cuentaContra] = await Promise.all([
    cuentaFondoId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaFondoId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.002', nombre: 'Caja Chica', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
    cuentaContrapartidaId
      ? db.plan_cuentas.findUnique({ where: { id: cuentaContrapartidaId } })
      : ensureCuentaMovimiento({ empresaId, codigo: '1.1.01.001', nombre: 'Caja General', tipo: 'ACTIVO', naturaleza: 'DEUDORA', tx: db }),
  ]);
  if (!cuentaFondo) throw new Error('Cuenta de caja chica no encontrada');
  if (!cuentaContra) throw new Error('Cuenta contrapartida no encontrada');

  const montoN = round2(saldoActual);
  const fechaAsiento = fecha ? new Date(fecha) : new Date();
  const numero = await siguienteNumeroAsiento({ empresaId, fecha: fechaAsiento, tx: db });

  return db.asientos_contables.create({
    data: {
      empresaId, numero, fecha: fechaAsiento,
      descripcion: descripcion || `Cierre fondo caja chica`,
      tipo: 'CAJA_CHICA_CIERRE', referencia: ref,
      totalDebe: montoN, totalHaber: montoN, usuarioId,
      detalles: {
        create: [
          { cuentaId: cuentaContra.id, descripcion: 'Devolución de saldo al cerrar fondo', debe: montoN, haber: 0 },
          { cuentaId: cuentaFondo.id, descripcion: 'Cierre fondo caja chica', debe: 0, haber: montoN },
        ],
      },
    },
  });
}

// Faltante de caja: sale de Caja y queda por cobrar al empleado responsable.
async function cuentaPorCobrarEmpleados(empresaId, db) {
  const nombre = 'Cuentas por Cobrar Empleados';
  const existente = await db.plan_cuentas.findFirst({ where: { empresaId, nombre, codigo: { startsWith: '1.1.03.' } } });
  if (existente) return existente;
  // Primer código libre: no se renombra una cuenta que la empresa ya use.
  let n = 3;
  while (await db.plan_cuentas.findFirst({ where: { empresaId, codigo: `1.1.03.${String(n).padStart(3, '0')}` } })) n += 1;
  return ensureCuentaMovimiento({ empresaId, tx: db, codigo: `1.1.03.${String(n).padStart(3, '0')}`, nombre, tipo: 'ACTIVO', naturaleza: 'DEBITO' });
}

const cuentaDeCaja = (empresaId, db) => ensureCuentaMovimiento({
  empresaId, tx: db, codigo: '1.1.01.001', nombre: 'Caja', tipo: 'ACTIVO', naturaleza: 'DEBITO',
});

async function crearAsientoFaltanteCaja({ faltante, caja, usuarioId, db }) {
  const porCobrar = await cuentaPorCobrarEmpleados(faltante.empresaId, db);
  const efectivo = await cuentaDeCaja(faltante.empresaId, db);
  const monto = round2(faltante.monto);
  const descripcion = `Faltante de caja ${caja.nombreCaja}`;
  return crearAsientoContable({
    empresaId: faltante.empresaId, fecha: caja.fechaOperacion, descripcion, tipo: 'FALTANTE_CAJA',
    referencia: `FALTANTE-${faltante.id}`, cajaId: caja.id, usuarioId, tx: db,
    detalles: [
      { cuentaId: porCobrar.id, descripcion, debe: monto, haber: 0 },
      { cuentaId: efectivo.id, descripcion, debe: 0, haber: monto },
    ],
  });
}

async function crearAsientoPagoFaltanteCaja({ pago, usuarioId, db }) {
  const porCobrar = await cuentaPorCobrarEmpleados(pago.empresaId, db);
  let destino;
  if (pago.forma === 'ROL') {
    const concepto = CONCEPTOS_NOMINA.find((x) => x.codigoReferencia === 'SUELDOS_POR_PAGAR');
    const config = await db.configuracion_contable.findMany({ where: { empresaId: pago.empresaId } });
    destino = await _resolverCuentaPorCodigo({
      empresaId: pago.empresaId, mapaConfig: new Map(config.map((c) => [c.codigoReferencia, c])),
      codigoReferencia: 'SUELDOS_POR_PAGAR', codigoDefault: concepto.codigoDefault, nombreDefault: concepto.nombreDefault,
      tipoDefault: concepto.tipoDefault, naturalezaDefault: concepto.naturalezaDefault, tx: db,
    });
  } else {
    destino = await cuentaDeCaja(pago.empresaId, db);
  }
  const monto = round2(pago.monto);
  const descripcion = `Pago de faltante de caja (${pago.forma === 'ROL' ? 'rol' : 'efectivo'})`;
  return crearAsientoContable({
    empresaId: pago.empresaId, fecha: diaCalendarioEC(), descripcion, tipo: 'COBRO_FALTANTE',
    referencia: `PAGO-FALTANTE-${pago.id}`, usuarioId, tx: db,
    detalles: [
      { cuentaId: destino.id, descripcion, debe: monto, haber: 0 },
      { cuentaId: porCobrar.id, descripcion, debe: 0, haber: monto },
    ],
  });
}

module.exports = {
  crearAsientoFaltanteCaja,
  crearAsientoPagoFaltanteCaja,
  round2,
  obtenerConfiguracionContable,
  crearAsientoContable,
  crearAsientoNominaPeriodo,
  crearAsientoPagoNominaPeriodo,
  crearAsientoPagoVacaciones,
  crearAsientoPagoEspecialNomina,
  crearAsientoFacturaAutorizada,
  crearAsientoCostoVentaFactura,
  crearAsientoVentaNotaVenta,
  crearAsientoCostoVentaNotaVenta,
  crearAsientoReversoNotaVentaAnulada,
  crearAsientoReversoComprobanteBancario,
  crearAsientoMovimientoBancario,
  registrarMovimientoBancarioLigado,
  crearAsientoCobroFactura,
  crearAsientoCompraFarmacia,
  crearAsientoFacturaCompraRegistrada,
  crearAsientoRetencionRecibida,
  crearAsientoDocRecibidoOtro,
  crearAsientoLiquidacionCompraAutorizada,
  crearAsientoRetencionAutorizada,
  crearAsientoNotaCreditoEmitida,
  crearAsientoReversoFacturaAnulada,
  crearAsientoReversoLiquidacionAnulada,
  crearAsientoReversoRetencionAnulada,
  crearAsientoReversoCompraAnulada,
  crearAsientoCobroCliente,
  crearAsientoPagoProveedor,
  crearAsientoReversoCobroCliente,
  crearAsientoReversoPagoProveedor,
  crearAsientoAnticipoCliente,
  crearAsientoTradeIn,
  crearAsientoAnticipoProveedor,
  crearAsientoReversoAnticipoCliente,
  crearAsientoReversoAnticipoProveedor,
  crearAsientoAperturaCajaChica,
  crearAsientoReposicionCajaChica,
  crearAsientoIncrementoCajaChica,
  crearAsientoDisminucionCajaChica,
  crearAsientoCierreCajaChica,
  siguienteNumeroGenerico,
};

/**
 * Conciliación bancaria: lectura del extracto, propuesta de coincidencias y
 * cierre del período.
 *
 * En el libro, `debe` es dinero que entra a la cuenta y `haber` el que sale.
 * Extracto esperado = saldo del libro − ingresos aún no acreditados
 *                     + salidas aún no debitadas.
 */
const XLSX = require('xlsx');

class ErrorConciliacion extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const normalizar = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const diaDe = (v) => new Date(v).toISOString().slice(0, 10);

function importe(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  let t = String(valor ?? '').replace(/[$\s]|usd/gi, '');
  if (!t) return null;
  const negativo = /^\(.*\)$/.test(t) || t.startsWith('-') || t.endsWith('-');
  t = t.replace(/[()+-]/g, '');
  const coma = t.lastIndexOf(',');
  const punto = t.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) t = coma > punto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (coma >= 0) t = /^\d+,\d{1,2}$/.test(t) ? t.replace(',', '.') : t.replace(/,/g, '');
  else if ((t.match(/\./g) || []).length > 1) t = t.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return negativo ? -Number(t) : Number(t);
}

// Día/mes/año (uso en Ecuador) o año-mes-día.
function fechaExtracto(valor) {
  if (valor instanceof Date) return Number.isFinite(valor.getTime()) ? diaDe(valor.getTime() + 12 * 3600000) : null;
  const t = String(valor ?? '').trim();
  let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  let partes = m ? [m[1], m[2], m[3]] : null;
  if (!partes) {
    m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/);
    if (m) partes = [m[3].length === 2 ? `20${m[3]}` : m[3], m[2], m[1]];
  }
  if (!partes) return null;
  const [a, mes, d] = partes.map(Number);
  const f = new Date(Date.UTC(a, mes - 1, d));
  return f.getUTCMonth() === mes - 1 && f.getUTCDate() === d ? diaDe(f) : null;
}

const COLUMNAS = {
  fecha: /^fecha/,
  concepto: /^(descripcion|concepto|detalle|transaccion|movimiento)/,
  referencia: /^(referencia|documento|comprobante|numero|no\.? ?doc|secuencial|ref)/,
  debito: /^(debito|debitos|retiro|retiros|egreso|egresos|cargo|cargos)/,
  credito: /^(credito|creditos|deposito|depositos|ingreso|ingresos|abono|abonos)/,
  monto: /^(monto|valor|importe)/,
  signo: /^(tipo|signo|d\/c|\+\/-)/,
};

function libro(buffer) {
  const binario = buffer.subarray(0, 2).toString('latin1') === 'PK' || buffer.readUInt32BE(0) === 0xd0cf11e0;
  if (binario) return XLSX.read(buffer, { type: 'buffer', cellDates: true });
  let texto = buffer.toString('utf8');
  if (texto.includes('�')) texto = buffer.toString('latin1');
  return XLSX.read(texto, { type: 'string', raw: true }); // raw: las fechas quedan como texto
}

/** Devuelve [{ fecha, concepto, referencia, monto }] (monto > 0 entra dinero). */
function leerExtracto(buffer) {
  if (!buffer?.length || buffer.length < 4) throw new ErrorConciliacion('El archivo está vacío');
  let filas;
  try {
    const wb = libro(buffer);
    filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true });
  } catch {
    throw new ErrorConciliacion('No se pudo leer el archivo. Use Excel o CSV.');
  }
  // Los bancos ponen títulos antes de la tabla: se busca la fila de encabezados.
  let columnas = null;
  let inicio = 0;
  for (let i = 0; i < Math.min(filas.length, 40) && !columnas; i += 1) {
    const c = {};
    filas[i].forEach((celda, j) => {
      const nombre = normalizar(celda);
      const clave = Object.keys(COLUMNAS).find((k) => c[k] === undefined && COLUMNAS[k].test(nombre));
      if (clave) c[clave] = j;
    });
    if (c.fecha !== undefined && (c.monto !== undefined || c.debito !== undefined || c.credito !== undefined)) { columnas = c; inicio = i + 1; }
  }
  if (!columnas) throw new ErrorConciliacion('No se encontraron las columnas: fecha y monto (o débito y crédito)');

  const lineas = [];
  for (const fila of filas.slice(inicio)) {
    const dato = (k) => (columnas[k] === undefined ? '' : fila[columnas[k]]);
    const fecha = fechaExtracto(dato('fecha'));
    let monto;
    if (columnas.debito !== undefined || columnas.credito !== undefined) {
      const credito = Math.abs(importe(dato('credito')) || 0);
      const debito = Math.abs(importe(dato('debito')) || 0);
      monto = credito - debito;
    } else {
      monto = importe(dato('monto'));
      const signo = normalizar(dato('signo'));
      if (monto !== null && /^(d$|deb|-|egr|ret)/.test(signo)) monto = -Math.abs(monto);
    }
    if (!fecha || !monto) continue;
    lineas.push({ fecha, concepto: String(dato('concepto')).trim().slice(0, 300), referencia: String(dato('referencia')).trim().slice(0, 100), monto: r2(monto) });
    if (lineas.length > 5000) throw new ErrorConciliacion('El extracto tiene más de 5000 líneas; súbalo por partes');
  }
  if (!lineas.length) throw new ErrorConciliacion('El archivo no tiene movimientos reconocibles');
  return lineas;
}

const soloDigitos = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '');

/**
 * Empareja cada línea con un movimiento sin conciliar del mismo importe y
 * sentido, a no más de `dias`. Primero las que coinciden en referencia.
 * Solo propone; no marca nada.
 */
function proponer(lineas, movimientos, dias = 5) {
  const pares = [];
  lineas.forEach((l, i) => {
    for (const m of movimientos) {
      if (Math.round((Number(m.debe) - Number(m.haber)) * 100) !== Math.round(l.monto * 100)) continue;
      const distancia = Math.abs(Date.parse(l.fecha) - Date.parse(diaDe(m.fecha))) / 86400000;
      const ref = soloDigitos(l.referencia);
      const porReferencia = ref.length >= 3 && [m.referencia, m.numero].some((x) => soloDigitos(x) === ref);
      if (distancia > dias && !porReferencia) continue;
      pares.push({ linea: i, movimientoId: m.id, porReferencia, distancia });
    }
  });
  pares.sort((a, b) => Number(b.porReferencia) - Number(a.porReferencia) || a.distancia - b.distancia || a.linea - b.linea || a.movimientoId - b.movimientoId);
  const lineasUsadas = new Set();
  const movimientosUsados = new Set();
  const propuestas = [];
  for (const p of pares) {
    if (lineasUsadas.has(p.linea) || movimientosUsados.has(p.movimientoId)) continue;
    lineasUsadas.add(p.linea);
    movimientosUsados.add(p.movimientoId);
    propuestas.push({ linea: p.linea, movimientoId: p.movimientoId, porReferencia: p.porReferencia });
  }
  return propuestas.sort((a, b) => a.linea - b.linea);
}

const finDelDia = (dia) => new Date(`${dia}T23:59:59.999Z`);

async function estado(db, cuenta, hasta) {
  const where = { bancoId: cuenta.id, empresaId: cuenta.empresaId, fecha: { lte: finDelDia(hasta) } };
  const [suma, movimientos] = await Promise.all([
    db.movimientos_bancarios.aggregate({ where, _sum: { debe: true, haber: true } }),
    // Los de períodos ya cerrados no se vuelven a mostrar.
    db.movimientos_bancarios.findMany({ where: { ...where, conciliacionId: null }, orderBy: [{ fecha: 'asc' }, { id: 'asc' }] }),
  ]);
  const pendientes = movimientos.filter((m) => !m.conciliado);
  const total = (campo) => r2(pendientes.reduce((s, m) => s + Number(m[campo]), 0));
  const saldoLibro = r2(Number(cuenta.saldoInicial) + Number(suma._sum.debe || 0) - Number(suma._sum.haber || 0));
  const ingresosPendientes = total('debe');
  const salidasPendientes = total('haber');
  return { movimientos, saldoLibro, ingresosPendientes, salidasPendientes, saldoEsperado: r2(saldoLibro - ingresosPendientes + salidasPendientes) };
}

const ultimoCierre = (db, cuenta) => db.conciliaciones_bancarias.findFirst({
  where: { bancoId: cuenta.id, empresaId: cuenta.empresaId, estado: 'CERRADA' }, orderBy: { hasta: 'desc' },
});

const bloquearCuenta = (tx, id) => tx.$queryRaw`SELECT id FROM bancos WHERE id = ${id} FOR UPDATE`;

async function cerrar({ db, cuenta, usuarioId, hasta, saldoExtracto }) {
  const dia = fechaExtracto(hasta);
  const saldo = importe(saldoExtracto);
  if (!dia) throw new ErrorConciliacion('Indique la fecha de corte');
  if (saldo === null) throw new ErrorConciliacion('Indique el saldo que muestra el extracto');
  return db.$transaction(async (tx) => {
    await bloquearCuenta(tx, cuenta.id);
    const anterior = await ultimoCierre(tx, cuenta);
    if (anterior && dia <= diaDe(anterior.hasta)) throw new ErrorConciliacion(`Ya está conciliado hasta el ${diaDe(anterior.hasta)}`, 409);
    const e = await estado(tx, cuenta, dia);
    const diferencia = r2(saldo - e.saldoEsperado);
    if (diferencia !== 0) throw new ErrorConciliacion(`No se puede cerrar: hay una diferencia de ${diferencia.toFixed(2)}`);
    const cierre = await tx.conciliaciones_bancarias.create({
      data: {
        empresaId: cuenta.empresaId, bancoId: cuenta.id, hasta: new Date(`${dia}T00:00:00.000Z`), saldoExtracto: saldo,
        saldoLibro: e.saldoLibro, ingresosPendientes: e.ingresosPendientes, salidasPendientes: e.salidasPendientes, usuarioId,
      },
    });
    await tx.movimientos_bancarios.updateMany({
      where: { id: { in: e.movimientos.filter((m) => m.conciliado).map((m) => m.id) } },
      data: { conciliacionId: cierre.id },
    });
    return cierre;
  });
}

/** Solo el último cierre: sus movimientos vuelven a poder editarse. */
async function reabrir({ db, cuenta }) {
  return db.$transaction(async (tx) => {
    await bloquearCuenta(tx, cuenta.id);
    const ultimo = await ultimoCierre(tx, cuenta);
    if (!ultimo) throw new ErrorConciliacion('No hay períodos cerrados', 409);
    await tx.movimientos_bancarios.updateMany({ where: { conciliacionId: ultimo.id }, data: { conciliacionId: null } });
    return tx.conciliaciones_bancarias.update({ where: { id: ultimo.id }, data: { estado: 'REABIERTA' } });
  });
}

module.exports = { ErrorConciliacion, importe, fechaExtracto, leerExtracto, proponer, estado, ultimoCierre, cerrar, reabrir };

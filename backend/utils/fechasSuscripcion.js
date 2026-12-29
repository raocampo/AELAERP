// Fechas civiles de Ecuador continental. No dependen de TZ del servidor.
const OFFSET_EC = 5 * 60 * 60 * 1000;
const DIA = 24 * 60 * 60 * 1000;

function fechaCivilEC(valor) {
  const fecha = new Date(valor);
  if (!Number.isFinite(fecha.getTime())) throw new Error('Fecha inválida');
  return new Date(fecha.getTime() - OFFSET_EC).toISOString().slice(0, 10);
}

function desdeFechaCivil(valor, fin = true) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(valor))) throw new Error('Use una fecha AAAA-MM-DD válida');
  const utc = new Date(`${valor}T00:00:00.000Z`);
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== valor) throw new Error('Fecha inválida');
  return new Date(utc.getTime() + OFFSET_EC + (fin ? DIA - 1 : 0));
}

function fechaSuscripcion(valor, fin = true) {
  if (valor === null || valor === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(valor))) return desdeFechaCivil(valor, fin);
  const fecha = new Date(valor);
  if (!Number.isFinite(fecha.getTime())) throw new Error('Fecha inválida');
  // Compatibilidad con fechas civiles históricas serializadas como medianoche UTC.
  if (fecha.toISOString().endsWith('T00:00:00.000Z')) return desdeFechaCivil(fecha.toISOString().slice(0, 10), fin);
  return fecha;
}

function finDiaEC(valor) { return desdeFechaCivil(fechaCivilEC(valor)); }

function sumarMesesEC(valor, meses) {
  const [y, m, d] = fechaCivilEC(valor).split('-').map(Number);
  const primerDia = new Date(Date.UTC(y, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(primerDia.getUTCFullYear(), primerDia.getUTCMonth() + 1, 0)).getUTCDate();
  const civil = `${primerDia.getUTCFullYear()}-${String(primerDia.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
  return desdeFechaCivil(civil);
}

module.exports = { fechaCivilEC, desdeFechaCivil, fechaSuscripcion, finDiaEC, sumarMesesEC };

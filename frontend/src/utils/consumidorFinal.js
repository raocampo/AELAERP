// Mismo tope que backend/utils/consumidorFinal.js: el servidor es quien valida;
// aquí se avisa antes de cobrar (también sin conexión).
export const LIMITE_CONSUMIDOR_FINAL = 50;

export function errorConsumidorFinal(tipo, identificacion, total) {
  const esFinal = tipo === '07' || String(identificacion || '').trim() === '9999999999999';
  if (!esFinal || Math.round(Number(total) * 100) <= LIMITE_CONSUMIDOR_FINAL * 100) return '';
  return `El total ($${Number(total).toFixed(2)}) supera los $${LIMITE_CONSUMIDOR_FINAL.toFixed(2)} permitidos a consumidor final. Ingrese la cédula o el RUC del cliente.`;
}

// Cédula (05) o RUC (04) según la longitud; '' si no es ninguno de los dos.
export function tipoPorIdentificacion(valor) {
  const id = String(valor || '').trim();
  if (id === '9999999999999') return '';
  if (/^\d{10}$/.test(id)) return '05';
  if (/^\d{13}$/.test(id)) return '04';
  return '';
}

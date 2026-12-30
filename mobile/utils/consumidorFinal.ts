// Mismo tope que el servidor: avisa antes de cobrar.
export const LIMITE_CONSUMIDOR_FINAL = 50;

export function errorConsumidorFinal(tipo: string, identificacion: string, total: number): string {
  const esFinal = tipo === '07' || String(identificacion || '').trim() === '9999999999999';
  if (!esFinal || Math.round(Number(total) * 100) <= LIMITE_CONSUMIDOR_FINAL * 100) return '';
  return `El total ($${Number(total).toFixed(2)}) supera los $${LIMITE_CONSUMIDOR_FINAL.toFixed(2)} permitidos a consumidor final. Ingrese la cédula o el RUC del cliente.`;
}

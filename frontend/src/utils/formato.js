// Redondea a 2 decimales cuando el valor "cuadra" limpio; solo usa hasta 4
// decimales cuando el precio unitario con más precisión realmente los necesita
// (evita mostrar $5.0000 cuando el total exacto es $5.00).
export function fmtLinea(valor) {
  const n  = Number(valor) || 0;
  const r2 = Math.round(n * 100) / 100;
  const r4 = Math.round(n * 10000) / 10000;
  return Math.abs(r4 - r2) < 0.00005 ? r2.toFixed(2) : r4.toFixed(4);
}

// Formato único de montos en toda la app: punto decimal y coma de miles
// ($6,120.50), igual que el RIDE, el ticket térmico y el XML del SRI. Antes
// unas pantallas usaban 'es-EC' ($6.120,50) y otras toFixed ($6120.50).
export const LOCALE_NUMEROS = 'en-US';

export function fmtNumero(valor, decimales = 2) {
  return (Number(valor) || 0).toLocaleString(LOCALE_NUMEROS, { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
}

export function fmtMoneda(valor, decimales = 2) {
  const n = Number(valor) || 0;
  return `${n < 0 ? '-' : ''}$${fmtNumero(Math.abs(n), decimales)}`;
}

// Para campos de monto escritos a mano: acepta coma o punto como decimal
// («20,25» → «20.25»); si hay varios separadores, el último es el decimal
// («1.234,5» → «1234.5»). Descarta cualquier otro carácter.
export function normalizarDecimal(texto) {
  const partes = String(texto ?? '').replace(/,/g, '.').replace(/[^\d.]/g, '').split('.');
  if (partes.length === 1) return partes[0];
  const decimal = partes.pop();
  return `${partes.join('')}.${decimal}`;
}

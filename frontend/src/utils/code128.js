// Código de barras Code 128 (juego B) en SVG, sin dependencias — para las
// etiquetas adhesivas de los equipos (código interno SS-… o la serie), que
// luego se leen con el lector de código de barras o la cámara.
// Anchos de barra/espacio de cada símbolo (ISO/IEC 15417, tabla 1).
export const PATRONES_CODE128 = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

// Valores del juego B (ASCII 32–126) con el dígito de control.
export function valoresCode128(texto) {
  const s = String(texto ?? '');
  if (!s) throw new Error('Texto vacío');
  const valores = [START_B];
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) throw new Error(`Carácter no válido para el código de barras: "${ch}"`);
    valores.push(c - 32);
  }
  const suma = valores.reduce((acc, v, i) => acc + v * (i === 0 ? 1 : i), 0);
  valores.push(suma % 103, STOP);
  return valores;
}

// SVG del código (alto en unidades del viewBox; se escala con CSS).
export function svgCode128(texto, { alto = 40, margen = 10 } = {}) {
  const valores = valoresCode128(texto);
  const anchos = valores.flatMap((v) => PATRONES_CODE128[v].split('').map(Number));
  const total = anchos.reduce((a, b) => a + b, 0) + margen * 2;
  let x = margen;
  const barras = [];
  anchos.forEach((w, i) => {
    if (i % 2 === 0) barras.push(`<rect x="${x}" y="0" width="${w}" height="${alto}"/>`);
    x += w;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${alto}" preserveAspectRatio="none" shape-rendering="crispEdges">${barras.join('')}</svg>`;
}

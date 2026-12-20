// Patrón de desbloqueo dibujado (2026-12-20). Puntos de una cuadrícula 3×3
// numerados como el teclado del celular:
//   1 2 3
//   4 5 6
//   7 8 9
// Se guarda como texto en la clave cifrada de la orden: "PATRON:1-5-9-6".
// Una clave escrita a mano (PIN, contraseña) se guarda tal cual.
const PREFIJO = 'PATRON:';

export function textoDesdePatron(puntos = []) {
  return puntos.length ? `${PREFIJO}${puntos.join('-')}` : '';
}

// Devuelve los puntos si el texto es un patrón válido; si no, null.
export function patronDesdeTexto(texto) {
  const s = String(texto || '').trim();
  if (!s.toUpperCase().startsWith(PREFIJO)) return null;
  const puntos = s.slice(PREFIJO.length).split('-').map((x) => Number(x.trim()));
  if (!puntos.length || puntos.some((n) => !Number.isInteger(n) || n < 1 || n > 9)) return null;
  if (new Set(puntos).size !== puntos.length) return null;
  return puntos;
}

const fila = (n) => Math.floor((n - 1) / 3);
const col = (n) => (n - 1) % 3;

// Agrega `siguiente` al patrón. Como en Android: al pasar por encima de un
// punto intermedio todavía libre (p. ej. de 1 a 3 pasa por 2), se incluye.
export function agregarPunto(puntos, siguiente) {
  if (!Number.isInteger(siguiente) || siguiente < 1 || siguiente > 9 || puntos.includes(siguiente)) return puntos;
  const ultimo = puntos[puntos.length - 1];
  const nuevos = [...puntos];
  if (ultimo) {
    const df = fila(siguiente) - fila(ultimo);
    const dc = col(siguiente) - col(ultimo);
    if (Math.abs(df) !== 1 && Math.abs(dc) !== 1 && (df % 2 === 0) && (dc % 2 === 0)) {
      const medio = (fila(ultimo) + df / 2) * 3 + (col(ultimo) + dc / 2) + 1;
      if (!nuevos.includes(medio)) nuevos.push(medio);
    }
  }
  nuevos.push(siguiente);
  return nuevos;
}

// Texto para mostrar: "Patrón 1-5-9-6" o la clave tal cual.
export function claveLegible(texto) {
  const p = patronDesdeTexto(texto);
  return p ? `Patrón ${p.join('-')}` : String(texto || '');
}

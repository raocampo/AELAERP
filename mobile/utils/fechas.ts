/**
 * Fechas en la app (2026-12-22).
 *
 * • hoyLocal(): fecha de hoy del celular (AAAA-MM-DD). toISOString() da la
 *   fecha en UTC: desde las 19:00 de Ecuador ya es «mañana» y la factura
 *   salía con la fecha del día siguiente.
 * • fechaCorta(): la fecha de emisión llega como día a medianoche UTC
 *   (2026-12-22T00:00:00Z). Pasada a la hora de Ecuador quedaba en el día
 *   anterior (21/12): se usan las partes UTC.
 */
const dos = (n: number) => String(n).padStart(2, '0');

export function hoyLocal(fecha: Date = new Date()): string {
  return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`;
}

export function fechaCorta(valor: string | Date | null | undefined): string {
  if (!valor) return '';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return String(valor);
  return `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

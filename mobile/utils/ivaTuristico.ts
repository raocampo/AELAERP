import type { ItemCarrito, Sistema } from '../types';

export function actividadTuristica(item: ItemCarrito, sistema: Sistema | null) {
  return sistema?.productosTuristicos?.find((p) => p.codigoPrincipal === item.codigoPrincipal)?.actividadTuristica;
}
export function puedeUsarIvaTuristico(item: ItemCarrito, sistema: Sistema | null, fecha: string, establecimiento?: string) {
  const actividad = actividadTuristica(item, sistema);
  const dia = actividad === 'transporte_aereo' ? item.fechaServicioTuristico : fecha;
  if (!actividad || !dia || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || !sistema?.periodosIvaTuristico?.some((p) => dia >= p.desde && dia <= p.hasta)) return false;
  return Boolean(sistema.ivaTuristicoOpciones?.establecimientos?.some((e) => e.establecimiento === (establecimiento || sistema.establecimientoSri) && dia >= e.desde && dia <= e.hasta && e.actividades.includes(actividad)));
}

export function actividadTuristica(detalle, sistema) {
  return detalle?.actividadTuristica || sistema?.productosTuristicos?.find((p) => p.codigoPrincipal === detalle?.codigoPrincipal)?.actividadTuristica;
}

export function puedeUsarIvaTuristico(fechaEmision, { sistema, establecimiento, detalle } = {}) {
  const actividad = actividadTuristica(detalle, sistema);
  const fecha = actividad === 'transporte_aereo' ? detalle?.fechaServicioTuristico : String(fechaEmision || '').slice(0, 10);
  if (!actividad || !/^\d{4}-\d{2}-\d{2}$/.test(fecha || '') || !sistema?.periodosIvaTuristico?.some((p) => fecha >= p.desde && fecha <= p.hasta)) return false;
  const estab = establecimiento || sistema?.establecimientoSri;
  return Boolean(sistema?.ivaTuristicoOpciones?.establecimientos?.some((e) => e.establecimiento === estab && fecha >= e.desde && fecha <= e.hasta && e.actividades.includes(actividad)));
}

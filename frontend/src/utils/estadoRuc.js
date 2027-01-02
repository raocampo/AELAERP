
/** Texto del aviso, o null si la empresa no tiene RUC configurado. */
export function describirRuc(sistema) {
  if (!sistema?.rucEmisor) return null;
  const estado = sistema.estadoRuc;
  if (estado === 'SUSPENDIDO') {
    return { nivel: 'error', titulo: 'Su RUC está SUSPENDIDO en el SRI.', indicacion: 'No puede emitir comprobantes. Puede consultar y descargar.' };
  }
  const regimen = !sistema.contribuyenteRimpe ? 'Régimen General'
    : sistema.negocioPopular ? 'RIMPE Negocio Popular' : 'RIMPE Emprendedor';
  const indicacion = sistema.negocioPopular ? 'Emita notas de venta; no facturas.' : 'Emita facturas electrónicas.';
  if (estado === 'ACTIVO') return { nivel: 'ok', titulo: `RUC activo · ${regimen}.`, indicacion };
  const titulo = estado === 'PASIVO'
    ? `Su RUC figura como pasivo en el SRI · ${regimen}.`
    : `Estado del RUC no verificado · ${regimen}.`;
  return { nivel: 'aviso', titulo, indicacion };
}

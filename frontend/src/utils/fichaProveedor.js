// Lo que la ficha del proveedor puede proponer en una compra. Son sugerencias:
// nada se aplica sin que el usuario lo pida.
export function vencimientoSugerido(fechaEmision, dias) {
  const n = Number(dias);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaEmision || '') || dias === '' || dias == null || !Number.isInteger(n) || n < 1) return null;
  const [a, m, d] = fechaEmision.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}

export function datosDeFicha(perfil) {
  if (!perfil) return [];
  return [
    perfil.regimen && `Régimen: ${perfil.regimen}`,
    perfil.agenteRetencion === 'SI' && 'Es agente de retención',
    perfil.agenteRetencion === 'NO' && 'No es agente de retención',
    perfil.conceptoHabitual && `Concepto habitual: ${perfil.conceptoHabitual}`,
    Number(perfil.creditoDias) > 0 && `Crédito: ${perfil.creditoDias} días`,
  ].filter(Boolean);
}

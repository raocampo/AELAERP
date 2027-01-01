import denominaciones from '../../../../shared/denominacionesCaja.json';
export default function ArqueoDenominaciones({ detalle = {}, esperado = 0, onChange, disabled = false }) {
  const centavos = denominaciones.reduce((s, d) => s + (Number.isSafeInteger(detalle[d.clave]) && detalle[d.clave] >= 0 ? detalle[d.clave] * d.centavos : 0), 0);
  const dinero = n => (Number(n) / 100).toFixed(2);
  return <fieldset disabled={disabled} style={{ minWidth: 0, border: '1px solid #dce4ee', borderRadius: 8, padding: 12 }}><legend>Conteo de efectivo</legend>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 16 }}>{['Billetes', 'Monedas'].map(grupo => <div key={grupo}><h3>{grupo}</h3>{denominaciones.filter(d => d.grupo === grupo).map(d => <label key={d.clave} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0', flexWrap: 'wrap' }}><span>${dinero(d.centavos)}</span><input type="number" inputMode="numeric" min="0" step="1" max="1000000" aria-label={`${grupo} de ${dinero(d.centavos)}`} value={detalle[d.clave] ?? 0} style={{ width: 76, maxWidth: '100%' }} onChange={e => onChange({ ...detalle, [d.clave]: e.target.value === '' ? 0 : Number(e.target.value) })} /><span>${dinero((detalle[d.clave] || 0) * d.centavos)}</span></label>)}</div>)}</div>
    <p>Esperado: ${Number(esperado).toFixed(2)} · Contado: ${dinero(centavos)} · Diferencia: ${dinero(centavos - Math.round(Number(esperado) * 100))}</p>
    <p>El servidor debe validar el conteo y cualquier diferencia al confirmar el cierre.</p>
  </fieldset>;
}

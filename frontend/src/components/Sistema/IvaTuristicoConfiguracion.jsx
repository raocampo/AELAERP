export default function IvaTuristicoConfiguracion({ value, actividades = {}, periodos = [], onChange }) {
  const filas = value?.establecimientos || [];
  const actualizar = (i, cambio) => onChange({ establecimientos: filas.map((e, n) => n === i ? { ...e, ...cambio } : e) });
  return <section className="syscfg-card">
    <h2>IVA turístico del 8%</h2>
    <p>Registre únicamente establecimientos que consten en el catastro turístico y tengan Registro de Turismo y Licencia Única Anual de Funcionamiento (LUAF) vigentes para las actividades seleccionadas. Después, identifique sus servicios turísticos en Productos.</p>
    <p>La reducción se ofrece solo en las fechas de los decretos verificados. La tarifa habitual de los productos se mantiene en 15%. Guarde los cambios con el botón de esta pantalla.</p>
    {filas.map((e, i) => <fieldset key={i} style={{ marginBottom: 16, padding: 12 }}>
      <legend>Habilitación turística {i + 1}</legend>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 12 }}>
        <label>Establecimiento (ej. 001)<input value={e.establecimiento} maxLength={3} onChange={(ev) => actualizar(i, { establecimiento: ev.target.value })} /></label>
        <label>Registro de Turismo<input value={e.registroTurismo} maxLength={100} onChange={(ev) => actualizar(i, { registroTurismo: ev.target.value })} /></label>
        <label>LUAF<input value={e.luaf} maxLength={100} onChange={(ev) => actualizar(i, { luaf: ev.target.value })} /></label>
        <label>Habilitación vigente desde<input type="date" value={e.desde} onChange={(ev) => actualizar(i, { desde: ev.target.value })} /></label>
        <label>Habilitación vigente hasta<input type="date" value={e.hasta} onChange={(ev) => actualizar(i, { hasta: ev.target.value })} /></label>
      </div>
      <p>Actividades cubiertas por el Registro y la LUAF:</p>
      {Object.entries(actividades).map(([clave, nombre]) => <label key={clave} style={{ display: 'block', margin: '6px 0' }}>
        <input type="checkbox" checked={e.actividades.includes(clave)} onChange={(ev) => actualizar(i, { actividades: ev.target.checked ? [...e.actividades, clave] : e.actividades.filter((a) => a !== clave) })} /> {nombre}
      </label>)}
      <button type="button" onClick={() => onChange({ establecimientos: filas.filter((_, n) => n !== i) })}>Quitar habilitación</button>
    </fieldset>)}
    <button type="button" onClick={() => onChange({ establecimientos: [...filas, { establecimiento: '', registroTurismo: '', luaf: '', desde: '', hasta: '', actividades: [] }] })}>Agregar habilitación por establecimiento</button>
    <details style={{ marginTop: 16 }}><summary>Períodos respaldados por documentos oficiales</summary>
      <ul>{periodos.map((p) => <li key={p.decreto}><a href={p.fuente} target="_blank" rel="noreferrer">Decreto {p.decreto} — {p.nombre}</a>: {p.desde} a {p.hasta}</li>)}</ul>
      <p>Un feriado laboral no habilita por sí mismo el 8%. Los nuevos decretos se incorporan después de verificar su fuente y alcance.</p>
    </details>
  </section>;
}

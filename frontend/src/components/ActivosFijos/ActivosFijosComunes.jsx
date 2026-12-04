// Componentes compartidos del módulo de Activos Fijos.

export function SelectCuenta({ label, value, onChange, cuentas, requerido = false, ayuda }) {
  return (
    <label className="af-field">
      <span>{label}{requerido ? ' *' : ''}</span>
      <select value={value || ''} onChange={(e) => onChange(e.target.value)} required={requerido}>
        <option value="">— Seleccione —</option>
        {cuentas.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
      </select>
      {ayuda && <small className="af-ayuda">{ayuda}</small>}
    </label>
  );
}

export function Modal({ titulo, onClose, children, ancho = 'md' }) {
  return (
    <div className="af-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`af-modal af-modal-${ancho}`} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="af-modal-header">
          <h2>{titulo}</h2>
          <button type="button" className="af-modal-close" onClick={onClose} aria-label="Cerrar">×</button>
        </div>
        <div className="af-modal-body">{children}</div>
      </div>
    </div>
  );
}

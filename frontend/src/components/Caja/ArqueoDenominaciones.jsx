import denominaciones from '../../../../shared/denominacionesCaja.json';
import './Arqueo.css';

const dinero = (centavos) => `$${(centavos / 100).toFixed(2)}`;

// Enter pasa a la siguiente denominación; no envía el cierre a medio contar.
function avanzar(e) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const campos = [...e.target.closest('fieldset').querySelectorAll('input')];
  const siguiente = campos[campos.indexOf(e.target) + 1];
  if (siguiente) siguiente.focus();
  else e.target.blur();
}

// Conteo a ciegas: aquí no se muestra cuánto debería haber.
export default function ArqueoDenominaciones({ detalle = {}, onChange, disabled = false }) {
  return (
    <fieldset disabled={disabled} className="arqueo-conteo">
      <legend>Conteo de efectivo</legend>
      <div className="arqueo-columnas">
        {['Billetes', 'Monedas'].map((grupo) => (
          <div key={grupo}>
            <h3>{grupo}</h3>
            <div className="arqueo-encabezado" aria-hidden="true"><span>Valor</span><span>Cantidad</span><span>Subtotal</span></div>
            {denominaciones.filter((d) => d.grupo === grupo).map((d) => (
              <label key={d.clave} className="arqueo-linea">
                <span>{dinero(d.centavos)}</span>
                <input type="number" inputMode="numeric" min="0" step="1" max="1000000" placeholder="0"
                  aria-label={`${grupo} de ${dinero(d.centavos)}`} value={detalle[d.clave] || ''}
                  enterKeyHint="next" onKeyDown={avanzar} onFocus={(e) => e.target.select()} onWheel={(e) => e.target.blur()}
                  onChange={(e) => onChange({ ...detalle, [d.clave]: e.target.value === '' ? 0 : Number(e.target.value) })} />
                <output>{dinero((detalle[d.clave] || 0) * d.centavos)}</output>
              </label>
            ))}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

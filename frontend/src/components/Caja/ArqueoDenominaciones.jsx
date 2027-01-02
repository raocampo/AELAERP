import denominaciones from '../../../../shared/denominacionesCaja.json';
import './Arqueo.css';

const dinero = (centavos) => `$${(centavos / 100).toFixed(2)}`;

// Conteo a ciegas: aquí no se muestra cuánto debería haber.
export default function ArqueoDenominaciones({ detalle = {}, onChange, disabled = false }) {
  const centavos = denominaciones.reduce((s, d) => s + (Number.isSafeInteger(detalle[d.clave]) && detalle[d.clave] >= 0 ? detalle[d.clave] * d.centavos : 0), 0);
  return (
    <fieldset disabled={disabled} className="arqueo-conteo">
      <legend>Conteo de efectivo</legend>
      <div className="arqueo-columnas">
        {['Billetes', 'Monedas'].map((grupo) => (
          <div key={grupo}>
            <h3>{grupo}</h3>
            {denominaciones.filter((d) => d.grupo === grupo).map((d) => (
              <label key={d.clave} className="arqueo-linea">
                <span>{dinero(d.centavos)}</span>
                <input type="number" inputMode="numeric" min="0" step="1" max="1000000" placeholder="0"
                  aria-label={`${grupo} de ${dinero(d.centavos)}`} value={detalle[d.clave] || ''}
                  onChange={(e) => onChange({ ...detalle, [d.clave]: e.target.value === '' ? 0 : Number(e.target.value) })} />
                <output>{dinero((detalle[d.clave] || 0) * d.centavos)}</output>
              </label>
            ))}
          </div>
        ))}
      </div>
      <p className="arqueo-totales"><span>Contado: <strong>{dinero(centavos)}</strong></span></p>
    </fieldset>
  );
}

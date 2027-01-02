import denominaciones from '../../../../shared/denominacionesCaja.json';
import './Arqueo.css';

const dinero = (centavos) => `$${(centavos / 100).toFixed(2)}`;

export default function ArqueoDenominaciones({ detalle = {}, esperado = 0, onChange, disabled = false }) {
  const centavos = denominaciones.reduce((s, d) => s + (Number.isSafeInteger(detalle[d.clave]) && detalle[d.clave] >= 0 ? detalle[d.clave] * d.centavos : 0), 0);
  const diferencia = centavos - Math.round(Number(esperado) * 100);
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
      <p className="arqueo-totales">
        <span>Esperado: <strong>{dinero(Math.round(Number(esperado) * 100))}</strong></span>
        <span>Contado: <strong>{dinero(centavos)}</strong></span>
        <span style={{ color: diferencia ? '#b91c1c' : '#15803d' }}>
          {diferencia > 0 ? 'Sobrante' : diferencia < 0 ? 'Faltante' : 'Cuadrado'}: <strong>{dinero(Math.abs(diferencia))}</strong>
        </span>
      </p>
    </fieldset>
  );
}

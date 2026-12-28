import { opcionesIvaFactura } from '../../utils/ivaFactura';
import './SelectorIvaFactura.css';
import { actividadTuristica } from '../../utils/ivaTuristico';

export default function SelectorIvaFactura({ value, fechaEmision, onChange, style, sistema, establecimiento, detalle, onFechaServicio }) {
  const opciones = opcionesIvaFactura(fechaEmision, { sistema, establecimiento, detalle });
  const disponible = opciones.some((opcion) => opcion.valor === Number(value));
  return (
    <><select className="iva-factura-selector" value={value} onChange={onChange} style={style}
      aria-label="IVA del ítem" aria-invalid={!disponible}
      title={disponible ? 'Tarifa de IVA' : 'Seleccione una tarifa vigente para esta factura'}>
      {!disponible && <option value={value} disabled>{value}% (no disponible)</option>}
      {opciones.map((opcion) => <option key={opcion.valor} value={opcion.valor}>{opcion.label}</option>)}
    </select>
    {actividadTuristica(detalle, sistema) === 'transporte_aereo' && onFechaServicio && <label>Fecha del vuelo<input type="date" value={detalle?.fechaServicioTuristico || ''} onChange={(e) => onFechaServicio(e.target.value)} /></label>}
    </>
  );
}

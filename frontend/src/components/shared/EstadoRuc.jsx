import { useAuth } from '../../context/useAuth';
import { describirRuc } from '../../utils/estadoRuc';
import './EstadoRuc.css';

/** Estado del RUC, régimen y qué comprobante corresponde emitir. */
export default function EstadoRuc() {
  const { sistema } = useAuth();
  const ruc = describirRuc(sistema);
  if (!ruc) return null;
  return (
    <p className={`estado-ruc estado-ruc--${ruc.nivel}`} role={ruc.nivel === 'ok' ? 'status' : 'alert'}>
      <strong>{ruc.titulo}</strong> {ruc.indicacion}
    </p>
  );
}

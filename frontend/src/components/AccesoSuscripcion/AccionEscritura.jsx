import { useAccesoSuscripcion } from '../../utils/accesoSuscripcion';

// Marca explícita en los controles que modifican datos. Las consultas y descargas
// conservan sus controles normales; el servidor valida todas las operaciones.
export default function AccionEscritura({ as: Elemento = 'button', escritura = true, children, ...props }) {
  const { modo } = useAccesoSuscripcion();
  if (modo !== 'lectura' || !escritura) return <Elemento {...props}>{children}</Elemento>;
  const title = 'Renueve su suscripción para crear o modificar datos.';
  if (Elemento === 'button') return <button {...props} disabled aria-disabled="true" title={title}>{children}</button>;
  const className = typeof props.className === 'function' ? props.className({ isActive: false, isPending: false }) : props.className;
  return <span className={className} aria-disabled="true" title={title}>{children}</span>;
}

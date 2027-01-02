import { useEffect, useState } from 'react';
import api from '../../services/api';
import { datosDeFicha, vencimientoSugerido } from '../../utils/fichaProveedor';

// Muestra en la compra lo confirmado en la ficha del proveedor. No cambia nada
// por sí sola: el plazo de crédito se usa solo si el usuario lo pide.
export default function SugerenciaProveedor({ proveedorId, fechaEmision, onUsarCredito }) {
  const [ficha, setFicha] = useState(null);

  useEffect(() => {
    if (!proveedorId) return undefined;
    let vigente = true;
    api.get(`/perfil-proveedor/${proveedorId}`)
      .then(({ data }) => { if (vigente) setFicha({ proveedorId, perfil: data.data?.perfilTributario }); })
      .catch(() => {});
    return () => { vigente = false; };
  }, [proveedorId]);

  const perfil = ficha && ficha.proveedorId === proveedorId ? ficha.perfil : null;
  const datos = datosDeFicha(perfil);
  if (!proveedorId || datos.length === 0) return null;
  const vence = vencimientoSugerido(fechaEmision, perfil.creditoDias);

  return (
    <div className="compra-sugerencia-proveedor" role="status">
      <strong>Según la ficha del proveedor</strong>
      <span>{datos.join(' · ')}</span>
      {vence && <button type="button" className="btn-secondary" onClick={() => onUsarCredito(vence)}>Usar crédito, vence {vence.split('-').reverse().join('/')}</button>}
    </div>
  );
}

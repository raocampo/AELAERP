import { useEffect, useState } from 'react';
import api from '../../services/api';

// Aviso informativo según el umbral que configuró la empresa. Lo calcula el
// servidor; nunca bloquea el guardado.
export default function AvisoBancarizacion({ monto }) {
  const [aviso, setAviso] = useState(null);
  const total = Number(monto) > 0 ? Number(monto).toFixed(2) : null;

  useEffect(() => {
    if (!total) return undefined;
    let vigente = true;
    const espera = setTimeout(() => {
      api.post('/bancarizacion/consulta', { monto: total })
        .then(({ data }) => { if (vigente) setAviso({ total, texto: data.data?.advertencia || null }); })
        .catch(() => {});
    }, 500);
    return () => { vigente = false; clearTimeout(espera); };
  }, [total]);

  // Un aviso de un total anterior no se muestra.
  if (!aviso?.texto || aviso.total !== total) return null;
  return <p className="compra-aviso-bancarizacion" role="status">{aviso.texto}</p>;
}

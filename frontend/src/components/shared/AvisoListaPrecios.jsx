import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import './AvisoListaPrecios.css';

// En la venta: informa la lista de precios del cliente elegido. Los productos
// que se agreguen después salen con ese precio (onLista); los ya agregados solo
// cambian si el usuario lo pide.
export default function AvisoListaPrecios({ identificacion, lineas, onLista, onPrecios }) {
  const { sistema } = useAuth();
  const [lista, setLista] = useState(null);
  const avisar = useRef(onLista);
  useEffect(() => { avisar.current = onLista; });
  const consultable = sistema?.planBasico === false && String(identificacion || '').length >= 5 && identificacion !== '9999999999999';

  useEffect(() => {
    avisar.current(null);
    if (!consultable) return undefined;
    let vigente = true;
    const espera = setTimeout(() => {
      api.post('/listas-precios/resolver', { identificacion })
        .then(({ data }) => {
          if (!vigente) return;
          setLista(data.data ? { ...data.data, de: identificacion } : null);
          avisar.current(data.data);
        })
        .catch(() => {});
    }, 300);
    return () => { vigente = false; clearTimeout(espera); };
  }, [identificacion, consultable]);

  if (!consultable || lista?.de !== identificacion) return null;
  const codigos = lineas.filter((l) => l.codigoPrincipal && !l.esPaquete).map((l) => l.codigoPrincipal);
  const aplicar = async () => {
    try {
      const { data } = await api.post('/listas-precios/resolver', { identificacion, codigos });
      if (data.data) onPrecios(data.data.precios);
    } catch { toast.error('No se pudieron aplicar los precios de la lista.'); }
  };

  return (
    <div className="aviso-lista-precios" role="status">
      <span>Cliente con lista de precios <strong>{lista.nombre}</strong></span>
      {codigos.length > 0 && <button type="button" className="btn-secondary" onClick={aplicar}>Aplicar a lo ya agregado</button>}
    </div>
  );
}

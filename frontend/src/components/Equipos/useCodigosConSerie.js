// Códigos de producto que se venden con IMEI/serie (módulo Equipos). Se
// cargan una vez por pantalla; con el módulo apagado no se consulta nada.
import { useEffect, useState } from 'react';
import api from '../../services/api';

export function useCodigosConSerie(moduloActivo) {
  const [codigos, setCodigos] = useState(() => new Set());
  useEffect(() => {
    if (!moduloActivo) return undefined;
    let vivo = true;
    api.get('/equipos/productos-serie')
      .then((r) => {
        if (!vivo) return;
        setCodigos(new Set((r.data?.data || []).map((p) => String(p.codigoPrincipal || '').trim().toUpperCase())));
      })
      .catch(() => {}); // sin conexión: queda el marcado al agregar el producto
    return () => { vivo = false; };
  }, [moduloActivo]);
  return codigos;
}

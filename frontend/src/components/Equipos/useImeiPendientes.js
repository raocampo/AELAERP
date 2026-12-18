// Cuántas unidades de equipos de compras faltan por registrar su IMEI / serie
// (para los avisos de Equipos y del buzón).
import { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';

export function useImeiPendientesCompras(activo = true) {
  const [resumen, setResumen] = useState(null);
  const recargar = useCallback(() => {
    if (!activo) return;
    api.get('/equipos/compras-pendientes')
      .then((r) => setResumen(r.data?.data || null))
      .catch(() => setResumen(null));
  }, [activo]);
  useEffect(() => {
    if (!activo) return undefined;
    let vivo = true;
    api.get('/equipos/compras-pendientes')
      .then((r) => { if (vivo) setResumen(r.data?.data || null); })
      .catch(() => { if (vivo) setResumen(null); });
    return () => { vivo = false; };
  }, [activo]);
  return [resumen, recargar];
}

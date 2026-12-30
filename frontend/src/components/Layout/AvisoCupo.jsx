// Aviso para el plan Lite: cuántos comprobantes y productos le quedan.
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import api from '../../services/api';

const texto = (dato, nombre) => (dato.restantes === 0
  ? `Ya usó los ${dato.limite} ${nombre}`
  : `Le quedan ${dato.restantes} de ${dato.limite} ${nombre}`);

export default function AvisoCupo() {
  const { pathname } = useLocation();
  const [uso, setUso] = useState(null);

  // Se vuelve a consultar al cambiar de pantalla, p. ej. después de emitir.
  useEffect(() => {
    let vigente = true;
    api.get('/empresas/uso-plan')
      .then((r) => { if (vigente) setUso(r.data.data); })
      .catch(() => {});
    return () => { vigente = false; };
  }, [pathname]);

  if (!uso?.comprobantes) return null;
  const { comprobantes, productos } = uso;
  // Aviso destacado cuando queda el 20 % o menos.
  const poco = [comprobantes, productos].some((d) => d.restantes <= d.limite * 0.2);
  return (
    <div role="status" className="aviso-cupo" style={{
      marginBottom: 12, padding: '8px 14px', borderRadius: 8, fontSize: 14,
      background: poco ? '#fef3c7' : '#ecfeff', color: poco ? '#92400e' : '#155e75',
    }}>
      <strong>Plan Lite:</strong> {texto(comprobantes, 'comprobantes este año (facturas y notas de venta)')}
      {' · '}{texto(productos, 'productos en el inventario')}
    </div>
  );
}

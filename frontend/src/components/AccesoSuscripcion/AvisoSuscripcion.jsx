import { Link } from 'react-router-dom';
import { useEffect } from 'react';
import api from '../../services/api';
import { useAccesoSuscripcion, fechaVencimientoEC } from '../../utils/accesoSuscripcion';

export default function AvisoSuscripcion() {
  const acceso = useAccesoSuscripcion();
  useEffect(() => {
    if (acceso.modo !== 'lectura') return;
    const refrescar = () => { if (navigator.onLine) api.get('/auth/perfil').catch(() => {}); };
    const timer = setInterval(refrescar, 30000);
    window.addEventListener('focus', refrescar);
    window.addEventListener('online', refrescar);
    return () => { clearInterval(timer); window.removeEventListener('focus', refrescar); window.removeEventListener('online', refrescar); };
  }, [acceso.modo]);
  if (acceso.modo !== 'lectura') return null;
  return <aside role="status" className="aviso-solo-lectura" style={{ position: 'sticky', top: 0, zIndex: 50, background: '#fff3cd', color: '#503d00', padding: '12px 16px', border: '1px solid #e2c35f', marginBottom: 12 }}>
    <strong>Cuenta vencida: solo lectura.</strong> Venció el {fechaVencimientoEC(acceso.fechaVencimiento)}.
    {' '}Puede consultar y descargar sus documentos. <Link to="/suscripcion">Renovar suscripción</Link>
  </aside>;
}

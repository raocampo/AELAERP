import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
export default function AccesoSinCorreo() {
  const [pendientes, setPendientes] = useState(null);
  const navigate = useNavigate();
  useEffect(() => {
    let vigente = true;
    api.get('/facturas/sin-correo', { params: { limit: 1 } }).then(({ data }) => { if (vigente) setPendientes(data.pendientes); }).catch(() => {});
    return () => { vigente = false; };
  }, []);
  return <button className="btn-secondary" onClick={() => navigate('/facturas/sin-correo')}>Sin correo{pendientes !== null ? ` (${pendientes})` : ''}</button>;
}

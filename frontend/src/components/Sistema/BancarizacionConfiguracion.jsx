import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useAuth } from '../../context/useAuth';
import './ConfiguracionOperativa.css';
export default function BancarizacionConfiguracion() {
  const { empresa } = useAuth();
  const [umbral, setUmbral] = useState(''), [ocupado, setOcupado] = useState(false), [cargando, setCargando] = useState(true);
  useEffect(() => { let vigente = true; setUmbral(''); setCargando(true); api.get('/bancarizacion').then(({ data }) => { if (vigente) { setUmbral(data.data.umbral ?? ''); setCargando(false); } }).catch(() => toast.error('No se pudo consultar la bancarización.')); return () => { vigente = false; }; }, [empresa?.id]);
  const guardar = async () => {
    setOcupado(true);
    try { await api.put('/bancarizacion', { umbral: umbral === '' ? null : Number(umbral) }); toast.success(umbral === '' ? 'Bancarización sin umbral configurado.' : 'Umbral de la empresa guardado.'); }
    catch (error) { toast.error(error.response?.data?.mensaje || 'No se pudo guardar el umbral.'); }
    finally { setOcupado(false); }
  };
  return <section className="config-operativa" style={{ background: 'white', border: '1px solid #dce4ee', padding: 16, borderRadius: 8, marginBottom: 16 }}><h2>Bancarización</h2><p>El contador define el umbral de esta empresa. Vacío significa sin configurar; el sistema no supone un valor ni determina por sí solo la deducibilidad.</p><label>Umbral confirmado (USD) <input type="number" min="0.01" step="0.01" value={umbral} onChange={e => setUmbral(e.target.value)} placeholder="Sin configurar" disabled={ocupado || cargando} /></label> <AccionEscritura type="button" className="btn-secondary" disabled={ocupado || cargando} onClick={guardar}>Guardar umbral</AccionEscritura></section>;
}

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useAuth } from '../../context/useAuth';
import '../Sistema/ConfiguracionOperativa.css';
const vacio = { regimen: '', agenteRetencion: 'POR_CONFIRMAR', conceptoHabitual: '', creditoDias: '' };
export default function PerfilTributarioProveedor({ proveedorId }) {
  const { empresa } = useAuth();
  const [perfil, setPerfil] = useState(vacio), [ocupado, setOcupado] = useState(false), [cargando, setCargando] = useState(true);
  useEffect(() => {
    if (!proveedorId) return;
    setPerfil(vacio); setCargando(true);
    let vigente = true;
    api.get(`/perfil-proveedor/${proveedorId}`).then(({ data }) => { if (vigente) { setPerfil({ ...vacio, ...data.data.perfilTributario }); setCargando(false); } }).catch(() => toast.error('No se pudo consultar la ficha tributaria.'));
    return () => { vigente = false; };
  }, [proveedorId, empresa?.id]);
  if (!proveedorId) return <p>Después de guardar el proveedor puede completar su ficha tributaria.</p>;
  const cambiar = e => setPerfil(p => ({ ...p, [e.target.name]: e.target.value }));
  const guardar = async () => {
    setOcupado(true);
    try { await api.put(`/perfil-proveedor/${proveedorId}`, { ...perfil, creditoDias: perfil.creditoDias === '' || perfil.creditoDias == null ? null : Number(perfil.creditoDias) }); toast.success('Ficha tributaria guardada; sus datos solo se usarán como sugerencias.'); }
    catch (error) { toast.error(error.response?.data?.mensaje || 'No se pudo guardar la ficha.'); }
    finally { setOcupado(false); }
  };
  return <fieldset className="config-operativa" disabled={ocupado || cargando} style={{ minWidth: 0, border: '1px solid #dce4ee', borderRadius: 8, padding: 12 }}><legend>Ficha tributaria y crédito</legend>
    <p>Datos confirmados por su contador. No se aplica ninguna retención de forma automática.</p>
    <label>Régimen confirmado <input name="regimen" maxLength={100} value={perfil.regimen || ''} onChange={cambiar} placeholder="Sin confirmar" /></label>
    <label>Agente de retención <select name="agenteRetencion" value={perfil.agenteRetencion} onChange={cambiar}><option value="POR_CONFIRMAR">Por confirmar</option><option value="SI">Sí</option><option value="NO">No</option></select></label>
    <label>Concepto habitual confirmado <input name="conceptoHabitual" maxLength={300} value={perfil.conceptoHabitual || ''} onChange={cambiar} /></label>
    <label>Días de crédito <input name="creditoDias" type="number" min="0" max="3650" step="1" value={perfil.creditoDias ?? ''} onChange={cambiar} /></label>
    <AccionEscritura type="button" className="btn-secondary" disabled={ocupado || cargando} onClick={guardar}>Guardar ficha tributaria</AccionEscritura>
  </fieldset>;
}

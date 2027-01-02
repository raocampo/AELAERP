import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import { formatFechaCorta } from '../../utils/fecha';
import './FacturasSinCorreo.css';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
const GRUPOS = { ERROR: 'Falló el envío', SIN_DESTINATARIO: 'Sin destinatario', SIN_REGISTRO: 'Sin registro de envío' };
export default function FacturasSinCorreo() {
  const { usuario, sistema } = useAuth();
  const habilitado = sistema?.planBasico === false;
  const navigate = useNavigate();
  const [consulta, setConsulta] = useState({ desde: '', hasta: '', grupo: '', page: 1 });
  const [resultado, setResultado] = useState({ data: [], total: 0, limit: 25 });
  const [elegidos, setElegidos] = useState({});
  const [correos, setCorreos] = useState({});
  const [estados, setEstados] = useState({});
  const [ocupado, setOcupado] = useState(false);
  const puedeEnviar = tienePermiso(usuario?.rol, 'facturacion.emitir', usuario?.permisosExtra);
  const cargar = useCallback(async () => {
    if (!habilitado) return;
    try {
      const { data } = await api.get('/facturas/sin-correo', { params: consulta });
      setResultado(data); setElegidos({});
      setCorreos(Object.fromEntries(data.data.map(f => [f.id, f.correoDestinatario || f.emailComprador || ''])));
    } catch (error) { toast.error(error.response?.data?.mensaje || 'No se pudo cargar la lista.'); }
  }, [consulta, habilitado]);
  useEffect(() => { cargar(); }, [cargar]);
  const ids = Object.keys(elegidos).filter(id => elegidos[id]);
  const reenviar = async () => {
    if (!ids.length || ids.length > 20 || ocupado || !puedeEnviar) return;
    if (ids.some(id => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(correos[id]).trim()))) return toast.error('Revise los correos de las filas seleccionadas.');
    if (!window.confirm(`Se reenviarán ${ids.length} facturas a estos destinatarios:\n${ids.map(id => correos[id]).join('\n')}\n¿Confirma el envío?`)) return;
    setOcupado(true);
    try {
      for (const id of ids) {
        setEstados(prev => ({ ...prev, [id]: 'Enviando…' }));
        try {
          await api.post(`/facturas/${id}/reenviar-correo`, { email: String(correos[id]).trim() });
          setEstados(prev => ({ ...prev, [id]: 'Enviado' }));
          setElegidos(prev => ({ ...prev, [id]: false }));
        } catch (error) {
          setEstados(prev => ({ ...prev, [id]: error.response?.data?.error || 'No se pudo enviar' }));
          if (error.response?.data?.codigo === 'SOLO_LECTURA') break;
        }
      }
    } finally { setOcupado(false); }
  };
  const cambiar = (campo, valor) => setConsulta(prev => ({ ...prev, [campo]: valor, page: 1 }));
  if (!habilitado) return <p>Esta función requiere un plan con operación avanzada.</p>;
  return <section className="sin-correo">
    <div className="pagina-cabecera"><h1>Facturas sin correo confirmado</h1>
    <p>Revise los destinatarios antes de seleccionar. Las facturas sin registro podrían haberse enviado anteriormente.</p></div>
    <div className="sin-correo-filtros">
      <label>Desde <input type="date" value={consulta.desde} disabled={ocupado} onChange={e => cambiar('desde', e.target.value)} /></label>
      <label>Hasta <input type="date" value={consulta.hasta} disabled={ocupado} onChange={e => cambiar('hasta', e.target.value)} /></label>
      <label>Grupo <select value={consulta.grupo} disabled={ocupado} onChange={e => cambiar('grupo', e.target.value)}><option value="">Todos</option>{Object.entries(GRUPOS).map(([valor, nombre]) => <option key={valor} value={valor}>{nombre}</option>)}</select></label>
    </div>
    <p>{resultado.total} facturas · {ids.length} seleccionadas (máximo 20)</p>
    <div className="sin-correo-lista">{resultado.data.map(f => <article key={f.id}>
      <label><input type="checkbox" aria-label={`Seleccionar ${f.numeroFactura}`} checked={!!elegidos[f.id]} disabled={ocupado || !puedeEnviar || (!elegidos[f.id] && ids.length >= 20)} onChange={e => setElegidos(prev => ({ ...prev, [f.id]: e.target.checked }))} /> {f.numeroFactura}</label>
      <span>{formatFechaCorta(f.fechaEmision)} · {f.razonSocialComprador}</span>
      <strong>{GRUPOS[f.grupo]}</strong>
      <label>Destinatario <input type="email" value={correos[f.id] || ''} disabled={ocupado || !puedeEnviar} onChange={e => setCorreos(prev => ({ ...prev, [f.id]: e.target.value }))} /></label>
      <span role="status">{estados[f.id]}</span>
    </article>)}</div>
    <div className="sin-correo-filtros">
      <button className="btn-secondary" disabled={ocupado || consulta.page <= 1} onClick={() => setConsulta(prev => ({ ...prev, page: prev.page - 1 }))}>Anterior</button>
      <button className="btn-secondary" disabled={ocupado || consulta.page * resultado.limit >= resultado.total} onClick={() => setConsulta(prev => ({ ...prev, page: prev.page + 1 }))}>Siguiente</button>
      <AccionEscritura className="btn-primary" disabled={ocupado || !puedeEnviar || !ids.length} onClick={reenviar}>Reenviar seleccionadas</AccionEscritura>
      <button className="btn-secondary" disabled={ocupado} onClick={() => navigate('/facturas')}>Volver</button>
    </div>
  </section>;
}

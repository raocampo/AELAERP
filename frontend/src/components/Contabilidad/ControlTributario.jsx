import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { descargarExcel } from '../../utils/exportCsv';
import '../Facturacion/FacturasSinCorreo.css';
export default function ControlTributario() {
  const { sistema } = useAuth();
  const habilitado = sistema?.planBasico === false;
  const [consulta, setConsulta] = useState({ desde: '', hasta: '' });
  const [categoria, setCategoria] = useState('');
  const [datos, setDatos] = useState(null);
  const cargar = useCallback(async () => {
    if (!habilitado) return;
    try { const { data } = await api.get('/control-tributario', { params: consulta }); setDatos(data.data); }
    catch (error) { toast.error(error.response?.data?.mensaje || 'No se pudo consultar el control tributario.'); }
  }, [consulta, habilitado]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!habilitado) return <p>Esta función requiere un plan con operación avanzada.</p>;
  return <section className="sin-correo">
    <div className="pagina-cabecera"><h1>Control tributario</h1>
    <p>Consulta de comprobantes. Los avisos de numeración son informativos. Incluye pendientes de períodos anteriores. No modifica ni envía documentos.</p></div>
    <div className="sin-correo-filtros">
      <label>Desde <input type="date" value={consulta.desde} onChange={e => setConsulta(p => ({ ...p, desde: e.target.value }))} /></label>
      <label>Hasta <input type="date" value={consulta.hasta} onChange={e => setConsulta(p => ({ ...p, hasta: e.target.value }))} /></label>
      <label>Revisión <select value={categoria} onChange={e => setCategoria(e.target.value)}><option value="">Todas</option><option value="TECNICO">Soporte técnico</option><option value="CONTADOR">Contador</option></select></label>
      <button className="btn-secondary" onClick={() => descargarExcel(api, '/control-tributario', { ...consulta, formato: 'xlsx' }, 'control-tributario.xlsx').catch(() => toast.error('No se pudo descargar el reporte.'))}>Excel</button>
    </div>
    {!datos ? <p>Cargando…</p> : <>
      <p>{datos.tecnicos} incidencias técnicas · {datos.contador} para el contador. Sin fechas seleccionadas se consulta el mes actual.</p>
      <div className="sin-correo-lista">{datos.hallazgos.filter(h => !categoria || h.categoria === categoria).map((h, i) => <article key={`${h.modelo}-${h.id}-${h.codigo}-${i}`}>
        <strong>{h.tipo} · {h.numero}</strong><span>{h.categoria === 'TECNICO' ? 'Soporte técnico' : 'Contador'} · {h.codigo}</span><p>{h.detalle}</p><p>{h.accion}</p><Link to={h.enlace}>Revisar en el módulo</Link>
      </article>)}</div>
      {!datos.hallazgos.length && <p>No se encontraron incidencias con estos criterios.</p>}
    </>}
  </section>;
}

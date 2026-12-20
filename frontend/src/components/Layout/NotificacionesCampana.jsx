// Campana de notificaciones de la barra superior (2026-12-20). Consulta cada
// minuto mientras la pestaña está visible. Al abrir un aviso va a su enlace y
// lo marca como leído.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './NotificacionesCampana.css';

const INTERVALO_MS = 60000;

function hace(fechaIso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(fechaIso).getTime()) / 60000));
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(fechaIso).toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit' });
}

export default function NotificacionesCampana() {
  const navigate = useNavigate();
  const [datos, setDatos] = useState({ noLeidas: 0, lista: [] });
  const [abierto, setAbierto] = useState(false);
  const caja = useRef(null);

  const cargar = useCallback(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    api.get('/notificaciones').then((r) => setDatos(r.data?.data || { noLeidas: 0, lista: [] })).catch(() => {});
  }, []);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, INTERVALO_MS);
    document.addEventListener('visibilitychange', cargar);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', cargar); };
  }, [cargar]);

  useEffect(() => {
    if (!abierto) return undefined;
    const cerrar = (e) => { if (caja.current && !caja.current.contains(e.target)) setAbierto(false); };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, [abierto]);

  const abrirAviso = async (n) => {
    setAbierto(false);
    if (!n.leida) {
      setDatos((d) => ({ noLeidas: Math.max(0, d.noLeidas - 1), lista: d.lista.map((x) => (x.id === n.id ? { ...x, leida: true } : x)) }));
      api.post(`/notificaciones/${n.id}/leer`).catch(() => {});
    }
    if (n.enlace) navigate(n.enlace);
  };
  const leerTodas = () => {
    setDatos((d) => ({ noLeidas: 0, lista: d.lista.map((x) => ({ ...x, leida: true })) }));
    api.post('/notificaciones/leer-todas').catch(() => {});
  };

  return (
    <div className="ncamp" ref={caja}>
      <button
        type="button"
        className="ncamp-boton"
        onClick={() => { setAbierto((a) => !a); if (!abierto) cargar(); }}
        title="Notificaciones"
        aria-label={`Notificaciones${datos.noLeidas ? `: ${datos.noLeidas} sin leer` : ''}`}
      >
        🔔{datos.noLeidas > 0 && <span className="ncamp-contador">{datos.noLeidas > 99 ? '99+' : datos.noLeidas}</span>}
      </button>
      {abierto && (
        <div className="ncamp-panel" role="dialog" aria-label="Notificaciones">
          <div className="ncamp-cabecera">
            <b>Notificaciones</b>
            {datos.noLeidas > 0 && <button type="button" className="ncamp-link" onClick={leerTodas}>Marcar todas como leídas</button>}
          </div>
          {datos.lista.length === 0 ? (
            <p className="ncamp-vacio">No tiene notificaciones.</p>
          ) : (
            <ul>
              {datos.lista.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`ncamp-item ${n.leida ? '' : 'nueva'}`} onClick={() => abrirAviso(n)}>
                    <span className="ncamp-titulo">{n.titulo}</span>
                    {n.mensaje && <span className="ncamp-mensaje">{n.mensaje}</span>}
                    <span className="ncamp-fecha">{hace(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

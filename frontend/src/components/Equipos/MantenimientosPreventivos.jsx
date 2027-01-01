import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Mantenimientos preventivos (fase 5): equipos de clientes con mantenimiento
// vencido o próximo. Al entregar una orden de MANTENIMIENTO, AELA agenda el
// siguiente (meses configurables); también se agenda desde la ficha del equipo.
// Desde aquí se envía el recordatorio por WhatsApp (queda en el historial).
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { descripcionEquipo, enlaceWhatsAppTexto, fecha, identificadoresTexto, mensajeMantenimiento } from './equiposUtils';
import './Equipos.css';

export default function MantenimientosPreventivos() {
  const navigate = useNavigate();
  const { empresa } = useAuth();
  const negocio = empresa?.nombreComercial || empresa?.razonSocial || '';
  const [dias, setDias] = useState(30);
  const [lista, setLista] = useState(null);
  const [editando, setEditando] = useState(null); // { id, fecha }

  const cargar = useCallback(() => {
    api.get('/servicio-tecnico/mantenimientos', { params: { dias } })
      .then((r) => setLista(r.data.data || []))
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'No se pudo cargar'); setLista([]); });
  }, [dias]);

  useEffect(() => { cargar(); }, [cargar]);

  const avisar = async (e) => {
    const texto = mensajeMantenimiento(e, negocio);
    const enlace = enlaceWhatsAppTexto(e.cliente?.telefono, texto);
    if (!enlace) { toast.error('El cliente no tiene teléfono registrado'); return; }
    window.open(enlace, '_blank', 'noopener');
    try {
      await api.post(`/servicio-tecnico/equipos/${e.id}/mantenimiento/aviso`, { mensaje: texto });
      cargar();
    } catch { /* el WhatsApp igual se abrió */ }
  };

  const guardarFecha = async (id, valor) => {
    try {
      const r = await api.post(`/servicio-tecnico/equipos/${id}/mantenimiento`, { fecha: valor ? `${valor}T12:00:00` : null });
      toast.success(r.data.mensaje);
      setEditando(null);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo guardar');
    }
  };

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <h1>Mantenimientos preventivos</h1>
          <p>Equipos de clientes a los que les toca mantenimiento. Al entregar una orden de <strong>Mantenimiento</strong> se agenda el siguiente
            (los meses se configuran en <em>Configuración del sistema → Módulos → Equipos</em>); también puede agendarlo en la ficha del equipo.</p>
        </div>
      </div>

      <div className="eqp-filtros">
        <label>Mostrar vencidos y los de los próximos{' '}
          <select value={dias} onChange={(e) => setDias(Number(e.target.value))}>
            <option value={0}>0 días (solo vencidos)</option>
            <option value={15}>15 días</option>
            <option value={30}>30 días</option>
            <option value={60}>60 días</option>
            <option value={90}>90 días</option>
            <option value={365}>12 meses</option>
          </select>
        </label>
      </div>

      {lista === null ? <div className="eqp-vacio">Cargando…</div> : lista.length === 0 ? (
        <div className="eqp-vacio">No hay mantenimientos pendientes en ese plazo.</div>
      ) : (
        <div className="eqp-card" style={{ padding: 0 }}>
          <table className="eqp-tabla">
            <thead>
              <tr><th>Cliente</th><th>Equipo</th><th>Mantenimiento</th><th className="eqp-ocultar-movil">Último aviso</th><th></th></tr>
            </thead>
            <tbody>
              {lista.map((e) => (
                <tr key={e.id}>
                  <td>{e.cliente?.razonSocial || '—'}<div className="eqp-muted">{e.cliente?.telefono || 'Sin teléfono'}</div></td>
                  <td>
                    <button type="button" className="eqp-link" onClick={() => navigate(`/equipos/${e.id}`)}>{descripcionEquipo(e)}</button>
                    <div className="eqp-muted eqp-mono">{identificadoresTexto(e)}</div>
                  </td>
                  <td>
                    {editando?.id === e.id ? (
                      <span className="eqp-fila">
                        <input type="date" value={editando.fecha} onChange={(ev) => setEditando({ ...editando, fecha: ev.target.value })} />
                        <AccionEscritura type="button" className="btn-secondary" onClick={() => guardarFecha(e.id, editando.fecha)}>Guardar</AccionEscritura>
                        <button type="button" className="btn-secondary" onClick={() => setEditando(null)}>✕</button>
                      </span>
                    ) : (
                      <>
                        {fecha(e.proximoMantenimiento)}
                        <div className={e.vencido ? 'eqp-error' : 'eqp-muted'}>
                          {e.vencido ? `Vencido hace ${Math.abs(e.diasRestantes)} día(s)` : e.diasRestantes === 0 ? 'Hoy' : `En ${e.diasRestantes} día(s)`}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="eqp-ocultar-movil">{e.mantenimientoAvisadoEn ? fecha(e.mantenimientoAvisadoEn, true) : '—'}</td>
                  <td>
                    <div className="eqp-acciones">
                      <button type="button" className="btn-secondary" disabled={!e.cliente?.telefono} onClick={() => avisar(e)}>💬 Recordar</button>
                      <button type="button" className="btn-secondary" onClick={() => setEditando({ id: e.id, fecha: String(e.proximoMantenimiento).slice(0, 10) })}>Cambiar fecha</button>
                      <AccionEscritura type="button" className="btn-secondary" onClick={() => guardarFecha(e.id, null)}>Quitar</AccionEscritura>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

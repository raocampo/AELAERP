import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import ModalMenuQR from './ModalMenuQR';
import './Restaurante.css';

const CLAVE_LOCAL = 'aela_rest_local';

function ModalMesa({ mesa, locales, localInicial, onClose, onGuardado }) {
  const [nombre, setNombre] = useState(mesa?.nombre || '');
  // Varios locales: a qué local pertenece la mesa (su QR abre el menú de ese local).
  const [sucursalId, setSucursalId] = useState(String(mesa ? (mesa.sucursalId || '') : (localInicial || '')));
  const [capacidad, setCapacidad] = useState(mesa?.capacidad || '');
  const [guardando, setGuardando] = useState(false);

  const guardar = async (e) => {
    e.preventDefault();
    if (!nombre.trim()) return toast.error('El nombre de la mesa es requerido');
    setGuardando(true);
    try {
      if (mesa?.id) {
        await api.put(`/mesas/${mesa.id}`, { nombre, capacidad: capacidad || null, ...(locales.length > 1 && { sucursalId: sucursalId || null }) });
        toast.success('Mesa actualizada');
      } else {
        await api.post('/mesas', { nombre, capacidad: capacidad || null, ...(locales.length > 1 && { sucursalId: sucursalId || null }) });
        toast.success('Mesa creada');
      }
      onGuardado();
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo guardar la mesa');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="rest-modal-overlay">
      <div className="rest-modal" onClick={(e) => e.stopPropagation()}>
        <h2>{mesa?.id ? 'Editar mesa' : 'Nueva mesa'}</h2>
        <form onSubmit={guardar} className="rest-form">
          <label>
            <span>Nombre</span>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Mesa 1, Terraza 3..." autoFocus required />
          </label>
          <label>
            <span>Capacidad (personas)</span>
            <input type="number" min="1" value={capacidad} onChange={(e) => setCapacidad(e.target.value)} placeholder="Opcional" />
          </label>
          {locales.length > 1 && (
            <label>
              <span>Local</span>
              <select value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>
                <option value="">Sin local (se ve en todos)</option>
                {locales.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
            </label>
          )}
          <div className="rest-form-actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={guardando}>Cancelar</button>
            <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>{guardando ? 'Guardando...' : 'Guardar'}</AccionEscritura>
          </div>
        </form>
      </div>
    </div>
  );
}

// Quién edita el menú digital (igual que en el servidor: routes/mesas.js).
const P_MENU = ['mesas.administrar', 'productos.gestionar'];

export default function MapaMesas() {
  const navigate = useNavigate();
  const { usuario } = useAuth();
  const puedeEditarMenu = tienePermiso(usuario?.rol, P_MENU, usuario?.permisosExtra);
  const [mesas, setMesas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalMesa, setModalMesa] = useState(null); // null=cerrado, {}=nueva, {...}=editar
  const [modoAdmin, setModoAdmin] = useState(false);
  const [abriendo, setAbriendo] = useState(null);
  const [modalQR, setModalQR] = useState(null); // null=cerrado, true=QR general, {mesa}=QR de una mesa
  const [llamadas, setLlamadas] = useState([]);
  // Varios locales (2026-12-22): filtro de mesas por local, recordado en este navegador.
  const [locales, setLocales] = useState([]);
  const [filtroLocal, setFiltroLocal] = useState(() => localStorage.getItem(CLAVE_LOCAL) || '');

  const cargar = () => {
    setLoading(true);
    api.get('/mesas')
      .then((r) => setMesas(r.data?.data || []))
      .catch((err) => toast.error(err.response?.data?.mensaje || 'No se pudieron cargar las mesas'))
      .finally(() => setLoading(false));
  };

  useEffect(cargar, []);

  useEffect(() => {
    api.get('/mesas/locales')
      .then((r) => {
        const lista = r.data?.data || [];
        setLocales(lista);
        // El local guardado ya no existe: volver a «todos».
        setFiltroLocal((actual) => (actual && !lista.some((l) => String(l.id) === actual) ? '' : actual));
      })
      .catch(() => {});
  }, []);

  const elegirLocal = (valor) => {
    setFiltroLocal(valor);
    if (valor) localStorage.setItem(CLAVE_LOCAL, valor);
    else localStorage.removeItem(CLAVE_LOCAL);
  };
  const hayLocales = locales.length > 1;
  // Las mesas sin local se ven en todos los locales.
  const mesasVisibles = hayLocales && filtroLocal
    ? mesas.filter((m) => !m.sucursalId || String(m.sucursalId) === filtroLocal)
    : mesas;

  // Llamadas de servicio (botón "Llamar al mesero" del menú por QR) — se
  // revisan por polling, igual que la Vista de Cocina; no hay WebSocket en
  // este backend.
  const cargarLlamadas = () => {
    api.get('/mesas/llamadas/pendientes')
      .then((r) => setLlamadas(r.data?.data || []))
      .catch(() => {});
  };
  useEffect(() => {
    cargarLlamadas();
    const id = setInterval(cargarLlamadas, 15_000);
    return () => clearInterval(id);
  }, []);

  const atenderLlamada = async (llamada) => {
    try {
      await api.post(`/mesas/llamadas/${llamada.id}/atender`);
      setLlamadas((prev) => prev.filter((l) => l.id !== llamada.id));
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo marcar la llamada como atendida');
    }
  };

  const abrirMesa = async (mesa) => {
    if (mesa.comanda) {
      navigate(`/restaurante/mesas/${mesa.id}/comanda`);
      return;
    }
    setAbriendo(mesa.id);
    try {
      await api.post(`/mesas/${mesa.id}/comanda`, {});
      navigate(`/restaurante/mesas/${mesa.id}/comanda`);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo abrir la mesa');
    } finally {
      setAbriendo(null);
    }
  };

  return (
    <div className="rest-page">
      <div className="rest-header">
        <div>
          <h1>🍽️ Mesas</h1>
          <p>Toque una mesa libre para abrirla, o una ocupada para ver/editar su pedido.</p>
        </div>
        <div className="rest-header-actions">
          {hayLocales && (
            <select className="rest-filtro-local" value={filtroLocal} onChange={(e) => elegirLocal(e.target.value)} aria-label="Local">
              <option value="">Todos los locales</option>
              {locales.map((l) => <option key={l.id} value={l.id}>📍 {l.nombre}</option>)}
            </select>
          )}
          {puedeEditarMenu && (
            <AccionEscritura className="btn-secondary" onClick={() => navigate('/restaurante/menu')}>🍲 Editar menú</AccionEscritura>
          )}
          <button className="btn-secondary" onClick={() => setModalQR(true)}>📋 Menú Digital (QR)</button>
          <button className="btn-secondary" onClick={() => setModoAdmin((v) => !v)}>
            {modoAdmin ? 'Salir de edición' : '⚙️ Administrar mesas'}
          </button>
          {modoAdmin && (
            <AccionEscritura className="btn-primary" onClick={() => setModalMesa({})}>+ Nueva mesa</AccionEscritura>
          )}
        </div>
      </div>

      {llamadas.length > 0 && (
        <div className="rest-llamadas-banner">
          {llamadas.map((l) => (
            <div key={l.id} className="rest-llamada-item">
              🔔 <strong>{l.mesa?.nombre}</strong> está llamando al mesero
              <button type="button" className="btn-secondary" onClick={() => atenderLlamada(l)}>Atender</button>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <div className="rest-empty">Cargando...</div>
      ) : mesasVisibles.length === 0 ? (
        <div className="rest-empty">
          {mesas.length === 0 ? 'No hay mesas configuradas todavía.' : 'Este local todavía no tiene mesas.'}{' '}
          <AccionEscritura className="btn-primary" onClick={() => { setModoAdmin(true); setModalMesa({}); }}>Crear la primera mesa</AccionEscritura>
        </div>
      ) : (
        <div className="rest-grid">
          {mesasVisibles.map((mesa) => {
            const ocupada = Boolean(mesa.comanda);
            return (
              <div
                key={mesa.id}
                className={`rest-mesa-card ${ocupada ? 'ocupada' : 'libre'}`}
                onClick={() => (modoAdmin ? setModalMesa(mesa) : abrirMesa(mesa))}
              >
                <div className="rest-mesa-nombre">{mesa.nombre}</div>
                {hayLocales && !filtroLocal && mesa.sucursal?.nombre && <div className="rest-mesa-local">📍 {mesa.sucursal.nombre}</div>}
                {mesa.capacidad && <div className="rest-mesa-cap">👥 {mesa.capacidad}</div>}
                {ocupada ? (
                  <>
                    <div className="rest-mesa-estado">Ocupada</div>
                    <div className="rest-mesa-total">${mesa.comanda.total.toFixed(2)}</div>
                    {mesa.comanda.pendientesCocina > 0 && (
                      <div className="rest-mesa-badge">🔥 {mesa.comanda.pendientesCocina} sin enviar</div>
                    )}
                    {mesa.comanda.tieneCuentaDividida && (
                      <div className="rest-mesa-badge">🔀 cuenta dividida</div>
                    )}
                  </>
                ) : (
                  <div className="rest-mesa-estado">
                    {abriendo === mesa.id ? 'Abriendo...' : 'Libre'}
                  </div>
                )}
                {modoAdmin && (
                  <>
                    <div className="rest-mesa-edit">✏️ Editar</div>
                    <button
                      type="button"
                      className="rest-mesa-qr-btn"
                      onClick={(e) => { e.stopPropagation(); setModalQR({ mesa }); }}
                      title={`Generar QR solo para ${mesa.nombre}`}
                    >
                      📋 QR
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modalMesa && (
        <ModalMesa
          mesa={modalMesa.id ? modalMesa : null}
          locales={locales}
          localInicial={filtroLocal}
          onClose={() => setModalMesa(null)}
          onGuardado={() => { setModalMesa(null); cargar(); }}
        />
      )}
      {modalQR && <ModalMenuQR mesa={modalQR.mesa || null} locales={locales} localInicial={filtroLocal} onClose={() => setModalQR(null)} />}
    </div>
  );
}

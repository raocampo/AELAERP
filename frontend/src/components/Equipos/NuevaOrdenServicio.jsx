// Recepción de un equipo en el taller: cliente, equipo (existente por
// IMEI/serie o nuevo), falla, accesorios, estado físico y clave. Al guardar
// se abre el detalle y se ofrece imprimir el comprobante de recepción.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import BuscadorCliente from './BuscadorCliente';
import FormEquipo from './FormEquipo';
import BotonEscaner from '../shared/BotonEscaner';
import Badge from './Badge';
import { ESTADOS_EQUIPO, TIPOS_ORDEN, descripcionEquipo } from './equiposUtils';
import './Equipos.css';

export default function NuevaOrdenServicio() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { sistema } = useAuth();
  const opciones = sistema?.equiposOpciones || {};
  const [tipos, setTipos] = useState([]);
  const [tecnicos, setTecnicos] = useState([]);
  const [cliente, setCliente] = useState(null);
  const [equiposCliente, setEquiposCliente] = useState([]);
  const [equipo, setEquipo] = useState(null); // existente
  const [nuevoEquipo, setNuevoEquipo] = useState(null); // datos para registrar
  const [busqueda, setBusqueda] = useState('');
  const [f, setF] = useState({
    tipo: 'REPARACION', prioridad: 'NORMAL', fallaReportada: '', accesoriosRecibidos: '',
    estadoFisico: '', claveDesbloqueo: '', fechaPromesa: '', tecnicoId: '', observaciones: '',
  });
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    api.get('/equipos/tipos').then((r) => setTipos(r.data.data || [])).catch(() => {});
    api.get('/servicio-tecnico/tecnicos').then((r) => setTecnicos(r.data.data || [])).catch(() => {});
    const equipoId = params.get('equipoId');
    if (equipoId) {
      api.get(`/equipos/${equipoId}`).then((r) => {
        const e = r.data.data;
        setEquipo(e);
        if (e.cliente) setCliente(e.cliente);
        if (e.propietario === 'EMPRESA' && e.estado === 'VENDIDO') {
          setF((prev) => ({ ...prev, tipo: e.garantia?.vigente ? 'GARANTIA' : 'REPARACION' }));
        }
      }).catch(() => {});
    }
  }, [params]);

  useEffect(() => {
    if (!cliente?.id) { setEquiposCliente([]); return; }
    api.get('/equipos', { params: { clienteId: cliente.id, porPagina: 50 } })
      .then((r) => setEquiposCliente(r.data.data || []))
      .catch(() => setEquiposCliente([]));
  }, [cliente?.id]);

  // Sin tipo por defecto: el negocio puede tener varios (celulares,
  // computadoras, electrodomésticos…); se elige o se toma del producto.
  const tipoInicial = '';

  const buscarEquipo = async (valor) => {
    const v = String(valor || busqueda).trim();
    if (!v) return;
    try {
      const r = await api.get('/equipos/buscar', { params: { valor: v } });
      const e = r.data.data;
      setEquipo(e);
      setNuevoEquipo(null);
      if (e.cliente && !cliente) setCliente(e.cliente);
      if (e.propietario === 'EMPRESA' && e.estado === 'VENDIDO' && e.garantia?.vigente) {
        setF((prev) => ({ ...prev, tipo: 'GARANTIA' }));
        toast.success('Equipo vendido por nosotros y con garantía vigente');
      }
    } catch {
      toast('No está registrado: complete sus datos para registrarlo', { icon: '📝' });
      setEquipo(null);
      setNuevoEquipo({ equipoTipoId: tipoInicial, identificadores: {} });
    }
  };

  const guardar = async () => {
    if (!cliente) return toast.error('Seleccione el cliente');
    if (!equipo && !nuevoEquipo) return toast.error('Seleccione o registre el equipo');
    if (!f.fallaReportada.trim()) return toast.error('Describa la falla o el trabajo solicitado');
    setGuardando(true);
    try {
      const body = {
        ...f,
        clienteId: cliente.id,
        fechaPromesa: f.fechaPromesa ? `${f.fechaPromesa}T12:00:00` : null,
        tecnicoId: f.tecnicoId || null,
        ...(equipo ? { equipoId: equipo.id } : { equipo: nuevoEquipo }),
      };
      const r = await api.post('/servicio-tecnico/ordenes', body);
      toast.success(r.data.mensaje || 'Orden registrada');
      navigate(`/servicio-tecnico/${r.data.data.id}?imprimir=1`, { replace: true });
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo registrar la orden');
    } finally {
      setGuardando(false);
    }
  };

  const equipoNoAdmitido = equipo && equipo.propietario === 'EMPRESA' && equipo.estado !== 'VENDIDO';

  return (
    <div className="eqp-page" style={{ maxWidth: 960 }}>
      <div className="eqp-header">
        <div>
          <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico')} style={{ marginBottom: 8 }}>← Taller</button>
          <h1>Recibir equipo</h1>
          <p>Registra lo que trae el cliente. Al guardar podrás imprimir el comprobante de recepción.</p>
        </div>
      </div>

      <div className="eqp-card">
        <h2>1. Cliente</h2>
        <BuscadorCliente cliente={cliente} onElegir={(c) => { setCliente(c); }} />
      </div>

      <div className="eqp-card">
        <h2>2. Equipo</h2>
        {equipo ? (
          <div className="eqp-fila" style={{ justifyContent: 'space-between' }}>
            <div className="eqp-dato">
              <b>Equipo seleccionado</b>
              {descripcionEquipo(equipo)} — <span className="eqp-mono">{equipo.identificadorPrincipal}</span>{' '}
              <Badge mapa={ESTADOS_EQUIPO} valor={equipo.estado} />
              {equipo.garantia && equipo.propietario === 'EMPRESA' && <div className="eqp-muted">Garantía: {equipo.garantia.texto}</div>}
            </div>
            <button type="button" className="btn-secondary" onClick={() => setEquipo(null)}>Cambiar</button>
          </div>
        ) : (
          <>
            {equiposCliente.length > 0 && !nuevoEquipo && (
              <div style={{ marginBottom: 12 }}>
                <div className="eqp-muted" style={{ marginBottom: 6 }}>Equipos de este cliente:</div>
                <div className="eqp-fila">
                  {equiposCliente.map((e) => (
                    <button type="button" key={e.id} className="btn-secondary" onClick={() => setEquipo(e)}>
                      {descripcionEquipo(e)} · <span className="eqp-mono">{e.identificadorPrincipal}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!nuevoEquipo && (
              <div className="eqp-fila">
                <input
                  className="eqp-mono"
                  style={{ flex: 1, minWidth: 220, padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }}
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') buscarEquipo(); }}
                  placeholder="IMEI o serie del equipo"
                />
                <button type="button" className="btn-secondary" onClick={() => buscarEquipo()}>Buscar</button>
                <BotonEscaner texto="Cámara" continuo={false} titulo="Leer IMEI o serie" onCodigo={(c) => { setBusqueda(c); buscarEquipo(c); }} />
                <button type="button" className="btn-secondary" onClick={() => setNuevoEquipo({ equipoTipoId: tipoInicial, identificadores: {} })}>+ Equipo nuevo</button>
              </div>
            )}
            {nuevoEquipo && (
              <>
                <FormEquipo tipos={tipos} valor={nuevoEquipo} onChange={setNuevoEquipo} modo="cliente" />
                <button type="button" className="btn-secondary" style={{ marginTop: 8 }} onClick={() => setNuevoEquipo(null)}>Cancelar equipo nuevo</button>
              </>
            )}
          </>
        )}
        {equipoNoAdmitido && (
          <div className="eqp-aviso" style={{ marginTop: 12, marginBottom: 0 }}>
            Este equipo es parte del stock de la empresa ({ESTADOS_EQUIPO[equipo.estado]?.label}). Solo ingresa al taller después de venderlo.
          </div>
        )}
      </div>

      <div className="eqp-card">
        <h2>3. Trabajo solicitado</h2>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Tipo</span>
            <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>
              {Object.entries(TIPOS_ORDEN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="eqp-campo"><span>Prioridad</span>
            <select value={f.prioridad} onChange={(e) => setF({ ...f, prioridad: e.target.value })}>
              <option value="BAJA">Baja</option><option value="NORMAL">Normal</option><option value="ALTA">Alta</option><option value="URGENTE">Urgente</option>
            </select>
          </label>
          <label className="eqp-campo"><span>Fecha estimada de entrega</span>
            <input type="date" value={f.fechaPromesa} onChange={(e) => setF({ ...f, fechaPromesa: e.target.value })} />
          </label>
          <label className="eqp-campo"><span>Técnico</span>
            <select value={f.tecnicoId} onChange={(e) => setF({ ...f, tecnicoId: e.target.value })}>
              <option value="">Sin asignar</option>
              {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
            </select>
          </label>
        </div>
        <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
          <label className="eqp-campo"><span>Falla reportada / trabajo solicitado *</span>
            <textarea rows={3} value={f.fallaReportada} onChange={(e) => setF({ ...f, fallaReportada: e.target.value })} placeholder="No carga, pantalla rota, mantenimiento preventivo…" />
          </label>
          <div className="eqp-grid">
            <label className="eqp-campo"><span>Accesorios recibidos</span>
              <input value={f.accesoriosRecibidos} onChange={(e) => setF({ ...f, accesoriosRecibidos: e.target.value })} placeholder="Cargador, funda, chip, memoria…" />
            </label>
            <label className="eqp-campo"><span>Estado físico al recibir</span>
              <input value={f.estadoFisico} onChange={(e) => setF({ ...f, estadoFisico: e.target.value })} placeholder="Rayones, golpes, pantalla trizada…" />
            </label>
            {opciones.pedirClaveDesbloqueo !== false && (
              <label className="eqp-campo"><span>Clave o patrón de desbloqueo</span>
                <input value={f.claveDesbloqueo} autoComplete="off" onChange={(e) => setF({ ...f, claveDesbloqueo: e.target.value })} />
                <small>Se guarda cifrada, solo el técnico la ve y se borra al entregar.</small>
              </label>
            )}
          </div>
          <label className="eqp-campo"><span>Observaciones internas</span>
            <input value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} />
          </label>
        </div>
      </div>

      <div className="eqp-fila" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico')}>Cancelar</button>
        <button type="button" className="btn-primary" disabled={guardando || equipoNoAdmitido} onClick={guardar}>{guardando ? 'Guardando…' : 'Registrar orden'}</button>
      </div>
    </div>
  );
}

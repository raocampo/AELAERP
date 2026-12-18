// Equipos registrados por IMEI/serie: buscador (también con lector o
// cámara), filtros, registro de unidades del stock y cuadre con inventario.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import BotonEscaner from '../shared/BotonEscaner';
import FormEquipo from './FormEquipo';
import Badge from './Badge';
import { ESTADOS_EQUIPO, CONDICIONES, descripcionEquipo, fecha } from './equiposUtils';
import './Equipos.css';

function ModalCuadre({ onCerrar }) {
  const [filas, setFilas] = useState(null);
  useEffect(() => {
    api.get('/equipos/cuadre').then((r) => setFilas(r.data.data || [])).catch(() => setFilas([]));
  }, []);
  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 760 }} onClick={(e) => e.stopPropagation()}>
        <h2>Cuadre: unidades registradas vs. stock</h2>
        <p className="eqp-muted">Compara las unidades "En stock" vinculadas a cada producto con el stock del inventario. Una diferencia indica unidades sin registrar o un ajuste pendiente.</p>
        {!filas ? <div className="eqp-vacio">Cargando…</div> : filas.length === 0 ? (
          <div className="eqp-vacio">Aún no hay unidades vinculadas a productos del catálogo.</div>
        ) : (
          <table className="eqp-tabla">
            <thead><tr><th>Producto</th><th>Stock</th><th>Unidades</th><th>Diferencia</th></tr></thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id}>
                  <td>{f.codigoPrincipal} — {f.nombre}</td>
                  <td>{f.stockActual}</td>
                  <td>{f.unidades}</td>
                  <td>{f.diferencia === 0 ? <span className="eqp-badge verde">Cuadra</span> : <span className="eqp-badge ambar">{f.diferencia > 0 ? `Faltan ${f.diferencia}` : `Sobran ${-f.diferencia}`}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="eqp-modal-pie"><button type="button" className="btn-secondary" onClick={onCerrar}>Cerrar</button></div>
      </div>
    </div>
  );
}

function ModalRegistrar({ tipos, tipoInicial, onCerrar, onCreado }) {
  const [valor, setValor] = useState({ equipoTipoId: tipoInicial || '', condicion: 'NUEVO', origen: 'INGRESO_MANUAL' });
  const [guardando, setGuardando] = useState(false);
  const [seguir, setSeguir] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      const { producto: _p, ...datos } = valor;
      const r = await api.post('/equipos', { ...datos, propietario: 'EMPRESA' });
      toast.success(`Equipo registrado: ${r.data.data.identificadorPrincipal}`);
      onCreado(r.data.data);
      if (seguir) {
        // Mismo modelo y características: solo cambia el IMEI/serie.
        setValor({ ...valor, identificadores: {} });
      } else {
        onCerrar();
      }
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo registrar el equipo');
    } finally {
      setGuardando(false);
    }
  };
  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 760 }} onClick={(e) => e.stopPropagation()}>
        <h2>Registrar equipo del stock</h2>
        <FormEquipo tipos={tipos} valor={valor} onChange={setValor} modo="stock" />
        <label className="eqp-fila" style={{ marginTop: 12, fontSize: 14 }}>
          <input type="checkbox" checked={seguir} onChange={(e) => setSeguir(e.target.checked)} />
          Registrar otra unidad igual a continuación (solo cambia el IMEI/serie)
        </label>
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <button type="button" className="btn-primary" disabled={guardando} onClick={guardar}>{guardando ? 'Guardando…' : 'Registrar'}</button>
        </div>
      </div>
    </div>
  );
}

export default function ListaEquipos() {
  const navigate = useNavigate();
  const { usuario } = useAuth();
  const puedeGestionar = tienePermiso(usuario?.rol, 'equipos.gestionar', usuario?.permisosExtra);
  const [tipos, setTipos] = useState([]);
  const [equipos, setEquipos] = useState([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('');
  const [propietario, setPropietario] = useState('');
  const [cargando, setCargando] = useState(true);
  const [modal, setModal] = useState(null);

  const cargar = useCallback(() => {
    setCargando(true);
    api.get('/equipos', { params: { q: q || undefined, estado: estado || undefined, propietario: propietario || undefined, pagina } })
      .then((r) => { setEquipos(r.data.data || []); setTotal(r.data.total || 0); })
      .catch((e) => toast.error(e.response?.data?.mensaje || 'No se pudo cargar la lista'))
      .finally(() => setCargando(false));
  }, [q, estado, propietario, pagina]);

  useEffect(() => {
    const t = setTimeout(cargar, 300);
    return () => clearTimeout(t);
  }, [cargar]);

  useEffect(() => {
    api.get('/equipos/tipos').then((r) => setTipos(r.data.data || [])).catch(() => {});
  }, []);

  const buscarExacto = async (codigo) => {
    try {
      const r = await api.get('/equipos/buscar', { params: { valor: codigo } });
      navigate(`/equipos/${r.data.data.id}`);
    } catch {
      toast.error(`No hay ningún equipo con ${codigo}`);
      setQ(codigo);
    }
  };

  // Sin tipo por defecto: el negocio puede tener varios (celulares,
  // computadoras, electrodomésticos…); se elige o se toma del producto.
  const tipoInicial = '';
  const paginas = Math.max(1, Math.ceil(total / 30));

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <h1>📱 Equipos</h1>
          <p>Cada unidad con su IMEI o serie: stock propio y equipos de clientes, con su historial completo.</p>
        </div>
        <div className="eqp-acciones">
          <BotonEscaner texto="Buscar por cámara" continuo={false} titulo="Leer IMEI o serie" onCodigo={buscarExacto} />
          <button type="button" className="btn-secondary" onClick={() => setModal('cuadre')}>Cuadre con inventario</button>
          {puedeGestionar && <button type="button" className="btn-primary" onClick={() => setModal('registrar')}>+ Registrar equipo</button>}
        </div>
      </div>

      {tipos.length === 0 && (
        <div className="eqp-aviso info">
          Aún no hay tipos de equipo. {tienePermiso(usuario?.rol, 'equipos.administrar', usuario?.permisosExtra)
            ? <>Créelos en <a href="/equipos/tipos" onClick={(e) => { e.preventDefault(); navigate('/equipos/tipos'); }}>Tipos de equipo</a> para validar el IMEI y registrar características (capacidad, color…).</>
            : 'Pida al administrador que los configure.'}
        </div>
      )}

      <div className="eqp-filtros">
        <input
          type="search"
          value={q}
          onChange={(e) => { setQ(e.target.value); setPagina(1); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && q.trim()) buscarExacto(q.trim()); }}
          placeholder="IMEI, serie, marca, modelo o cliente (Enter = buscar exacto / lector)"
        />
        <select value={estado} onChange={(e) => { setEstado(e.target.value); setPagina(1); }}>
          <option value="">Todos los estados</option>
          {Object.entries(ESTADOS_EQUIPO).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <select value={propietario} onChange={(e) => { setPropietario(e.target.value); setPagina(1); }}>
          <option value="">Stock y clientes</option>
          <option value="EMPRESA">Stock propio</option>
          <option value="CLIENTE">Equipos de clientes</option>
        </select>
      </div>

      <div className="eqp-card" style={{ padding: 0, overflowX: 'auto' }}>
        {cargando && equipos.length === 0 ? <div className="eqp-vacio">Cargando…</div> : equipos.length === 0 ? (
          <div className="eqp-vacio">No hay equipos con esos filtros.</div>
        ) : (
          <table className="eqp-tabla">
            <thead>
              <tr>
                <th>IMEI / Serie</th><th>Equipo</th><th className="eqp-ocultar-movil">Condición</th>
                <th>Estado</th><th className="eqp-ocultar-movil">Cliente</th><th className="eqp-ocultar-movil">Garantía hasta</th>
              </tr>
            </thead>
            <tbody>
              {equipos.map((e) => (
                <tr key={e.id} className="eqp-click" onClick={() => navigate(`/equipos/${e.id}`)}>
                  <td className="eqp-mono">{e.identificadorPrincipal}</td>
                  <td>{descripcionEquipo(e)}<div className="eqp-muted">{e.tipo?.nombre || ''}</div></td>
                  <td className="eqp-ocultar-movil">{CONDICIONES[e.condicion] || e.condicion}{e.grado ? ` (${e.grado})` : ''}</td>
                  <td><Badge mapa={ESTADOS_EQUIPO} valor={e.estado} /></td>
                  <td className="eqp-ocultar-movil">{e.cliente?.razonSocial || (e.propietario === 'EMPRESA' ? <span className="eqp-muted">Stock propio</span> : '—')}</td>
                  <td className="eqp-ocultar-movil">{fecha(e.garantiaHasta)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {paginas > 1 && (
        <div className="eqp-fila" style={{ justifyContent: 'center' }}>
          <button type="button" className="btn-secondary" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>←</button>
          <span className="eqp-muted">Página {pagina} de {paginas} · {total} equipos</span>
          <button type="button" className="btn-secondary" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>→</button>
        </div>
      )}

      {modal === 'registrar' && (
        <ModalRegistrar tipos={tipos} tipoInicial={tipoInicial} onCerrar={() => setModal(null)} onCreado={cargar} />
      )}
      {modal === 'cuadre' && <ModalCuadre onCerrar={() => setModal(null)} />}
    </div>
  );
}

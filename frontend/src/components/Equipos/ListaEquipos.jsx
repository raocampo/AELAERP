import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Equipos registrados por IMEI/serie: buscador (también con lector o
// cámara), filtros y cuadre con inventario. Las unidades del stock no se
// registran aquí: entran desde Compras o desde Productos (botón IMEI); los
// equipos de clientes, al crear la orden de servicio.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import BotonEscaner from '../shared/BotonEscaner';
import Badge from './Badge';
import ComprasPendientesImei from './ComprasPendientesImei';
import { useImeiPendientesCompras } from './useImeiPendientes';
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
  const puedeRegistrarCompras = puedeGestionar || tienePermiso(usuario?.rol, 'compras.gestionar', usuario?.permisosExtra);
  const [pendientes, recargarPendientes] = useImeiPendientesCompras(puedeRegistrarCompras);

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
        </div>
      </div>

      {puedeGestionar && (
        <div className="eqp-aviso info">
          Las unidades del stock se registran con su IMEI o serie desde <b>Compras</b> (botón «IMEI» en el detalle de la compra) o desde <b>Productos</b> (botón «IMEI» del producto, para el stock que ya tiene).
          Los equipos de los clientes se registran al crear la orden de servicio.
        </div>
      )}

      {pendientes?.unidadesFaltantes > 0 && (
        <div className="eqp-aviso eqp-fila" style={{ justifyContent: 'space-between', gap: 10 }}>
          <span>
            ⚠ <b>{pendientes.unidadesFaltantes}</b> equipo(s) de {pendientes.compras.length} compra(s) aún no tienen su IMEI / serie registrado
            {pendientes.compras.some((c) => c.origen === 'BUZON_SRI') ? ' (incluye compras del buzón del SRI)' : ''}.
          </span>
          <AccionEscritura type="button" className="btn-primary" onClick={() => setModal('pendientes')}>Registrar IMEI</AccionEscritura>
        </div>
      )}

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

      {modal === 'cuadre' && <ModalCuadre onCerrar={() => setModal(null)} />}
      {modal === 'pendientes' && (
        <ComprasPendientesImei
          onCerrar={() => { setModal(null); recargarPendientes(); }}
          onCambio={() => { cargar(); recargarPendientes(); }}
        />
      )}
    </div>
  );
}

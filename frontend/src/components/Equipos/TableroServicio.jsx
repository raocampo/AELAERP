import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Tablero del taller: órdenes por estado en pestañas (2026-12-20; antes eran
// columnas que no cabían en la pantalla), búsqueda y acceso a las cerradas.
// Cada tarjeta abre el detalle de la orden.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import BotonEscaner from '../shared/BotonEscaner';
import Badge from './Badge';
import ConsultaGarantia from './ConsultaGarantia';
import { COLUMNAS_TABLERO, ESTADOS_ORDEN, TIPOS_ORDEN, descripcionEquipo, fecha, dinero } from './equiposUtils';
import './Equipos.css';
import MenuSecciones from '../Layout/MenuSecciones';

const PESTANA_KEY = 'aela_taller_pestana';
const leerPestana = () => { try { return localStorage.getItem(PESTANA_KEY) || 'TODAS'; } catch { return 'TODAS'; } };

function Tarjeta({ o, onAbrir, conEstado = false }) {
  const vencida = o.fechaPromesa && new Date(o.fechaPromesa) < new Date() && !['LISTO', 'NO_REPARADO'].includes(o.estado);
  return (
    <div className={`eqp-orden p-${o.prioridad}`} onClick={onAbrir} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onAbrir(); }}>
      <div className="eqp-fila" style={{ justifyContent: 'space-between' }}>
        <span className="eqp-orden-num">N.° {o.numero}</span>
        {conEstado ? <Badge mapa={ESTADOS_ORDEN} valor={o.estado} /> : <span className="eqp-muted">{TIPOS_ORDEN[o.tipo]}</span>}
      </div>
      <div>{descripcionEquipo(o.equipo)}</div>
      <div className="eqp-muted eqp-mono">{o.equipo?.identificadorPrincipal}</div>
      <div className="eqp-muted">{o.cliente?.razonSocial}</div>
      <div className="eqp-muted" style={{ marginTop: 4 }}>{o.fallaReportada?.slice(0, 80)}</div>
      <div className="eqp-fila" style={{ justifyContent: 'space-between', marginTop: 6 }}>
        <span className="eqp-muted">{o.tecnicoNombre ? `🔧 ${o.tecnicoNombre}` : 'Sin técnico'}</span>
        {o.totales?.total > 0 && <span className="eqp-muted">{dinero(o.totales.total)}</span>}
      </div>
      {o.fechaPromesa && <div className={`eqp-muted`} style={vencida ? { color: '#b91c1c', fontWeight: 600 } : undefined}>Promesa: {fecha(o.fechaPromesa)}</div>}
    </div>
  );
}

export default function TableroServicio() {
  const navigate = useNavigate();
  const { usuario } = useAuth();
  const puedeRecibir = tienePermiso(usuario?.rol, 'servicio.recepcion', usuario?.permisosExtra);
  const [ordenes, setOrdenes] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [tecnicos, setTecnicos] = useState([]);
  const [q, setQ] = useState('');
  const [tecnicoId, setTecnicoId] = useState('');
  // Pestaña: 'TODAS' (abiertas), un estado abierto, 'ENTREGADO' o 'ANULADA'.
  const [pestana, setPestanaEstado] = useState(leerPestana);
  const setPestana = (p) => { setPestanaEstado(p); try { localStorage.setItem(PESTANA_KEY, p); } catch { /* sin almacenamiento */ } };
  const cerradas = ['ENTREGADO', 'ANULADA'].includes(pestana);
  // En el celular la barra se desplaza: la pestaña elegida queda a la vista.
  const barraPestanas = useRef(null);
  useEffect(() => {
    barraPestanas.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [pestana]);
  const vista = cerradas ? pestana : 'abiertas';
  const [cargando, setCargando] = useState(true);
  const [consulta, setConsulta] = useState(false);

  const cargar = useCallback(() => {
    setCargando(true);
    const params = { q: q || undefined, tecnicoId: tecnicoId || undefined };
    if (vista === 'abiertas') params.abiertas = '1';
    else params.estado = vista;
    Promise.all([
      api.get('/servicio-tecnico/ordenes', { params }),
      api.get('/servicio-tecnico/resumen'),
    ])
      .then(([o, r]) => { setOrdenes(o.data.data || []); setResumen(r.data.data); })
      .catch((e) => toast.error(e.response?.data?.mensaje || 'No se pudo cargar el taller'))
      .finally(() => setCargando(false));
  }, [q, tecnicoId, vista]);

  useEffect(() => {
    const t = setTimeout(cargar, 300);
    return () => clearTimeout(t);
  }, [cargar]);
  useEffect(() => {
    api.get('/servicio-tecnico/tecnicos').then((r) => setTecnicos(r.data.data || [])).catch(() => {});
  }, []);

  // Conteos de las pestañas: del resumen del taller; con búsqueda o técnico
  // filtrado, de las órdenes que se ven.
  const filtrando = !cerradas && Boolean(q || tecnicoId);
  const contar = (estado) => (filtrando
    ? ordenes.filter((o) => o.estado === estado).length
    : Number(resumen?.porEstado?.[estado] || 0));
  const totalAbiertas = COLUMNAS_TABLERO.reduce((t, e) => t + contar(e), 0);
  const visibles = cerradas || pestana === 'TODAS' ? ordenes : ordenes.filter((o) => o.estado === pestana);

  return (
    <div className="eqp-page" style={{ maxWidth: 1600 }}>
      <div className="eqp-header">
        <div>
          <h1>🛠️ Órdenes de servicio</h1>
          <p>Recepción, diagnóstico, reparación y entrega de equipos de clientes.</p>
        </div>
        <div className="eqp-acciones">
          <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico/repuestos')}>📦 Repuestos pendientes</button>
          <button type="button" className="btn-secondary" onClick={() => setConsulta(true)}>🔎 Consultar garantía</button>
          {puedeRecibir && <AccionEscritura type="button" className="btn-primary" onClick={() => navigate('/servicio-tecnico/nueva')}>+ Nueva orden de servicio</AccionEscritura>}
        </div>
      </div>
      {consulta && <ConsultaGarantia puedeRecibir={puedeRecibir} onCerrar={() => setConsulta(false)} />}

      {resumen?.abandonados > 0 && (
        <div className="eqp-aviso">
          {resumen.abandonados} equipo(s) listos o no reparados llevan más de {resumen.diasAbandono} días sin retirarse.
        </div>
      )}

      <div className="eqp-filtros">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="N.° de orden, cliente, cédula, IMEI/serie o modelo" />
        <BotonEscaner texto="" continuo={false} titulo="Leer IMEI o serie" onCodigo={(c) => setQ(c)} />
        <select value={tecnicoId} onChange={(e) => setTecnicoId(e.target.value)}>
          <option value="">Todos los técnicos</option>
          {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select>
      </div>

      <MenuSecciones>
        <div className="eqp-pestanas" role="tablist" aria-label="Estados de las órdenes" ref={barraPestanas}>
          <button type="button" role="tab" aria-selected={pestana === 'TODAS'} className={pestana === 'TODAS' ? 'activa' : ''} onClick={() => setPestana('TODAS')}>
            Todas abiertas <span className="eqp-pestana-n">{totalAbiertas}</span>
          </button>
          {COLUMNAS_TABLERO.map((estado) => {
            const n = contar(estado);
            return (
              <button key={estado} type="button" role="tab" aria-selected={pestana === estado}
                className={`${pestana === estado ? 'activa' : ''} ${n === 0 ? 'vacia' : ''} c-${ESTADOS_ORDEN[estado]?.color || 'gris'}`}
                onClick={() => setPestana(estado)}>
                {ESTADOS_ORDEN[estado]?.label || estado} <span className="eqp-pestana-n">{n}</span>
              </button>
            );
          })}
          <span className="eqp-pestanas-sep" aria-hidden="true" />
          <button type="button" role="tab" aria-selected={pestana === 'ENTREGADO'} className={pestana === 'ENTREGADO' ? 'activa' : ''} onClick={() => setPestana('ENTREGADO')}>Entregadas</button>
          <button type="button" role="tab" aria-selected={pestana === 'ANULADA'} className={pestana === 'ANULADA' ? 'activa' : ''} onClick={() => setPestana('ANULADA')}>Anuladas</button>
        </div>
      </MenuSecciones>

      {vista === 'abiertas' ? (
        cargando && !visibles.length ? <div className="eqp-vacio">Cargando…</div>
          : visibles.length === 0 ? (
            <div className="eqp-card eqp-vacio">
              {pestana === 'TODAS' ? 'No hay órdenes abiertas.' : `No hay órdenes en «${ESTADOS_ORDEN[pestana]?.label || pestana}».`}
            </div>
          ) : (
            <div className="eqp-grid-ordenes">
              {visibles.map((o) => (
                <Tarjeta key={o.id} o={o} conEstado={pestana === 'TODAS'} onAbrir={() => navigate(`/servicio-tecnico/${o.id}`)} />
              ))}
            </div>
          )
      ) : (
        <div className="eqp-card" style={{ padding: 0, overflowX: 'auto' }}>
          {cargando ? <div className="eqp-vacio">Cargando…</div> : ordenes.length === 0 ? <div className="eqp-vacio">No hay órdenes.</div> : (
            <table className="eqp-tabla">
              <thead><tr><th>N.°</th><th>Cliente</th><th>Equipo</th><th className="eqp-ocultar-movil">Tipo</th><th>Estado</th><th className="eqp-ocultar-movil">Cerrada</th></tr></thead>
              <tbody>
                {ordenes.map((o) => (
                  <tr key={o.id} className="eqp-click" onClick={() => navigate(`/servicio-tecnico/${o.id}`)}>
                    <td>{o.numero}</td><td>{o.cliente?.razonSocial}</td>
                    <td>{descripcionEquipo(o.equipo)}<div className="eqp-muted eqp-mono">{o.equipo?.identificadorPrincipal}</div></td>
                    <td className="eqp-ocultar-movil">{TIPOS_ORDEN[o.tipo]}</td>
                    <td><Badge mapa={ESTADOS_ORDEN} valor={o.estado} /></td>
                    <td className="eqp-ocultar-movil">{fecha(o.entregadoEn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

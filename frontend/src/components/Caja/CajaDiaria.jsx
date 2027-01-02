import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import SelectorPuntoVenta from '../shared/SelectorPuntoVenta';
import { formatFechaCorta, hoyLocal } from '../../utils/fecha';
import { guardarParaSincronizar } from '../../utils/syncQueue';
import { guardarEnCache, leerDeCache, listarOperaciones } from '../../utils/offlineDB';
import { esErrorDeRed, claveCacheEmpresa } from '../../utils/offlineUtils';
import './CajaDiaria.css';
import MenuSecciones from '../Layout/MenuSecciones';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import ArqueoDenominaciones from './ArqueoDenominaciones';
import denominaciones from '../../../../shared/denominacionesCaja.json';
import FaltantesCaja from './FaltantesCaja';

const MOVIMIENTO_INICIAL = {
  tipo: 'INGRESO',
  monto: '',
  categoria: 'MANUAL',
  descripcion: '',
  referencia: '',
};

const ESTADOS_TABLERO = { ABIERTA: 'Abierta', CERRADA: 'Cerrada', SIN_MOVIMIENTOS: 'Sin movimientos' };

// Modo sin conexión: la última caja vista se guarda 7 días en este equipo.
const TTL_CACHE_CAJA = 7 * 24 * 3600;
const claveCacheCaja = (fecha) => claveCacheEmpresa(`caja:${localStorage.getItem('aela_caja_activa') || 'general'}:${fecha}`);

export default function CajaDiaria() {
  // Sucursales fase 2: con el módulo activo, cada caja física tiene su caja
  // diaria. La de este navegador se elige con el selector (se envía en la
  // cabecera X-Caja-Id); «Todas las cajas» muestra el tablero del día.
  const { sistema } = useAuth();
  const porCaja = Boolean(sistema?.sucursalesHabilitado);
  const [detalle, setDetalle] = useState({});
  // Otra caja elegida en el tablero para cerrarla con conteo.
  const [otraCaja, setOtraCaja] = useState(null);
  const [versionDif, setVersionDif] = useState(0);
  const [cajaFisicaId, setCajaFisicaId] = useState(null);
  const [tablero, setTablero] = useState(null);
  // new Date().toISOString() siempre serializa en UTC, sin importar la zona
  // del navegador — a partir de ~19:00 hora Ecuador ya cae en el día
  // siguiente. hoyLocal() usa los componentes locales del navegador (que si
  // el usuario está en Ecuador, ya son la hora correcta) en vez de UTC.
  const [fecha, setFecha] = useState(hoyLocal());
  const [tab, setTab] = useState('apertura');
  const [resumen, setResumen] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [movimientoForm, setMovimientoForm] = useState(MOVIMIENTO_INICIAL);
  const [apertura, setApertura] = useState({ montoApertura: '', observacionesApertura: '' });
  const [observacionCierre, setObservacionCierre] = useState('');
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  // Sin conexión: datos guardados (o null) y lo registrado que falta enviar.
  const [sinConexion, setSinConexion] = useState(null);
  const [pendientesCaja, setPendientesCaja] = useState([]);

  const cargarPendientes = useCallback(() => {
    listarOperaciones()
      .then((ops) => setPendientesCaja(ops.filter((o) => String(o.entidad).startsWith('caja_') && o.estado === 'pendiente')))
      .catch(() => setPendientesCaja([]));
  }, []);

  const aplicarDatos = (data, hist) => {
    setResumen(data);
    setHistorial(hist);
  };

  const cargar = useCallback(async () => {
    setCargando(true);
    cargarPendientes();
    try {
      const [resumenRes, historialRes] = await Promise.all([
        api.get('/caja/resumen', { params: { fecha } }),
        api.get('/caja/historial'),
      ]);
      const data = resumenRes.data?.data || null;
      const hist = historialRes.data?.data || [];
      aplicarDatos(data, hist);
      setSinConexion(null);
      guardarEnCache(claveCacheCaja(fecha), { resumen: data, historial: hist }, TTL_CACHE_CAJA).catch(() => {});
    } catch (error) {
      if (esErrorDeRed(error)) {
        const guardado = await leerDeCache(claveCacheCaja(fecha)).catch(() => null);
        setSinConexion({ guardado: Boolean(guardado) });
        if (guardado) aplicarDatos(guardado.resumen, guardado.historial || []);
        else { setResumen(null); setHistorial([]); }
      } else {
        toast.error(error.response?.data?.mensaje || 'No se pudo cargar la caja diaria');
      }
    } finally {
      setCargando(false);
    }
    // cajaFisicaId: al cambiar de caja en el selector se recarga (la caja va
    // en la cabecera X-Caja-Id, que lee localStorage en cada petición).
  }, [fecha, cajaFisicaId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Al volver la conexión y enviarse lo pendiente, mostrar los datos reales.
  useEffect(() => {
    const alSincronizar = () => cargar();
    window.addEventListener('aela:sync-complete', alSincronizar);
    window.addEventListener('aela:sync-encolado', cargarPendientes);
    return () => {
      window.removeEventListener('aela:sync-complete', alSincronizar);
      window.removeEventListener('aela:sync-encolado', cargarPendientes);
    };
  }, [cargar, cargarPendientes]);

  /** Sin conexión: guarda la operación en este equipo para enviarla después. */
  const guardarSinConexion = async (url, body, entidad, descripcion) => {
    await guardarParaSincronizar(url, { body, entidad, descripcion });
    toast.success('Sin conexión: quedó guardado en este equipo y se enviará al volver el internet.', { duration: 6000 });
    cargarPendientes();
  };

  const cargarTablero = useCallback(async () => {
    try {
      const { data } = await api.get('/caja/tablero', { params: { fecha } });
      setTablero(data?.data || null);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo cargar el tablero de cajas');
    }
  }, [fecha]);

  useEffect(() => {
    if (tab === 'tablero') cargarTablero();
  }, [tab, cargarTablero]);

  const cerrarDesdeTablero = (item) => {
    setOtraCaja(item);
    setDetalle({});
    setTab('cierre');
  };

  const registrarApertura = async (e) => {
    e.preventDefault();
    setGuardando(true);
    const body = {
      fecha,
      montoApertura: Number(apertura.montoApertura || 0),
      observacionesApertura: apertura.observacionesApertura || undefined,
    };
    try {
      await api.post('/caja/apertura', body);
      toast.success('Apertura de caja registrada');
      setApertura({ montoApertura: '', observacionesApertura: '' });
      await cargar();
    } catch (error) {
      if (esErrorDeRed(error)) {
        await guardarSinConexion('/caja/apertura', body, 'caja_apertura',
          `Apertura ${formatFechaCorta(fecha)} · $${body.montoApertura.toFixed(2)}`);
        setApertura({ montoApertura: '', observacionesApertura: '' });
      } else {
        toast.error(error.response?.data?.mensaje || 'No se pudo registrar la apertura');
      }
    } finally {
      setGuardando(false);
    }
  };

  const registrarMovimiento = async (e) => {
    e.preventDefault();
    setGuardando(true);
    // La llave evita duplicarlo si se reintenta (ver POST /caja/movimientos).
    const body = {
      ...movimientoForm,
      fecha,
      monto: Number(movimientoForm.monto || 0),
      idempotencyKey: crypto.randomUUID(),
    };
    try {
      await api.post('/caja/movimientos', body);
      toast.success('Movimiento de caja registrado');
      setMovimientoForm(MOVIMIENTO_INICIAL);
      await cargar();
    } catch (error) {
      if (esErrorDeRed(error)) {
        await guardarSinConexion('/caja/movimientos', body, 'caja_movimiento',
          `${body.tipo === 'INGRESO' ? 'Ingreso' : 'Egreso'} $${body.monto.toFixed(2)}${body.descripcion ? ` · ${body.descripcion}` : ''}`);
        setMovimientoForm(MOVIMIENTO_INICIAL);
      } else {
        toast.error(error.response?.data?.mensaje || 'No se pudo registrar el movimiento');
      }
    } finally {
      setGuardando(false);
    }
  };

  const sumar = (grupo) => denominaciones
    .filter((d) => d.grupo === grupo)
    .reduce((s, d) => s + (detalle[d.clave] > 0 ? detalle[d.clave] * d.centavos : 0), 0) / 100;
  const contado = { billetes: sumar('Billetes'), monedas: sumar('Monedas') };
  contado.total = contado.billetes + contado.monedas;

  const registrarCierre = async (e) => {
    e.preventDefault();
    if (!window.confirm(`Contó $${contado.total.toFixed(2)} en efectivo. El conteo se guarda una sola vez y no podrá cambiarse. ¿Cerrar la caja?`)) return;
    setGuardando(true);
    try {
      await api.post('/caja/cierre', {
        fecha,
        arqueo: detalle,
        ...(otraCaja ? (otraCaja.id ? { cajaDiariaId: otraCaja.id } : { cajaFisicaId: otraCaja.cajaFisicaId }) : {}),
        observacionesCierre: observacionCierre || undefined,
      });
      toast.success('Caja cerrada correctamente');
      setOtraCaja(null);
      setDetalle({});
      setObservacionCierre('');
      setVersionDif((v) => v + 1);
      await cargar();
    } catch (error) {
      toast.error(esErrorDeRed(error)
        ? 'El cierre de caja necesita conexión: el servidor debe sumar todas las ventas del día. Inténtelo al volver el internet.'
        : (error.response?.data?.mensaje || 'No se pudo cerrar la caja'));
    } finally {
      setGuardando(false);
    }
  };

  const caja = resumen?.caja;
  const datos = resumen?.resumen;
  const movimientos = resumen?.movimientos || [];
  const cerrada = !otraCaja && caja?.estado === 'CERRADA';
  const descargarActa = async (item) => {
    try {
      const { data } = await api.get(`/caja/${item.id}/acta.pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `acta-caja-${item.id}.pdf`;
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      toast.error('No se pudo generar el acta.');
    }
  };
  const tabs = [
    { key: 'apertura', label: 'Apertura' },
    { key: 'movimiento', label: 'Movimiento manual' },
    { key: 'cierre', label: 'Cierre' },
    { key: 'movimientos', label: 'Movimientos del día' },
    { key: 'historial', label: 'Historial reciente' },
    ...(porCaja ? [{ key: 'tablero', label: 'Todas las cajas' }] : []),
  ];

  return (
    <div className="cash-page">
      <div className="cash-header">
        <div>
          <h1>Caja Diaria{porCaja && caja?.nombreCaja ? ` — ${caja.nombreCaja}` : ''}</h1>
          <p>Controla apertura, ventas del día, movimientos manuales y cierre operativo.</p>
        </div>
        <div className="cash-header-acciones">
          <SelectorPuntoVenta onChange={(p) => setCajaFisicaId(p?.id ?? null)} />
          <input type="date" value={fecha} onChange={(e) => { setFecha(e.target.value); setOtraCaja(null); setDetalle({}); }} />
        </div>
      </div>

      {sinConexion && (
        <div className="cash-offline" role="status">
          <strong>Sin conexión.</strong>{' '}
          {sinConexion.guardado
            ? 'Se muestran los últimos datos guardados en este equipo; pueden no incluir lo más reciente.'
            : 'No hay datos guardados de esta caja para esta fecha.'}{' '}
          Puede registrar la apertura y movimientos: se enviarán al volver el internet. El cierre necesita conexión.
        </div>
      )}
      {pendientesCaja.length > 0 && (
        <div className="cash-offline cash-offline--pendientes" role="status">
          <strong>{pendientesCaja.length} registrado(s) sin conexión, pendiente(s) de enviar:</strong>
          <ul>
            {pendientesCaja.map((op) => <li key={op.id}>{op.descripcion}</li>)}
          </ul>
        </div>
      )}

      <FaltantesCaja version={versionDif} onCambio={cargar} />

      {cargando ? (
        <div className="cash-empty">Cargando caja...</div>
      ) : (
        <>
          <div className="cash-kpis">
            <div className="cash-kpi"><span>Apertura</span><strong>${Number(datos?.montoApertura || 0).toFixed(2)}</strong></div>
            <div className="cash-kpi"><span>Ventas</span><strong>${Number(datos?.totalVentas || 0).toFixed(2)}</strong></div>
            <div className="cash-kpi"><span>Ingresos</span><strong>${Number(datos?.ingresosManuales || 0).toFixed(2)}</strong></div>
            <div className="cash-kpi"><span>Egresos</span><strong>${Number(datos?.egresosManuales || 0).toFixed(2)}</strong></div>
            <div className="cash-kpi"><span>Esperado</span><strong>{datos && datos.totalEsperado === null ? 'Al cerrar' : `$${Number(datos?.totalEsperado || 0).toFixed(2)}`}</strong></div>
            <div className="cash-kpi"><span>Estado</span><strong>{caja?.estado || 'ABIERTA'}</strong></div>
            {datos?.diferenciaCierre !== null && datos?.diferenciaCierre !== undefined && (() => {
              const diff = Number(datos.diferenciaCierre);
              const label = diff > 0 ? 'Sobrante' : diff < 0 ? 'Faltante' : 'Cuadrado';
              const color = diff > 0 ? '#16a34a' : diff < 0 ? '#dc2626' : '#2563eb';
              return (
                <div className="cash-kpi">
                  <span>{label}</span>
                  <strong style={{ color }}>${Math.abs(diff).toFixed(2)}</strong>
                </div>
              );
            })()}
          </div>

          <section className="cash-card">
            <MenuSecciones>
              <div className="cash-tabs">
                {tabs.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={tab === item.key ? 'active' : ''}
                    onClick={() => setTab(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </MenuSecciones>

            {tab === 'apertura' && (
              <>
                <h2>Apertura</h2>
                {!caja?.aperturaRegistrada ? (
                  <form className="cash-form" onSubmit={registrarApertura}>
                    <label>
                      <span>Monto de apertura</span>
                      <input type="number" min="0" step="0.01" value={apertura.montoApertura} onChange={(e) => setApertura((prev) => ({ ...prev, montoApertura: e.target.value }))} required />
                    </label>
                    <label>
                      <span>Observación</span>
                      <textarea rows="3" value={apertura.observacionesApertura} onChange={(e) => setApertura((prev) => ({ ...prev, observacionesApertura: e.target.value }))} />
                    </label>
                    <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>Registrar apertura</AccionEscritura>
                  </form>
                ) : (
                  <div className="cash-status">
                    <strong>Apertura registrada</strong>
                    <span>${Number(caja?.montoApertura || 0).toFixed(2)}</span>
                    {caja?.observacionesApertura && <p>{caja.observacionesApertura}</p>}
                  </div>
                )}
              </>
            )}

            {tab === 'movimiento' && (
              <>
                <h2>Movimiento manual</h2>
                <form className="cash-form" onSubmit={registrarMovimiento}>
                  <label>
                    <span>Tipo</span>
                    <select value={movimientoForm.tipo} onChange={(e) => setMovimientoForm((prev) => ({ ...prev, tipo: e.target.value }))}>
                      <option value="INGRESO">Ingreso</option>
                      <option value="EGRESO">Egreso</option>
                    </select>
                  </label>
                  <label>
                    <span>Monto</span>
                    <input type="number" min="0.01" step="0.01" value={movimientoForm.monto} onChange={(e) => setMovimientoForm((prev) => ({ ...prev, monto: e.target.value }))} required />
                  </label>
                  <label>
                    <span>Categoría</span>
                    <input value={movimientoForm.categoria} onChange={(e) => setMovimientoForm((prev) => ({ ...prev, categoria: e.target.value }))} />
                  </label>
                  <label>
                    <span>Referencia</span>
                    <input value={movimientoForm.referencia} onChange={(e) => setMovimientoForm((prev) => ({ ...prev, referencia: e.target.value }))} />
                  </label>
                  <label>
                    <span>Descripción</span>
                    <textarea rows="3" value={movimientoForm.descripcion} onChange={(e) => setMovimientoForm((prev) => ({ ...prev, descripcion: e.target.value }))} required />
                  </label>
                  <AccionEscritura type="submit" className="btn-secondary" disabled={guardando || caja?.estado === 'CERRADA'}>
                    Registrar movimiento
                  </AccionEscritura>
                </form>
              </>
            )}

            {tab === 'cierre' && (
              <>
                <h2>Cierre{otraCaja ? ` — ${otraCaja.nombre}` : ''}</h2>
                {otraCaja && (
                  <button type="button" className="btn-secondary" onClick={() => { setOtraCaja(null); setDetalle({}); }}>Volver a mi caja</button>
                )}
                <form className="cash-form" onSubmit={registrarCierre}>
                  {!cerrada && <p className="cash-note">Cuente el efectivo y registre cuántos billetes y monedas hay. El total esperado se muestra al cerrar.</p>}
                  <div className={cerrada ? undefined : 'cierre-grid'}>
                    {!cerrada && <ArqueoDenominaciones detalle={detalle} onChange={setDetalle} />}
                    <div className={cerrada ? 'cash-form' : 'cierre-resumen'}>
                      {!cerrada && (
                        <>
                          <p className="cierre-total" aria-live="polite">Efectivo contado<strong>${contado.total.toFixed(2)}</strong></p>
                          <dl className="cierre-desglose">
                            <dt>Billetes</dt><dd>${contado.billetes.toFixed(2)}</dd>
                            <dt>Monedas</dt><dd>${contado.monedas.toFixed(2)}</dd>
                          </dl>
                          <label>
                            <span>Observación</span>
                            <textarea rows="3" value={observacionCierre} onChange={(e) => setObservacionCierre(e.target.value)} />
                          </label>
                        </>
                      )}
                      {!otraCaja && datos?.diferenciaCierre !== null && datos?.diferenciaCierre !== undefined && (() => {
                        const diff = Number(datos.diferenciaCierre);
                        const label = diff > 0 ? 'Sobrante' : diff < 0 ? 'Faltante' : 'Cuadrado';
                        const color = diff > 0 ? '#16a34a' : diff < 0 ? '#dc2626' : '#2563eb';
                        return (
                          <p className="cash-note" style={{ color, fontWeight: 600 }}>
                            {label} registrado: ${Math.abs(diff).toFixed(2)}
                          </p>
                        );
                      })()}
                      <AccionEscritura type="submit" className="btn-primary" disabled={guardando || cerrada}>
                        {cerrada ? 'Caja cerrada' : 'Cerrar caja'}
                      </AccionEscritura>
                      {cerrada && (
                        <button type="button" className="btn-secondary" onClick={() => descargarActa(caja)}>Acta en PDF</button>
                      )}
                    </div>
                  </div>
                </form>
              </>
            )}

            {tab === 'movimientos' && (
              <>
                <h2>Movimientos del día</h2>
                <div className="cash-table-wrap">
                  <table className="cash-table">
                    <thead>
                      <tr>
                        <th>Hora</th>
                        <th>Tipo</th>
                        <th>Descripción</th>
                        <th>Monto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movimientos.map((movimiento) => (
                        <tr key={movimiento.id}>
                          <td>{new Date(movimiento.createdAt).toLocaleTimeString('es-EC')}</td>
                          <td>{movimiento.tipo}</td>
                          <td>{movimiento.descripcion || movimiento.referencia || 'Movimiento'}</td>
                          <td>${Number(movimiento.monto || 0).toFixed(2)}</td>
                        </tr>
                      ))}
                      {movimientos.length === 0 && (
                        <tr><td colSpan="4" className="cash-empty">No hay movimientos registrados para este día.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {tab === 'historial' && (
              <>
                <h2>Historial reciente</h2>
                <div className="cash-table-wrap">
                  <table className="cash-table">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        {porCaja && <th>Caja</th>}
                        <th>Estado</th>
                        <th>Apertura</th>
                        <th>Cierre</th>
                        <th>Acta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historial.map((item) => (
                        <tr key={item.id}>
                          <td>{formatFechaCorta(item.fechaOperacion)}</td>
                          {porCaja && <td>{item.nombreCaja || item.cajaFisica?.nombre || 'Caja general'}</td>}
                          <td>{item.estado}</td>
                          <td>${Number(item.montoApertura || 0).toFixed(2)}</td>
                          <td>{item.montoCierreReal === null || item.montoCierreReal === undefined ? 'Pendiente' : `$${Number(item.montoCierreReal).toFixed(2)}`}</td>
                          <td>{item.estado === 'CERRADA' ? <button type="button" className="btn-secondary" onClick={() => descargarActa(item)}>PDF</button> : '—'}</td>
                        </tr>
                      ))}
                      {historial.length === 0 && (
                        <tr><td colSpan={porCaja ? 6 : 5} className="cash-empty">Sin historial disponible.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {tab === 'tablero' && (
              <>
                <h2>Todas las cajas del día</h2>
                {!tablero ? (
                  <div className="cash-empty">Cargando…</div>
                ) : (
                  <>
                    <div className="cash-kpis">
                      <div className="cash-kpi"><span>Ventas (todas)</span><strong>${tablero.totales.totalVentas.toFixed(2)}</strong></div>
                      <div className="cash-kpi"><span>Efectivo esperado</span><strong>{tablero.totales.totalEsperado === null ? 'Al cerrar' : `$${tablero.totales.totalEsperado.toFixed(2)}`}</strong></div>
                      <div className="cash-kpi"><span>Abiertas</span><strong>{tablero.totales.abiertas}</strong></div>
                      <div className="cash-kpi"><span>Cerradas</span><strong>{tablero.totales.cerradas}</strong></div>
                    </div>
                    <div className="cash-table-wrap">
                      <table className="cash-table">
                        <thead>
                          <tr>
                            <th>Caja</th>
                            <th>Estado</th>
                            <th>Abrió</th>
                            <th>Ventas</th>
                            <th>Esperado</th>
                            <th>Diferencia</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {tablero.cajas.map((item) => {
                            const dif = item.resumen.diferenciaCierre;
                            return (
                              <tr key={`${item.id ?? 'f'}-${item.cajaFisicaId ?? 'g'}`}>
                                <td>{item.nombre}</td>
                                <td>{ESTADOS_TABLERO[item.estado] || item.estado}</td>
                                <td>{item.usuarioApertura?.nombre || '—'}</td>
                                <td>${Number(item.resumen.totalVentas || 0).toFixed(2)}</td>
                                <td>{item.resumen.totalEsperado === null ? 'Al cerrar' : `$${Number(item.resumen.totalEsperado || 0).toFixed(2)}`}</td>
                                <td style={{ color: dif > 0 ? '#16a34a' : dif < 0 ? '#dc2626' : undefined }}>
                                  {dif === null || dif === undefined ? '—' : `${dif > 0 ? '+' : ''}${Number(dif).toFixed(2)}`}
                                </td>
                                <td>
                                  {item.estado === 'ABIERTA' && (
                                    <AccionEscritura type="button" className="btn-secondary" disabled={guardando} onClick={() => cerrarDesdeTablero(item)}>
                                      Cerrar
                                    </AccionEscritura>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          {tablero.cajas.length === 0 && (
                            <tr><td colSpan="7" className="cash-empty">No hay cajas para este día.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

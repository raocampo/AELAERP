import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Detalle de un trade-in: quién entregó el equipo, revisión, consulta de
// IMEI, saldo y en qué facturas se usó; acta en PDF, liquidación de compra,
// fotos y anulación.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import Badge from './Badge';
import { CONDICIONES, ESTADOS_EQUIPO, dinero, fecha } from './equiposUtils';
import { ESTADOS_TRADEIN, RESPUESTAS_REVISION, abrirActaTradeIn, subirFotosTradeIn, urlFotoTradeIn } from './tradeInUtils';
import './Equipos.css';

function Fotos({ t, puedeEditar, onCambio }) {
  const [urls, setUrls] = useState({});
  const [subiendo, setSubiendo] = useState(false);
  const [ampliada, setAmpliada] = useState(null);
  const cache = useRef({});
  useEffect(() => {
    for (const f of t.fotos || []) {
      if (cache.current[f.id]) continue;
      cache.current[f.id] = 'cargando';
      urlFotoTradeIn(f.id).then((u) => {
        cache.current[f.id] = u;
        setUrls((prev) => ({ ...prev, [f.id]: u }));
      }).catch(() => { delete cache.current[f.id]; });
    }
  }, [t.fotos]);
  useEffect(() => () => Object.values(cache.current).forEach((u) => { if (u && u !== 'cargando') URL.revokeObjectURL(u); }), []);

  const subir = async (lista) => {
    if (!lista.length) return;
    setSubiendo(true);
    const n = await subirFotosTradeIn(t.id, lista);
    setSubiendo(false);
    if (n) toast.success(`${n} foto(s) guardada(s)`); else toast.error('No se pudo subir la foto');
    onCambio();
  };
  const borrar = async (f) => {
    if (!window.confirm('¿Eliminar esta foto?')) return;
    try {
      await api.delete(`/trade-in/fotos/${f.id}`);
      onCambio();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo eliminar');
    }
  };
  return (
    <div className="eqp-card">
      <h2>Fotos del equipo</h2>
      {puedeEditar && (
        <label className="btn-secondary" style={{ cursor: 'pointer', display: 'inline-block', marginBottom: 10 }}>
          {subiendo ? 'Subiendo…' : '📷 Agregar fotos'}
          <input type="file" accept="image/*" multiple capture="environment" style={{ display: 'none' }} disabled={subiendo}
            onChange={(e) => { subir(Array.from(e.target.files || [])); e.target.value = ''; }} />
        </label>
      )}
      {(t.fotos || []).length === 0 ? <p className="eqp-muted">Sin fotos.</p> : (
        <div className="eqp-fotos">
          {t.fotos.map((f) => (
            <figure key={f.id}>
              {urls[f.id] ? <img src={urls[f.id]} alt="" onClick={() => setAmpliada(urls[f.id])} style={{ cursor: 'zoom-in' }} /> : <div className="eqp-foto-cargando">…</div>}
              <figcaption className="eqp-muted">{fecha(f.createdAt, true)}</figcaption>
              {puedeEditar && <AccionEscritura type="button" className="btn-secondary" onClick={() => borrar(f)}>Eliminar</AccionEscritura>}
            </figure>
          ))}
        </div>
      )}
      {ampliada && (
        <div className="eqp-modal-fondo" onClick={() => setAmpliada(null)}>
          <img src={ampliada} alt="" style={{ maxWidth: '95vw', maxHeight: '92vh', borderRadius: 8 }} />
        </div>
      )}
    </div>
  );
}

export default function DetalleTradeIn() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { usuario } = useAuth();
  const puede = (p) => tienePermiso(usuario?.rol, p, usuario?.permisosExtra);
  const [t, setT] = useState(null);
  const [op, setOp] = useState(null);
  const [anulando, setAnulando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [trabajando, setTrabajando] = useState(false);

  const cargar = useCallback(() => {
    api.get(`/trade-in/${id}`)
      .then((r) => setT(r.data.data))
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'Trade-in no encontrado'); navigate('/equipos/trade-in'); });
  }, [id, navigate]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { api.get('/trade-in/opciones').then((r) => setOp(r.data.data)).catch(() => {}); }, []);

  const acta = async () => {
    try { await abrirActaTradeIn(id); } catch { toast.error('No se pudo generar el acta'); }
  };

  const emitirLiquidacion = async () => {
    if (!window.confirm(`Se emitirá una liquidación de compra a nombre de ${t.cliente?.razonSocial} por ${dinero(t.valorAcordado)} (tarifa 0 %, forma de pago 15 compensación) y se enviará al SRI. ¿Continuar?`)) return;
    setTrabajando(true);
    try {
      const r = await api.post(`/trade-in/${id}/liquidacion`);
      toast.success(r.data.mensaje || 'Liquidación emitida');
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo emitir la liquidación');
    } finally {
      setTrabajando(false);
    }
  };

  const anular = async () => {
    if (!motivo.trim()) return toast.error('Indique el motivo');
    setTrabajando(true);
    try {
      const r = await api.post(`/trade-in/${id}/anular`, { motivo });
      toast.success(r.data.mensaje || 'Trade-in anulado');
      setAnulando(false);
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo anular');
    } finally {
      setTrabajando(false);
    }
  };

  if (!t) return <div className="eqp-page"><div className="eqp-vacio">Cargando…</div></div>;

  const anulado = t.estado === 'ANULADO';
  const aprobar = puede('tradein.aprobar');
  const v = t.verificacion || {};
  const d = t.declaracion || {};
  const aplicaciones = (t.aplicaciones || []).filter((a) => !a.anulado);
  const liqVigente = t.liquidacion && !t.liquidacion.anulada;
  const puedeLiquidar = aprobar && !anulado && !liqVigente && op?.liquidacionesHabilitadas && puede('liquidaciones.gestionar');

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <button type="button" className="btn-secondary" onClick={() => navigate('/equipos/trade-in')} style={{ marginBottom: 8 }}>← Trade-in</button>
          <h1>Trade-in N.° {t.numero} <Badge mapa={ESTADOS_TRADEIN} valor={t.estado} /></h1>
          <p className="eqp-muted">{fecha(t.fecha, true)}{t.usuarioNombre ? ` · Recibido por ${t.usuarioNombre}` : ''}</p>
        </div>
        <div className="eqp-acciones">
          <button type="button" className="btn-secondary" onClick={acta}>📄 Acta en PDF</button>
          {puedeLiquidar && <AccionEscritura type="button" className="btn-secondary" disabled={trabajando} onClick={emitirLiquidacion}>Emitir liquidación de compra</AccionEscritura>}
          {aprobar && !anulado && <AccionEscritura type="button" className="btn-secondary" onClick={() => setAnulando(true)}>Anular</AccionEscritura>}
        </div>
      </div>

      {anulado && <div className="eqp-aviso">Anulado{t.motivoAnulacion ? `: ${t.motivoAnulacion}` : ''}. El equipo salió del stock y el saldo del cliente se reversó.</div>}
      {!anulado && t.saldo > 0.009 && (
        <div className="eqp-aviso ok">
          {t.cliente?.razonSocial} tiene <b>{dinero(t.saldo)}</b> a favor. Al facturarle (POS o nueva factura) aparece la opción <b>"Equipo recibido"</b> en las formas de pago.
        </div>
      )}

      <div className="eqp-card">
        <div className="eqp-grid">
          <div className="eqp-dato"><b>Entregado por</b>{t.cliente?.razonSocial || '—'}<div className="eqp-muted">{t.cliente?.identificacion}{t.cliente?.telefono ? ` · ${t.cliente.telefono}` : ''}</div></div>
          <div className="eqp-dato"><b>Valor acordado</b>{dinero(t.valorAcordado)}</div>
          <div className="eqp-dato"><b>Saldo a favor</b>{anulado ? '—' : dinero(t.saldo)}</div>
          <div className="eqp-dato"><b>Destino</b>{t.destino === 'REACONDICIONAMIENTO' ? 'Reacondicionamiento' : 'Stock para la venta'}</div>
          {t.anticipo && <div className="eqp-dato"><b>Anticipo del cliente</b>{t.anticipo.numero}</div>}
          {t.liquidacion && (
            <div className="eqp-dato"><b>Liquidación de compra</b>{t.liquidacion.numeroLiquidacion}
              <div className="eqp-muted">{t.liquidacion.anulada ? 'Anulada' : t.liquidacion.estadoSri}</div>
            </div>
          )}
        </div>
      </div>

      {t.equipo && (
        <div className="eqp-card">
          <h2>Equipo</h2>
          <div className="eqp-grid">
            <div className="eqp-dato"><b>Equipo</b>{[t.equipo.marca, t.equipo.modelo].filter(Boolean).join(' ') || t.producto?.nombre}</div>
            <div className="eqp-dato"><b>IMEI / serie</b><span className="eqp-mono">{t.equipo.identificadorPrincipal}</span></div>
            <div className="eqp-dato"><b>Producto</b>{t.producto ? `${t.producto.codigoPrincipal} — ${t.producto.nombre}` : '—'}</div>
            <div className="eqp-dato"><b>Estado</b><Badge mapa={ESTADOS_EQUIPO} valor={t.equipo.estado} /></div>
            <div className="eqp-dato"><b>Condición</b>{CONDICIONES[t.equipo.condicion] || t.equipo.condicion}{t.equipo.grado ? ` · Grado ${t.equipo.grado}` : ''}</div>
            <div className="eqp-dato"><b>Costo actual</b>{dinero(t.equipo.costo)}{Number(t.equipo.costoReparaciones) > 0 ? <div className="eqp-muted">Incluye {dinero(t.equipo.costoReparaciones)} de reacondicionamiento</div> : null}</div>
          </div>
          <button type="button" className="btn-secondary" style={{ marginTop: 10 }} onClick={() => navigate(`/equipos/${t.equipo.id}`)}>Ver ficha del equipo</button>
        </div>
      )}

      <div className="eqp-card">
        <h2>Uso del saldo</h2>
        {aplicaciones.length === 0 ? <p className="eqp-muted">Todavía no se usa en ninguna factura.</p> : (
          <table className="eqp-tabla">
            <thead><tr><th>Factura</th><th>Fecha</th><th>Cobro</th><th>Valor</th></tr></thead>
            <tbody>
              {aplicaciones.map((a) => (
                <tr key={a.id} className="eqp-click" onClick={() => navigate(`/facturas/${a.facturaId}`)}>
                  <td>{a.numeroFactura || `#${a.facturaId}`}</td><td>{fecha(a.fecha)}</td><td>{a.numero}</td><td>{dinero(a.monto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="eqp-card">
        <h2>Revisión y procedencia</h2>
        <table className="eqp-tabla">
          <tbody>
            {(op?.revision || []).map((r) => (
              <tr key={r.clave}><td>{r.etiqueta}</td><td>{RESPUESTAS_REVISION[t.revision?.[r.clave]] || '—'}</td></tr>
            ))}
          </tbody>
        </table>
        {t.observaciones && <p className="eqp-muted">Observaciones: {t.observaciones}</p>}
        <div className="eqp-grid" style={{ marginTop: 10 }}>
          <div className="eqp-dato"><b>IMEI bloqueado</b>{v.resultado === 'LIMPIO' ? 'No reportado' : v.resultado === 'NO_APLICA' ? 'No aplica' : '—'}<div className="eqp-muted">{v.fuente}{v.referencia ? ` · ${v.referencia}` : ''}</div></div>
          <div className="eqp-dato"><b>Declaración</b>{d.aceptada ? `Aceptada por ${d.nombre} (${d.identificacion})` : '—'}</div>
        </div>
      </div>

      <Fotos t={t} puedeEditar={aprobar && !anulado} onCambio={cargar} />

      {anulando && (
        <div className="eqp-modal-fondo" onClick={() => setAnulando(false)}>
          <div className="eqp-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Anular trade-in N.° {t.numero}</h2>
            <p className="eqp-muted">El equipo sale del stock (su IMEI queda libre), se reversa la entrada al inventario y el saldo del cliente con su asiento. Solo se puede si el saldo no se usó en una venta y el equipo sigue en stock.</p>
            <label className="eqp-campo"><span>Motivo</span>
              <input value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </label>
            <div className="eqp-modal-pie">
              <button type="button" className="btn-secondary" onClick={() => setAnulando(false)}>Cancelar</button>
              <AccionEscritura type="button" className="btn-primary" disabled={trabajando} onClick={anular}>Anular</AccionEscritura>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

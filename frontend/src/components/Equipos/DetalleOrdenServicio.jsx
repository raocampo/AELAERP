// Detalle de una orden de servicio: diagnóstico, presupuesto y aprobación,
// repuestos y mano de obra, cambios de estado, aviso por WhatsApp,
// comprobante de recepción y entrega (cobro en el POS o sin cobro).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import Badge from './Badge';
import {
  ESTADOS_ORDEN, TIPOS_ORDEN, descripcionEquipo, identificadoresTexto, fecha, dinero,
  imprimirComprobanteRecepcion, enlaceWhatsApp,
} from './equiposUtils';
import './Equipos.css';

const ETIQUETA_TRANSICION = {
  EN_DIAGNOSTICO: 'Iniciar diagnóstico',
  ESPERA_APROBACION: 'Enviar presupuesto (espera aprobación)',
  EN_REPARACION: 'Pasar a reparación',
  ESPERA_REPUESTO: 'Espera repuesto',
  LISTO: '✅ Marcar como listo',
  NO_REPARADO: 'No se puede reparar',
  RECIBIDO: 'Volver a recibido',
};

function ItemsEditor({ items, onChange, deshabilitado }) {
  const [busq, setBusq] = useState({ i: null, res: [] });
  const t = useRef(null);
  useEffect(() => () => clearTimeout(t.current), []);
  const set = (i, campo, val) => onChange(items.map((it, j) => (j === i ? { ...it, [campo]: val } : it)));
  const buscar = (i, texto) => {
    set(i, 'descripcion', texto);
    clearTimeout(t.current);
    if (texto.trim().length < 2) { setBusq({ i: null, res: [] }); return; }
    t.current = setTimeout(() => {
      api.get('/productos/buscar', { params: { q: texto.trim() } })
        .then((r) => setBusq({ i, res: r.data?.data || [] }))
        .catch(() => setBusq({ i: null, res: [] }));
    }, 250);
  };
  const elegir = (i, p) => {
    onChange(items.map((it, j) => (j === i ? {
      ...it,
      tipo: p.tipo === 'SERVICIO' || p.inventariable === false ? it.tipo : 'REPUESTO',
      codigoPrincipal: p.codigoPrincipal,
      descripcion: p.nombre,
      precioUnitario: Number(p.precioUnitario) || 0,
      ivaPorcentaje: Number(p.tarifaIva ?? 15),
    } : it)));
    setBusq({ i: null, res: [] });
  };
  const subtotal = items.reduce((s, it) => s + (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0), 0);
  const iva = items.reduce((s, it) => s + (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0) * ((Number(it.ivaPorcentaje) || 0) / 100), 0);

  return (
    <>
      <div style={{ overflowX: 'auto' }}>
        <table className="eqp-tabla eqp-items">
          <thead><tr><th style={{ width: 130 }}>Tipo</th><th>Descripción (busque en el catálogo)</th><th style={{ width: 80 }}>Cant.</th><th style={{ width: 100 }}>Precio</th><th style={{ width: 80 }}>IVA %</th><th style={{ width: 90 }}>Total</th><th /></tr></thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td>
                  <select disabled={deshabilitado} value={it.tipo} onChange={(e) => set(i, 'tipo', e.target.value)} style={{ width: '100%', padding: 6 }}>
                    <option value="REPUESTO">Repuesto</option>
                    <option value="MANO_OBRA">Mano de obra</option>
                  </select>
                </td>
                <td style={{ position: 'relative' }}>
                  <input disabled={deshabilitado} value={it.descripcion} onChange={(e) => buscar(i, e.target.value)} />
                  {it.codigoPrincipal && <small className="eqp-muted">Código {it.codigoPrincipal}</small>}
                  {busq.i === i && busq.res.length > 0 && (
                    <div className="eqp-sugerencias">
                      {busq.res.map((p) => (
                        <button type="button" key={p.id} onClick={() => elegir(i, p)}>
                          <b>{p.codigoPrincipal}</b> — {p.nombre} · {dinero(p.precioUnitario)}{p.inventariable ? ` · stock ${Number(p.stockActual)}` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </td>
                <td><input disabled={deshabilitado} type="number" min="0" step="1" value={it.cantidad} onChange={(e) => set(i, 'cantidad', e.target.value)} /></td>
                <td><input disabled={deshabilitado} type="number" min="0" step="0.01" value={it.precioUnitario} onChange={(e) => set(i, 'precioUnitario', e.target.value)} /></td>
                <td>
                  <select disabled={deshabilitado} value={it.ivaPorcentaje} onChange={(e) => set(i, 'ivaPorcentaje', Number(e.target.value))} style={{ width: '100%', padding: 6 }}>
                    {[0, 5, 15].map((p) => <option key={p} value={p}>{p}%</option>)}
                  </select>
                </td>
                <td>{dinero((Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0))}</td>
                <td>{!deshabilitado && <button type="button" className="btn-secondary" onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!deshabilitado && (
        <div className="eqp-fila" style={{ marginTop: 8 }}>
          <button type="button" className="btn-secondary" onClick={() => onChange([...items, { tipo: 'REPUESTO', descripcion: '', cantidad: 1, precioUnitario: 0, ivaPorcentaje: 15 }])}>+ Repuesto</button>
          <button type="button" className="btn-secondary" onClick={() => onChange([...items, { tipo: 'MANO_OBRA', descripcion: 'Mano de obra', cantidad: 1, precioUnitario: 0, ivaPorcentaje: 15 }])}>+ Mano de obra</button>
        </div>
      )}
      <div className="eqp-totales">
        Subtotal {dinero(subtotal)} · IVA {dinero(iva)} · <b>Total {dinero(subtotal + iva)}</b>
      </div>
    </>
  );
}

function Modal({ titulo, children, onCerrar, onAceptar, aceptar = 'Aceptar', deshabilitado }) {
  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" onClick={(e) => e.stopPropagation()}>
        <h2>{titulo}</h2>
        {children}
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <button type="button" className="btn-primary" disabled={deshabilitado} onClick={onAceptar}>{aceptar}</button>
        </div>
      </div>
    </div>
  );
}

export default function DetalleOrdenServicio() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { usuario, sistema } = useAuth();
  const puede = (p) => tienePermiso(usuario?.rol, p, usuario?.permisosExtra);
  const [orden, setOrden] = useState(null);
  const [form, setForm] = useState(null);
  const [tecnicos, setTecnicos] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [modal, setModal] = useState(null);
  const [datosModal, setDatosModal] = useState({});
  const [clave, setClave] = useState(null);

  const aplicar = useCallback((o) => {
    setOrden(o);
    setForm({
      diagnostico: o.diagnostico || '',
      presupuesto: o.presupuesto ?? '',
      tecnicoId: o.tecnicoId || '',
      prioridad: o.prioridad,
      fechaPromesa: o.fechaPromesa ? String(o.fechaPromesa).slice(0, 10) : '',
      observaciones: o.observaciones || '',
      garantiaServicioDias: o.garantiaServicioDias ?? '',
      items: (o.items || []).map((it) => ({ ...it })),
    });
  }, []);

  const cargar = useCallback(() => {
    return api.get(`/servicio-tecnico/ordenes/${id}`)
      .then((r) => { aplicar(r.data.data); return r.data.data; })
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'Orden no encontrada'); navigate('/servicio-tecnico'); });
  }, [id, navigate, aplicar]);

  useEffect(() => {
    cargar().then((o) => {
      if (o && params.get('imprimir') === '1') {
        setParams({}, { replace: true });
        setModal('imprimir');
      }
    });
    api.get('/servicio-tecnico/tecnicos').then((r) => setTecnicos(r.data.data || [])).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!orden || !form) return <div className="eqp-page"><div className="eqp-vacio">Cargando…</div></div>;

  const cerrada = ['ENTREGADO', 'ANULADA'].includes(orden.estado);
  const puedeEditar = !cerrada && (puede('servicio.tecnico') || puede('servicio.recepcion'));
  const puedeEntregar = puede('servicio.entregar');
  const cambios = JSON.stringify({
    diagnostico: orden.diagnostico || '', presupuesto: orden.presupuesto ?? '', tecnicoId: orden.tecnicoId || '',
    prioridad: orden.prioridad, fechaPromesa: orden.fechaPromesa ? String(orden.fechaPromesa).slice(0, 10) : '',
    observaciones: orden.observaciones || '', garantiaServicioDias: orden.garantiaServicioDias ?? '', items: orden.items || [],
  }) !== JSON.stringify(form);

  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await api.put(`/servicio-tecnico/ordenes/${id}`, {
        ...form,
        fechaPromesa: form.fechaPromesa ? `${form.fechaPromesa}T12:00:00` : null,
        tecnicoId: form.tecnicoId || null,
      });
      toast.success('Orden guardada');
      await cargar();
      return r.data.data;
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo guardar');
      return null;
    } finally {
      setGuardando(false);
    }
  };

  const cambiarEstado = async (estado) => {
    if (cambios && !(await guardar())) return;
    try {
      await api.post(`/servicio-tecnico/ordenes/${id}/estado`, { estado });
      toast.success(ESTADOS_ORDEN[estado]?.label || 'Estado actualizado');
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo cambiar el estado');
    }
  };

  const enviarAprobacion = async () => {
    try {
      await api.post(`/servicio-tecnico/ordenes/${id}/aprobacion`, datosModal);
      setModal(null);
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo registrar');
    }
  };

  const entregarSinCobro = async () => {
    try {
      await api.post(`/servicio-tecnico/ordenes/${id}/entregar`, { sinCobro: true, motivo: datosModal.motivo });
      toast.success('Equipo entregado');
      setModal(null);
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo entregar');
    }
  };

  const anular = async () => {
    try {
      await api.post(`/servicio-tecnico/ordenes/${id}/anular`, { motivo: datosModal.motivo });
      toast.success('Orden anulada');
      setModal(null);
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo anular');
    }
  };

  const cobrarEnPos = () => {
    if (!sistema?.posHabilitado) {
      toast.error('El POS está desactivado: emita la factura y luego use "Entregar sin cobro" indicando el número de factura.');
      return;
    }
    const items = (orden.items || []).filter((it) => Number(it.cantidad) > 0);
    if (!items.length) return toast.error('La orden no tiene ítems por cobrar');
    navigate('/pos', {
      state: {
        ordenServicioParaCobrar: {
          id: orden.id,
          numero: orden.numero,
          cliente: orden.cliente,
          items: items.map((it) => ({
            codigoPrincipal: it.codigoPrincipal || (it.tipo === 'MANO_OBRA' ? 'SERV-TEC' : 'REP-TEC'),
            descripcion: it.descripcion,
            cantidad: it.cantidad,
            precioUnitario: it.precioUnitario,
            ivaPorcentaje: it.ivaPorcentaje,
          })),
        },
      },
    });
  };

  const verClave = async () => {
    try {
      const r = await api.get(`/servicio-tecnico/ordenes/${id}/clave`);
      setClave(r.data.data.clave);
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo leer la clave');
    }
  };

  const wa = (tipo) => enlaceWhatsApp(orden, tipo);
  const imprimir = () => { if (!imprimirComprobanteRecepcion(orden)) toast.error('El navegador bloqueó la ventana de impresión'); };
  const listaParaEntregar = ['LISTO', 'NO_REPARADO'].includes(orden.estado);

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico')} style={{ marginBottom: 8 }}>← Taller</button>
          <h1>Orden N.° {orden.numero} <Badge mapa={ESTADOS_ORDEN} valor={orden.estado} /></h1>
          <p>{TIPOS_ORDEN[orden.tipo]} · Recibido {fecha(orden.createdAt, true)}{orden.recibidoPorNombre ? ` por ${orden.recibidoPorNombre}` : ''} · Código {orden.codigoConsulta}</p>
        </div>
        <div className="eqp-acciones">
          <button type="button" className="btn-secondary" onClick={imprimir}>🖨️ Comprobante de recepción</button>
          {wa(orden.estado === 'LISTO' ? 'listo' : orden.estado === 'ESPERA_APROBACION' ? 'presupuesto' : 'recibido') && (
            <a className="btn-secondary" style={{ textDecoration: 'none' }} target="_blank" rel="noreferrer"
              href={wa(orden.estado === 'LISTO' ? 'listo' : orden.estado === 'ESPERA_APROBACION' ? 'presupuesto' : 'recibido')}>
              💬 Avisar por WhatsApp
            </a>
          )}
        </div>
      </div>

      {orden.tipo === 'GARANTIA' && orden.garantiaEquipo && (
        <div className={`eqp-aviso ${orden.garantiaEquipo.vigente ? 'ok' : ''}`}>Garantía del equipo: {orden.garantiaEquipo.texto}</div>
      )}
      {orden.estado === 'ENTREGADO' && (
        <div className="eqp-aviso ok">
          Entregado el {fecha(orden.entregadoEn, true)}
          {orden.factura ? ` · Factura ${orden.factura.numeroFactura}` : ''}
          {orden.notaVenta ? ` · Nota de venta ${orden.notaVenta.numeroNota}` : ''}
          {orden.garantiaServicioDias ? ` · Garantía del servicio: ${orden.garantiaServicioDias} días` : ''}
        </div>
      )}
      {orden.estado === 'ANULADA' && <div className="eqp-aviso">Anulada: {orden.motivoAnulacion}</div>}

      <div className="eqp-card">
        <div className="eqp-grid">
          <div className="eqp-dato"><b>Cliente</b>{orden.cliente?.razonSocial}<div className="eqp-muted">{orden.cliente?.identificacion}{orden.cliente?.telefono ? ` · ${orden.cliente.telefono}` : ''}</div></div>
          <div className="eqp-dato"><b>Equipo</b>
            <a href={`/equipos/${orden.equipoId}`} onClick={(e) => { e.preventDefault(); navigate(`/equipos/${orden.equipoId}`); }}>{descripcionEquipo(orden.equipo)}</a>
            <div className="eqp-muted eqp-mono">{identificadoresTexto(orden.equipo)}</div>
          </div>
          <div className="eqp-dato"><b>Falla reportada</b>{orden.fallaReportada}</div>
          <div className="eqp-dato"><b>Accesorios</b>{orden.accesoriosRecibidos || '—'}</div>
          <div className="eqp-dato"><b>Estado físico</b>{orden.estadoFisico || '—'}</div>
          {orden.tieneClave && (
            <div className="eqp-dato"><b>Clave de desbloqueo</b>
              {clave !== null ? <span className="eqp-mono">{clave}</span>
                : puede('servicio.tecnico') ? <button type="button" className="btn-secondary" onClick={verClave}>Ver clave</button>
                  : <span className="eqp-muted">Registrada (solo la ve el técnico)</span>}
            </div>
          )}
          {orden.aprobado !== null && orden.aprobado !== undefined && (
            <div className="eqp-dato"><b>Presupuesto</b>{orden.aprobado ? 'Aprobado' : 'Rechazado'} por {orden.aprobadoPor}<div className="eqp-muted">{fecha(orden.fechaAprobacion, true)}</div></div>
          )}
        </div>
      </div>

      <div className="eqp-card">
        <h2>Diagnóstico y presupuesto</h2>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Técnico</span>
            <select disabled={!puedeEditar} value={form.tecnicoId} onChange={(e) => setForm({ ...form, tecnicoId: e.target.value ? Number(e.target.value) : '' })}>
              <option value="">Sin asignar</option>
              {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
            </select>
          </label>
          <label className="eqp-campo"><span>Prioridad</span>
            <select disabled={!puedeEditar} value={form.prioridad} onChange={(e) => setForm({ ...form, prioridad: e.target.value })}>
              <option value="BAJA">Baja</option><option value="NORMAL">Normal</option><option value="ALTA">Alta</option><option value="URGENTE">Urgente</option>
            </select>
          </label>
          <label className="eqp-campo"><span>Fecha estimada</span>
            <input disabled={!puedeEditar} type="date" value={form.fechaPromesa} onChange={(e) => setForm({ ...form, fechaPromesa: e.target.value })} />
          </label>
          <label className="eqp-campo"><span>Presupuesto ($)</span>
            <input disabled={!puedeEditar} type="number" min="0" step="0.01" value={form.presupuesto} placeholder={orden.totales?.total ? String(orden.totales.total) : ''} onChange={(e) => setForm({ ...form, presupuesto: e.target.value })} />
          </label>
          <label className="eqp-campo"><span>Garantía del servicio (días)</span>
            <input disabled={!puedeEditar} type="number" min="0" value={form.garantiaServicioDias} onChange={(e) => setForm({ ...form, garantiaServicioDias: e.target.value })} />
          </label>
        </div>
        <label className="eqp-campo" style={{ marginTop: 12 }}><span>Diagnóstico</span>
          <textarea disabled={!puedeEditar} rows={3} value={form.diagnostico} onChange={(e) => setForm({ ...form, diagnostico: e.target.value })} />
        </label>
        <label className="eqp-campo" style={{ marginTop: 12 }}><span>Observaciones internas</span>
          <input disabled={!puedeEditar} value={form.observaciones} onChange={(e) => setForm({ ...form, observaciones: e.target.value })} />
        </label>
      </div>

      <div className="eqp-card">
        <h2>Repuestos y mano de obra</h2>
        <p className="eqp-muted" style={{ marginTop: 0 }}>Busque los repuestos en el catálogo: al cobrar en el POS se descuentan del inventario como cualquier venta.</p>
        <ItemsEditor items={form.items} onChange={(items) => setForm({ ...form, items })} deshabilitado={!puedeEditar} />
      </div>

      {puedeEditar && (
        <div className="eqp-card">
          <div className="eqp-fila" style={{ justifyContent: 'space-between' }}>
            <div className="eqp-fila">
              {(orden.transiciones || []).map((est) => (
                <button key={est} type="button" className={est === 'LISTO' ? 'btn-primary' : 'btn-secondary'} onClick={() => cambiarEstado(est)}>
                  {ETIQUETA_TRANSICION[est] || ESTADOS_ORDEN[est]?.label || est}
                </button>
              ))}
              {['ESPERA_APROBACION', 'EN_DIAGNOSTICO', 'RECIBIDO'].includes(orden.estado) && (
                <button type="button" className="btn-secondary" onClick={() => { setDatosModal({ aprobado: true, aprobadoPor: '' }); setModal('aprobacion'); }}>
                  Registrar respuesta del cliente
                </button>
              )}
            </div>
            <button type="button" className="btn-primary" disabled={!cambios || guardando} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar cambios'}</button>
          </div>
        </div>
      )}

      {!cerrada && puedeEntregar && (
        <div className="eqp-card">
          <h2>Entrega</h2>
          {!listaParaEntregar && <p className="eqp-muted">La orden se entrega cuando está "Listo" o "No reparado".</p>}
          <div className="eqp-fila">
            <button type="button" className="btn-primary" disabled={!listaParaEntregar || cambios || !(orden.totales?.total > 0)} onClick={cobrarEnPos}>
              💵 Cobrar en el POS y entregar ({dinero(orden.totales?.total)})
            </button>
            <button type="button" className="btn-secondary" disabled={!listaParaEntregar || cambios} onClick={() => { setDatosModal({ motivo: '' }); setModal('sinCobro'); }}>
              Entregar sin cobro
            </button>
            <button type="button" className="btn-secondary" onClick={() => { setDatosModal({ motivo: '' }); setModal('anular'); }}>Anular orden</button>
          </div>
          {cambios && <small className="eqp-muted">Guarde los cambios antes de entregar.</small>}
        </div>
      )}

      {(orden.ordenesAnteriores || []).length > 0 && (
        <div className="eqp-card">
          <h2>Servicios anteriores de este equipo</h2>
          <table className="eqp-tabla">
            <thead><tr><th>N.°</th><th>Fecha</th><th>Tipo</th><th>Falla</th><th className="eqp-ocultar-movil">Diagnóstico</th><th>Estado</th></tr></thead>
            <tbody>
              {orden.ordenesAnteriores.map((o) => (
                <tr key={o.id} className="eqp-click" onClick={() => navigate(`/servicio-tecnico/${o.id}`)}>
                  <td>{o.numero}</td><td>{fecha(o.createdAt)}</td><td>{TIPOS_ORDEN[o.tipo]}</td><td>{o.fallaReportada}</td>
                  <td className="eqp-ocultar-movil">{o.diagnostico || '—'}</td><td><Badge mapa={ESTADOS_ORDEN} valor={o.estado} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal === 'imprimir' && (
        <Modal titulo={`Orden N.° ${orden.numero} registrada`} aceptar="🖨️ Imprimir comprobante" onCerrar={() => setModal(null)} onAceptar={() => { imprimir(); setModal(null); }}>
          <p>Imprima el comprobante de recepción (dos copias: cliente y taller) para que el cliente lo firme.</p>
          {wa('recibido') && <a href={wa('recibido')} target="_blank" rel="noreferrer">💬 Enviar confirmación por WhatsApp</a>}
        </Modal>
      )}
      {modal === 'aprobacion' && (
        <Modal titulo="Respuesta del cliente al presupuesto" onCerrar={() => setModal(null)} onAceptar={enviarAprobacion} aceptar="Registrar" deshabilitado={!datosModal.aprobadoPor?.trim()}>
          <div className="eqp-fila" style={{ marginBottom: 12 }}>
            <label><input type="radio" checked={datosModal.aprobado} onChange={() => setDatosModal({ ...datosModal, aprobado: true })} /> Aprobó (pasa a reparación)</label>
            <label><input type="radio" checked={!datosModal.aprobado} onChange={() => setDatosModal({ ...datosModal, aprobado: false })} /> Rechazó (no reparado)</label>
          </div>
          <label className="eqp-campo"><span>¿Quién y cómo respondió? *</span>
            <input value={datosModal.aprobadoPor} placeholder="Juan Pérez, por WhatsApp" onChange={(e) => setDatosModal({ ...datosModal, aprobadoPor: e.target.value })} />
          </label>
        </Modal>
      )}
      {modal === 'sinCobro' && (
        <Modal titulo="Entregar sin cobro" onCerrar={() => setModal(null)} onAceptar={entregarSinCobro} aceptar="Entregar">
          <p className="eqp-muted">Use esta opción para garantías, equipos no reparados, cortesías o cuando la venta se emitió aparte (indique el número de factura).</p>
          <label className="eqp-campo"><span>Motivo{orden.totales?.total > 0 && orden.tipo !== 'GARANTIA' && orden.estado !== 'NO_REPARADO' ? ' *' : ''}</span>
            <input value={datosModal.motivo} onChange={(e) => setDatosModal({ ...datosModal, motivo: e.target.value })} />
          </label>
        </Modal>
      )}
      {modal === 'anular' && (
        <Modal titulo={`Anular orden N.° ${orden.numero}`} onCerrar={() => setModal(null)} onAceptar={anular} aceptar="Anular" deshabilitado={!datosModal.motivo?.trim()}>
          <p className="eqp-muted">El equipo se registra como devuelto al cliente.</p>
          <label className="eqp-campo"><span>Motivo *</span>
            <input value={datosModal.motivo} onChange={(e) => setDatosModal({ ...datosModal, motivo: e.target.value })} />
          </label>
        </Modal>
      )}
    </div>
  );
}

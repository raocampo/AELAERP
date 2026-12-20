// Detalle de una orden de servicio: diagnóstico, presupuesto y aprobación,
// servicio (mano de obra) y repuestos —entregados por bodega al técnico—,
// fotos, avisos por WhatsApp con su historial, informe de garantía para el
// proveedor, orden impresa y entrega (cobro en el POS o sin cobro).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import Badge from './Badge';
import FotosOrden from './FotosOrden';
import { urlFoto } from './fotosApi';
import {
  ESTADOS_ORDEN, TIPOS_ORDEN, TIPOS_EVENTO, MOTIVOS_WHATSAPP, descripcionEquipo, identificadoresTexto, fecha, dinero,
  imprimirComprobanteRecepcion, imprimirInformeGarantia, mensajeWhatsApp, enlaceWhatsAppTexto, urlConsultaOrden,
  imprimirEtiquetaEquipo, TAMANOS_ETIQUETA, FORMATOS_ORDEN, formatoOrdenValido,
} from './equiposUtils';
import PatronDesbloqueo from './PatronDesbloqueo';
import { claveLegible, patronDesdeTexto } from './patronUtils';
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

// ISO → valor de <input type="datetime-local"> en hora local.
function aLocal(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function ItemsEditor({ items, guardados, onChange, deshabilitado, puedeBodega, cerrada, onBodega }) {
  const [busq, setBusq] = useState({ i: null, res: [] });
  const t = useRef(null);
  useEffect(() => () => clearTimeout(t.current), []);
  const set = (i, campo, val) => onChange(items.map((it, j) => (j === i ? { ...it, [campo]: val } : it)));
  const buscar = (i, texto) => {
    onChange(items.map((it, j) => (j === i ? { ...it, descripcion: texto, ...(it.bodega ? {} : { productoId: null }) } : it)));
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
      productoId: p.id,
      codigoPrincipal: p.codigoPrincipal,
      descripcion: p.nombre,
      precioUnitario: Number(p.precioUnitario) || 0,
      ivaPorcentaje: Number(p.tarifaIva ?? 15),
    } : it)));
    setBusq({ i: null, res: [] });
  };
  const base = (it) => (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0);
  const manoObra = items.filter((it) => it.tipo !== 'REPUESTO').reduce((s, it) => s + base(it), 0);
  const repuestos = items.filter((it) => it.tipo === 'REPUESTO').reduce((s, it) => s + base(it), 0);
  const iva = items.reduce((s, it) => s + base(it) * ((Number(it.ivaPorcentaje) || 0) / 100), 0);
  const guardado = (it) => guardados.find((g) => g.uid && g.uid === it.uid);

  return (
    <>
      <div style={{ overflowX: 'auto' }}>
        <table className="eqp-tabla eqp-items">
          <thead><tr><th style={{ width: 130 }}>Tipo</th><th>Descripción (busque en productos / bodega)</th><th style={{ width: 80 }}>Cant.</th><th style={{ width: 100 }}>Precio</th><th style={{ width: 80 }}>IVA %</th><th style={{ width: 90 }}>Total</th><th /></tr></thead>
          <tbody>
            {items.map((it, i) => {
              const entregado = Boolean(it.bodega);
              const g = guardado(it);
              return (
                <tr key={it.uid || `n${i}`}>
                  <td>
                    <select disabled={deshabilitado || entregado} value={it.tipo} onChange={(e) => set(i, 'tipo', e.target.value)} style={{ width: '100%', padding: 6 }}>
                      <option value="REPUESTO">Repuesto</option>
                      <option value="MANO_OBRA">Servicio / mano de obra</option>
                    </select>
                  </td>
                  <td style={{ position: 'relative' }}>
                    <input disabled={deshabilitado || entregado} value={it.descripcion} onChange={(e) => buscar(i, e.target.value)} />
                    {it.codigoPrincipal && <small className="eqp-muted">Código {it.codigoPrincipal}</small>}
                    {entregado && (
                      <div className="eqp-bodega">
                        ✅ Entregado por bodega{it.bodega.tecnicoNombre ? ` a ${it.bodega.tecnicoNombre}` : ''} el {fecha(it.bodega.fecha, true)} (ya descontado del inventario)
                        {puedeBodega && !cerrada && <> · <button type="button" className="btn-secondary" style={{ padding: '0 6px' }} onClick={() => onBodega('devolver', it)}>Devolver a bodega</button></>}
                      </div>
                    )}
                    {!entregado && it.tipo === 'REPUESTO' && it.codigoPrincipal && puedeBodega && !cerrada && g && (
                      <div><button type="button" className="btn-secondary" style={{ padding: '2px 8px', marginTop: 4, fontSize: 12 }} onClick={() => onBodega('entregar', it)}>📦 Entregar desde bodega al técnico</button></div>
                    )}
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
                  <td><input disabled={deshabilitado || entregado} type="number" min="0" step="1" value={it.cantidad} onChange={(e) => set(i, 'cantidad', e.target.value)} /></td>
                  <td><input disabled={deshabilitado} type="number" min="0" step="0.01" value={it.precioUnitario} onChange={(e) => set(i, 'precioUnitario', e.target.value)} /></td>
                  <td>
                    <select disabled={deshabilitado} value={it.ivaPorcentaje} onChange={(e) => set(i, 'ivaPorcentaje', Number(e.target.value))} style={{ width: '100%', padding: 6 }}>
                      {[0, 5, 15].map((p) => <option key={p} value={p}>{p}%</option>)}
                    </select>
                  </td>
                  <td>{dinero(base(it))}</td>
                  <td>{!deshabilitado && !entregado && <button type="button" className="btn-secondary" onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!deshabilitado && (
        <div className="eqp-fila" style={{ marginTop: 8 }}>
          <button type="button" className="btn-secondary" onClick={() => onChange([...items, { tipo: 'MANO_OBRA', descripcion: 'Servicio técnico', cantidad: 1, precioUnitario: 0, ivaPorcentaje: 15 }])}>+ Servicio</button>
          <button type="button" className="btn-secondary" onClick={() => onChange([...items, { tipo: 'REPUESTO', descripcion: '', cantidad: 1, precioUnitario: 0, ivaPorcentaje: 15 }])}>+ Repuesto</button>
        </div>
      )}
      <div className="eqp-totales">
        Servicio {dinero(manoObra)} · Repuestos {dinero(repuestos)} · IVA {dinero(iva)} · <b>Total {dinero(manoObra + repuestos + iva)}</b>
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
          {onAceptar && <button type="button" className="btn-primary" disabled={deshabilitado} onClick={onAceptar}>{aceptar}</button>}
        </div>
      </div>
    </div>
  );
}

const METODOS_ANTICIPO = [['efectivo', 'Efectivo'], ['transferencia', 'Transferencia'], ['tarjeta', 'Tarjeta'], ['cheque', 'Cheque']];

function motivoSugerido(estado) {
  if (estado === 'LISTO') return 'listo';
  if (estado === 'ESPERA_APROBACION') return 'presupuesto';
  if (estado === 'ESPERA_REPUESTO') return 'repuesto';
  if (['EN_DIAGNOSTICO', 'EN_REPARACION'].includes(estado)) return 'hallazgo';
  return 'recibido';
}

async function blobADataUrl(url) {
  const r = await fetch(url);
  const b = await r.blob();
  return new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); });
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
  const [historial, setHistorial] = useState([]);
  const [fotos, setFotos] = useState([]);
  // QR de la página pública del estado (fase 5): se pide al cargar para que
  // «Imprimir» abra la ventana sin esperar (si no, el navegador la bloquea).
  const [qrConsulta, setQrConsulta] = useState(null);
  const codigoConsulta = orden?.consultaPublica ? orden.codigoConsulta : null;
  useEffect(() => {
    if (!codigoConsulta) { setQrConsulta(null); return; }
    const url = urlConsultaOrden(codigoConsulta);
    api.post(`/servicio-tecnico/ordenes/${id}/qr-consulta`, { url })
      .then((r) => setQrConsulta(r.data.data))
      .catch(() => setQrConsulta(null));
  }, [id, codigoConsulta]);

  const formDesde = (o) => ({
    diagnostico: o.diagnostico || '',
    presupuesto: o.presupuesto ?? '',
    tecnicoId: o.tecnicoId || '',
    prioridad: o.prioridad,
    fechaPromesa: aLocal(o.fechaPromesa),
    observaciones: o.observaciones || '',
    garantiaServicioDias: o.garantiaServicioDias ?? '',
    items: (o.items || []).map((it) => ({ ...it })),
  });

  const aplicar = useCallback((o) => {
    setOrden(o);
    setForm(formDesde(o));
  }, []);

  const cargarHistorial = useCallback(() => {
    api.get(`/servicio-tecnico/ordenes/${id}/historial`).then((r) => setHistorial(r.data.data || [])).catch(() => {});
  }, [id]);

  const cargar = useCallback(() => {
    cargarHistorial();
    return api.get(`/servicio-tecnico/ordenes/${id}`)
      .then((r) => { aplicar(r.data.data); return r.data.data; })
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'Orden no encontrada'); navigate('/servicio-tecnico'); });
  }, [id, navigate, aplicar, cargarHistorial]);

  useEffect(() => {
    cargar().then((o) => {
      if (o && params.get('imprimir') === '1') {
        setParams({}, { replace: true });
        setDatosModal({});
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
  const puedeBodega = puede('inventario.gestionar') || puede('equipos.gestionar');
  const cambios = JSON.stringify(formDesde(orden)) !== JSON.stringify(form);
  const hayEnBodega = (orden.items || []).some((it) => it.bodega);

  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await api.put(`/servicio-tecnico/ordenes/${id}`, {
        ...form,
        fechaPromesa: form.fechaPromesa ? new Date(form.fechaPromesa).toISOString() : null,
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

  const bodega = async (accion, it) => {
    if (cambios) { toast.error('Guarde los cambios de la orden primero'); return; }
    if (accion === 'entregar' && !orden.tecnicoId) { toast.error('Asigne el técnico de la orden: el repuesto se entrega a su nombre'); return; }
    const texto = accion === 'entregar'
      ? `¿Entregar "${it.descripcion}" (${it.cantidad}) al técnico? Se descuenta del inventario ahora, ligado a esta orden y al cliente.`
      : `¿Devolver "${it.descripcion}" a bodega? Vuelve a sumar al inventario.`;
    if (!window.confirm(texto)) return;
    try {
      const r = await api.post(`/servicio-tecnico/ordenes/${id}/bodega/${accion}`, { uid: it.uid });
      toast.success(r.data.mensaje);
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo completar');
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

  // Anticipo del cliente (2026-12-20): se cobra al recibir o después y se
  // aplica solo al cobrar la orden en el POS.
  const anticiposOrden = orden?.anticipos || { lista: [], total: 0, saldo: 0 };
  const anticiposConSaldo = anticiposOrden.lista.filter((a) => !a.anulado && a.saldo > 0.009);
  const puedeAnticipo = puede('servicio.recepcion') || puede('servicio.entregar');
  const registrarAnticipo = async () => {
    const monto = Number(datosModal.monto);
    if (!(monto > 0)) { toast.error('Indique el monto del anticipo'); return; }
    try {
      const r = await api.post(`/servicio-tecnico/ordenes/${id}/anticipos`, { monto, metodoPago: datosModal.metodoPago, referencia: datosModal.referencia });
      toast.success(r.data.mensaje || 'Anticipo registrado');
      setModal(null);
      cargar();
      cargarHistorial();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo registrar el anticipo');
    }
  };
  const devolverAnticipo = async () => {
    try {
      const r = await api.post(`/servicio-tecnico/ordenes/${id}/anticipos/${datosModal.aid}/anular`, { motivo: datosModal.motivo });
      toast.success(r.data.mensaje || 'Anticipo devuelto');
      setModal(null);
      cargar();
      cargarHistorial();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo devolver el anticipo');
    }
  };

  const cobrarEnPos = () => {
    if (!sistema?.posHabilitado) {
      toast.error('El POS está desactivado: emita la factura y luego use "Entregar sin cobro" indicando el número de factura.');
      return;
    }
    const items = orden.itemsCobro || [];
    if (!items.length) return toast.error('La orden no tiene ítems por cobrar');
    navigate('/pos', {
      state: {
        ordenServicioParaCobrar: {
          id: orden.id, numero: orden.numero, cliente: orden.cliente, items,
          // Se aplican solos en la factura (forma de pago SRI 15).
          anticipos: anticiposConSaldo.map((a) => ({
            tipo: 'ANTICIPO', clave: `ANT-${a.id}`, anticipoId: a.id, numero: a.numero, saldo: a.saldo, ordenNumero: orden.numero,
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

  // Los mensajes llevan el enlace a la página pública del estado.
  const ordenWa = { ...orden, urlConsulta: codigoConsulta ? urlConsultaOrden(codigoConsulta) : '' };
  const abrirWhatsApp = (motivo = motivoSugerido(orden.estado)) => {
    setDatosModal({ motivo, extra: '', texto: mensajeWhatsApp(ordenWa, motivo, '') });
    setModal('whatsapp');
  };
  const enviarWhatsApp = async () => {
    const enlace = enlaceWhatsAppTexto(orden.cliente?.telefono, datosModal.texto);
    if (!enlace) { toast.error('El cliente no tiene teléfono registrado'); return; }
    window.open(enlace, '_blank', 'noopener');
    try {
      await api.post(`/servicio-tecnico/ordenes/${id}/whatsapp`, { motivo: datosModal.motivo, mensaje: datosModal.texto });
      cargarHistorial();
    } catch { /* el aviso igual se abrió */ }
    setModal(null);
  };

  // Formato de la orden impresa (2026-12-20): se elige al imprimir. Por
  // defecto el último usado en este computador; si no, el de Configuración.
  const formatoPreferido = () => {
    let ultimo = null;
    try { ultimo = localStorage.getItem('aela_formato_orden'); } catch { /* sin almacenamiento */ }
    return formatoOrdenValido(ultimo || orden.formatoOrdenImpresa);
  };
  const abrirImprimir = () => {
    setDatosModal({ formato: formatoPreferido() });
    setModal('formatoImpresion');
  };
  // Sin formato: el último usado en este computador o el de Configuración
  // (p. ej. desde el aviso "Orden registrada").
  const imprimir = (formatoElegido = null) => {
    const formato = formatoOrdenValido(formatoElegido || formatoPreferido());
    if (formatoElegido) {
      try { localStorage.setItem('aela_formato_orden', formato); } catch { /* sin almacenamiento */ }
    }
    if (!imprimirComprobanteRecepcion(orden, qrConsulta, formato)) { toast.error('El navegador bloqueó la ventana de impresión'); return false; }
    return true;
  };
  // Etiqueta adhesiva para pegar en el equipo (2026-12-19): el código interno
  // si no tiene serie; si no, su IMEI/serie principal.
  const codigoEtiqueta = orden.equipo?.identificadores?.interno || orden.equipo?.identificadorPrincipal || '';
  const abrirEtiqueta = () => {
    setDatosModal({ tamano: localStorage.getItem('aela_etiqueta_equipo') || '50x25', copias: 1 });
    setModal('etiqueta');
  };
  const imprimirEtiqueta = () => {
    localStorage.setItem('aela_etiqueta_equipo', datosModal.tamano);
    const ok = imprimirEtiquetaEquipo({
      codigo: codigoEtiqueta,
      empresa: orden.empresa?.nombreComercial || orden.empresa?.razonSocial || '',
      lineas: [
        `Orden N.° ${orden.numero} · ${fecha(orden.recibidoEn || orden.createdAt)}`,
        orden.cliente?.razonSocial || '',
        descripcionEquipo(orden.equipo),
      ],
    }, { tamano: datosModal.tamano, copias: datosModal.copias });
    if (!ok) toast.error('El navegador bloqueó la ventana de impresión');
    setModal(null);
  };
  const copiarEnlace = async () => {
    try {
      await navigator.clipboard.writeText(ordenWa.urlConsulta);
      toast.success('Enlace copiado');
    } catch {
      toast.error('No se pudo copiar el enlace');
    }
  };

  const informeGarantia = async () => {
    const t = toast.loading('Preparando el informe con las fotos…');
    try {
      const lista = await Promise.all(fotos.slice(0, 12).map(async (f) => {
        const u = await urlFoto(f.id);
        const src = await blobADataUrl(u);
        URL.revokeObjectURL(u);
        return { src, etapa: f.etapa, descripcion: f.descripcion };
      }));
      if (!imprimirInformeGarantia(orden, lista)) toast.error('El navegador bloqueó la ventana de impresión');
    } catch {
      toast.error('No se pudieron cargar las fotos');
    } finally {
      toast.dismiss(t);
    }
  };

  const listaParaEntregar = ['LISTO', 'NO_REPARADO'].includes(orden.estado);
  const g = orden.garantiaEquipo;

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <button type="button" className="btn-secondary" onClick={() => navigate('/servicio-tecnico')} style={{ marginBottom: 8 }}>← Órdenes de servicio</button>
          <h1>Orden N.° {orden.numero} <Badge mapa={ESTADOS_ORDEN} valor={orden.estado} /></h1>
          <p>{TIPOS_ORDEN[orden.tipo]} · Recibido {fecha(orden.recibidoEn || orden.createdAt, true)}{orden.recibidoPorNombre ? ` por ${orden.recibidoPorNombre}` : ''} · Código {orden.codigoConsulta}</p>
        </div>
        <div className="eqp-acciones">
          <button type="button" className="btn-secondary" onClick={abrirImprimir}>🖨️ Imprimir orden</button>
          {codigoEtiqueta && <button type="button" className="btn-secondary" onClick={abrirEtiqueta} title="Etiqueta adhesiva con el código y su código de barras">🏷️ Etiqueta</button>}
          <button type="button" className="btn-secondary" onClick={() => abrirWhatsApp()}>💬 WhatsApp al cliente</button>
          {ordenWa.urlConsulta && (
            <>
              <a className="btn-secondary" href={ordenWa.urlConsulta} target="_blank" rel="noopener noreferrer" title="La página que ve el cliente al escanear el QR">🔗 Página del cliente</a>
              <button type="button" className="btn-secondary" onClick={copiarEnlace} title="Copiar el enlace de consulta">📋</button>
            </>
          )}
          {orden.tipo === 'GARANTIA' && <button type="button" className="btn-secondary" onClick={informeGarantia}>📄 Informe de garantía (proveedor)</button>}
        </div>
      </div>

      {orden.equipo?.propietario === 'EMPRESA' && g && (
        <div className={`eqp-aviso ${g.vigente ? 'ok' : ''}`}>
          <b>Garantía del equipo:</b> {g.texto}
          {orden.ventaEquipo?.numero && <> · Vendido con {orden.ventaEquipo.documentoTipo === 'NOTA_VENTA' ? 'nota de venta' : 'factura'} {orden.ventaEquipo.numero} el {fecha(orden.ventaEquipo.fecha)}</>}
          {orden.compraEquipo && <> · Proveedor: {orden.compraEquipo.proveedor} (factura {orden.compraEquipo.numero})</>}
        </div>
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
      {!orden.cliente?.telefono && !cerrada && (
        <div className="eqp-aviso">El cliente no tiene teléfono: regístrelo en Clientes para poder avisarle por WhatsApp.</div>
      )}

      <div className="eqp-card">
        <div className="eqp-grid">
          <div className="eqp-dato"><b>Cliente</b>{orden.cliente?.razonSocial}<div className="eqp-muted">{orden.cliente?.identificacion}{orden.cliente?.telefono ? ` · ${orden.cliente.telefono}` : ''}</div></div>
          <div className="eqp-dato"><b>Equipo</b>
            <a href={`/equipos/${orden.equipoId}`} onClick={(e) => { e.preventDefault(); navigate(`/equipos/${orden.equipoId}`); }}>{[orden.equipo?.tipo?.nombre, descripcionEquipo(orden.equipo)].filter(Boolean).join(' — ')}</a>
            <div className="eqp-muted eqp-mono">{identificadoresTexto(orden.equipo)}{orden.equipo?.atributos?.pn ? ` · P/N ${orden.equipo.atributos.pn}` : ''}</div>
          </div>
          <div className="eqp-dato"><b>Falla reportada</b>{orden.fallaReportada}</div>
          <div className="eqp-dato"><b>Accesorios</b>{orden.accesoriosRecibidos || '—'}</div>
          <div className="eqp-dato"><b>Estado físico</b>{orden.estadoFisico || '—'}</div>
          {orden.tieneClave && (
            <div className="eqp-dato"><b>Clave de desbloqueo</b>
              {clave !== null ? (patronDesdeTexto(clave)
                ? <span><PatronDesbloqueo valor={patronDesdeTexto(clave)} soloLectura /><br /><span className="eqp-mono">{claveLegible(clave)}</span></span>
                : <span className="eqp-mono">{clave}</span>)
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
          <label className="eqp-campo"><span>Entrega estimada</span>
            <input disabled={!puedeEditar} type="datetime-local" value={form.fechaPromesa} onChange={(e) => setForm({ ...form, fechaPromesa: e.target.value })} />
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
        <h2>Servicio y repuestos</h2>
        <p className="eqp-muted" style={{ marginTop: 0 }}>
          Busque los repuestos en productos. Cuando bodega se los entrega al técnico («Entregar desde bodega») salen del inventario en ese momento,
          ligados a esta orden, al cliente y al técnico; al cobrar no se descuentan otra vez. Los que no pasan por bodega se descuentan al cobrar en el POS.
        </p>
        <ItemsEditor
          items={form.items}
          guardados={orden.items || []}
          onChange={(items) => setForm({ ...form, items })}
          deshabilitado={!puedeEditar}
          puedeBodega={puedeBodega}
          cerrada={cerrada}
          onBodega={bodega}
        />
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

      <div className="eqp-card">
        <h2>Fotos del equipo</h2>
        <FotosOrden ordenId={orden.id} puedeBorrar={puedeEditar} onCambio={setFotos} />
      </div>

      {(anticiposOrden.lista.length > 0 || (!cerrada && puedeAnticipo)) && (
        <div className="eqp-card">
          <h2>Anticipo del cliente</h2>
          {anticiposOrden.lista.length === 0 ? (
            <p className="eqp-muted">Sin anticipo. Si el cliente deja un abono, regístrelo aquí: al cobrar la orden se descuenta solo en la factura.</p>
          ) : (
            <table className="eqp-tabla">
              <thead><tr><th>N.°</th><th>Fecha</th><th>Forma</th><th>Monto</th><th>Saldo</th><th /></tr></thead>
              <tbody>
                {anticiposOrden.lista.map((a) => (
                  <tr key={a.id} style={a.anulado ? { opacity: 0.55 } : undefined}>
                    <td className="eqp-mono">{a.numero}</td>
                    <td>{fecha(a.fecha, true)}</td>
                    <td>{a.metodoPago}{a.referencia ? ` · ${a.referencia}` : ''}</td>
                    <td>{dinero(a.monto)}</td>
                    <td>{a.anulado ? 'Devuelto' : dinero(a.saldo)}</td>
                    <td>
                      {!a.anulado && puedeEntregar && Math.abs(a.saldo - a.monto) < 0.01 && (
                        <button type="button" className="btn-link danger" onClick={() => { setDatosModal({ aid: a.id, numero: a.numero, monto: a.monto, metodoPago: a.metodoPago, motivo: '' }); setModal('devolverAnticipo'); }}>Devolver</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {anticiposOrden.total > 0 && (
            <p className="eqp-muted">Recibido: <b>{dinero(anticiposOrden.total)}</b> · por aplicar: <b>{dinero(anticiposOrden.saldo)}</b>{orden.totales?.total > 0 ? ` · el cliente pagará ${dinero(Math.max(0, orden.totales.total - anticiposOrden.saldo))} al retirar` : ''}</p>
          )}
          {!cerrada && puedeAnticipo && (
            <button type="button" className="btn-secondary" onClick={() => { setDatosModal({ monto: '', metodoPago: 'efectivo', referencia: '' }); setModal('anticipo'); }}>💵 Registrar anticipo</button>
          )}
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

      {historial.length > 0 && (
        <div className="eqp-card">
          <h2>Historial de la orden</h2>
          <ul className="eqp-timeline">
            {historial.map((e) => (
              <li key={e.id}>
                <b>{TIPOS_EVENTO[e.tipo] || e.tipo}</b>{e.tipo === 'WHATSAPP' && e.detalle?.motivo ? ` — ${MOTIVOS_WHATSAPP[e.detalle.motivo] || e.detalle.motivo}` : ''}
                <span className="eqp-muted"> · {fecha(e.fecha, true)}{e.usuarioNombre ? ` · ${e.usuarioNombre}` : ''}</span>
                {e.tipo === 'WHATSAPP' && e.detalle?.mensaje && <div className="eqp-muted">«{e.detalle.mensaje}»</div>}
                {['REPUESTO_ENTREGADO', 'REPUESTO_DEVUELTO'].includes(e.tipo) && e.detalle?.repuesto && (
                  <div className="eqp-muted">{e.detalle.cantidad} × {e.detalle.repuesto}{e.detalle.tecnico ? ` → ${e.detalle.tecnico}` : ''}</div>
                )}
                {e.detalle?.hacia && <div className="eqp-muted">{ESTADOS_ORDEN[e.detalle.desde]?.label || e.detalle.desde} → {ESTADOS_ORDEN[e.detalle.hacia]?.label || e.detalle.hacia}</div>}
              </li>
            ))}
          </ul>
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
        <Modal titulo={`Orden N.° ${orden.numero} registrada`} aceptar="🖨️ Imprimir orden" onCerrar={() => setModal(null)} onAceptar={() => { if (imprimir(datosModal.formato || formatoPreferido())) setModal(null); }}>
          <p>Imprima la orden (dos copias: cliente y taller) para que el cliente la firme.{qrConsulta ? ' La copia del cliente lleva un QR para que consulte el estado de su reparación.' : ''}</p>
          <label className="eqp-campo"><span>Formato</span>
            <select value={datosModal.formato || formatoPreferido()} onChange={(e) => setDatosModal({ ...datosModal, formato: e.target.value })}>
              {Object.entries(FORMATOS_ORDEN).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          {orden.equipo?.identificadores?.interno && (
            <div className="eqp-aviso info">
              Equipo sin número de serie: su código interno es <strong className="eqp-mono">{orden.equipo.identificadores.interno}</strong>.
              Pegue la etiqueta en el equipo para encontrarlo la próxima vez.
              <div style={{ marginTop: 6 }}><button type="button" className="btn-secondary" onClick={abrirEtiqueta}>🏷️ Imprimir etiqueta</button></div>
            </div>
          )}
          <p className="eqp-muted">Puede agregar fotos del equipo desde el celular en la sección «Fotos del equipo».</p>
          {orden.cliente?.telefono && (
            <button type="button" className="btn-secondary" onClick={() => abrirWhatsApp('recibido')}>💬 Enviar la orden por WhatsApp</button>
          )}
        </Modal>
      )}
      {modal === 'formatoImpresion' && (
        <Modal titulo="Imprimir orden de servicio" aceptar="🖨️ Imprimir" onCerrar={() => setModal(null)} onAceptar={() => { if (imprimir(datosModal.formato)) setModal(null); }}>
          <p>Salen dos copias: la del cliente (con el QR) y la del taller.</p>
          <div className="eqp-formatos-orden">
            {Object.entries(FORMATOS_ORDEN).map(([k, label]) => (
              <label key={k} className="eqp-check-linea">
                <input type="radio" name="formato-orden" value={k} checked={datosModal.formato === k} onChange={() => setDatosModal({ ...datosModal, formato: k })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <p className="eqp-muted">En el diálogo de impresión elija el mismo tamaño de papel{datosModal.formato === 'A4_MEDIA' ? ' (A4)' : ' (A5)'} y «Márgenes: ninguno». Este computador recordará el formato elegido; el formato por defecto está en Configuración del sistema → Equipos.</p>
        </Modal>
      )}
      {modal === 'etiqueta' && (
        <Modal titulo="Etiqueta adhesiva del equipo" aceptar="🖨️ Imprimir etiqueta" onCerrar={() => setModal(null)} onAceptar={imprimirEtiqueta}>
          <p>Código: <strong className="eqp-mono">{codigoEtiqueta}</strong>, con su código de barras, el número de orden y el cliente.</p>
          <div className="eqp-grid">
            <label className="eqp-campo"><span>Tamaño de la etiqueta</span>
              <select value={datosModal.tamano} onChange={(e) => setDatosModal({ ...datosModal, tamano: e.target.value })}>
                {Object.entries(TAMANOS_ETIQUETA).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label className="eqp-campo"><span>Copias</span>
              <input type="number" min="1" max="50" value={datosModal.copias} onChange={(e) => setDatosModal({ ...datosModal, copias: e.target.value })} />
            </label>
          </div>
          <p className="eqp-muted">En el diálogo de impresión elija la impresora de etiquetas y «Márgenes: ninguno». El código de barras se puede leer con el lector o con «Leer código» al buscar el equipo.</p>
        </Modal>
      )}
      {modal === 'whatsapp' && (
        <Modal titulo="Aviso por WhatsApp" aceptar="💬 Abrir WhatsApp" onCerrar={() => setModal(null)} onAceptar={enviarWhatsApp} deshabilitado={!datosModal.texto?.trim() || !orden.cliente?.telefono}>
          {!orden.cliente?.telefono && <div className="eqp-aviso">El cliente no tiene teléfono registrado.</div>}
          <label className="eqp-campo"><span>Motivo</span>
            <select value={datosModal.motivo} onChange={(e) => setDatosModal({ ...datosModal, motivo: e.target.value, texto: mensajeWhatsApp(ordenWa, e.target.value, datosModal.extra) })}>
              {Object.entries(MOTIVOS_WHATSAPP).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {['hallazgo', 'repuesto', 'libre'].includes(datosModal.motivo) && (
            <label className="eqp-campo" style={{ marginTop: 10 }}>
              <span>{datosModal.motivo === 'hallazgo' ? '¿Qué se encontró al revisar?' : datosModal.motivo === 'repuesto' ? 'Repuesto que se espera' : 'Mensaje'}</span>
              <input value={datosModal.extra} onChange={(e) => setDatosModal({ ...datosModal, extra: e.target.value, texto: mensajeWhatsApp(ordenWa, datosModal.motivo, e.target.value) })}
                placeholder={datosModal.motivo === 'hallazgo' ? 'Ej. el equipo tiene humedad en la placa, que el cliente no mencionó' : ''} />
            </label>
          )}
          <label className="eqp-campo" style={{ marginTop: 10 }}><span>Texto que se enviará (puede editarlo)</span>
            <textarea rows={5} value={datosModal.texto} onChange={(e) => setDatosModal({ ...datosModal, texto: e.target.value })} />
          </label>
          <small className="eqp-muted">
            Se abre WhatsApp (Web o la aplicación) con el número del cliente y este texto; usted lo envía desde el WhatsApp de la empresa. Queda registrado en el historial de la orden.
          </small>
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
      {modal === 'anticipo' && (
        <Modal titulo={`Anticipo — orden N.° ${orden.numero}`} aceptar="Registrar anticipo" onCerrar={() => setModal(null)} onAceptar={registrarAnticipo} deshabilitado={!(Number(datosModal.monto) > 0)}>
          <p className="eqp-muted">Queda como anticipo de {orden.cliente?.razonSocial || 'el cliente'} y se descuenta solo al cobrar la orden en el POS (forma de pago SRI 15, compensación). El efectivo entra a la caja del día.</p>
          <div className="eqp-grid">
            <label className="eqp-campo"><span>Monto *</span>
              <input type="number" min="0.01" step="0.01" value={datosModal.monto} onChange={(e) => setDatosModal({ ...datosModal, monto: e.target.value })} autoFocus />
            </label>
            <label className="eqp-campo"><span>Forma de pago</span>
              <select value={datosModal.metodoPago} onChange={(e) => setDatosModal({ ...datosModal, metodoPago: e.target.value })}>
                {METODOS_ANTICIPO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            {datosModal.metodoPago !== 'efectivo' && (
              <label className="eqp-campo"><span>Referencia</span>
                <input value={datosModal.referencia} maxLength={100} onChange={(e) => setDatosModal({ ...datosModal, referencia: e.target.value })} placeholder="N.° de transferencia, voucher…" />
              </label>
            )}
          </div>
        </Modal>
      )}
      {modal === 'devolverAnticipo' && (
        <Modal titulo={`Devolver anticipo ${datosModal.numero}`} aceptar="Devolver anticipo" onCerrar={() => setModal(null)} onAceptar={devolverAnticipo} deshabilitado={!datosModal.motivo?.trim()}>
          <p>Se anula el anticipo de <b>{dinero(datosModal.monto)}</b> con su asiento contable{datosModal.metodoPago === 'efectivo' ? ' y el efectivo sale de la caja del día' : ''}. Entregue el dinero al cliente.</p>
          <label className="eqp-campo"><span>Motivo *</span>
            <input value={datosModal.motivo} onChange={(e) => setDatosModal({ ...datosModal, motivo: e.target.value })} autoFocus />
          </label>
        </Modal>
      )}
      {modal === 'sinCobro' && (
        <Modal titulo="Entregar sin cobro" onCerrar={() => setModal(null)} onAceptar={entregarSinCobro} aceptar="Entregar">
          <p className="eqp-muted">Use esta opción para garantías, equipos no reparados, cortesías o cuando la venta se emitió aparte (indique el número de factura).</p>
          {anticiposOrden.saldo > 0 && (
            <div className="eqp-aviso">El cliente tiene {dinero(anticiposOrden.saldo)} de anticipo sin usar: queda como saldo a su favor para su próxima factura. Si corresponde, devuélvalo antes en «Anticipo del cliente».</div>
          )}
          <label className="eqp-campo"><span>Motivo{orden.totales?.total > 0 && orden.tipo !== 'GARANTIA' && orden.estado !== 'NO_REPARADO' ? ' *' : ''}</span>
            <input value={datosModal.motivo} onChange={(e) => setDatosModal({ ...datosModal, motivo: e.target.value })} />
          </label>
        </Modal>
      )}
      {modal === 'anular' && (
        <Modal titulo={`Anular orden N.° ${orden.numero}`} onCerrar={() => setModal(null)} onAceptar={anular} aceptar="Anular" deshabilitado={!datosModal.motivo?.trim()}>
          <p className="eqp-muted">El equipo se registra como devuelto al cliente.</p>
          {hayEnBodega && <div className="eqp-aviso">Hay repuestos entregados por bodega: si no se usaron, devuélvalos a bodega antes de anular (si no, quedan como consumidos).</div>}
          <label className="eqp-campo"><span>Motivo *</span>
            <input value={datosModal.motivo} onChange={(e) => setDatosModal({ ...datosModal, motivo: e.target.value })} />
          </label>
        </Modal>
      )}
    </div>
  );
}

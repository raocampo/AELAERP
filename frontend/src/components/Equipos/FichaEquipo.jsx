import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Ficha de un equipo: datos, garantía, historial (trazabilidad) y órdenes
// de servicio. Acciones según el permiso: editar, vender/devolver/dar de
// baja (stock propio), notas y abrir una orden de servicio.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import BuscadorCliente from './BuscadorCliente';
import Badge from './Badge';
import {
  ESTADOS_EQUIPO, ESTADOS_ORDEN, TIPOS_ORDEN, TIPOS_EVENTO, CONDICIONES,
  descripcionEquipo, fecha, dinero, imprimirEtiquetaEquipo,
} from './equiposUtils';
import './Equipos.css';

// El reacondicionamiento tiene su propio flujo (tarjeta "Reacondicionamiento").
const ESTADOS_MANUALES = {
  EN_STOCK: 'En stock (devolución / disponible)',
  RESERVADO: 'Reservado',
  VENDIDO: 'Vendido',
  DEVUELTO_PROVEEDOR: 'Devuelto al proveedor',
  BAJA: 'Dar de baja',
};

function detalleEvento(ev) {
  const d = ev.detalle || {};
  const partes = [];
  if (d.numero && ev.documentoTipo !== 'TRADE_IN') partes.push(ev.documentoTipo === 'BAJA_INVENTARIO' ? `Baja de inventario ${d.numero}` : `Orden N.° ${d.numero}`);
  if (ev.tipo === 'TRADE_IN_ANULADO') partes.push(`Trade-in N.° ${d.numero}`);
  if (ev.documentoTipo === 'BAJA_INVENTARIO' && d.causa) partes.push(`Causa: ${d.causa}`);
  if (d.desde && d.hacia) partes.push(`${ESTADOS_EQUIPO[d.desde]?.label || ESTADOS_ORDEN[d.desde]?.label || d.desde} → ${ESTADOS_EQUIPO[d.hacia]?.label || ESTADOS_ORDEN[d.hacia]?.label || d.hacia}`);
  if (d.falla) partes.push(`Falla: ${d.falla}`);
  if (d.diagnostico) partes.push(`Diagnóstico: ${d.diagnostico}`);
  if (d.aprobadoPor) partes.push(`Por: ${d.aprobadoPor}`);
  if (d.documento && d.numeroDocumento) partes.push(`${d.documento === 'FACTURA' ? 'Factura' : 'Nota de venta'} ${d.numeroDocumento}`);
  if (d.documento && !d.numeroDocumento) partes.push(`Documento: ${d.documento}`);
  if (d.garantiaMeses !== undefined) partes.push(`Garantía: ${d.garantiaMeses} mes(es)`);
  if (d.precio) partes.push(`Precio: $${Number(d.precio).toFixed(2)}`);
  if (d.sinCobro) partes.push('Sin cobro');
  if (d.motivo) partes.push(`Motivo: ${d.motivo}`);
  if (d.nota) partes.push(d.nota);
  if (d.texto) partes.push(d.texto);
  if (d.garantia) partes.push(`Garantía: ${d.garantia}`);
  if (ev.tipo === 'TRADE_IN') partes.push(`Trade-in N.° ${d.numero ?? ''} · ${d.cliente || ''} · Valor ${dinero(d.valor)}`);
  if (ev.tipo === 'REACOND_COSTO') {
    partes.push(d.tipo === 'REPUESTO' ? `Repuesto: ${d.cantidad} × ${d.descripcion}` : `Servicio: ${d.descripcion}`);
    if (ev.costo) partes.push(`Costo: ${dinero(ev.costo)}`);
  }
  if (ev.tipo === 'REACOND_FIN') {
    partes.push(`${CONDICIONES[d.condicion] || d.condicion || ''}${d.grado ? ` grado ${d.grado}` : ''}`);
    if (d.costoReparaciones) partes.push(`Costo acumulado: ${dinero(d.costoReparaciones)}`);
  }
  if (ev.tipo === 'MANTENIMIENTO_AGENDADO') partes.push(d.fecha ? `Para el ${fecha(d.fecha)}` : 'Se quitó el mantenimiento agendado');
  if (ev.tipo === 'ENTREGA' && d.proximoMantenimiento) partes.push(`Próximo mantenimiento: ${fecha(d.proximoMantenimiento)}`);
  return partes.filter(Boolean).join(' · ');
}

function ModalEstado({ equipo, onCerrar, onListo }) {
  const [estado, setEstado] = useState(equipo.estado === 'VENDIDO' ? 'EN_STOCK' : 'VENDIDO');
  const [cliente, setCliente] = useState(null);
  const [form, setForm] = useState({ fechaVenta: new Date().toISOString().slice(0, 10), garantiaMeses: '', documento: '', precio: '', motivo: '' });
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      await api.post(`/equipos/${equipo.id}/estado`, {
        estado,
        motivo: form.motivo,
        ...(estado === 'VENDIDO' ? {
          clienteId: cliente?.id, fechaVenta: `${form.fechaVenta}T12:00:00`,
          garantiaMeses: form.garantiaMeses, documento: form.documento, precio: form.precio,
        } : {}),
      });
      toast.success('Estado actualizado');
      onListo();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo cambiar el estado');
    } finally {
      setGuardando(false);
    }
  };
  const meses = equipo.condicion === 'NUEVO' ? equipo.tipo?.garantiaMesesNuevo : equipo.tipo?.garantiaMesesReacond;
  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Cambiar estado</h2>
        <label className="eqp-campo">
          <span>Nuevo estado</span>
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            {Object.entries(ESTADOS_MANUALES).filter(([k]) => k !== equipo.estado).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        {estado === 'VENDIDO' && (
          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            <BuscadorCliente cliente={cliente} onElegir={setCliente} />
            <div className="eqp-grid">
              <label className="eqp-campo"><span>Fecha de venta</span>
                <input type="date" value={form.fechaVenta} onChange={(e) => setForm({ ...form, fechaVenta: e.target.value })} />
              </label>
              <label className="eqp-campo"><span>Garantía (meses)</span>
                <input type="number" min="0" value={form.garantiaMeses} placeholder={meses !== undefined ? `${meses} (del tipo de equipo)` : '0'} onChange={(e) => setForm({ ...form, garantiaMeses: e.target.value })} />
              </label>
              <label className="eqp-campo"><span>Documento de venta</span>
                <input value={form.documento} placeholder="001-001-000000123" onChange={(e) => setForm({ ...form, documento: e.target.value })} />
              </label>
              <label className="eqp-campo"><span>Precio de venta ($)</span>
                <input type="number" min="0" step="0.01" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} />
              </label>
            </div>
            <small className="eqp-muted">La venta se emite como siempre (POS o factura); aquí solo se registra a quién se vendió esta unidad para su garantía e historial.</small>
          </div>
        )}
        <label className="eqp-campo" style={{ marginTop: 12 }}>
          <span>Motivo / nota</span>
          <input value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} />
        </label>
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <AccionEscritura type="button" className="btn-primary" disabled={guardando || (estado === 'VENDIDO' && !cliente)} onClick={guardar}>Guardar</AccionEscritura>
        </div>
      </div>
    </div>
  );
}

// ─── Reacondicionamiento (fase 4) ────────────────────────────────────────────
function ModalCostoReacond({ equipo, onCerrar, onListo }) {
  const [tipo, setTipo] = useState('REPUESTO');
  const [q, setQ] = useState('');
  const [opciones, setOpciones] = useState([]);
  const [repuesto, setRepuesto] = useState(null);
  const [cantidad, setCantidad] = useState('1');
  const [descripcion, setDescripcion] = useState('');
  const [monto, setMonto] = useState('');
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    if (tipo !== 'REPUESTO' || q.trim().length < 2) { setOpciones([]); return undefined; }
    const t = setTimeout(() => {
      api.get(`/equipos/${equipo.id}/repuestos`, { params: { q } }).then((r) => setOpciones(r.data.data || [])).catch(() => setOpciones([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q, tipo, equipo.id]);
  const guardar = async () => {
    setGuardando(true);
    try {
      await api.post(`/equipos/${equipo.id}/reacondicionamiento/costo`, tipo === 'REPUESTO'
        ? { tipo, productoId: repuesto?.id, cantidad }
        : { tipo, descripcion, monto });
      toast.success('Costo agregado');
      onListo();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo agregar');
    } finally {
      setGuardando(false);
    }
  };
  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Agregar costo de reacondicionamiento</h2>
        <label className="eqp-campo"><span>Tipo</span>
          <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="REPUESTO">Repuesto del inventario (se descuenta del stock)</option>
            <option value="SERVICIO">Mano de obra o servicio externo</option>
          </select>
        </label>
        {tipo === 'REPUESTO' ? (
          <>
            <label className="eqp-campo" style={{ marginTop: 10 }}><span>Repuesto</span>
              <input value={repuesto ? `${repuesto.codigoPrincipal} — ${repuesto.nombre}` : q} placeholder="Buscar por nombre o código"
                onChange={(e) => { setRepuesto(null); setQ(e.target.value); }} />
            </label>
            {!repuesto && opciones.length > 0 && (
              <div className="eqp-sugerencias">
                {opciones.map((o) => (
                  <button type="button" key={o.id} onClick={() => setRepuesto(o)}>
                    {o.codigoPrincipal} — {o.nombre} · stock {Number(o.stockActual)} · costo ${Number(o.costoUnitario || 0).toFixed(2)}
                  </button>
                ))}
              </div>
            )}
            <label className="eqp-campo" style={{ marginTop: 10 }}><span>Cantidad</span>
              <input type="number" min="1" step="1" value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
            </label>
            {repuesto && <small className="eqp-muted">Costo: ${(Number(cantidad || 0) * Number(repuesto.costoUnitario || 0)).toFixed(2)} (al costo del inventario)</small>}
          </>
        ) : (
          <div className="eqp-grid" style={{ marginTop: 10 }}>
            <label className="eqp-campo"><span>Descripción</span>
              <input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Mano de obra, cambio de batería externo…" />
            </label>
            <label className="eqp-campo"><span>Costo ($)</span>
              <input type="number" min="0" step="0.01" value={monto} onChange={(e) => setMonto(e.target.value)} />
            </label>
          </div>
        )}
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <AccionEscritura type="button" className="btn-primary" disabled={guardando || (tipo === 'REPUESTO' && !repuesto)} onClick={guardar}>Agregar</AccionEscritura>
        </div>
      </div>
    </div>
  );
}

function ModalTerminarReacond({ equipo, onCerrar, onListo }) {
  const [reacondicionado, setReacondicionado] = useState(true);
  const [grado, setGrado] = useState(equipo.grado || '');
  const [precio, setPrecio] = useState(equipo.precioSugerido ?? '');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      await api.post(`/equipos/${equipo.id}/reacondicionamiento/terminar`, { reacondicionado, grado, precioSugerido: precio, nota });
      toast.success('El equipo volvió al stock');
      onListo();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo terminar');
    } finally {
      setGuardando(false);
    }
  };
  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" onClick={(e) => e.stopPropagation()}>
        <h2>Terminar reacondicionamiento</h2>
        <p className="eqp-muted">Costo acumulado del equipo: <b>{dinero(equipo.costo)}</b>{Number(equipo.costoReparaciones) > 0 ? ` (incluye ${dinero(equipo.costoReparaciones)} de reacondicionamiento)` : ''}.</p>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
          <input type="checkbox" checked={reacondicionado} onChange={(e) => setReacondicionado(e.target.checked)} />
          Queda como <b>reacondicionado</b> (si no, conserva su condición actual)
        </label>
        <div className="eqp-grid">
          {reacondicionado && (
            <label className="eqp-campo"><span>Grado</span>
              <select value={grado} onChange={(e) => setGrado(e.target.value)}>
                <option value="">—</option><option value="A">A — como nuevo</option><option value="B">B — detalles leves</option><option value="C">C — desgaste visible</option>
              </select>
            </label>
          )}
          <label className="eqp-campo"><span>Precio sugerido ($)</span>
            <input type="number" min="0" step="0.01" value={precio} onChange={(e) => setPrecio(e.target.value)} />
          </label>
        </div>
        <label className="eqp-campo" style={{ marginTop: 10 }}><span>Nota</span>
          <input value={nota} onChange={(e) => setNota(e.target.value)} />
        </label>
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <AccionEscritura type="button" className="btn-primary" disabled={guardando || (reacondicionado && !grado)} onClick={guardar}>Terminar</AccionEscritura>
        </div>
      </div>
    </div>
  );
}

function ModalEditar({ equipo, onCerrar, onListo }) {
  const tipo = equipo.tipo;
  const idents = Array.isArray(tipo?.identificadores) && tipo.identificadores.length ? tipo.identificadores : [{ clave: 'serie', etiqueta: 'Serie' }];
  const atributos = Array.isArray(tipo?.atributos) ? tipo.atributos : [];
  const [f, setF] = useState({
    marca: equipo.marca || '', modelo: equipo.modelo || '', notas: equipo.notas || '',
    identificadores: { ...(equipo.identificadores || {}) }, atributos: { ...(equipo.atributos || {}) },
    condicion: equipo.condicion, grado: equipo.grado || '',
    precioSugerido: equipo.precioSugerido ?? '',
    garantiaHasta: equipo.garantiaHasta ? String(equipo.garantiaHasta).slice(0, 10) : '',
  });
  const [guardando, setGuardando] = useState(false);
  const propio = equipo.propietario === 'EMPRESA';
  const guardar = async () => {
    setGuardando(true);
    try {
      const body = { marca: f.marca, modelo: f.modelo, notas: f.notas, identificadores: f.identificadores, atributos: f.atributos };
      if (propio) Object.assign(body, { condicion: f.condicion, grado: f.grado, precioSugerido: f.precioSugerido, garantiaHasta: f.garantiaHasta ? `${f.garantiaHasta}T12:00:00` : null });
      await api.put(`/equipos/${equipo.id}`, body);
      toast.success('Ficha actualizada');
      onListo();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };
  return (
    <div className="eqp-modal-fondo" onClick={onCerrar}>
      <div className="eqp-modal" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
        <h2>Editar ficha</h2>
        <div className="eqp-grid">
          <label className="eqp-campo"><span>Marca</span><input value={f.marca} onChange={(e) => setF({ ...f, marca: e.target.value })} /></label>
          <label className="eqp-campo"><span>Modelo</span><input value={f.modelo} onChange={(e) => setF({ ...f, modelo: e.target.value })} /></label>
          {idents.map((d) => (
            <label className="eqp-campo" key={d.clave}><span>{d.etiqueta}</span>
              <input className="eqp-mono" value={f.identificadores[d.clave] || ''} onChange={(e) => setF({ ...f, identificadores: { ...f.identificadores, [d.clave]: e.target.value } })} />
            </label>
          ))}
          {atributos.map((a) => (
            <label className="eqp-campo" key={a.clave}><span>{a.etiqueta}</span>
              {a.tipo === 'opciones' ? (
                <select value={f.atributos[a.clave] || ''} onChange={(e) => setF({ ...f, atributos: { ...f.atributos, [a.clave]: e.target.value } })}>
                  <option value="">—</option>
                  {(a.opciones || []).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input value={f.atributos[a.clave] || ''} onChange={(e) => setF({ ...f, atributos: { ...f.atributos, [a.clave]: e.target.value } })} />
              )}
            </label>
          ))}
          {propio && (
            <>
              <label className="eqp-campo"><span>Condición</span>
                <select value={f.condicion} onChange={(e) => setF({ ...f, condicion: e.target.value })}>
                  {Object.entries(CONDICIONES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
              <label className="eqp-campo"><span>Grado</span>
                <select value={f.grado} onChange={(e) => setF({ ...f, grado: e.target.value })}>
                  <option value="">—</option><option value="A">A</option><option value="B">B</option><option value="C">C</option>
                </select>
              </label>
              <label className="eqp-campo"><span>Precio sugerido ($)</span>
                <input type="number" min="0" step="0.01" value={f.precioSugerido} onChange={(e) => setF({ ...f, precioSugerido: e.target.value })} />
              </label>
              <label className="eqp-campo"><span>Garantía hasta</span>
                <input type="date" value={f.garantiaHasta} onChange={(e) => setF({ ...f, garantiaHasta: e.target.value })} />
              </label>
            </>
          )}
        </div>
        <label className="eqp-campo" style={{ marginTop: 12 }}><span>Notas</span>
          <textarea rows={2} value={f.notas} onChange={(e) => setF({ ...f, notas: e.target.value })} />
        </label>
        <div className="eqp-modal-pie">
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <AccionEscritura type="button" className="btn-primary" disabled={guardando} onClick={guardar}>Guardar</AccionEscritura>
        </div>
      </div>
    </div>
  );
}

// Mantenimiento preventivo de un equipo de cliente (fase 5).
function MantenimientoEquipo({ equipo, puedeEditar, onListo }) {
  const [valor, setValor] = useState(equipo.proximoMantenimiento ? String(equipo.proximoMantenimiento).slice(0, 10) : '');
  const [guardando, setGuardando] = useState(false);
  const guardar = async (fechaTxt) => {
    setGuardando(true);
    try {
      const r = await api.post(`/servicio-tecnico/equipos/${equipo.id}/mantenimiento`, { fecha: fechaTxt ? `${fechaTxt}T12:00:00` : null });
      toast.success(r.data.mensaje);
      onListo();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };
  return (
    <div className="eqp-card">
      <h2>Mantenimiento preventivo</h2>
      <p className="eqp-muted" style={{ marginTop: 0 }}>
        {equipo.proximoMantenimiento ? <>Próximo mantenimiento: <b>{fecha(equipo.proximoMantenimiento)}</b>. </> : 'Sin mantenimiento agendado. '}
        Aparece en <em>Mantenimientos preventivos</em> para enviarle el recordatorio por WhatsApp.
      </p>
      {puedeEditar && (
        <div className="eqp-fila">
          <input type="date" value={valor} onChange={(e) => setValor(e.target.value)} />
          <AccionEscritura type="button" className="btn-secondary" disabled={guardando || !valor} onClick={() => guardar(valor)}>Agendar</AccionEscritura>
          {equipo.proximoMantenimiento && <AccionEscritura type="button" className="btn-secondary" disabled={guardando} onClick={() => { setValor(''); guardar(null); }}>Quitar</AccionEscritura>}
        </div>
      )}
    </div>
  );
}

export default function FichaEquipo() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { usuario, sistema } = useAuth();
  const puede = (p) => tienePermiso(usuario?.rol, p, usuario?.permisosExtra);
  const [eq, setEq] = useState(null);
  const [modal, setModal] = useState(null);
  const [nota, setNota] = useState('');

  const cargar = useCallback(() => {
    api.get(`/equipos/${id}`)
      .then((r) => setEq(r.data.data))
      .catch((e) => { toast.error(e.response?.data?.mensaje || 'Equipo no encontrado'); navigate('/equipos'); });
  }, [id, navigate]);
  useEffect(() => { cargar(); }, [cargar]);

  const iniciarReacond = async () => {
    if (!window.confirm('El equipo pasa a reacondicionamiento y no se podrá vender hasta terminar. ¿Continuar?')) return;
    try {
      await api.post(`/equipos/${id}/reacondicionamiento/iniciar`);
      toast.success('El equipo pasó a reacondicionamiento');
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo iniciar');
    }
  };

  const agregarNota = async () => {
    if (!nota.trim()) return;
    try {
      await api.post(`/equipos/${id}/nota`, { texto: nota });
      setNota('');
      cargar();
    } catch (e) {
      toast.error(e.response?.data?.mensaje || 'No se pudo guardar la nota');
    }
  };

  if (!eq) return <div className="eqp-page"><div className="eqp-vacio">Cargando…</div></div>;

  const propio = eq.propietario === 'EMPRESA';
  const puedeEditar = propio ? puede('equipos.gestionar') : (puede('equipos.gestionar') || puede('servicio.recepcion'));
  const tallerActivo = sistema?.equiposOpciones?.tallerHabilitado !== false;
  const garantiasActivas = sistema?.equiposOpciones?.garantiasHabilitado !== false;
  const ordenAbierta = (eq.ordenes || []).find((o) => !['ENTREGADO', 'ANULADA'].includes(o.estado));
  const puedeAbrirOrden = tallerActivo && puede('servicio.recepcion') && !ordenAbierta && (!propio || eq.estado === 'VENDIDO');
  const idents = Array.isArray(eq.tipo?.identificadores) ? eq.tipo.identificadores : [];
  const attrDefs = Array.isArray(eq.tipo?.atributos) ? eq.tipo.atributos : [];

  return (
    <div className="eqp-page">
      <div className="eqp-header">
        <div>
          <button type="button" className="btn-secondary" onClick={() => navigate('/equipos')} style={{ marginBottom: 8 }}>← Equipos</button>
          <h1>{descripcionEquipo(eq)} <Badge mapa={ESTADOS_EQUIPO} valor={eq.estado} /></h1>
          <p className="eqp-mono">{eq.identificadorPrincipal}</p>
        </div>
        <div className="eqp-acciones">
          {puedeEditar && <AccionEscritura type="button" className="btn-secondary" onClick={() => setModal('editar')}>Editar</AccionEscritura>}
          <button
            type="button"
            className="btn-secondary"
            title="Etiqueta adhesiva con el código y su código de barras (tamaño: el último usado en la orden)"
            onClick={() => {
              const ok = imprimirEtiquetaEquipo(
                { codigo: eq.identificadores?.interno || eq.identificadorPrincipal, lineas: [eq.cliente?.razonSocial || '', descripcionEquipo(eq)] },
                { tamano: localStorage.getItem('aela_etiqueta_equipo') || '50x25' },
              );
              if (!ok) toast.error('El navegador bloqueó la ventana de impresión');
            }}
          >🏷️ Etiqueta</button>
          {propio && puede('equipos.gestionar') && !['EN_TALLER', 'EN_REACONDICIONAMIENTO'].includes(eq.estado) && <button type="button" className="btn-secondary" onClick={() => setModal('estado')}>Cambiar estado</button>}
          {propio && puede('equipos.gestionar') && eq.estado === 'EN_STOCK' && <button type="button" className="btn-secondary" onClick={iniciarReacond}>Reacondicionar</button>}
          {ordenAbierta && <button type="button" className="btn-primary" onClick={() => navigate(`/servicio-tecnico/${ordenAbierta.id}`)}>Ver orden abierta N.° {ordenAbierta.numero}</button>}
          {puedeAbrirOrden && (
            <button type="button" className="btn-primary" onClick={() => navigate(`/servicio-tecnico/nueva?equipoId=${eq.id}`)}>
              + Orden de servicio
            </button>
          )}
        </div>
      </div>

      <div className="eqp-card">
        <div className="eqp-grid">
          <div className="eqp-dato"><b>Tipo</b>{eq.tipo?.nombre || 'Otro'}</div>
          {Object.entries(eq.identificadores || {}).map(([k, v]) => (
            <div className="eqp-dato" key={k}><b>{k === 'interno' ? 'Código interno (sin serie)' : idents.find((d) => d.clave === k)?.etiqueta || k.toUpperCase()}</b><span className="eqp-mono">{v}</span></div>
          ))}
          {Object.entries(eq.atributos || {}).map(([k, v]) => (
            <div className="eqp-dato" key={k}><b>{attrDefs.find((d) => d.clave === k)?.etiqueta || k}</b>{v}</div>
          ))}
          <div className="eqp-dato"><b>Propietario</b>{propio ? 'Empresa (stock propio)' : 'Cliente'}</div>
          {eq.cliente && <div className="eqp-dato"><b>{propio ? 'Comprador' : 'Cliente'}</b>{eq.cliente.razonSocial}<div className="eqp-muted">{eq.cliente.identificacion}{eq.cliente.telefono ? ` · ${eq.cliente.telefono}` : ''}</div></div>}
          {propio && <div className="eqp-dato"><b>Condición</b>{CONDICIONES[eq.condicion] || eq.condicion}{eq.grado ? ` · Grado ${eq.grado}` : ''}</div>}
          {propio && <div className="eqp-dato"><b>Costo</b>${Number(eq.costo || 0).toFixed(2)}</div>}
          {propio && eq.precioSugerido !== null && <div className="eqp-dato"><b>Precio sugerido</b>${Number(eq.precioSugerido).toFixed(2)}</div>}
          {eq.producto && <div className="eqp-dato"><b>Producto</b>{eq.producto.codigoPrincipal} — {eq.producto.nombre}</div>}
          {eq.fechaVenta && <div className="eqp-dato"><b>Fecha de venta</b>{fecha(eq.fechaVenta)}</div>}
          {garantiasActivas && (eq.garantiaHasta || eq.fechaVenta) && (
            <div className="eqp-dato"><b>Garantía</b>
              <span className={`eqp-badge ${eq.garantia?.vigente ? 'verde' : 'rojo'}`}>{eq.garantia?.texto}</span>
              <div className="eqp-muted">{eq.garantiaHasta ? `Hasta ${fecha(eq.garantiaHasta)}` : ''}</div>
            </div>
          )}
        </div>
        {eq.notas && <p className="eqp-muted" style={{ marginBottom: 0 }}>{eq.notas}</p>}
        {eq.tradeInOrigen && (
          <p style={{ marginBottom: 0 }}>
            Recibido en parte de pago: <a href={`/equipos/trade-in/${eq.tradeInOrigen.id}`} onClick={(e) => { e.preventDefault(); navigate(`/equipos/trade-in/${eq.tradeInOrigen.id}`); }}>trade-in N.° {eq.tradeInOrigen.numero}</a>
          </p>
        )}
      </div>

      {!propio && tallerActivo && (
        <MantenimientoEquipo
          key={String(eq.proximoMantenimiento || '')}
          equipo={eq}
          puedeEditar={puede('servicio.recepcion') || puede('servicio.tecnico')}
          onListo={cargar}
        />
      )}

      {propio && eq.estado === 'EN_REACONDICIONAMIENTO' && (
        <div className="eqp-card">
          <h2>Reacondicionamiento</h2>
          <p className="eqp-muted" style={{ marginTop: 0 }}>
            No se puede vender hasta terminar. Los repuestos salen del inventario y su costo, igual que la mano de obra, se suma al costo de este equipo.
            Costo acumulado: <b>${Number(eq.costoReparaciones || 0).toFixed(2)}</b> · costo total: <b>${Number(eq.costo || 0).toFixed(2)}</b>.
          </p>
          {puede('equipos.gestionar') && (
            <div className="eqp-fila">
              <button type="button" className="btn-secondary" onClick={() => setModal('costoReacond')}>+ Repuesto o servicio</button>
              <button type="button" className="btn-primary" onClick={() => setModal('terminarReacond')}>Terminar reacondicionamiento</button>
            </div>
          )}
        </div>
      )}

      {(eq.ordenes || []).length > 0 && (
        <div className="eqp-card">
          <h2>Órdenes de servicio</h2>
          <table className="eqp-tabla">
            <thead><tr><th>N.°</th><th>Tipo</th><th>Falla</th><th>Estado</th><th className="eqp-ocultar-movil">Ingreso</th></tr></thead>
            <tbody>
              {eq.ordenes.map((o) => (
                <tr key={o.id} className="eqp-click" onClick={() => navigate(`/servicio-tecnico/${o.id}`)}>
                  <td>{o.numero}</td><td>{TIPOS_ORDEN[o.tipo] || o.tipo}</td><td>{o.fallaReportada}</td>
                  <td><Badge mapa={ESTADOS_ORDEN} valor={o.estado} /></td><td className="eqp-ocultar-movil">{fecha(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="eqp-card">
        <h2>Historial</h2>
        <div className="eqp-fila" style={{ marginBottom: 12 }}>
          <input style={{ flex: 1, padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Agregar una nota al historial" onKeyDown={(e) => { if (e.key === 'Enter') agregarNota(); }} />
          <button type="button" className="btn-secondary" onClick={agregarNota}>Agregar</button>
        </div>
        <ul className="eqp-timeline">
          {(eq.eventos || []).map((ev) => (
            <li key={ev.id}>
              <b>{TIPOS_EVENTO[ev.tipo] || ev.tipo}</b> <span className="eqp-muted">· {fecha(ev.fecha, true)}{ev.usuarioNombre ? ` · ${ev.usuarioNombre}` : ''}</span>
              {detalleEvento(ev) && <div className="eqp-muted">{detalleEvento(ev)}</div>}
            </li>
          ))}
        </ul>
      </div>

      {modal === 'estado' && <ModalEstado equipo={eq} onCerrar={() => setModal(null)} onListo={() => { setModal(null); cargar(); }} />}
      {modal === 'editar' && <ModalEditar equipo={eq} onCerrar={() => setModal(null)} onListo={() => { setModal(null); cargar(); }} />}
      {modal === 'costoReacond' && <ModalCostoReacond equipo={eq} onCerrar={() => setModal(null)} onListo={() => { setModal(null); cargar(); }} />}
      {modal === 'terminarReacond' && <ModalTerminarReacond equipo={eq} onCerrar={() => setModal(null)} onListo={() => { setModal(null); cargar(); }} />}
    </div>
  );
}

import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Activos Fijos — operación: ficha técnica, fotos y documentos, mantenimiento
// y toma física de inventario con lector de QR.
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import api from '../../services/api';
import {
  formatMoney, formatFecha, fechaInput, hoyInput, mensajeError, useCuentasMovimiento, descargarArchivo, valorCampoFicha,
  CONDICION_LABEL, TIPO_MT_LABEL, ESTADO_MT_LABEL, RESULTADO_MT_LABEL, RESULTADO_TOMA_LABEL, TIPOS_CAMPO_FICHA,
} from './activosFijosUtils';
import { SelectCuenta, Modal } from './ActivosFijosComunes';
import BotonEscaner from '../shared/BotonEscaner';
import { useLectorCodigo } from '../../context/useLectorCodigo';

const VIGENTES = ['ACTIVO', 'DEPRECIADO'];

function formatTamano(bytes) {
  if (!bytes) return '';
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// ─── Ficha técnica ───────────────────────────────────────────────────────────

/** Campos dinámicos de la ficha según la categoría (para el formulario del activo). */
export function CamposFichaInputs({ campos, valores, onChange }) {
  if (!campos?.length) return null;
  return (
    <div className="af-grid af-grid-3">
      {campos.map((c) => {
        const valor = valores?.[c.clave] ?? '';
        const cambiar = (e) => onChange(c.clave, e.target.value);
        return (
          <label key={c.clave} className="af-field">
            <span>{c.etiqueta}</span>
            {c.tipo === 'lista' ? (
              <select value={valor} onChange={cambiar}>
                <option value="">—</option>
                {c.opciones.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input
                type={c.tipo === 'numero' ? 'number' : c.tipo === 'fecha' ? 'date' : 'text'}
                step={c.tipo === 'numero' ? 'any' : undefined}
                value={c.tipo === 'fecha' ? fechaInput(valor) : valor}
                onChange={cambiar}
                maxLength={c.tipo === 'texto' ? 300 : undefined}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}

/** Editor de los campos de la ficha técnica de una categoría. */
export function EditorCamposFicha({ campos, onChange }) {
  const lista = campos || [];
  const actualizar = (i, cambios) => onChange(lista.map((c, j) => (j === i ? { ...c, ...cambios } : c)));
  const mover = (i, delta) => {
    const j = i + delta;
    if (j < 0 || j >= lista.length) return;
    const copia = [...lista];
    [copia[i], copia[j]] = [copia[j], copia[i]];
    onChange(copia);
  };
  return (
    <div className="af-editor-campos">
      {lista.length === 0 && <p className="af-ayuda">Sin campos. Agregue los datos técnicos que se registran para este tipo de bien (placa, procesador, potencia…).</p>}
      {lista.map((c, i) => (
        <div key={c.clave || `nuevo-${i}`} className="af-editor-campo">
          <input value={c.etiqueta} onChange={(e) => actualizar(i, { etiqueta: e.target.value })} placeholder="Nombre del campo" maxLength={80} required />
          <select value={c.tipo} onChange={(e) => actualizar(i, { tipo: e.target.value })}>
            {Object.entries(TIPOS_CAMPO_FICHA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {c.tipo === 'lista' ? (
            <input
              value={Array.isArray(c.opciones) ? c.opciones.join(', ') : c.opciones || ''}
              onChange={(e) => actualizar(i, { opciones: e.target.value })}
              placeholder="Opciones separadas por coma" required
            />
          ) : <span />}
          <div className="af-editor-campo-acciones">
            <button type="button" className="af-btn af-btn-link" onClick={() => mover(i, -1)} disabled={i === 0} aria-label="Subir">↑</button>
            <button type="button" className="af-btn af-btn-link" onClick={() => mover(i, 1)} disabled={i === lista.length - 1} aria-label="Bajar">↓</button>
            <button type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => onChange(lista.filter((_, j) => j !== i))} aria-label="Quitar">✕</button>
          </div>
        </div>
      ))}
      {lista.length < 30 && (
        <button type="button" className="af-btn af-btn-link" onClick={() => onChange([...lista, { etiqueta: '', tipo: 'texto' }])}>+ Agregar campo</button>
      )}
    </div>
  );
}

/** Panel de lectura de la ficha técnica en el detalle del activo. */
export function PanelFicha({ activo }) {
  const campos = activo.categoria?.camposFicha || [];
  const esp = activo.especificaciones || {};
  const hoy = hoyInput();
  const garantia = fechaInput(activo.garantiaHasta);
  const proximo = fechaInput(activo.proximoMantenimiento);
  return (
    <section className="af-panel">
      <h3>Ficha técnica</h3>
      <dl className="af-dl">
        <dt>Condición</dt>
        <dd><span className={`af-badge af-cond-${(activo.condicion || 'BUENO').toLowerCase()}`}>{CONDICION_LABEL[activo.condicion] || activo.condicion}</span></dd>
        <dt>Garantía</dt>
        <dd>
          {garantia ? <>{formatFecha(activo.garantiaHasta)} {garantia < hoy ? <span className="af-texto-peligro">(vencida)</span> : <span className="af-texto-ok">(vigente)</span>}</> : '—'}
        </dd>
        <dt>Mantenimiento</dt>
        <dd>{activo.frecuenciaMantenimientoMeses ? `Cada ${activo.frecuenciaMantenimientoMeses} mes(es)` : 'Sin plan preventivo'}</dd>
        {proximo && (
          <>
            <dt>Próximo</dt>
            <dd>{formatFecha(activo.proximoMantenimiento)} {proximo < hoy && <span className="af-texto-peligro">(vencido)</span>}</dd>
          </>
        )}
        {campos.map((c) => (
          <FilaFicha key={c.clave} etiqueta={c.etiqueta} valor={valorCampoFicha(c, esp[c.clave])} />
        ))}
      </dl>
      {campos.length === 0 && <p className="af-ayuda">La categoría no tiene campos técnicos definidos; puede agregarlos en Categorías.</p>}
    </section>
  );
}

function FilaFicha({ etiqueta, valor }) {
  return <><dt>{etiqueta}</dt><dd>{valor}</dd></>;
}

// ─── Fotos y documentos ──────────────────────────────────────────────────────

function Miniatura({ adjunto, onVer }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let url = '';
    let cancelado = false;
    api.get(`/activos-fijos/adjuntos/${adjunto.id}`, { responseType: 'blob' })
      .then((r) => {
        if (cancelado) return;
        url = URL.createObjectURL(r.data);
        setSrc(url);
      })
      .catch(() => {});
    return () => { cancelado = true; if (url) URL.revokeObjectURL(url); };
  }, [adjunto.id]);
  return (
    <button type="button" className="af-foto-img" onClick={onVer} title={adjunto.descripcion || adjunto.nombre}>
      {src ? <img src={src} alt={adjunto.descripcion || adjunto.nombre} /> : <span className="af-ayuda">Cargando…</span>}
    </button>
  );
}

export function PanelAdjuntos({ activo, puedeGestionar, onCambio, onError }) {
  const inputRef = useRef(null);
  const [tipoSubida, setTipoSubida] = useState('FOTO');
  const [descripcion, setDescripcion] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const adjuntos = activo.adjuntos || [];
  const fotos = adjuntos.filter((a) => a.tipo === 'FOTO');
  const documentos = adjuntos.filter((a) => a.tipo === 'DOCUMENTO');

  const elegir = (tipo) => {
    setTipoSubida(tipo);
    if (inputRef.current) {
      inputRef.current.accept = tipo === 'FOTO' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,image/jpeg,image/png,image/webp';
      inputRef.current.click();
    }
  };

  const subir = async (e) => {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    if (archivo.size > 3 * 1024 * 1024) { onError('El archivo supera 3 MB'); return; }
    const datos = new FormData();
    datos.append('archivo', archivo);
    datos.append('tipo', tipoSubida);
    if (descripcion.trim()) datos.append('descripcion', descripcion.trim());
    setSubiendo(true);
    try {
      await api.post(`/activos-fijos/${activo.id}/adjuntos`, datos, { headers: { 'Content-Type': 'multipart/form-data' } });
      setDescripcion('');
      onCambio(tipoSubida === 'FOTO' ? 'Foto agregada' : 'Documento agregado');
    } catch (err) {
      onError(mensajeError(err, 'No se pudo subir el archivo'));
    } finally {
      setSubiendo(false);
    }
  };

  const ver = async (a) => {
    try {
      const r = await api.get(`/activos-fijos/adjuntos/${a.id}`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      onError('No se pudo abrir el archivo');
    }
  };

  const eliminar = async (a) => {
    if (!window.confirm(`¿Eliminar ${a.nombre}?`)) return;
    try {
      await api.delete(`/activos-fijos/adjuntos/${a.id}`);
      onCambio('Archivo eliminado');
    } catch (err) {
      onError(mensajeError(err, 'No se pudo eliminar'));
    }
  };

  const principal = async (a) => {
    try {
      await api.post(`/activos-fijos/adjuntos/${a.id}/principal`);
      onCambio('Foto principal actualizada');
    } catch (err) {
      onError(mensajeError(err, 'No se pudo actualizar'));
    }
  };

  return (
    <section className="af-panel">
      <div className="af-panel-header">
        <h3>Fotos y documentos</h3>
        {puedeGestionar && adjuntos.length < 15 && (
          <div className="af-adjuntos-subir">
            <input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Descripción (opcional)" maxLength={200} />
            <button type="button" className="af-btn af-btn-secondary" onClick={() => elegir('FOTO')} disabled={subiendo}>Subir foto</button>
            <button type="button" className="af-btn af-btn-secondary" onClick={() => elegir('DOCUMENTO')} disabled={subiendo}>Subir documento</button>
            <input ref={inputRef} type="file" hidden onChange={subir} />
          </div>
        )}
      </div>
      {subiendo && <div className="af-loading">Subiendo…</div>}
      {adjuntos.length === 0 ? (
        <p className="af-vacio">Sin fotos ni documentos. Adjunte fotos del bien, la factura, la garantía o la matrícula (JPG, PNG, WEBP o PDF, hasta 3 MB).</p>
      ) : (
        <>
          {fotos.length > 0 && (
            <div className="af-fotos">
              {fotos.map((f) => (
                <figure key={f.id} className={`af-foto ${f.principal ? 'af-foto-principal' : ''}`}>
                  <Miniatura adjunto={f} onVer={() => ver(f)} />
                  <figcaption>
                    <span>{f.principal ? '★ Principal' : f.descripcion || f.nombre}</span>
                    {puedeGestionar && (
                      <span className="af-acciones">
                        {!f.principal && <button type="button" className="af-btn af-btn-link" onClick={() => principal(f)} title="Usar en la hoja de vida">★</button>}
                        <AccionEscritura type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => eliminar(f)} aria-label="Eliminar">✕</AccionEscritura>
                      </span>
                    )}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {documentos.length > 0 && (
            <ul className="af-documentos">
              {documentos.map((d) => (
                <li key={d.id}>
                  <button type="button" className="af-btn af-btn-link" onClick={() => ver(d)}>📄 {d.nombre}</button>
                  <span className="af-ayuda">{d.descripcion ? `${d.descripcion} · ` : ''}{formatTamano(d.tamano)} · {formatFecha(d.createdAt)}</span>
                  {puedeGestionar && <AccionEscritura type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => eliminar(d)}>Eliminar</AccionEscritura>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ─── Mantenimiento ───────────────────────────────────────────────────────────

export function FormMantenimiento({ activo, inicial, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    tipo: 'PREVENTIVO', fechaProgramada: hoyInput(), descripcion: '', proveedor: '', responsable: activo.responsable || '', costo: '',
    ...(inicial || {}),
  }));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const r = await api.post(`/activos-fijos/${activo.id}/mantenimientos`, form);
      onSaved(r.data?.mensaje || 'Orden registrada');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar la orden'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={`Orden de mantenimiento · ${activo.codigo} ${activo.nombre}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-2">
          <label className="af-field">
            <span>Tipo *</span>
            <select value={form.tipo} onChange={(e) => set('tipo', e.target.value)}>
              {Object.entries(TIPO_MT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="af-field">
            <span>Fecha programada</span>
            <input type="date" value={form.fechaProgramada} onChange={(e) => set('fechaProgramada', e.target.value)} />
          </label>
          <label className="af-field af-col-2">
            <span>Descripción del trabajo *</span>
            <textarea rows={2} value={form.descripcion} onChange={(e) => set('descripcion', e.target.value)} maxLength={500} required
              placeholder="Ej.: Mantenimiento de los 10.000 km, limpieza interna y cambio de pasta térmica…" />
          </label>
          <label className="af-field"><span>Proveedor / taller</span><input value={form.proveedor} onChange={(e) => set('proveedor', e.target.value)} maxLength={200} /></label>
          <label className="af-field"><span>Responsable</span><input value={form.responsable} onChange={(e) => set('responsable', e.target.value)} maxLength={150} /></label>
          <label className="af-field"><span>Costo estimado</span><input type="number" step="0.01" min="0" value={form.costo} onChange={(e) => set('costo', e.target.value)} /></label>
        </div>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Registrar orden'}</AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

function FormCompletarMantenimiento({ orden, onClose, onSaved }) {
  const cuentas = useCuentasMovimiento();
  const [form, setForm] = useState({
    fechaRealizada: hoyInput(), resultado: 'OK', trabajoRealizado: '', costo: orden.costo ? String(orden.costo) : '',
    proveedor: orden.proveedor || '', contabilizar: false, cuentaGastoId: '', cuentaContrapartidaId: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const r = await api.post(`/activos-fijos/mantenimientos/${orden.id}/completar`, form);
      onSaved(r.data?.mensaje || 'Mantenimiento completado');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo completar'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={`Completar ${orden.numero}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <p className="af-ayuda">{TIPO_MT_LABEL[orden.tipo]} · {orden.descripcion}</p>
        <div className="af-grid af-grid-2">
          <label className="af-field">
            <span>Fecha de realización *</span>
            <input type="date" value={form.fechaRealizada} onChange={(e) => set('fechaRealizada', e.target.value)} required />
          </label>
          <label className="af-field">
            <span>Resultado *</span>
            <select value={form.resultado} onChange={(e) => set('resultado', e.target.value)}>
              {Object.entries(RESULTADO_MT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {form.resultado === 'FUERA_DE_SERVICIO' && <small className="af-ayuda">El activo quedará en condición "Malo"</small>}
          </label>
          <label className="af-field af-col-2">
            <span>Trabajo realizado</span>
            <textarea rows={3} value={form.trabajoRealizado} onChange={(e) => set('trabajoRealizado', e.target.value)} maxLength={5000} />
          </label>
          <label className="af-field"><span>Costo real</span><input type="number" step="0.01" min="0" value={form.costo} onChange={(e) => set('costo', e.target.value)} /></label>
          <label className="af-field"><span>Proveedor / taller</span><input value={form.proveedor} onChange={(e) => set('proveedor', e.target.value)} maxLength={200} /></label>
          <label className="af-check af-col-2">
            <input type="checkbox" checked={form.contabilizar} onChange={(e) => set('contabilizar', e.target.checked)} />
            Generar asiento del costo (Debe gasto de mantenimiento / Haber contrapartida)
          </label>
          {form.contabilizar && (
            <>
              <SelectCuenta label="Gasto de mantenimiento" value={form.cuentaGastoId} cuentas={cuentas} requerido onChange={(v) => set('cuentaGastoId', v)}
                ayuda="Se registra con el centro de costo del activo" />
              <SelectCuenta label="Contrapartida" value={form.cuentaContrapartidaId} cuentas={cuentas} requerido onChange={(v) => set('cuentaContrapartidaId', v)}
                ayuda="Caja, bancos o cuentas por pagar" />
            </>
          )}
        </div>
        <p className="af-ayuda">Si la factura del taller se registra en Compras, no genere el asiento aquí para no duplicar el gasto.</p>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Completar'}</button>
        </div>
      </form>
    </Modal>
  );
}

function TablaMantenimientos({ ordenes, mostrarActivo, puedeGestionar, onCompletar, onEstado, onAbrirActivo }) {
  const hoy = hoyInput();
  return (
    <div className="af-tabla-wrap">
      <table className="af-tabla">
        <thead>
          <tr>
            <th>N°</th>{mostrarActivo && <th>Activo</th>}<th>Tipo</th><th>Programada</th><th>Descripción</th><th>Estado</th>
            <th>Realizada</th><th>Resultado</th><th className="num">Costo</th><th />
          </tr>
        </thead>
        <tbody>
          {ordenes.map((o) => {
            const pendiente = ['PROGRAMADO', 'EN_PROCESO'].includes(o.estado);
            const vencida = pendiente && o.fechaProgramada && fechaInput(o.fechaProgramada) < hoy;
            return (
              <tr key={o.id} className={o.estado === 'CANCELADO' ? 'af-anulada' : ''}>
                <td className="af-codigo">{o.numero}</td>
                {mostrarActivo && (
                  <td>
                    <button type="button" className="af-btn af-btn-link" onClick={() => onAbrirActivo(o.activoFijo.id)}>{o.activoFijo.codigo}</button>
                    <small className="af-sub">{o.activoFijo.nombre}</small>
                  </td>
                )}
                <td>{TIPO_MT_LABEL[o.tipo]}</td>
                <td className={vencida ? 'af-texto-peligro' : ''}>{formatFecha(o.fechaProgramada)}{vencida ? ' (vencida)' : ''}</td>
                <td>{o.descripcion}{o.proveedor ? <small className="af-sub">{o.proveedor}</small> : null}</td>
                <td><span className={`af-badge af-mt-${o.estado.toLowerCase()}`}>{ESTADO_MT_LABEL[o.estado]}</span></td>
                <td>{formatFecha(o.fechaRealizada)}</td>
                <td>{o.resultado ? RESULTADO_MT_LABEL[o.resultado] : '—'}</td>
                <td className="num">{o.costo ? formatMoney(o.costo) : '—'}</td>
                <td className="af-acciones">
                  {puedeGestionar && pendiente && (
                    <>
                      <button type="button" className="af-btn af-btn-link" onClick={() => onCompletar(o)}>Completar</button>
                      {o.estado === 'PROGRAMADO' && <button type="button" className="af-btn af-btn-link" onClick={() => onEstado(o, 'EN_PROCESO')}>Iniciar</button>}
                      <button type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => onEstado(o, 'CANCELADO')}>Cancelar</button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Acciones comunes sobre órdenes (completar, iniciar, cancelar).
function useAccionesMantenimiento({ onCambio, onError }) {
  const [completar, setCompletar] = useState(null);
  const cambiarEstado = async (o, estado) => {
    if (estado === 'CANCELADO' && !window.confirm(`¿Cancelar la orden ${o.numero}?`)) return;
    try {
      await api.post(`/activos-fijos/mantenimientos/${o.id}/estado`, { estado });
      onCambio(estado === 'CANCELADO' ? `Orden ${o.numero} cancelada` : `Orden ${o.numero} en proceso`);
    } catch (err) {
      onError(mensajeError(err, 'No se pudo actualizar la orden'));
    }
  };
  const modal = completar && (
    <FormCompletarMantenimiento
      orden={completar}
      onClose={() => setCompletar(null)}
      onSaved={(m) => { setCompletar(null); onCambio(m); }}
    />
  );
  return { setCompletar, cambiarEstado, modal };
}

/** Sección de mantenimientos en el detalle del activo. */
export function PanelMantenimientos({ activo, puedeGestionar, onCambio, onError }) {
  const [nueva, setNueva] = useState(false);
  const acciones = useAccionesMantenimiento({ onCambio, onError });
  const ordenes = activo.mantenimientos || [];
  const vigente = VIGENTES.includes(activo.estado);
  const gastoTotal = ordenes.filter((o) => o.estado === 'COMPLETADO').reduce((s, o) => s + (o.costo || 0), 0);

  return (
    <section className="af-panel">
      <div className="af-panel-header">
        <h3>Mantenimientos{gastoTotal > 0 ? <small className="af-sub-inline"> · invertido ${formatMoney(gastoTotal)}</small> : null}</h3>
        {puedeGestionar && vigente && <AccionEscritura type="button" className="af-btn af-btn-secondary" onClick={() => setNueva(true)}>+ Nueva orden</AccionEscritura>}
      </div>
      {ordenes.length === 0 ? (
        <p className="af-vacio">Sin órdenes de mantenimiento.{activo.frecuenciaMantenimientoMeses ? '' : ' Defina una frecuencia en "Editar" para recibir alertas de mantenimiento preventivo.'}</p>
      ) : (
        <TablaMantenimientos ordenes={ordenes} puedeGestionar={puedeGestionar} onCompletar={acciones.setCompletar} onEstado={acciones.cambiarEstado} />
      )}
      {nueva && (
        <FormMantenimiento
          activo={activo}
          inicial={activo.proximoMantenimiento ? { fechaProgramada: fechaInput(activo.proximoMantenimiento) } : null}
          onClose={() => setNueva(false)}
          onSaved={(m) => { setNueva(false); onCambio(m); }}
        />
      )}
      {acciones.modal}
    </section>
  );
}

/** Historial de tomas físicas en que participó el activo. */
export function PanelTomasActivo({ tomas }) {
  if (!tomas?.length) return null;
  return (
    <section className="af-panel">
      <h3>Tomas físicas</h3>
      <div className="af-tabla-wrap">
        <table className="af-tabla">
          <thead><tr><th>Toma</th><th>Fecha</th><th>Resultado</th><th>Ubicación encontrada</th><th>Condición</th><th>Observación</th></tr></thead>
          <tbody>
            {tomas.map((t) => (
              <tr key={t.numero}>
                <td className="af-codigo">{t.numero}{t.estadoToma === 'ABIERTA' ? ' (abierta)' : ''}</td>
                <td>{formatFecha(t.fecha)}</td>
                <td><span className={`af-badge af-toma-${t.resultado.toLowerCase()}`}>{RESULTADO_TOMA_LABEL[t.resultado]}</span></td>
                <td>{t.ubicacionEncontrada || '—'}</td>
                <td>{t.condicion ? CONDICION_LABEL[t.condicion] : '—'}</td>
                <td>{t.observacion || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ─── Alertas ─────────────────────────────────────────────────────────────────

/** Resumen compacto de alertas para la cabecera del hub. */
export function AvisoAlertas({ alertas, onVer }) {
  if (!alertas) return null;
  const vencidos = alertas.mantenimientoPorPlan.filter((a) => a.vencido).length + alertas.ordenesPendientes.filter((o) => o.vencida).length;
  const proximos = alertas.mantenimientoPorPlan.filter((a) => !a.vencido).length + alertas.ordenesPendientes.filter((o) => !o.vencida).length;
  const garantias = alertas.garantiasPorVencer.length;
  if (!vencidos && !proximos && !garantias) return null;
  const partes = [];
  if (vencidos) partes.push(`${vencidos} mantenimiento(s) vencido(s)`);
  if (proximos) partes.push(`${proximos} mantenimiento(s) en los próximos ${alertas.dias} días`);
  if (garantias) partes.push(`${garantias} garantía(s) por vencer`);
  return (
    <div className={`af-alert ${vencidos ? 'af-alert-error' : 'af-alert-aviso'} af-alert-accion`}>
      <span>⚠ {partes.join(' · ')}</span>
      <button type="button" className="af-btn af-btn-link" onClick={onVer}>Ver mantenimiento</button>
    </div>
  );
}

// ─── Pestaña Mantenimiento ───────────────────────────────────────────────────

export function TabMantenimiento({ puedeGestionar, onAbrir, onToast, onCambio }) {
  const [estado, setEstado] = useState('PENDIENTES');
  const [ordenes, setOrdenes] = useState([]);
  const [alertas, setAlertas] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [programar, setProgramar] = useState(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [o, a] = await Promise.all([
        api.get('/activos-fijos/mantenimientos', { params: { estado } }),
        api.get('/activos-fijos/alertas', { params: { dias: 30 } }),
      ]);
      setOrdenes(o.data?.data || []);
      setAlertas(a.data?.data || null);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cargar los mantenimientos'));
    } finally {
      setCargando(false);
    }
  }, [estado]);

  useEffect(() => { cargar(); }, [cargar]);

  const despues = (m) => { onToast(m); cargar(); onCambio?.(); };
  const acciones = useAccionesMantenimiento({ onCambio: despues, onError: setError });
  const sinOrden = (alertas?.mantenimientoPorPlan || []).filter((a) => !alertas.ordenesPendientes.some((o) => o.activo.id === a.id));

  return (
    <>
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {alertas && (
        <div className="af-alertas-grid">
          <div className="af-panel">
            <h3>Preventivos por plan <small className="af-sub-inline">(próximos {alertas.dias} días)</small></h3>
            {sinOrden.length === 0 ? <p className="af-vacio">Al día.</p> : (
              <ul className="af-alertas-lista">
                {sinOrden.map((a) => (
                  <li key={a.id}>
                    <button type="button" className="af-btn af-btn-link" onClick={() => onAbrir(a.id)}>{a.codigo}</button> {a.nombre}
                    <span className={a.vencido ? 'af-texto-peligro' : 'af-ayuda'}> · {formatFecha(a.proximoMantenimiento)}{a.vencido ? ' (vencido)' : ''}</span>
                    {puedeGestionar && <button type="button" className="af-btn af-btn-link" onClick={() => setProgramar(a)}>Programar</button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="af-panel">
            <h3>Órdenes por ejecutar</h3>
            {alertas.ordenesPendientes.length === 0 ? <p className="af-vacio">Sin órdenes en los próximos {alertas.dias} días.</p> : (
              <ul className="af-alertas-lista">
                {alertas.ordenesPendientes.map((o) => (
                  <li key={o.id}>
                    <span className="af-codigo">{o.numero}</span> {o.activo.codigo} {o.activo.nombre}
                    <span className={o.vencida ? 'af-texto-peligro' : 'af-ayuda'}> · {formatFecha(o.fechaProgramada)}{o.vencida ? ' (vencida)' : ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="af-panel">
            <h3>Garantías por vencer</h3>
            {alertas.garantiasPorVencer.length === 0 ? <p className="af-vacio">Ninguna en los próximos {alertas.dias} días.</p> : (
              <ul className="af-alertas-lista">
                {alertas.garantiasPorVencer.map((g) => (
                  <li key={g.id}>
                    <button type="button" className="af-btn af-btn-link" onClick={() => onAbrir(g.id)}>{g.codigo}</button> {g.nombre}
                    <span className="af-ayuda"> · vence {formatFecha(g.garantiaHasta)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="af-toolbar">
        <h3 className="af-toolbar-titulo">Órdenes de mantenimiento</h3>
        <div className="af-spacer" />
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="PENDIENTES">Pendientes</option>
          <option value="COMPLETADO">Completadas</option>
          <option value="CANCELADO">Canceladas</option>
          <option value="TODOS">Todas</option>
        </select>
      </div>
      {cargando ? <div className="af-loading">Cargando…</div> : ordenes.length === 0 ? (
        <div className="af-vacio-block"><p>No hay órdenes {estado === 'PENDIENTES' ? 'pendientes' : 'con este filtro'}. Las órdenes se crean desde el detalle de cada activo.</p></div>
      ) : (
        <TablaMantenimientos ordenes={ordenes} mostrarActivo puedeGestionar={puedeGestionar}
          onCompletar={acciones.setCompletar} onEstado={acciones.cambiarEstado} onAbrirActivo={onAbrir} />
      )}
      {programar && (
        <FormMantenimiento
          activo={programar}
          inicial={{ tipo: 'PREVENTIVO', fechaProgramada: fechaInput(programar.proximoMantenimiento) || hoyInput(), descripcion: 'Mantenimiento preventivo programado' }}
          onClose={() => setProgramar(null)}
          onSaved={(m) => { setProgramar(null); despues(m); }}
        />
      )}
      {acciones.modal}
    </>
  );
}

// ─── Toma física ─────────────────────────────────────────────────────────────

function FormNuevaToma({ categorias, ubicaciones, onClose, onSaved }) {
  const [form, setForm] = useState({
    nombre: `Toma física ${new Date().toLocaleDateString('es-EC', { month: 'long', year: 'numeric' })}`,
    fecha: hoyInput(), filtroUbicacion: '', filtroCategoriaId: '', responsable: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const r = await api.post('/activos-fijos/tomas', form);
      onSaved(r.data?.mensaje || 'Toma abierta', r.data?.data);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo abrir la toma'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo="Nueva toma física" onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-2">
          <label className="af-field af-col-2"><span>Nombre *</span><input value={form.nombre} onChange={(e) => set('nombre', e.target.value)} maxLength={150} required /></label>
          <label className="af-field"><span>Fecha *</span><input type="date" value={form.fecha} onChange={(e) => set('fecha', e.target.value)} required /></label>
          <label className="af-field"><span>Responsable del conteo</span><input value={form.responsable} onChange={(e) => set('responsable', e.target.value)} maxLength={150} /></label>
          <label className="af-field">
            <span>Solo la ubicación</span>
            <input list="af-ubicaciones" value={form.filtroUbicacion} onChange={(e) => set('filtroUbicacion', e.target.value)} placeholder="Todas" maxLength={150} />
          </label>
          <label className="af-field">
            <span>Solo la categoría</span>
            <select value={form.filtroCategoriaId} onChange={(e) => set('filtroCategoriaId', e.target.value)}>
              <option value="">Todas</option>
              {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label>
        </div>
        <datalist id="af-ubicaciones">{ubicaciones.map((u) => <option key={u} value={u} />)}</datalist>
        <p className="af-ayuda">Se toma una foto de los activos vigentes con su ubicación y responsable registrados. Solo puede haber una toma abierta a la vez.</p>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Abriendo…' : 'Abrir toma'}</button>
        </div>
      </form>
    </Modal>
  );
}

function FormVerificarItem({ item, ubicaciones, onClose, onSaved }) {
  const [form, setForm] = useState({
    resultado: item.resultado === 'PENDIENTE' ? 'ENCONTRADO' : item.resultado,
    ubicacionEncontrada: item.ubicacionEncontrada || '',
    condicion: item.condicion || item.activoFijo.condicion || '',
    observacion: item.observacion || '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const payload = { ...form, itemId: item.id };
      if (form.resultado !== 'OTRA_UBICACION') payload.ubicacionEncontrada = null;
      await onSaved(payload);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar'));
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={`${item.activoFijo.codigo} · ${item.activoFijo.nombre}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <p className="af-ayuda">Ubicación registrada: <strong>{item.ubicacionEsperada || 'sin ubicación'}</strong>{item.responsableEsperado ? ` · Responsable: ${item.responsableEsperado}` : ''}</p>
        <div className="af-grid af-grid-2">
          <label className="af-field">
            <span>Resultado</span>
            <select value={form.resultado} onChange={(e) => set('resultado', e.target.value)}>
              {Object.entries(RESULTADO_TOMA_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {form.resultado === 'OTRA_UBICACION' && (
            <label className="af-field">
              <span>¿Dónde se encontró? *</span>
              <input list="af-ubicaciones-item" value={form.ubicacionEncontrada} onChange={(e) => set('ubicacionEncontrada', e.target.value)} maxLength={150} required />
              <datalist id="af-ubicaciones-item">{ubicaciones.map((u) => <option key={u} value={u} />)}</datalist>
            </label>
          )}
          {['ENCONTRADO', 'OTRA_UBICACION'].includes(form.resultado) && (
            <label className="af-field">
              <span>Condición física</span>
              <select value={form.condicion} onChange={(e) => set('condicion', e.target.value)}>
                <option value="">Sin cambio</option>
                {Object.entries(CONDICION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
          <label className="af-field af-col-2"><span>Observación</span><input value={form.observacion} onChange={(e) => set('observacion', e.target.value)} maxLength={300} /></label>
        </div>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={guardando}>Guardar</AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

function DetalleToma({ tomaId, ubicaciones, puedeGestionar, onVolver, onToast, onAbrir }) {
  const [toma, setToma] = useState(null);
  const [error, setError] = useState('');
  const [lectura, setLectura] = useState('');
  const [ubicacionActual, setUbicacionActual] = useState('');
  const [ultima, setUltima] = useState(null);
  const [filtro, setFiltro] = useState('TODOS');
  const [buscar, setBuscar] = useState('');
  const [editar, setEditar] = useState(null);
  const [procesando, setProcesando] = useState(false);
  const lecturaRef = useRef(null);

  const cargar = useCallback(async () => {
    try {
      const r = await api.get(`/activos-fijos/tomas/${tomaId}`);
      setToma(r.data?.data || null);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cargar la toma'));
    }
  }, [tomaId]);

  useEffect(() => { cargar(); }, [cargar]);

  const abierta = toma?.estado === 'ABIERTA' && puedeGestionar;
  const enfocar = () => setTimeout(() => lecturaRef.current?.focus(), 0);

  const verificar = async (payload) => {
    const r = await api.post(`/activos-fijos/tomas/${tomaId}/verificar`, payload);
    await cargar();
    return r.data?.data;
  };

  const registrarLectura = async (texto) => {
    setProcesando(true);
    try {
      const item = await verificar({ lectura: texto, ubicacionEncontrada: ubicacionActual.trim() || undefined });
      setUltima({ ok: true, texto: `${item.codigo} · ${item.nombre}: ${RESULTADO_TOMA_LABEL[item.resultado]}${item.resultado === 'OTRA_UBICACION' ? ` (${item.ubicacionEncontrada})` : ''}`, otra: item.resultado === 'OTRA_UBICACION' });
    } catch (err) {
      setUltima({ ok: false, texto: mensajeError(err, 'No se pudo registrar la lectura') });
    } finally {
      setLectura('');
      setProcesando(false);
      enfocar();
    }
  };

  const leer = async (e) => {
    e.preventDefault();
    const texto = lectura.trim();
    if (!texto || procesando) return;
    await registrarLectura(texto);
  };

  // Lecturas con la cámara o con el celular vinculado: se registran en orden,
  // una tras otra, aunque lleguen varias seguidas.
  const colaLecturas = useRef(Promise.resolve());
  const leerCodigo = (codigo) => {
    const texto = String(codigo || '').trim();
    if (!texto) return;
    colaLecturas.current = colaLecturas.current.then(() => registrarLectura(texto)).catch(() => {});
  };
  useLectorCodigo(leerCodigo, { activo: abierta });

  const marcar = async (item, resultado) => {
    try {
      await verificar({ itemId: item.id, resultado });
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar'));
    }
  };

  const cerrar = async () => {
    const r = toma.resumen;
    const msg = `¿Cerrar la toma ${toma.numero}?\n\n${r.PENDIENTE} pendiente(s) pasarán a "No encontrado".`
      + `${r.OTRA_UBICACION ? `\n${r.OTRA_UBICACION} activo(s) encontrados en otra ubicación se trasladarán automáticamente.` : ''}`;
    if (!window.confirm(msg)) return;
    try {
      const res = await api.post(`/activos-fijos/tomas/${tomaId}/cerrar`, { aplicarTraslados: true });
      onToast(res.data?.mensaje || 'Toma cerrada');
      cargar();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cerrar la toma'));
    }
  };

  const anular = async () => {
    if (!window.confirm(`¿Anular la toma ${toma.numero}? Se descartan las verificaciones registradas.`)) return;
    try {
      const res = await api.post(`/activos-fijos/tomas/${tomaId}/anular`);
      onToast(res.data?.mensaje || 'Toma anulada');
      onVolver();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo anular'));
    }
  };

  const items = useMemo(() => {
    if (!toma) return [];
    const q = buscar.trim().toLowerCase();
    return toma.items.filter((i) => (filtro === 'TODOS' || i.resultado === filtro)
      && (!q || `${i.activoFijo.codigo} ${i.activoFijo.nombre} ${i.activoFijo.serie || ''} ${i.ubicacionEsperada || ''}`.toLowerCase().includes(q)));
  }, [toma, filtro, buscar]);

  if (error && !toma) return <div className="af-alert af-alert-error">{error}</div>;
  if (!toma) return <div className="af-loading">Cargando toma…</div>;
  const r = toma.resumen;

  return (
    <>
      <button type="button" className="af-btn af-btn-link" onClick={onVolver}>← Volver a tomas</button>
      <div className="af-panel-header">
        <div>
          <h3 style={{ margin: 0 }}>{toma.numero} · {toma.nombre}</h3>
          <p className="af-ayuda" style={{ margin: '0.2rem 0 0' }}>
            {formatFecha(toma.fecha)}{toma.filtroUbicacion ? ` · Ubicación: ${toma.filtroUbicacion}` : ''}{toma.responsable ? ` · Responsable: ${toma.responsable}` : ''}
            {' · '}<span className={`af-badge af-tomaestado-${toma.estado.toLowerCase()}`}>{toma.estado === 'ABIERTA' ? 'Abierta' : toma.estado === 'CERRADA' ? 'Cerrada' : 'Anulada'}</span>
          </p>
        </div>
        <div className="af-hub-header-actions">
          <button type="button" className="af-btn af-btn-secondary"
            onClick={() => descargarArchivo(`/activos-fijos/tomas/${tomaId}`, `Toma-fisica-${toma.numero}.xlsx`, setError, { formato: 'xlsx' })}>Exportar Excel</button>
          {abierta && <AccionEscritura type="button" className="af-btn af-btn-secondary" onClick={anular}>Anular</AccionEscritura>}
          {abierta && <button type="button" className="af-btn af-btn-primary" onClick={cerrar}>Cerrar toma</button>}
        </div>
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}

      <div className="af-cards">
        <div className="af-card"><span>Avance</span><strong>{r.avance}%</strong><div className="af-progress"><div style={{ width: `${r.avance}%` }} /></div><small>{r.verificados} de {r.total}</small></div>
        <div className="af-card"><span>Encontrados</span><strong className="af-texto-ok">{r.ENCONTRADO}</strong></div>
        <div className="af-card"><span>En otra ubicación</span><strong className="af-texto-aviso">{r.OTRA_UBICACION}</strong></div>
        <div className="af-card"><span>No encontrados</span><strong className="af-texto-peligro">{r.NO_ENCONTRADO}</strong></div>
        <div className="af-card"><span>Pendientes</span><strong>{r.PENDIENTE}</strong></div>
      </div>

      {abierta && (
        <form className="af-lector" onSubmit={leer}>
          <label className="af-field af-lector-input">
            <span>Lectura del QR o código del activo</span>
            <input ref={lecturaRef} value={lectura} onChange={(e) => setLectura(e.target.value)} autoFocus autoComplete="off"
              placeholder="Escanee la etiqueta con el lector o escriba AF-00001 y presione Enter" disabled={procesando} />
          </label>
          <label className="af-field">
            <span>Ubicación donde está verificando</span>
            <input list="af-ubicaciones-toma" value={ubicacionActual} onChange={(e) => setUbicacionActual(e.target.value)} placeholder="Opcional" maxLength={150} />
            <datalist id="af-ubicaciones-toma">{ubicaciones.map((u) => <option key={u} value={u} />)}</datalist>
          </label>
          <div className="af-lector-botones">
            <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={procesando || !lectura.trim()}>Registrar</AccionEscritura>
            <BotonEscaner onCodigo={leerCodigo} titulo="Leer etiquetas de activos con la cámara" />
          </div>
          {ultima && (
            <div className={`af-alert ${ultima.ok ? (ultima.otra ? 'af-alert-aviso' : 'af-alert-ok') : 'af-alert-error'} af-lector-resultado`}>
              {ultima.ok ? '✔ ' : '✖ '}{ultima.texto}
            </div>
          )}
          <p className="af-ayuda af-lector-ayuda">
            Si indica la ubicación donde está verificando y no coincide con la registrada, el activo queda "En otra ubicación" y se traslada al cerrar la toma.
          </p>
        </form>
      )}

      <div className="af-toolbar">
        <input className="af-buscar" placeholder="Buscar por código, nombre, serie o ubicación…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <div className="af-chips">
          {['TODOS', 'PENDIENTE', 'ENCONTRADO', 'OTRA_UBICACION', 'NO_ENCONTRADO'].map((k) => (
            <button key={k} type="button" className={`af-chip ${filtro === k ? 'active' : ''}`} onClick={() => setFiltro(k)}>
              {k === 'TODOS' ? `Todos (${r.total})` : `${RESULTADO_TOMA_LABEL[k]} (${r[k]})`}
            </button>
          ))}
        </div>
      </div>
      <div className="af-tabla-wrap">
        <table className="af-tabla">
          <thead>
            <tr><th>Código</th><th>Activo</th><th>Ubicación registrada</th><th>Resultado</th><th>Encontrado en</th><th>Condición</th><th>Observación</th><th /></tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td className="af-codigo"><button type="button" className="af-btn af-btn-link" onClick={() => onAbrir(i.activoFijo.id)}>{i.activoFijo.codigo}</button></td>
                <td>{i.activoFijo.nombre}<small className="af-sub">{i.activoFijo.categoria?.nombre}{i.activoFijo.serie ? ` · S/N ${i.activoFijo.serie}` : ''}</small></td>
                <td>{i.ubicacionEsperada || '—'}{i.responsableEsperado ? <small className="af-sub">{i.responsableEsperado}</small> : null}</td>
                <td><span className={`af-badge af-toma-${i.resultado.toLowerCase()}`}>{RESULTADO_TOMA_LABEL[i.resultado]}</span></td>
                <td>{i.resultado === 'OTRA_UBICACION' ? i.ubicacionEncontrada : '—'}</td>
                <td>{i.condicion ? CONDICION_LABEL[i.condicion] : '—'}</td>
                <td>{i.observacion || ''}</td>
                <td className="af-acciones">
                  {abierta && (
                    <>
                      {i.resultado !== 'ENCONTRADO' && <button type="button" className="af-btn af-btn-link" onClick={() => marcar(i, 'ENCONTRADO')} title="Encontrado en su ubicación">✔</button>}
                      {i.resultado !== 'NO_ENCONTRADO' && <button type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => marcar(i, 'NO_ENCONTRADO')} title="No encontrado">✖</button>}
                      <button type="button" className="af-btn af-btn-link" onClick={() => setEditar(i)}>Detalle</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={8} className="af-vacio">Sin activos con este filtro.</td></tr>}
          </tbody>
        </table>
      </div>
      {editar && (
        <FormVerificarItem
          item={editar}
          ubicaciones={ubicaciones}
          onClose={() => { setEditar(null); enfocar(); }}
          onSaved={async (payload) => { await verificar(payload); setEditar(null); enfocar(); }}
        />
      )}
    </>
  );
}

export function TabTomaFisica({ categorias, puedeGestionar, onToast, onAbrir, onCambio }) {
  const [tomas, setTomas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [seleccion, setSeleccion] = useState(null);
  const [nueva, setNueva] = useState(false);
  const [ubicaciones, setUbicaciones] = useState([]);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const r = await api.get('/activos-fijos/tomas');
      setTomas(r.data?.data || []);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cargar las tomas'));
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    api.get('/activos-fijos', { params: { estado: 'VIGENTES' } })
      .then((r) => {
        const set = new Set((r.data?.data || []).map((a) => (a.ubicacion || '').trim()).filter(Boolean));
        setUbicaciones([...set].sort((a, b) => a.localeCompare(b, 'es')));
      })
      .catch(() => {});
  }, []);

  if (seleccion) {
    return (
      <DetalleToma
        tomaId={seleccion}
        ubicaciones={ubicaciones}
        puedeGestionar={puedeGestionar}
        onToast={(m) => { onToast(m); onCambio?.(); }}
        onAbrir={onAbrir}
        onVolver={() => { setSeleccion(null); cargar(); }}
      />
    );
  }

  const abierta = tomas.find((t) => t.estado === 'ABIERTA');
  return (
    <>
      <div className="af-toolbar">
        <p className="af-ayuda" style={{ margin: 0 }}>
          Verifique físicamente los activos con el lector de códigos QR (o la cámara del celular) leyendo las etiquetas impresas desde la pestaña Activos.
        </p>
        <div className="af-spacer" />
        {puedeGestionar && !abierta && <AccionEscritura type="button" className="af-btn af-btn-primary" onClick={() => setNueva(true)}>+ Nueva toma física</AccionEscritura>}
        {abierta && <button type="button" className="af-btn af-btn-primary" onClick={() => setSeleccion(abierta.id)}>Continuar {abierta.numero}</button>}
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {cargando ? <div className="af-loading">Cargando…</div> : tomas.length === 0 ? (
        <div className="af-vacio-block"><p>Aún no hay tomas físicas. Una toma compara los activos registrados con los que realmente existen y dónde están.</p></div>
      ) : (
        <div className="af-tabla-wrap">
          <table className="af-tabla af-tabla-click">
            <thead>
              <tr><th>N°</th><th>Nombre</th><th>Fecha</th><th>Alcance</th><th>Estado</th><th className="num">Activos</th><th className="num">Encontrados</th><th className="num">Otra ubic.</th><th className="num">No encontrados</th><th className="num">Avance</th></tr>
            </thead>
            <tbody>
              {tomas.map((t) => (
                <tr key={t.id} onClick={() => setSeleccion(t.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setSeleccion(t.id); }}
                  className={t.estado === 'ANULADA' ? 'af-anulada' : ''}>
                  <td className="af-codigo">{t.numero}</td>
                  <td>{t.nombre}</td>
                  <td>{formatFecha(t.fecha)}</td>
                  <td>{[t.filtroUbicacion, categorias.find((c) => c.id === t.filtroCategoriaId)?.nombre].filter(Boolean).join(' · ') || 'Todos los activos'}</td>
                  <td><span className={`af-badge af-tomaestado-${t.estado.toLowerCase()}`}>{t.estado === 'ABIERTA' ? 'Abierta' : t.estado === 'CERRADA' ? 'Cerrada' : 'Anulada'}</span></td>
                  <td className="num">{t.resumen.total}</td>
                  <td className="num">{t.resumen.ENCONTRADO}</td>
                  <td className="num">{t.resumen.OTRA_UBICACION}</td>
                  <td className="num">{t.resumen.NO_ENCONTRADO}</td>
                  <td className="num">{t.resumen.avance}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {nueva && (
        <FormNuevaToma
          categorias={categorias.filter((c) => c.activo)}
          ubicaciones={ubicaciones}
          onClose={() => setNueva(false)}
          onSaved={(m, toma) => { setNueva(false); onToast(m); cargar(); if (toma?.id) setSeleccion(toma.id); }}
        />
      )}
    </>
  );
}

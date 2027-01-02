import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// Bajas de inventario con su respaldo tributario (art. 28 num. 8 RLRTI y
// Circular NAC-DGECCGC26-00000006): registro que descuenta stock y genera el
// asiento, datos de la declaración juramentada, acta PDF y documentos.
// Reutiliza los componentes y estilos de Activos Fijos (prefijo af-).
import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import {
  formatMoney, formatFecha, fechaInput, hoyInput, mensajeError, useCuentasMovimiento, abrirPdf, descargarArchivo,
} from '../ActivosFijos/activosFijosUtils';
import { SelectCuenta, Modal } from '../ActivosFijos/ActivosFijosComunes';
import '../ActivosFijos/ActivosFijos.css';
import './BajasInventario.css';

const cant = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });

function BadgeJustificacion({ baja }) {
  if (baja.estado === 'ANULADA') return <span className="af-badge af-badge-baja">Anulada</span>;
  return baja.justificada
    ? <span className="af-badge af-badge-activo">Justificada</span>
    : <span className="af-badge af-badge-vendido">Pendiente</span>;
}

// ─── Comparecientes y declaración juramentada ────────────────────────────────
function CamposJustificacion({ form, set, destino }) {
  return (
    <>
      {destino === 'DONACION' && (
        <fieldset>
          <legend>Entidad beneficiaria de la donación</legend>
          <div className="af-grid af-grid-3">
            <label className="af-field af-col-2"><span>Razón social</span><input value={form.beneficiarioNombre || ''} onChange={(e) => set('beneficiarioNombre', e.target.value)} maxLength={300} /></label>
            <label className="af-field"><span>RUC</span><input value={form.beneficiarioRuc || ''} onChange={(e) => set('beneficiarioRuc', e.target.value.replace(/\D/g, ''))} maxLength={13} inputMode="numeric" /></label>
            <label className="af-field af-col-2"><span>Representante legal</span><input value={form.beneficiarioRepresentante || ''} onChange={(e) => set('beneficiarioRepresentante', e.target.value)} maxLength={200} /></label>
          </div>
          <p className="af-ayuda">Debe ser una entidad pública o una institución privada sin fines de lucro con estatutos aprobados; su representante comparece en la declaración.</p>
        </fieldset>
      )}
      <fieldset>
        <legend>Declaración juramentada (justifica la deducibilidad)</legend>
        <div className="af-grid af-grid-3">
          <label className="af-field"><span>Representante legal</span><input value={form.representanteLegal || ''} onChange={(e) => set('representanteLegal', e.target.value)} maxLength={200} /></label>
          <label className="af-field"><span>Bodeguero(a)</span><input value={form.bodeguero || ''} onChange={(e) => set('bodeguero', e.target.value)} maxLength={200} /></label>
          <label className="af-field"><span>Contador(a)</span><input value={form.contador || ''} onChange={(e) => set('contador', e.target.value)} maxLength={200} /></label>
          <label className="af-field"><span>Fecha de la declaración</span><input type="date" value={form.declaracionFecha || ''} onChange={(e) => set('declaracionFecha', e.target.value)} /></label>
          <label className="af-field"><span>Notaría o juzgado</span><input value={form.declaracionNotaria || ''} onChange={(e) => set('declaracionNotaria', e.target.value)} maxLength={200} /></label>
          <label className="af-field"><span>N° / referencia</span><input value={form.declaracionNumero || ''} onChange={(e) => set('declaracionNumero', e.target.value)} maxLength={80} /></label>
        </div>
        <p className="af-ayuda">
          Se otorga ante notario o juez por el representante legal, el bodeguero y el contador. Puede completarse después: desde la Circular
          NAC-DGECCGC26-00000006 ya no rige el plazo del 31 de diciembre. Mientras falte, la pérdida se reporta como no deducible.
        </p>
      </fieldset>
    </>
  );
}

// ─── Unidades con IMEI / serie de una línea (módulo Equipos) ─────────────────
function UnidadesBaja({ item, onCambiar }) {
  const [filtro, setFiltro] = useState('');
  if (!item.unidades) return <p className="af-ayuda">Cargando unidades…</p>;
  const marcadas = new Set(item.equipos);
  const marcar = (id, si) => {
    const nuevo = new Set(marcadas);
    if (si) nuevo.add(id); else nuevo.delete(id);
    onCambiar([...nuevo]);
  };
  const texto = (u) => [u.identificadorPrincipal, ...(u.idents || []).map((x) => x.valor)].join(' ');
  const visibles = item.unidades.filter((u) => !filtro.trim() || texto(u).toLowerCase().includes(filtro.trim().toLowerCase()));
  const leer = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = filtro.trim();
    if (!v) return;
    const u = item.unidades.find((x) => texto(x).split(' ').includes(v));
    if (u) { marcar(u.id, true); setFiltro(''); }
  };
  return (
    <div className="bi-unidades">
      <div className="bi-unidades-cab">
        <strong>IMEI / series que salen:</strong> {marcadas.size} marcada(s) de {item.unidades.length} en stock
        {item.sinRegistrar > 0 && <span className="af-ayuda"> · {cant(item.sinRegistrar)} unidad(es) del stock no tienen IMEI registrado y pueden salir sin marcar</span>}
      </div>
      {item.unidades.length > 6 && (
        <input value={filtro} onChange={(e) => setFiltro(e.target.value)} onKeyDown={leer}
          placeholder="Buscar o escanear el IMEI / serie (Enter = marcar)" className="bi-unidades-filtro" />
      )}
      {item.unidades.length === 0 ? <p className="af-ayuda">No hay unidades registradas en stock de este producto.</p> : (
        <div className="bi-unidades-lista">
          {visibles.map((u) => (
            <label key={u.id} className={marcadas.has(u.id) ? 'marcada' : ''}>
              <input type="checkbox" checked={marcadas.has(u.id)} onChange={(e) => marcar(u.id, e.target.checked)} />
              <span className="af-codigo">{u.identificadorPrincipal}</span>
              {u.condicion && u.condicion !== 'NUEVO' ? <small> {u.condicion.toLowerCase()}{u.grado ? ` ${u.grado}` : ''}</small> : null}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Nueva baja ──────────────────────────────────────────────────────────────
function FormNuevaBaja({ opciones, onClose, onSaved }) {
  const cuentas = useCuentasMovimiento();
  const [form, setForm] = useState({
    fecha: hoyInput(), causa: 'CADUCIDAD', destino: 'DESTRUCCION', descripcion: '',
    cuentaGastoId: opciones.cuentas?.gasto ? String(opciones.cuentas.gasto.id) : '',
    cuentaInventarioId: opciones.cuentas?.inventario ? String(opciones.cuentas.inventario.id) : '',
  });
  const [items, setItems] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [resultados, setResultados] = useState([]);
  const [verDeclaracion, setVerDeclaracion] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  useEffect(() => {
    const q = busqueda.trim();
    if (q.length < 2) { setResultados([]); return undefined; }
    const t = setTimeout(() => {
      api.get('/inventario/bajas/productos', { params: { q } }).then((r) => setResultados(r.data?.data || [])).catch(() => setResultados([]));
    }, 250);
    return () => clearTimeout(t);
  }, [busqueda]);

  const agregar = (p) => {
    // Con el módulo Equipos, los productos con IMEI / serie piden marcar las unidades.
    const serie = Boolean(opciones.equipos && p.controlSerie);
    if (items.some((i) => i.productoId === p.id)) { setBusqueda(''); setResultados([]); return; }
    setItems((lista) => [...lista, {
      productoId: p.id, codigo: p.codigoPrincipal, nombre: p.nombre, stock: p.stockActual, costoUnitario: p.costoUnitario, cantidad: '', observacion: '',
      serie, equipos: [], unidades: serie ? null : undefined, sinRegistrar: 0,
    }]);
    if (serie) {
      api.get(`/inventario/bajas/unidades/${p.id}`)
        .then((r) => setItems((lista) => lista.map((i) => (i.productoId === p.id
          ? { ...i, unidades: r.data?.data?.unidades || [], sinRegistrar: r.data?.data?.sinRegistrar || 0 } : i))))
        .catch(() => setItems((lista) => lista.map((i) => (i.productoId === p.id ? { ...i, unidades: [] } : i))));
    }
    setBusqueda('');
    setResultados([]);
  };
  const cambiarItem = (id, campo, valor) => setItems((lista) => lista.map((i) => (i.productoId === id ? { ...i, [campo]: valor } : i)));
  // Al marcar unidades, la cantidad sigue al número de marcadas (más las que salgan sin IMEI).
  const cambiarUnidades = (id, equipos) => setItems((lista) => lista.map((i) => {
    if (i.productoId !== id) return i;
    const sinImeiAntes = Math.max(0, (Number(i.cantidad) || 0) - i.equipos.length);
    return { ...i, equipos, cantidad: String(equipos.length + Math.min(sinImeiAntes, i.sinRegistrar)) };
  }));
  const total = items.reduce((s, i) => s + Number(i.cantidad || 0) * i.costoUnitario, 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!items.length) { setError('Agregue al menos un producto'); return; }
    const excedido = items.find((i) => Number(i.cantidad) > i.stock);
    if (excedido) { setError(`La cantidad de ${excedido.nombre} supera el stock (${cant(excedido.stock)})`); return; }
    for (const i of items.filter((x) => x.serie)) {
      const n = Number(i.cantidad);
      if (!Number.isInteger(n)) { setError(`${i.nombre} se maneja por unidades: la cantidad debe ser un número entero`); return; }
      if (n < i.equipos.length) { setError(`${i.nombre}: marcó ${i.equipos.length} unidades y la cantidad es ${n}`); return; }
      if (n - i.equipos.length > i.sinRegistrar) {
        setError(i.sinRegistrar > 0
          ? `${i.nombre}: marque las unidades que salen (solo ${cant(i.sinRegistrar)} del stock no tienen IMEI registrado)`
          : `${i.nombre}: marque qué unidades (IMEI / serie) se dan de baja`);
        return;
      }
    }
    if (!window.confirm(`¿Registrar la baja por $${formatMoney(total)}? Se descontará el stock${opciones.contabilidad ? ' y se generará el asiento contable' : ''}.`)) return;
    setGuardando(true);
    try {
      const r = await api.post('/inventario/bajas', {
        ...form,
        cuentaGastoId: form.cuentaGastoId || null,
        cuentaInventarioId: form.cuentaInventarioId || null,
        items: items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, observacion: i.observacion, ...(i.serie ? { equipos: i.equipos } : {}) })),
      });
      onSaved(r.data?.mensaje || 'Baja registrada', r.data?.data?.baja?.id);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar la baja'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo="Nueva baja de inventario" onClose={onClose} ancho="lg">
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-3">
          <label className="af-field"><span>Fecha *</span><input type="date" value={form.fecha} onChange={(e) => set('fecha', e.target.value)} required /></label>
          <label className="af-field">
            <span>Causa *</span>
            <select value={form.causa} onChange={(e) => set('causa', e.target.value)}>
              {Object.entries(opciones.causas).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="af-field">
            <span>Destino de los bienes *</span>
            <select value={form.destino} onChange={(e) => set('destino', e.target.value)}>
              {Object.entries(opciones.destinos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="af-field af-col-3">
            <span>Motivo y circunstancias *</span>
            <textarea rows={2} value={form.descripcion} onChange={(e) => set('descripcion', e.target.value)} maxLength={2000} required
              placeholder="Ej.: Lote 2611 vencido el 30/11/2026; se destruye en presencia del bodeguero y el contador." />
          </label>
        </div>

        <fieldset>
          <legend>Productos</legend>
          <div className="bi-buscador">
            <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar producto por código o nombre (con stock)…" />
            {resultados.length > 0 && (
              <ul className="bi-resultados">
                {resultados.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => agregar(p)}>
                      <strong>{p.codigoPrincipal}</strong> {p.nombre}
                      <span className="af-ayuda"> · stock {cant(p.stockActual)} · costo ${formatMoney(p.costoUnitario)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {items.length > 0 && (
            <div className="af-tabla-wrap">
              <table className="af-tabla">
                <thead><tr><th>Producto</th><th className="num">Stock</th><th className="num">Cantidad</th><th className="num">Costo unit.</th><th className="num">Total</th><th>Observación</th><th /></tr></thead>
                <tbody>
                  {items.map((i) => (
                    <Fragment key={i.productoId}>
                    <tr>
                      <td><span className="af-codigo">{i.codigo}</span> {i.nombre}{i.serie && <small className="af-sub">Con IMEI / serie</small>}</td>
                      <td className="num">{cant(i.stock)}</td>
                      <td className="num">
                        <input className="bi-cantidad" type="number" min={i.serie ? 1 : 0.001} step={i.serie ? 1 : 'any'} max={i.stock} value={i.cantidad}
                          onChange={(e) => cambiarItem(i.productoId, 'cantidad', e.target.value)} required />
                      </td>
                      <td className="num">{formatMoney(i.costoUnitario)}</td>
                      <td className="num">{formatMoney(Number(i.cantidad || 0) * i.costoUnitario)}</td>
                      <td><input value={i.observacion} onChange={(e) => cambiarItem(i.productoId, 'observacion', e.target.value)} maxLength={300} placeholder="Opcional" /></td>
                      <td><button type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => setItems((l) => l.filter((x) => x.productoId !== i.productoId))} aria-label="Quitar">✕</button></td>
                    </tr>
                    {i.serie && (
                      <tr className="bi-fila-unidades">
                        <td colSpan={7}><UnidadesBaja item={i} onCambiar={(eq) => cambiarUnidades(i.productoId, eq)} /></td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={4}>Total al costo</td><td className="num">{formatMoney(total)}</td><td colSpan={2} /></tr></tfoot>
              </table>
            </div>
          )}
          <p className="af-ayuda">La baja se valora al costo unitario registrado de cada producto.</p>
        </fieldset>

        {opciones.contabilidad && (
          <fieldset>
            <legend>Asiento contable</legend>
            {cuentas.length > 0 ? (
              <div className="af-grid af-grid-2">
                <SelectCuenta label="Cuenta de gasto (pérdida por baja)" value={form.cuentaGastoId} cuentas={cuentas} requerido onChange={(v) => set('cuentaGastoId', v)} />
                <SelectCuenta label="Cuenta de inventario" value={form.cuentaInventarioId} cuentas={cuentas} requerido onChange={(v) => set('cuentaInventarioId', v)} />
              </div>
            ) : (
              <p className="af-ayuda">
                Debe {opciones.cuentas?.gasto ? `${opciones.cuentas.gasto.codigo} ${opciones.cuentas.gasto.nombre}` : 'cuenta de gasto (configúrela en contabilidad)'} /
                Haber {opciones.cuentas?.inventario ? `${opciones.cuentas.inventario.codigo} ${opciones.cuentas.inventario.nombre}` : 'cuenta de inventario'}
              </p>
            )}
          </fieldset>
        )}

        {verDeclaracion
          ? <CamposJustificacion form={form} set={set} destino={form.destino} />
          : (
            <button type="button" className="af-btn af-btn-link" onClick={() => setVerDeclaracion(true)}>
              + Agregar ya los comparecientes y la declaración juramentada (también se puede después)
            </button>
          )}

        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <AccionEscritura type="submit" className="af-btn af-btn-danger" disabled={guardando || !items.length}>{guardando ? 'Registrando…' : 'Registrar baja'}</AccionEscritura>
        </div>
      </form>
    </Modal>
  );
}

// ─── Detalle de una baja ─────────────────────────────────────────────────────
function DetalleBaja({ bajaId, opciones, puedeGestionar, onVolver, onToast }) {
  const [baja, setBaja] = useState(null);
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [tipoAdjunto, setTipoAdjunto] = useState('DECLARACION');
  const inputRef = useRef(null);
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const cargar = useCallback(async () => {
    try {
      const r = await api.get(`/inventario/bajas/${bajaId}`);
      const b = r.data?.data;
      setBaja(b);
      setForm({
        representanteLegal: b.representanteLegal || '', bodeguero: b.bodeguero || '', contador: b.contador || '',
        declaracionFecha: fechaInput(b.declaracionFecha), declaracionNotaria: b.declaracionNotaria || '', declaracionNumero: b.declaracionNumero || '',
        beneficiarioNombre: b.beneficiarioNombre || '', beneficiarioRuc: b.beneficiarioRuc || '', beneficiarioRepresentante: b.beneficiarioRepresentante || '',
      });
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cargar la baja'));
    }
  }, [bajaId]);

  useEffect(() => { cargar(); }, [cargar]);

  const guardarJustificacion = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const r = await api.put(`/inventario/bajas/${bajaId}/justificacion`, form);
      onToast(r.data?.mensaje || 'Datos guardados');
      cargar();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo guardar'));
    } finally {
      setGuardando(false);
    }
  };

  const anular = async () => {
    const motivo = window.prompt(`Motivo de la anulación de ${baja.numero} (se devolverá el stock${baja.asientoId ? ' y se reversará el asiento' : ''}):`);
    if (!motivo || !motivo.trim()) return;
    try {
      const r = await api.post(`/inventario/bajas/${bajaId}/anular`, { motivo });
      onToast(r.data?.mensaje || 'Baja anulada');
      cargar();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo anular'));
    }
  };

  const subir = async (e) => {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    if (archivo.size > 5 * 1024 * 1024) { setError('El archivo supera 5 MB'); return; }
    const datos = new FormData();
    datos.append('archivo', archivo);
    datos.append('tipo', tipoAdjunto);
    try {
      await api.post(`/inventario/bajas/${bajaId}/adjuntos`, datos, { headers: { 'Content-Type': 'multipart/form-data' } });
      onToast('Documento agregado');
      cargar();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo subir el archivo'));
    }
  };

  const verAdjunto = async (a) => {
    try {
      const r = await api.get(`/inventario/bajas/adjuntos/${a.id}`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setError('No se pudo abrir el archivo');
    }
  };

  const eliminarAdjunto = async (a) => {
    if (!window.confirm(`¿Eliminar ${a.nombre}?`)) return;
    try {
      await api.delete(`/inventario/bajas/adjuntos/${a.id}`);
      cargar();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo eliminar'));
    }
  };

  if (error && !baja) return <div className="af-hub"><div className="af-alert af-alert-error">{error}</div></div>;
  if (!baja) return <div className="af-hub"><div className="af-loading">Cargando…</div></div>;
  const vigente = baja.estado === 'REGISTRADA';

  return (
    <div className="af-hub">
      <button type="button" className="af-btn af-btn-link" onClick={onVolver}>← Volver a bajas</button>
      <div className="af-hub-header">
        <div>
          <h1 className="af-hub-title">Baja {baja.numero}</h1>
          <p className="af-hub-subtitle">
            {formatFecha(baja.fecha)} · {opciones.causas[baja.causa]} · {opciones.destinos[baja.destino]} · <BadgeJustificacion baja={baja} />
          </p>
        </div>
        <div className="af-hub-header-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={() => abrirPdf(`/inventario/bajas/${baja.id}/acta`, setError)}>Acta de baja (PDF)</button>
          {puedeGestionar && vigente && <AccionEscritura type="button" className="af-btn af-btn-danger" onClick={anular}>Anular</AccionEscritura>}
        </div>
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {vigente && !baja.justificada && (
        <div className="af-alert af-alert-aviso">
          Pendiente de justificar — falta: {baja.faltantes.join(', ')}. Hasta completarlo, la pérdida no es deducible.
        </div>
      )}
      {baja.estado === 'ANULADA' && (
        <div className="af-alert af-alert-error">Anulada el {formatFecha(baja.anuladaEn)}: {baja.motivoAnulacion}{baja.asientoAnulacionNumero ? ` · asiento de reverso ${baja.asientoAnulacionNumero}` : ''}</div>
      )}

      <div className="af-cards">
        <div className="af-card af-card-destacada"><span>Total al costo</span><strong>${formatMoney(baja.total)}</strong></div>
        <div className="af-card"><span>Productos</span><strong>{baja.items.length}</strong></div>
        <div className="af-card"><span>Asiento</span><strong>{baja.asientoNumero || '—'}</strong>{baja.cuentaGasto && <small>{baja.cuentaGasto.codigo} {baja.cuentaGasto.nombre}</small>}</div>
      </div>

      <section className="af-panel">
        <h3>Motivo y circunstancias</h3>
        <p style={{ margin: 0 }}>{baja.descripcion}</p>
      </section>

      <section className="af-panel">
        <h3>Productos dados de baja</h3>
        <div className="af-tabla-wrap">
          <table className="af-tabla">
            <thead><tr><th>Código</th><th>Producto</th><th className="num">Cantidad</th><th className="num">Costo unit.</th><th className="num">Total</th><th>Observación</th></tr></thead>
            <tbody>
              {baja.items.map((i) => (
                <tr key={i.id}><td className="af-codigo">{i.codigo}</td><td>{i.nombre}{Array.isArray(i.series) && i.series.length > 0 && <small className="af-sub">IMEI / serie: {i.series.map((s) => s.identificador).join(', ')}</small>}</td><td className="num">{cant(i.cantidad)}</td><td className="num">{formatMoney(i.costoUnitario)}</td><td className="num">{formatMoney(i.total)}</td><td>{i.observacion || ''}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="af-panel">
        <h3>Justificación tributaria</h3>
        <form onSubmit={guardarJustificacion} className="af-form">
          <fieldset disabled={!vigente || !puedeGestionar} style={{ border: 0, padding: 0, margin: 0 }}>
            <CamposJustificacion form={form} set={set} destino={baja.destino} />
          </fieldset>
          {vigente && puedeGestionar && (
            <div className="af-modal-actions">
              <AccionEscritura type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar justificación'}</AccionEscritura>
            </div>
          )}
        </form>
      </section>

      <section className="af-panel">
        <div className="af-panel-header">
          <h3>Documentos de respaldo</h3>
          {puedeGestionar && (
            <div className="af-adjuntos-subir">
              <select value={tipoAdjunto} onChange={(e) => setTipoAdjunto(e.target.value)}>
                {Object.entries(opciones.tiposAdjunto).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button type="button" className="af-btn af-btn-secondary" onClick={() => inputRef.current?.click()}>Subir archivo</button>
              <input ref={inputRef} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={subir} />
            </div>
          )}
        </div>
        {baja.adjuntos.length === 0 ? (
          <p className="af-vacio">Sin documentos. Adjunte la declaración juramentada escaneada, el acta firmada, fotos de la destrucción o el acta de recepción de la donación (PDF o imagen, hasta 5 MB).</p>
        ) : (
          <ul className="af-documentos">
            {baja.adjuntos.map((a) => (
              <li key={a.id}>
                <button type="button" className="af-btn af-btn-link" onClick={() => verAdjunto(a)}>📄 {a.nombre}</button>
                <span className="af-ayuda">{opciones.tiposAdjunto[a.tipo] || a.tipo} · {formatFecha(a.createdAt)}</span>
                {puedeGestionar && <AccionEscritura type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => eliminarAdjunto(a)}>Eliminar</AccionEscritura>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ─── Página principal ────────────────────────────────────────────────────────
export default function BajasInventario() {
  const { usuario } = useAuth();
  const puedeGestionar = tienePermiso(usuario?.rol, 'inventario.bajas', usuario?.permisosExtra);
  const [opciones, setOpciones] = useState(null);
  const [anio, setAnio] = useState(new Date().getFullYear());
  const [justificacion, setJustificacion] = useState('');
  const [datos, setDatos] = useState({ data: [], resumen: null });
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [nueva, setNueva] = useState(false);
  const [seleccion, setSeleccion] = useState(null);
  const [toast, setToast] = useState('');

  useEffect(() => {
    api.get('/inventario/bajas/opciones').then((r) => setOpciones(r.data?.data || null))
      .catch((err) => setError(mensajeError(err, 'No se pudo cargar el módulo de bajas')));
  }, []);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const r = await api.get('/inventario/bajas', { params: { anio, justificacion: justificacion || undefined } });
      setDatos({ data: r.data?.data || [], resumen: r.data?.resumen || null });
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cargar las bajas'));
    } finally {
      setCargando(false);
    }
  }, [anio, justificacion]);

  useEffect(() => { cargar(); }, [cargar]);

  const mostrarToast = (m) => {
    setToast(m);
    setTimeout(() => setToast(''), 4500);
  };

  if (!opciones) {
    return <div className="af-hub">{error ? <div className="af-alert af-alert-error">{error}</div> : <div className="af-loading">Cargando…</div>}</div>;
  }

  if (seleccion) {
    return (
      <>
        {toast && <div className="af-toast">{toast}</div>}
        <DetalleBaja bajaId={seleccion} opciones={opciones} puedeGestionar={puedeGestionar} onToast={mostrarToast}
          onVolver={() => { setSeleccion(null); cargar(); }} />
      </>
    );
  }

  const r = datos.resumen;
  const anios = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);
  return (
    <div className="af-hub">
      {toast && <div className="af-toast">{toast}</div>}
      <div className="af-hub-header">
        <div>
          <h1 className="af-hub-title">Bajas de inventario</h1>
          <p className="af-hub-subtitle">Destrucción o donación de mercadería con su acta, asiento y respaldo para la deducibilidad (Circular NAC-DGECCGC26-00000006)</p>
        </div>
        <div className="af-hub-header-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={() => descargarArchivo('/inventario/bajas/reporte', `Bajas-inventario-${anio}.xlsx`, setError, { anio })}>Reporte Excel</button>
          {puedeGestionar && <AccionEscritura type="button" className="af-btn af-btn-primary" onClick={() => setNueva(true)}>+ Nueva baja</AccionEscritura>}
        </div>
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}

      <div className="af-cards">
        <div className="af-card"><span>Bajas registradas {anio}</span><strong>{r?.cantidad ?? 0}</strong></div>
        <div className="af-card"><span>Total al costo</span><strong>${formatMoney(r?.total)}</strong></div>
        <div className="af-card af-card-destacada"><span>Justificadas (deducibles)</span><strong>${formatMoney(r?.totalJustificado)}</strong><small>{r?.justificadas ?? 0} baja(s)</small></div>
        <div className="af-card"><span>Pendientes de justificar</span><strong className={r?.totalPendiente > 0 ? 'af-texto-aviso' : ''}>${formatMoney(r?.totalPendiente)}</strong><small>{r?.pendientes ?? 0} baja(s) · no deducibles aún</small></div>
      </div>

      <div className="af-toolbar">
        <select value={anio} onChange={(e) => setAnio(Number(e.target.value))}>
          {anios.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={justificacion} onChange={(e) => setJustificacion(e.target.value)}>
          <option value="">Todas</option>
          <option value="PENDIENTE">Pendientes de justificar</option>
          <option value="JUSTIFICADA">Justificadas</option>
        </select>
      </div>

      {cargando ? <div className="af-loading">Cargando…</div> : datos.data.length === 0 ? (
        <div className="af-vacio-block"><p>No hay bajas en {anio}{justificacion ? ' con este filtro' : ''}. Registre aquí la mercadería caducada, dañada u obsoleta que se destruye o se dona.</p></div>
      ) : (
        <div className="af-tabla-wrap">
          <table className="af-tabla af-tabla-click">
            <thead><tr><th>N°</th><th>Fecha</th><th>Causa</th><th>Destino</th><th className="num">Productos</th><th className="num">Total</th><th>Justificación</th><th>Asiento</th></tr></thead>
            <tbody>
              {datos.data.map((b) => (
                <tr key={b.id} onClick={() => setSeleccion(b.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setSeleccion(b.id); }}
                  className={b.estado === 'ANULADA' ? 'af-anulada' : ''}>
                  <td className="af-codigo">{b.numero}</td>
                  <td>{formatFecha(b.fecha)}</td>
                  <td>{opciones.causas[b.causa]}</td>
                  <td>{opciones.destinos[b.destino]}{b.beneficiarioNombre ? <small className="af-sub">{b.beneficiarioNombre}</small> : null}</td>
                  <td className="num">{b.items.length}</td>
                  <td className="num"><strong>{formatMoney(b.total)}</strong></td>
                  <td><BadgeJustificacion baja={b} />{b.estado === 'REGISTRADA' && !b.justificada && <small className="af-sub">Falta {b.faltantes.length} dato(s)</small>}</td>
                  <td>{b.asientoNumero || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nueva && (
        <FormNuevaBaja
          opciones={opciones}
          onClose={() => setNueva(false)}
          onSaved={(m, id) => { setNueva(false); mostrarToast(m); cargar(); if (id) setSeleccion(id); }}
        />
      )}
    </div>
  );
}

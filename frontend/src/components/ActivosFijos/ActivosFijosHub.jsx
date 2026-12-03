import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import './ActivosFijos.css';

// ─── Utilidades ──────────────────────────────────────────────────────────────
function formatMoney(v) {
  return Number(v || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Las fechas "solo fecha" llegan como medianoche UTC: se muestran en UTC para
// no correrse un día en Ecuador (UTC-5).
function formatFecha(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

function fechaInput(d) {
  return d ? new Date(d).toISOString().slice(0, 10) : '';
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
function formatPeriodo(p) {
  if (!p) return '';
  const [a, m] = p.split('-');
  return `${MESES[Number(m) - 1]} ${a}`;
}

function periodoActual() {
  const hoy = new Date();
  return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
}

function mensajeError(err, porDefecto) {
  return err?.response?.data?.mensaje || porDefecto;
}

const ESTADO_LABEL = { ACTIVO: 'Activo', DEPRECIADO: 'Depreciado', BAJA: 'De baja', VENDIDO: 'Vendido' };
const ORIGEN_LABEL = {
  ADQUISICION: 'Adquisición nueva',
  COMPRA_REGISTRADA: 'Compra ya registrada en AELA',
  SALDO_INICIAL: 'Saldo inicial (activo existente)',
};
const ESTADO_DEP_LABEL = {
  PENDIENTE_ANTERIOR: 'Falta depreciar un mes anterior',
  NO_INICIA: 'Aún no inicia su depreciación',
  YA_REGISTRADO: 'Ya registrado',
  TOTALMENTE_DEPRECIADO: 'Totalmente depreciado',
};

// ─── Datos compartidos ───────────────────────────────────────────────────────
function useCuentasMovimiento() {
  const [cuentas, setCuentas] = useState([]);
  useEffect(() => {
    api.get('/contabilidad/plan-cuentas', { params: { activo: true, soloMovimiento: true } })
      .then((r) => setCuentas((r.data?.data?.flat || []).filter((c) => c.aceptaMovimiento && c.activo !== false)))
      .catch(() => {});
  }, []);
  return cuentas;
}

function SelectCuenta({ label, value, onChange, cuentas, requerido = false, ayuda }) {
  return (
    <label className="af-field">
      <span>{label}{requerido ? ' *' : ''}</span>
      <select value={value || ''} onChange={(e) => onChange(e.target.value)} required={requerido}>
        <option value="">— Seleccione —</option>
        {cuentas.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
      </select>
      {ayuda && <small className="af-ayuda">{ayuda}</small>}
    </label>
  );
}

function Modal({ titulo, onClose, children, ancho = 'md' }) {
  return (
    <div className="af-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`af-modal af-modal-${ancho}`} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="af-modal-header">
          <h2>{titulo}</h2>
          <button type="button" className="af-modal-close" onClick={onClose} aria-label="Cerrar">×</button>
        </div>
        <div className="af-modal-body">{children}</div>
      </div>
    </div>
  );
}

// ─── Formulario de activo (nuevo / editar) ───────────────────────────────────
function FormActivo({ activo, categorias, onClose, onSaved }) {
  const editando = Boolean(activo);
  const bloqueado = editando && (activo.asientoAltaId || activo.tieneDepreciaciones);
  const cuentas = useCuentasMovimiento();
  const [compras, setCompras] = useState([]);
  const [centros, setCentros] = useState([]);
  const [form, setForm] = useState(() => ({
    codigo: '', nombre: '', descripcion: '', categoriaId: '', marca: '', modelo: '', serie: '',
    ubicacion: '', responsable: '', centroCostoId: '', proveedorNombre: '', numeroFactura: '', compraId: '',
    fechaAdquisicion: new Date().toISOString().slice(0, 10), fechaInicioDepreciacion: '',
    costoAdquisicion: '', valorResidual: '', vidaUtilMeses: '', depreciacionAcumuladaInicial: '',
    origenAlta: 'ADQUISICION', contabilizarAlta: true, cuentaContrapartidaId: '', observaciones: '',
    ...(activo ? {
      ...activo,
      categoriaId: String(activo.categoriaId),
      centroCostoId: activo.centroCostoId ? String(activo.centroCostoId) : '',
      compraId: activo.compraId ? String(activo.compraId) : '',
      fechaAdquisicion: fechaInput(activo.fechaAdquisicion),
      fechaInicioDepreciacion: fechaInput(activo.fechaInicioDepreciacion),
    } : {}),
  }));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!editando) {
      api.get('/activos-fijos/compras-disponibles').then((r) => setCompras(r.data?.data || [])).catch(() => {});
    }
    api.get('/contabilidad/centros-costo').then((r) => setCentros((r.data?.data || []).filter((c) => c.activo))).catch(() => {});
  }, [editando]);

  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));
  const categoria = categorias.find((c) => String(c.id) === String(form.categoriaId));
  const depreciable = categoria ? categoria.depreciable !== false : true;

  const vidaDefecto = categoria ? Math.round(categoria.vidaUtilAnios * 12) : '';
  const residualDefecto = categoria && form.costoAdquisicion
    ? (Number(form.costoAdquisicion) * categoria.porcentajeValorResidual / 100).toFixed(2)
    : '';
  const vida = Number(form.vidaUtilMeses || vidaDefecto || 0);
  const base = Number(form.costoAdquisicion || 0) - Number(form.valorResidual || residualDefecto || 0);
  const cuota = vida > 0 && base > 0 ? base / vida : 0;

  const elegirCompra = (id) => {
    set('compraId', id);
    const c = compras.find((x) => String(x.id) === String(id));
    if (!c) return;
    setForm((f) => ({
      ...f,
      compraId: id,
      origenAlta: 'COMPRA_REGISTRADA',
      contabilizarAlta: false,
      proveedorNombre: c.razonSocialProveedor,
      numeroFactura: c.numeroFactura,
      fechaAdquisicion: fechaInput(c.fechaEmision),
      costoAdquisicion: f.costoAdquisicion || String(c.baseSinIva),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    const payload = {
      ...form,
      categoriaId: Number(form.categoriaId),
      centroCostoId: form.centroCostoId || null,
      compraId: form.compraId || null,
      cuentaContrapartidaId: form.cuentaContrapartidaId || null,
      contabilizarAlta: form.origenAlta !== 'SALDO_INICIAL' && form.contabilizarAlta,
    };
    try {
      const r = editando
        ? await api.put(`/activos-fijos/${activo.id}`, payload)
        : await api.post('/activos-fijos', payload);
      onSaved(r.data?.mensaje || 'Activo guardado');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo guardar el activo'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={editando ? `Editar ${activo.codigo}` : 'Nuevo activo fijo'} onClose={onClose} ancho="lg">
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        {bloqueado && (
          <div className="af-alert af-alert-info">
            Este activo ya tiene asiento de alta o depreciaciones: los datos de costo, fechas, vida útil y categoría no se pueden cambiar.
          </div>
        )}

        <fieldset>
          <legend>Identificación</legend>
          <div className="af-grid af-grid-3">
            <label className="af-field af-col-2">
              <span>Nombre *</span>
              <input value={form.nombre} onChange={(e) => set('nombre', e.target.value)} maxLength={200} required />
            </label>
            <label className="af-field">
              <span>Código</span>
              <input value={form.codigo} onChange={(e) => set('codigo', e.target.value)} maxLength={20}
                placeholder="Automático (AF-#####)" disabled={editando} />
            </label>
            <label className="af-field">
              <span>Categoría *</span>
              <select value={form.categoriaId} onChange={(e) => set('categoriaId', e.target.value)} required disabled={bloqueado}>
                <option value="">— Seleccione —</option>
                {categorias.filter((c) => c.activo || String(c.id) === String(form.categoriaId)).map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
              </select>
            </label>
            <label className="af-field"><span>Marca</span><input value={form.marca || ''} onChange={(e) => set('marca', e.target.value)} maxLength={100} /></label>
            <label className="af-field"><span>Modelo</span><input value={form.modelo || ''} onChange={(e) => set('modelo', e.target.value)} maxLength={100} /></label>
            <label className="af-field"><span>Serie</span><input value={form.serie || ''} onChange={(e) => set('serie', e.target.value)} maxLength={100} /></label>
            <label className="af-field"><span>Ubicación</span><input value={form.ubicacion || ''} onChange={(e) => set('ubicacion', e.target.value)} maxLength={150} /></label>
            <label className="af-field"><span>Responsable / custodio</span><input value={form.responsable || ''} onChange={(e) => set('responsable', e.target.value)} maxLength={150} /></label>
            {centros.length > 0 && (
              <label className="af-field">
                <span>Centro de costo</span>
                <select value={form.centroCostoId} onChange={(e) => set('centroCostoId', e.target.value)}>
                  <option value="">— Ninguno —</option>
                  {centros.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
                </select>
              </label>
            )}
          </div>
        </fieldset>

        <fieldset disabled={bloqueado}>
          <legend>Adquisición</legend>
          <div className="af-grid af-grid-3">
            <label className="af-field af-col-3">
              <span>Origen *</span>
              <select value={form.origenAlta} onChange={(e) => set('origenAlta', e.target.value)}>
                {Object.entries(ORIGEN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {!editando && compras.length > 0 && form.origenAlta !== 'SALDO_INICIAL' && (
              <label className="af-field af-col-3">
                <span>Compra vinculada (clasificadas como Activo Fijo)</span>
                <select value={form.compraId} onChange={(e) => elegirCompra(e.target.value)}>
                  <option value="">— Ninguna —</option>
                  {compras.map((c) => (
                    <option key={c.id} value={c.id}>
                      {formatFecha(c.fechaEmision)} · {c.numeroFactura} · {c.razonSocialProveedor} · ${formatMoney(c.baseSinIva)} sin IVA
                      {c.activosVinculados ? ` (${c.activosVinculados} activo(s) ya vinculados)` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="af-field af-col-2"><span>Proveedor</span><input value={form.proveedorNombre || ''} onChange={(e) => set('proveedorNombre', e.target.value)} maxLength={300} /></label>
            <label className="af-field"><span>N° factura</span><input value={form.numeroFactura || ''} onChange={(e) => set('numeroFactura', e.target.value)} maxLength={20} /></label>
            <label className="af-field">
              <span>Fecha de adquisición *</span>
              <input type="date" value={form.fechaAdquisicion} onChange={(e) => set('fechaAdquisicion', e.target.value)} required />
            </label>
            <label className="af-field">
              <span>Costo (sin IVA) *</span>
              <input type="number" step="0.01" min="0.01" value={form.costoAdquisicion} onChange={(e) => set('costoAdquisicion', e.target.value)} required />
            </label>
          </div>
        </fieldset>

        {depreciable && (
          <fieldset disabled={bloqueado}>
            <legend>Depreciación (línea recta)</legend>
            <div className="af-grid af-grid-3">
              <label className="af-field">
                <span>Inicio de depreciación</span>
                <input type="date" value={form.fechaInicioDepreciacion} onChange={(e) => set('fechaInicioDepreciacion', e.target.value)} />
                <small className="af-ayuda">Vacío = mes de adquisición</small>
              </label>
              <label className="af-field">
                <span>Vida útil (meses)</span>
                <input type="number" min="1" max="1200" value={form.vidaUtilMeses} onChange={(e) => set('vidaUtilMeses', e.target.value)}
                  placeholder={vidaDefecto ? `${vidaDefecto} (categoría)` : ''} />
              </label>
              <label className="af-field">
                <span>Valor residual</span>
                <input type="number" step="0.01" min="0" value={form.valorResidual} onChange={(e) => set('valorResidual', e.target.value)}
                  placeholder={residualDefecto ? `${residualDefecto} (categoría)` : '0.00'} />
              </label>
              {form.origenAlta === 'SALDO_INICIAL' && (
                <label className="af-field">
                  <span>Depreciación acumulada previa</span>
                  <input type="number" step="0.01" min="0" value={form.depreciacionAcumuladaInicial}
                    onChange={(e) => set('depreciacionAcumuladaInicial', e.target.value)} />
                  <small className="af-ayuda">La que ya está registrada en libros antes de AELA</small>
                </label>
              )}
              <div className="af-cuota af-col-2">
                Cuota mensual estimada: <strong>${formatMoney(cuota)}</strong>
                {vida > 0 && <> · {Math.floor(vida / 12)} año(s){vida % 12 ? ` ${vida % 12} mes(es)` : ''}</>}
              </div>
            </div>
          </fieldset>
        )}

        {!editando && form.origenAlta !== 'SALDO_INICIAL' && (
          <fieldset>
            <legend>Contabilización del alta</legend>
            <label className="af-check">
              <input type="checkbox" checked={form.contabilizarAlta} onChange={(e) => set('contabilizarAlta', e.target.checked)} />
              Generar asiento: Debe {categoria?.cuentaActivo ? `${categoria.cuentaActivo.codigo} ${categoria.cuentaActivo.nombre}` : 'cuenta de activo de la categoría'} / Haber contrapartida
            </label>
            {form.origenAlta === 'COMPRA_REGISTRADA' && (
              <p className="af-ayuda">
                Si la compra ya se contabilizó directamente en la cuenta del activo, deje esta opción desmarcada. Si se registró como gasto o
                compras, márquela y elija esa cuenta como contrapartida para reclasificarla.
              </p>
            )}
            {form.contabilizarAlta && (
              <div className="af-grid af-grid-2">
                <SelectCuenta label="Cuenta contrapartida" value={form.cuentaContrapartidaId} cuentas={cuentas} requerido
                  onChange={(v) => set('cuentaContrapartidaId', v)} ayuda="Caja, bancos, cuentas por pagar o la cuenta a reclasificar" />
              </div>
            )}
          </fieldset>
        )}

        <label className="af-field">
          <span>Observaciones</span>
          <textarea rows={2} value={form.observaciones || ''} onChange={(e) => set('observaciones', e.target.value)} />
        </label>

        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Baja / venta ────────────────────────────────────────────────────────────
function FormBaja({ activo, onClose, onSaved }) {
  const cuentas = useCuentasMovimiento();
  const [form, setForm] = useState({
    tipo: 'BAJA', fecha: new Date().toISOString().slice(0, 10), motivo: '', valorVenta: '',
    cuentaContrapartidaId: '', cuentaGananciaId: '', cuentaPerdidaId: '',
  });
  const [calculo, setCalculo] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  useEffect(() => {
    api.get('/activos-fijos/cuentas-sugeridas').then((r) => {
      const s = r.data?.data || {};
      setForm((f) => ({
        ...f,
        cuentaGananciaId: f.cuentaGananciaId || (s.ganancia ? String(s.ganancia.id) : ''),
        cuentaPerdidaId: f.cuentaPerdidaId || (s.perdida ? String(s.perdida.id) : ''),
      }));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      api.get(`/activos-fijos/${activo.id}/baja/calculo`, { params: { tipo: form.tipo, valorVenta: form.valorVenta || 0, fecha: form.fecha } })
        .then((r) => setCalculo(r.data?.data || null))
        .catch(() => setCalculo(null));
    }, 300);
    return () => clearTimeout(t);
  }, [activo.id, form.tipo, form.valorVenta, form.fecha]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!window.confirm(`¿Confirma ${form.tipo === 'VENTA' ? 'la venta' : 'la baja'} de ${activo.codigo}? Se generará el asiento contable y el activo dejará de depreciarse.`)) return;
    setGuardando(true);
    try {
      const r = await api.post(`/activos-fijos/${activo.id}/baja`, form);
      onSaved(r.data?.mensaje || 'Baja registrada');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar la baja'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={`Baja o venta — ${activo.codigo} ${activo.nombre}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-2">
          <label className="af-field">
            <span>Tipo *</span>
            <select value={form.tipo} onChange={(e) => set('tipo', e.target.value)}>
              <option value="BAJA">Baja (daño, pérdida, obsolescencia, donación)</option>
              <option value="VENTA">Venta</option>
            </select>
          </label>
          <label className="af-field">
            <span>Fecha *</span>
            <input type="date" value={form.fecha} onChange={(e) => set('fecha', e.target.value)} required />
          </label>
          <label className="af-field af-col-2">
            <span>Motivo *</span>
            <input value={form.motivo} onChange={(e) => set('motivo', e.target.value)} maxLength={500} required />
          </label>
          {form.tipo === 'VENTA' && (
            <>
              <label className="af-field">
                <span>Valor de venta (sin IVA) *</span>
                <input type="number" step="0.01" min="0.01" value={form.valorVenta} onChange={(e) => set('valorVenta', e.target.value)} required />
              </label>
              <SelectCuenta label="Cuenta del cobro" value={form.cuentaContrapartidaId} cuentas={cuentas} requerido
                onChange={(v) => set('cuentaContrapartidaId', v)}
                ayuda="Caja, bancos o CxC. Si la venta se facturó en AELA, use la cuenta de ingreso de esa factura para no duplicar el ingreso." />
            </>
          )}
        </div>

        {calculo && (
          <div className="af-calculo">
            {calculo.mesesSinDepreciar > 0 && (
              <div className="af-alert af-alert-warn">
                Faltan {calculo.mesesSinDepreciar} mes(es) de depreciación desde {formatPeriodo(calculo.siguientePeriodo)}.
                Genérelos en la pestaña Depreciación antes de la baja para que el valor en libros sea el correcto.
              </div>
            )}
            <table className="af-tabla af-tabla-compacta">
              <tbody>
                <tr><td>Costo</td><td className="num">${formatMoney(calculo.costo)}</td></tr>
                <tr><td>(−) Depreciación acumulada</td><td className="num">${formatMoney(calculo.acumulada)}</td></tr>
                <tr><td><strong>Valor en libros</strong></td><td className="num"><strong>${formatMoney(calculo.valorLibros)}</strong></td></tr>
                {form.tipo === 'VENTA' && <tr><td>Valor de venta</td><td className="num">${formatMoney(calculo.valorVenta)}</td></tr>}
                {calculo.ganancia > 0 && <tr className="af-positivo"><td>Ganancia</td><td className="num">${formatMoney(calculo.ganancia)}</td></tr>}
                {calculo.perdida > 0 && <tr className="af-negativo"><td>Pérdida</td><td className="num">${formatMoney(calculo.perdida)}</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        <div className="af-grid af-grid-2">
          {calculo?.ganancia > 0 && (
            <SelectCuenta label="Cuenta de ganancia" value={form.cuentaGananciaId} cuentas={cuentas} requerido onChange={(v) => set('cuentaGananciaId', v)} />
          )}
          {calculo?.perdida > 0 && (
            <SelectCuenta label="Cuenta de pérdida" value={form.cuentaPerdidaId} cuentas={cuentas} requerido onChange={(v) => set('cuentaPerdidaId', v)} />
          )}
        </div>

        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="af-btn af-btn-danger" disabled={guardando}>
            {guardando ? 'Registrando…' : form.tipo === 'VENTA' ? 'Registrar venta' : 'Dar de baja'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Detalle de un activo ────────────────────────────────────────────────────
function DetalleActivo({ activoId, categorias, puedeGestionar, onVolver, onToast }) {
  const [activo, setActivo] = useState(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const [verProyeccion, setVerProyeccion] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await api.get(`/activos-fijos/${activoId}`);
      setActivo(r.data?.data || null);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo cargar el activo'));
    }
  }, [activoId]);

  useEffect(() => { cargar(); }, [cargar]);

  const eliminar = async () => {
    if (!window.confirm(`¿Eliminar ${activo.codigo}? Solo es posible si no tiene movimientos contables.`)) return;
    try {
      await api.delete(`/activos-fijos/${activo.id}`);
      onToast('Activo eliminado');
      onVolver(true);
    } catch (err) {
      setError(mensajeError(err, 'No se pudo eliminar'));
    }
  };

  if (error && !activo) return <div className="af-hub"><div className="af-alert af-alert-error">{error}</div></div>;
  if (!activo) return <div className="af-hub"><div className="af-loading">Cargando…</div></div>;

  const vigente = ['ACTIVO', 'DEPRECIADO'].includes(activo.estado);
  const depreciable = activo.categoria?.depreciable !== false;
  const tieneDepreciaciones = activo.depreciaciones.some((d) => !d.anulada);
  const pct = activo.costoAdquisicion > 0 ? Math.min(100, Math.round((activo.depreciacionAcumulada / (activo.costoAdquisicion - activo.valorResidual || 1)) * 100)) : 0;

  return (
    <div className="af-hub">
      <button type="button" className="af-btn af-btn-link" onClick={() => onVolver(false)}>← Volver a activos</button>
      <div className="af-hub-header">
        <div>
          <h1 className="af-hub-title">{activo.nombre}</h1>
          <p className="af-hub-subtitle">
            {activo.codigo} · {activo.categoria?.nombre} · <span className={`af-badge af-badge-${activo.estado.toLowerCase()}`}>{ESTADO_LABEL[activo.estado]}</span>
          </p>
        </div>
        {puedeGestionar && (
          <div className="af-hub-header-actions">
            <button type="button" className="af-btn af-btn-secondary" onClick={() => setModal('editar')}>Editar</button>
            {vigente && <button type="button" className="af-btn af-btn-danger" onClick={() => setModal('baja')}>Baja / venta</button>}
            {vigente && !tieneDepreciaciones && !activo.asientoAltaId && (
              <button type="button" className="af-btn af-btn-secondary" onClick={eliminar}>Eliminar</button>
            )}
          </div>
        )}
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}

      <div className="af-cards">
        <div className="af-card"><span>Costo</span><strong>${formatMoney(activo.costoAdquisicion)}</strong></div>
        <div className="af-card"><span>Depreciación acumulada</span><strong>${formatMoney(activo.depreciacionAcumulada)}</strong></div>
        <div className="af-card af-card-destacada"><span>Valor en libros</span><strong>${formatMoney(activo.valorLibros)}</strong></div>
        {depreciable && <div className="af-card"><span>Depreciado</span><strong>{pct}%</strong><div className="af-progress"><div style={{ width: `${pct}%` }} /></div></div>}
      </div>

      <div className="af-detalle-grid">
        <section className="af-panel">
          <h3>Datos del activo</h3>
          <dl className="af-dl">
            <dt>Marca / modelo</dt><dd>{[activo.marca, activo.modelo].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>Serie</dt><dd>{activo.serie || '—'}</dd>
            <dt>Ubicación</dt><dd>{activo.ubicacion || '—'}</dd>
            <dt>Responsable</dt><dd>{activo.responsable || '—'}</dd>
            <dt>Origen</dt><dd>{ORIGEN_LABEL[activo.origenAlta]}</dd>
            <dt>Proveedor</dt><dd>{activo.proveedorNombre || '—'}{activo.numeroFactura ? ` · Fact. ${activo.numeroFactura}` : ''}</dd>
            <dt>Adquisición</dt><dd>{formatFecha(activo.fechaAdquisicion)}</dd>
            {activo.asientoAltaNumero && <><dt>Asiento de alta</dt><dd>{activo.asientoAltaNumero}</dd></>}
            {activo.observaciones && <><dt>Observaciones</dt><dd>{activo.observaciones}</dd></>}
          </dl>
        </section>
        <section className="af-panel">
          <h3>Depreciación</h3>
          {depreciable ? (
            <dl className="af-dl">
              <dt>Método</dt><dd>Línea recta mensual</dd>
              <dt>Vida útil</dt><dd>{activo.vidaUtilMeses} meses</dd>
              <dt>Inicio</dt><dd>{formatFecha(activo.fechaInicioDepreciacion)}</dd>
              <dt>Valor residual</dt><dd>${formatMoney(activo.valorResidual)}</dd>
              {activo.depreciacionAcumuladaInicial > 0 && <><dt>Acumulada previa</dt><dd>${formatMoney(activo.depreciacionAcumuladaInicial)}</dd></>}
              {activo.siguientePeriodo && activo.estado === 'ACTIVO' && <><dt>Próximo mes</dt><dd>{formatPeriodo(activo.siguientePeriodo)}</dd></>}
            </dl>
          ) : <p className="af-vacio">La categoría {activo.categoria?.nombre} no se deprecia.</p>}
          {!vigente && (
            <dl className="af-dl af-dl-baja">
              <dt>Fecha de baja</dt><dd>{formatFecha(activo.fechaBaja)}</dd>
              <dt>Motivo</dt><dd>{activo.motivoBaja}</dd>
              {activo.valorVenta != null && <><dt>Valor de venta</dt><dd>${formatMoney(activo.valorVenta)}</dd></>}
              {activo.asientoBajaNumero && <><dt>Asiento</dt><dd>{activo.asientoBajaNumero}</dd></>}
            </dl>
          )}
        </section>
      </div>

      {depreciable && (
        <section className="af-panel">
          <div className="af-panel-header">
            <h3>{verProyeccion ? 'Tabla de depreciación proyectada' : 'Depreciaciones registradas'}</h3>
            {activo.proyeccion.length > 0 && (
              <button type="button" className="af-btn af-btn-link" onClick={() => setVerProyeccion((v) => !v)}>
                {verProyeccion ? 'Ver registradas' : `Ver proyección (${activo.proyeccion.length} meses)`}
              </button>
            )}
          </div>
          <div className="af-tabla-wrap">
            {verProyeccion ? (
              <table className="af-tabla">
                <thead><tr><th>Mes</th><th className="num">Cuota</th><th className="num">Acumulada</th><th className="num">Valor en libros</th></tr></thead>
                <tbody>
                  {activo.proyeccion.map((p) => (
                    <tr key={p.periodo}><td>{formatPeriodo(p.periodo)}</td><td className="num">{formatMoney(p.valor)}</td><td className="num">{formatMoney(p.acumulada)}</td><td className="num">{formatMoney(p.valorLibros)}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : activo.depreciaciones.length === 0 ? (
              <p className="af-vacio">Aún no se registran depreciaciones.</p>
            ) : (
              <table className="af-tabla">
                <thead><tr><th>Mes</th><th className="num">Cuota</th><th className="num">Acumulada</th><th className="num">Valor en libros</th><th>Asiento</th></tr></thead>
                <tbody>
                  {activo.depreciaciones.map((d) => (
                    <tr key={d.id} className={d.anulada ? 'af-anulada' : ''}>
                      <td>{formatPeriodo(d.periodo)}{d.anulada ? ' (anulada)' : ''}</td>
                      <td className="num">{formatMoney(d.valor)}</td><td className="num">{formatMoney(d.acumulada)}</td>
                      <td className="num">{formatMoney(d.valorLibros)}</td><td>{d.asientoNumero || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {modal === 'editar' && (
        <FormActivo
          activo={{ ...activo, tieneDepreciaciones }}
          categorias={categorias}
          onClose={() => setModal(null)}
          onSaved={(m) => { setModal(null); onToast(m); cargar(); }}
        />
      )}
      {modal === 'baja' && (
        <FormBaja activo={activo} onClose={() => setModal(null)} onSaved={(m) => { setModal(null); onToast(m); cargar(); }} />
      )}
    </div>
  );
}

// ─── Pestaña Activos ─────────────────────────────────────────────────────────
function TabActivos({ categorias, puedeGestionar, onAbrir, onNuevo, recarga }) {
  const [activos, setActivos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [filtros, setFiltros] = useState({ estado: 'VIGENTES', categoriaId: '', q: '' });
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelado = false;
    const t = setTimeout(async () => {
      setCargando(true);
      try {
        const r = await api.get('/activos-fijos', { params: filtros });
        if (!cancelado) setActivos(r.data?.data || []);
      } catch (err) {
        if (!cancelado) setError(mensajeError(err, 'No se pudo cargar los activos'));
      } finally {
        if (!cancelado) setCargando(false);
      }
    }, 250);
    return () => { cancelado = true; clearTimeout(t); };
  }, [filtros, recarga]);

  const exportar = async () => {
    try {
      const r = await api.get('/activos-fijos/exportar', { params: filtros, responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([r.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Activos-Fijos.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('No se pudo exportar');
    }
  };

  const totales = useMemo(() => activos.reduce((t, a) => ({
    costo: t.costo + a.costoAdquisicion, acumulada: t.acumulada + a.depreciacionAcumulada, libros: t.libros + a.valorLibros,
  }), { costo: 0, acumulada: 0, libros: 0 }), [activos]);

  return (
    <>
      <div className="af-toolbar">
        <input className="af-buscar" placeholder="Buscar por código, nombre, serie, ubicación o responsable…"
          value={filtros.q} onChange={(e) => setFiltros((f) => ({ ...f, q: e.target.value }))} />
        <select value={filtros.categoriaId} onChange={(e) => setFiltros((f) => ({ ...f, categoriaId: e.target.value }))}>
          <option value="">Todas las categorías</option>
          {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
        <select value={filtros.estado} onChange={(e) => setFiltros((f) => ({ ...f, estado: e.target.value }))}>
          <option value="VIGENTES">Vigentes</option>
          <option value="ACTIVO">En depreciación</option>
          <option value="DEPRECIADO">Totalmente depreciados</option>
          <option value="BAJA">De baja</option>
          <option value="VENDIDO">Vendidos</option>
          <option value="TODOS">Todos</option>
        </select>
        <button type="button" className="af-btn af-btn-secondary" onClick={exportar}>Exportar Excel</button>
        {puedeGestionar && <button type="button" className="af-btn af-btn-primary" onClick={onNuevo} disabled={!categorias.length}>+ Nuevo activo</button>}
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {cargando ? <div className="af-loading">Cargando activos…</div> : activos.length === 0 ? (
        <div className="af-vacio-block">
          <p>{categorias.length ? 'No hay activos con estos filtros.' : 'Primero cree las categorías de activos en la pestaña Categorías.'}</p>
        </div>
      ) : (
        <div className="af-tabla-wrap">
          <table className="af-tabla af-tabla-click">
            <thead>
              <tr>
                <th>Código</th><th>Nombre</th><th>Categoría</th><th>Ubicación</th><th>Adquisición</th>
                <th className="num">Costo</th><th className="num">Dep. acumulada</th><th className="num">Valor en libros</th><th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {activos.map((a) => (
                <tr key={a.id} onClick={() => onAbrir(a.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onAbrir(a.id); }}>
                  <td className="af-codigo">{a.codigo}</td>
                  <td>{a.nombre}{a.serie ? <small className="af-sub">S/N {a.serie}</small> : null}</td>
                  <td>{a.categoria?.nombre}</td>
                  <td>{a.ubicacion || '—'}</td>
                  <td>{formatFecha(a.fechaAdquisicion)}</td>
                  <td className="num">{formatMoney(a.costoAdquisicion)}</td>
                  <td className="num">{formatMoney(a.depreciacionAcumulada)}</td>
                  <td className="num"><strong>{formatMoney(a.valorLibros)}</strong></td>
                  <td><span className={`af-badge af-badge-${a.estado.toLowerCase()}`}>{ESTADO_LABEL[a.estado]}</span></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>{activos.length} activo(s)</td>
                <td className="num">{formatMoney(totales.costo)}</td>
                <td className="num">{formatMoney(totales.acumulada)}</td>
                <td className="num">{formatMoney(totales.libros)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}

// ─── Pestaña Depreciación ────────────────────────────────────────────────────
function TabDepreciacion({ periodoSugerido, puedeGestionar, onCambio, onToast }) {
  const [periodo, setPeriodo] = useState(periodoSugerido || periodoActual());
  const [previa, setPrevia] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (periodoSugerido) setPeriodo(periodoSugerido); }, [periodoSugerido]);

  const cargarHistorial = useCallback(() => {
    api.get('/activos-fijos/depreciacion/historial').then((r) => setHistorial(r.data?.data || [])).catch(() => {});
  }, []);

  const cargarPrevia = useCallback(async () => {
    if (!periodo) return;
    setCargando(true);
    setError('');
    try {
      const r = await api.get('/activos-fijos/depreciacion/previa', { params: { periodo } });
      setPrevia(r.data?.data || null);
    } catch (err) {
      setPrevia(null);
      setError(mensajeError(err, 'No se pudo calcular la depreciación'));
    } finally {
      setCargando(false);
    }
  }, [periodo]);

  useEffect(() => { cargarHistorial(); }, [cargarHistorial]);
  useEffect(() => { cargarPrevia(); }, [cargarPrevia]);

  const generar = async () => {
    if (!window.confirm(`Se registrará la depreciación de ${formatPeriodo(periodo)} por $${formatMoney(previa.total)} con su asiento contable. ¿Continuar?`)) return;
    setProcesando(true);
    setError('');
    try {
      const r = await api.post('/activos-fijos/depreciacion/generar', { periodo });
      onToast(r.data?.mensaje || 'Depreciación registrada');
      cargarHistorial();
      cargarPrevia();
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo registrar la depreciación'));
    } finally {
      setProcesando(false);
    }
  };

  const anular = async (p) => {
    if (!window.confirm(`¿Anular la depreciación de ${formatPeriodo(p)}? Se generará un asiento de reverso.`)) return;
    setError('');
    try {
      const r = await api.post('/activos-fijos/depreciacion/anular', { periodo: p });
      onToast(r.data?.mensaje || 'Depreciación anulada');
      cargarHistorial();
      cargarPrevia();
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo anular'));
    }
  };

  return (
    <>
      <div className="af-toolbar">
        <label className="af-field af-field-inline">
          <span>Mes</span>
          <input type="month" value={periodo} onChange={(e) => setPeriodo(e.target.value)} />
        </label>
        {periodoSugerido && periodo !== periodoSugerido && (
          <button type="button" className="af-btn af-btn-link" onClick={() => setPeriodo(periodoSugerido)}>
            Ir al mes pendiente ({formatPeriodo(periodoSugerido)})
          </button>
        )}
        <div className="af-spacer" />
        {puedeGestionar && (
          <button type="button" className="af-btn af-btn-primary" onClick={generar}
            disabled={procesando || cargando || !previa?.items.length || previa?.sinCuentas.length > 0}>
            {procesando ? 'Registrando…' : 'Registrar depreciación del mes'}
          </button>
        )}
      </div>
      {error && <div className="af-alert af-alert-error">{error}</div>}

      {cargando ? <div className="af-loading">Calculando…</div> : previa && (
        <>
          {previa.sinCuentas.length > 0 && (
            <div className="af-alert af-alert-error">
              Configure las cuentas de gasto y depreciación acumulada de: {previa.sinCuentas.join(', ')} (pestaña Categorías).
            </div>
          )}
          {previa.pendientes.length > 0 && (
            <div className="af-alert af-alert-warn">
              {previa.pendientes.length} activo(s) tienen meses anteriores sin depreciar
              (desde {formatPeriodo(previa.pendientes.map((p) => p.periodoEsperado).sort()[0])}). Registre esos meses primero, en orden.
            </div>
          )}
          {previa.items.length === 0 ? (
            <div className="af-vacio-block"><p>No hay depreciación por registrar en {formatPeriodo(periodo)}.</p></div>
          ) : (
            <div className="af-tabla-wrap">
              <table className="af-tabla">
                <thead>
                  <tr><th>Código</th><th>Activo</th><th>Categoría</th><th className="num">Cuota</th><th className="num">Acumulada</th><th className="num">Valor en libros</th></tr>
                </thead>
                <tbody>
                  {previa.items.map((i) => (
                    <tr key={i.activoFijoId}>
                      <td className="af-codigo">{i.codigo}</td><td>{i.nombre}</td><td>{i.categoriaNombre}</td>
                      <td className="num">{formatMoney(i.valor)}</td><td className="num">{formatMoney(i.acumulada)}</td><td className="num">{formatMoney(i.valorLibros)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td colSpan={3}>{previa.items.length} activo(s) · asiento al {formatFecha(previa.fecha)}</td><td className="num">{formatMoney(previa.total)}</td><td colSpan={2} /></tr>
                </tfoot>
              </table>
            </div>
          )}
          {previa.omitidos.filter((o) => o.estado !== 'PENDIENTE_ANTERIOR').length > 0 && (
            <details className="af-omitidos">
              <summary>Activos sin cuota este mes ({previa.omitidos.filter((o) => o.estado !== 'PENDIENTE_ANTERIOR').length})</summary>
              <ul>
                {previa.omitidos.filter((o) => o.estado !== 'PENDIENTE_ANTERIOR').map((o) => (
                  <li key={o.activoFijoId}>{o.codigo} {o.nombre} — {ESTADO_DEP_LABEL[o.estado] || o.estado}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      <section className="af-panel">
        <h3>Historial de depreciaciones</h3>
        {historial.length === 0 ? <p className="af-vacio">Aún no se ha registrado ninguna depreciación.</p> : (
          <div className="af-tabla-wrap">
            <table className="af-tabla">
              <thead><tr><th>Mes</th><th className="num">Activos</th><th className="num">Total</th><th>Asiento</th><th>Estado</th><th /></tr></thead>
              <tbody>
                {historial.map((h) => (
                  <tr key={`${h.periodo}-${h.anulada}-${h.asientoId}`} className={h.anulada ? 'af-anulada' : ''}>
                    <td>{formatPeriodo(h.periodo)}</td><td className="num">{h.activos}</td><td className="num">{formatMoney(h.total)}</td>
                    <td>{h.asientoNumero || '—'}</td><td>{h.anulada ? 'Anulada' : 'Registrada'}</td>
                    <td>{puedeGestionar && h.anulable && <button type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => anular(h.periodo)}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

// ─── Pestaña Categorías ──────────────────────────────────────────────────────
function FormCategoria({ categoria, onClose, onSaved }) {
  const cuentas = useCuentasMovimiento();
  const [form, setForm] = useState(() => ({
    codigo: '', nombre: '', vidaUtilAnios: '', porcentajeValorResidual: 0, depreciable: true,
    cuentaActivoId: '', cuentaDepAcumuladaId: '', cuentaGastoDepId: '', activo: true,
    ...(categoria || {}),
  }));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    const payload = {
      codigo: form.codigo, nombre: form.nombre, vidaUtilAnios: form.vidaUtilAnios, porcentajeValorResidual: form.porcentajeValorResidual,
      depreciable: form.depreciable, activo: form.activo,
      cuentaActivoId: form.cuentaActivoId || null, cuentaDepAcumuladaId: form.cuentaDepAcumuladaId || null, cuentaGastoDepId: form.cuentaGastoDepId || null,
    };
    try {
      if (categoria) await api.put(`/activos-fijos/categorias/${categoria.id}`, payload);
      else await api.post('/activos-fijos/categorias', payload);
      onSaved(categoria ? 'Categoría actualizada' : 'Categoría creada');
    } catch (err) {
      setError(mensajeError(err, 'No se pudo guardar la categoría'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal titulo={categoria ? `Editar categoría ${categoria.nombre}` : 'Nueva categoría'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="af-form">
        {error && <div className="af-alert af-alert-error">{error}</div>}
        <div className="af-grid af-grid-2">
          <label className="af-field"><span>Código *</span><input value={form.codigo} onChange={(e) => set('codigo', e.target.value)} maxLength={20} required /></label>
          <label className="af-field"><span>Nombre *</span><input value={form.nombre} onChange={(e) => set('nombre', e.target.value)} maxLength={150} required /></label>
          <label className="af-check af-col-2">
            <input type="checkbox" checked={form.depreciable} onChange={(e) => set('depreciable', e.target.checked)} />
            Se deprecia (desmarque para terrenos)
          </label>
          {form.depreciable && (
            <>
              <label className="af-field">
                <span>Vida útil (años) *</span>
                <input type="number" step="0.5" min="0.5" max="100" value={form.vidaUtilAnios} onChange={(e) => set('vidaUtilAnios', e.target.value)} required />
                <small className="af-ayuda">Máximos SRI: inmuebles 20, maquinaria y muebles 10, vehículos 5, cómputo 3</small>
              </label>
              <label className="af-field">
                <span>% valor residual</span>
                <input type="number" step="0.01" min="0" max="99" value={form.porcentajeValorResidual} onChange={(e) => set('porcentajeValorResidual', e.target.value)} />
              </label>
            </>
          )}
          <SelectCuenta label="Cuenta del activo" value={form.cuentaActivoId} cuentas={cuentas} onChange={(v) => set('cuentaActivoId', v)} />
          {form.depreciable && (
            <>
              <SelectCuenta label="Depreciación acumulada" value={form.cuentaDepAcumuladaId} cuentas={cuentas} onChange={(v) => set('cuentaDepAcumuladaId', v)} />
              <SelectCuenta label="Gasto de depreciación" value={form.cuentaGastoDepId} cuentas={cuentas} onChange={(v) => set('cuentaGastoDepId', v)} />
            </>
          )}
          {categoria && (
            <label className="af-check af-col-2">
              <input type="checkbox" checked={form.activo} onChange={(e) => set('activo', e.target.checked)} />
              Categoría activa (disponible para nuevos activos)
            </label>
          )}
        </div>
        <p className="af-ayuda">La vida útil y el % residual son los valores por defecto para activos nuevos; no cambian los ya registrados.</p>
        <div className="af-modal-actions">
          <button type="button" className="af-btn af-btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" className="af-btn af-btn-primary" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  );
}

function TabCategorias({ categorias, puedeGestionar, onCambio, onToast }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');

  const predeterminadas = async () => {
    setError('');
    try {
      const r = await api.post('/activos-fijos/categorias/predeterminadas');
      onToast(r.data?.mensaje || 'Categorías creadas');
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo crear las categorías'));
    }
  };

  const eliminar = async (c) => {
    if (!window.confirm(`¿Eliminar la categoría ${c.nombre}?`)) return;
    try {
      await api.delete(`/activos-fijos/categorias/${c.id}`);
      onToast('Categoría eliminada');
      onCambio();
    } catch (err) {
      setError(mensajeError(err, 'No se pudo eliminar'));
    }
  };

  const cuenta = (c) => (c ? <span title={c.nombre}>{c.codigo}</span> : <span className="af-texto-peligro">Sin asignar</span>);

  return (
    <>
      {puedeGestionar && (
        <div className="af-toolbar">
          <button type="button" className="af-btn af-btn-secondary" onClick={predeterminadas}>Crear categorías predeterminadas (SRI)</button>
          <div className="af-spacer" />
          <button type="button" className="af-btn af-btn-primary" onClick={() => setModal({})}>+ Nueva categoría</button>
        </div>
      )}
      {error && <div className="af-alert af-alert-error">{error}</div>}
      {categorias.length === 0 ? (
        <div className="af-vacio-block">
          <p>No hay categorías. Las predeterminadas usan las vidas útiles máximas del Reglamento a la LRTI y las cuentas de su plan.</p>
        </div>
      ) : (
        <div className="af-tabla-wrap">
          <table className="af-tabla">
            <thead>
              <tr><th>Código</th><th>Nombre</th><th className="num">Vida útil</th><th className="num">% residual</th><th>Cta. activo</th><th>Cta. dep. acumulada</th><th>Cta. gasto</th><th className="num">Activos</th><th /></tr>
            </thead>
            <tbody>
              {categorias.map((c) => (
                <tr key={c.id} className={c.activo ? '' : 'af-anulada'}>
                  <td className="af-codigo">{c.codigo}</td>
                  <td>{c.nombre}{!c.activo && ' (inactiva)'}</td>
                  <td className="num">{c.depreciable ? `${c.vidaUtilAnios} años` : 'No se deprecia'}</td>
                  <td className="num">{c.depreciable ? `${c.porcentajeValorResidual}%` : '—'}</td>
                  <td>{cuenta(c.cuentaActivo)}</td>
                  <td>{c.depreciable ? cuenta(c.cuentaDepAcumulada) : '—'}</td>
                  <td>{c.depreciable ? cuenta(c.cuentaGastoDep) : '—'}</td>
                  <td className="num">{c.totalActivos}</td>
                  <td className="af-acciones">
                    {puedeGestionar && <button type="button" className="af-btn af-btn-link" onClick={() => setModal(c)}>Editar</button>}
                    {puedeGestionar && c.totalActivos === 0 && <button type="button" className="af-btn af-btn-link af-texto-peligro" onClick={() => eliminar(c)}>Eliminar</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && (
        <FormCategoria
          categoria={modal.id ? modal : null}
          onClose={() => setModal(null)}
          onSaved={(m) => { setModal(null); onToast(m); onCambio(); }}
        />
      )}
    </>
  );
}

// ─── Hub principal ───────────────────────────────────────────────────────────
export default function ActivosFijosHub() {
  const { usuario } = useAuth();
  const puedeGestionar = tienePermiso(usuario?.rol, 'contabilidad.gestionar', usuario?.permisosExtra);
  const [tab, setTab] = useState('activos');
  const [categorias, setCategorias] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [activoSeleccionado, setActivoSeleccionado] = useState(null);
  const [nuevo, setNuevo] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const [toast, setToast] = useState('');

  const cargarBase = useCallback(() => {
    api.get('/activos-fijos/categorias').then((r) => setCategorias(r.data?.data || [])).catch(() => {});
    api.get('/activos-fijos/resumen').then((r) => setResumen(r.data?.data || null)).catch(() => {});
  }, []);

  useEffect(() => { cargarBase(); }, [cargarBase]);

  const mostrarToast = useCallback((m) => {
    setToast(m);
    setTimeout(() => setToast(''), 4000);
  }, []);

  const refrescar = useCallback(() => {
    cargarBase();
    setRecarga((n) => n + 1);
  }, [cargarBase]);

  if (activoSeleccionado) {
    return (
      <>
        {toast && <div className="af-toast">{toast}</div>}
        <DetalleActivo
          activoId={activoSeleccionado}
          categorias={categorias}
          puedeGestionar={puedeGestionar}
          onToast={mostrarToast}
          onVolver={() => { setActivoSeleccionado(null); refrescar(); }}
        />
      </>
    );
  }

  const t = resumen?.totales;
  return (
    <div className="af-hub">
      {toast && <div className="af-toast">{toast}</div>}
      <div className="af-hub-header">
        <div>
          <h1 className="af-hub-title">Activos Fijos</h1>
          <p className="af-hub-subtitle">Propiedad, planta y equipo: registro, depreciación mensual y bajas con su asiento contable</p>
        </div>
      </div>

      <div className="af-cards">
        <div className="af-card"><span>Activos vigentes</span><strong>{t?.activos ?? '—'}</strong></div>
        <div className="af-card"><span>Costo histórico</span><strong>${formatMoney(t?.costo)}</strong></div>
        <div className="af-card"><span>Depreciación acumulada</span><strong>${formatMoney(t?.acumulada)}</strong></div>
        <div className="af-card af-card-destacada"><span>Valor en libros</span><strong>${formatMoney(t?.valorLibros)}</strong></div>
        <div className="af-card">
          <span>Última depreciación</span>
          <strong>{resumen?.ultimoPeriodoDepreciado ? formatPeriodo(resumen.ultimoPeriodoDepreciado) : 'Ninguna'}</strong>
          {resumen?.periodoSugerido && <small>Pendiente: {formatPeriodo(resumen.periodoSugerido)}</small>}
        </div>
      </div>

      <div className="af-tabs" role="tablist">
        {[['activos', 'Activos'], ['depreciacion', 'Depreciación'], ['categorias', 'Categorías']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`af-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label}
            {k === 'categorias' && <span className="af-tab-count">{categorias.length}</span>}
          </button>
        ))}
      </div>

      {tab === 'activos' && (
        <TabActivos categorias={categorias} puedeGestionar={puedeGestionar} recarga={recarga}
          onAbrir={setActivoSeleccionado} onNuevo={() => setNuevo(true)} />
      )}
      {tab === 'depreciacion' && (
        <TabDepreciacion periodoSugerido={resumen?.periodoSugerido} puedeGestionar={puedeGestionar} onCambio={refrescar} onToast={mostrarToast} />
      )}
      {tab === 'categorias' && (
        <TabCategorias categorias={categorias} puedeGestionar={puedeGestionar} onCambio={refrescar} onToast={mostrarToast} />
      )}

      {nuevo && (
        <FormActivo
          categorias={categorias}
          onClose={() => setNuevo(false)}
          onSaved={(m) => { setNuevo(false); mostrarToast(m); refrescar(); }}
        />
      )}
    </div>
  );
}

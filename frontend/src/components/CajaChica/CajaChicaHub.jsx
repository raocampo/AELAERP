import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import './CajaChica.css';
import MenuSecciones from '../Layout/MenuSecciones';

function formatMoney(v) {
  return parseFloat(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatFecha(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

const TIPO_LABEL = {
  APERTURA: 'Apertura',
  GASTO: 'Gasto / Vale',
  COMPRA: 'Compra (factura)',
  REPOSICION: 'Reposición',
  INCREMENTO: 'Incremento',
  DISMINUCION: 'Disminución',
  CIERRE: 'Cierre',
};

const TIPO_SIGNO = {
  APERTURA: '+', REPOSICION: '+', INCREMENTO: '+',
  GASTO: '-', COMPRA: '-', DISMINUCION: '-', CIERRE: '',
};

function useCuentasContables() {
  const [cuentas, setCuentas] = useState([]);
  useEffect(() => {
    api.get('/contabilidad/plan-cuentas', { params: { activo: true, soloMovimiento: true } })
      .then((r) => setCuentas(r.data?.data?.flat || []))
      .catch(() => {});
  }, []);
  return cuentas;
}

function useUsuarios() {
  const [usuarios, setUsuarios] = useState([]);
  useEffect(() => {
    api.get('/usuarios').then((r) => setUsuarios(r.data?.data || [])).catch(() => {});
  }, []);
  return usuarios;
}

function useTiposGastoCajaChica() {
  const [tipos, setTipos] = useState([]);
  useEffect(() => {
    api.get('/caja-chica/tipos-gasto').then((r) => setTipos(r.data?.data || [])).catch(() => {});
  }, []);
  return tipos;
}

function useBancos() {
  const [bancos, setBancos] = useState([]);
  useEffect(() => {
    api.get('/bancos').then((r) => setBancos((r.data?.data || []).filter((b) => b.activo))).catch(() => {});
  }, []);
  return bancos;
}

const METODOS_PAGO_FONDO = [
  { value: 'efectivo', label: 'Efectivo' },
  { value: 'transferencia', label: 'Transferencia' },
  { value: 'cheque', label: 'Cheque' },
];

// ─── Campos de pago (método/banco/referencia) — apertura/incremento/
// reposición de un fondo con dinero real (Fase 3). Efectivo: sin campos
// extra. Transferencia/Cheque: exige elegir el banco para que el asiento
// acredite su cuenta específica y el movimiento aparezca en Libro de Bancos.
function CamposPagoBanco({ form, onChange }) {
  const bancos = useBancos();
  return (
    <>
      <div className="cc-form-row">
        <label>
          Método de pago
          <select name="metodoPago" value={form.metodoPago} onChange={onChange}>
            {METODOS_PAGO_FONDO.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
        {form.metodoPago !== 'efectivo' && (
          <label>
            Banco *
            <select name="bancoId" value={form.bancoId} onChange={onChange} required>
              <option value="">— Seleccione —</option>
              {bancos.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
            </select>
          </label>
        )}
      </div>
      {form.metodoPago !== 'efectivo' && (
        <label>
          Referencia
          <input name="referenciaPago" value={form.referenciaPago} onChange={onChange} placeholder="# transferencia / cheque" maxLength={100} />
        </label>
      )}
    </>
  );
}

// ─── Modal Nuevo Fondo ───────────────────────────────────────────────────────
function ModalNuevoFondo({ onClose, onSaved }) {
  const cuentas = useCuentasContables();
  const usuarios = useUsuarios();
  const [form, setForm] = useState({
    codigo: '', nombre: '', montoFondo: '', responsableId: '',
    cuentaFondoId: '', cuentaContrapartidaId: '', observaciones: '',
    metodoPago: 'efectivo', bancoId: '', referenciaPago: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const handle = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      await api.post('/caja-chica', {
        ...form,
        montoFondo: parseFloat(form.montoFondo),
        responsableId: form.responsableId || null,
        cuentaFondoId: form.cuentaFondoId || null,
        cuentaContrapartidaId: form.cuentaContrapartidaId || null,
        bancoId: form.bancoId || null,
      });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.mensaje || 'Error al crear el fondo');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="cc-modal-overlay">
      <div className="cc-modal">
        <div className="cc-modal-header">
          <h3>Nuevo Fondo de Caja Chica</h3>
          <button className="cc-modal-close" onClick={onClose}>✕</button>
        </div>
        <form onSubmit={handleSubmit} className="cc-form">
          <div className="cc-form-row">
            <label>
              Código *
              <input name="codigo" value={form.codigo} onChange={handle} placeholder="CC-001" required maxLength={20} />
            </label>
            <label>
              Monto del fondo *
              <input name="montoFondo" type="number" step="0.01" min="0.01" value={form.montoFondo} onChange={handle} placeholder="0.00" required />
            </label>
          </div>
          <label>
            Nombre *
            <input name="nombre" value={form.nombre} onChange={handle} placeholder="Caja Chica Oficina Principal" required maxLength={150} />
          </label>
          <label>
            Responsable / Custodio
            <select name="responsableId" value={form.responsableId} onChange={handle}>
              <option value="">— Sin asignar —</option>
              {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
            </select>
          </label>
          <div className="cc-form-row">
            <label>
              Cuenta Caja Chica (plan de cuentas)
              <select name="cuentaFondoId" value={form.cuentaFondoId} onChange={handle}>
                <option value="">— Default: 1.1.01.002 —</option>
                {cuentas.map((c) => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}
              </select>
            </label>
            <label>
              Cuenta Contrapartida (banco/caja)
              <select name="cuentaContrapartidaId" value={form.cuentaContrapartidaId} onChange={handle}>
                <option value="">— Default: 1.1.01.001 —</option>
                {cuentas.map((c) => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}
              </select>
            </label>
          </div>
          <label>
            Observaciones
            <textarea name="observaciones" value={form.observaciones} onChange={handle} rows={2} />
          </label>
          <CamposPagoBanco form={form} onChange={handle} />
          {error && <p className="cc-error">{error}</p>}
          <div className="cc-form-actions">
            <button type="button" className="cc-btn cc-btn-secondary" onClick={onClose}>Cancelar</button>
            <AccionEscritura type="submit" className="cc-btn cc-btn-primary" disabled={guardando}>
              {guardando ? 'Creando...' : '✓ Crear fondo'}
            </AccionEscritura>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Modal Registrar Gasto ───────────────────────────────────────────────────
function ModalGasto({ cajaChicaId, saldoDisponible, onClose, onSaved }) {
  const cuentas = useCuentasContables();
  const tiposGasto = useTiposGastoCajaChica();
  const [form, setForm] = useState({
    monto: '', concepto: '', nroComprobante: '', proveedor: '', cuentaGastoId: '', centroCostoId: '', fecha: '',
    tipoGastoCajaChicaId: '', numeroPreimpreso: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  // Un vale de caja chica normalmente no tiene una factura real detrás, así
  // que por defecto se sugiere una cuenta "No Deducibles" — el usuario puede
  // cambiarla igual, no se bloquea (a diferencia de "Factura de caja chica",
  // que sí es una compra real y usa su propia clasificación tributaria).
  useEffect(() => {
    if (form.cuentaGastoId || cuentas.length === 0) return;
    const noDeducible = cuentas.find((c) => /no\s*deducible/i.test(c.nombre || ''));
    if (noDeducible) setForm((f) => (f.cuentaGastoId ? f : { ...f, cuentaGastoId: String(noDeducible.id) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuentas]);

  const handle = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      await api.post(`/caja-chica/${cajaChicaId}/gastos`, {
        ...form,
        monto: parseFloat(form.monto),
        cuentaGastoId: form.cuentaGastoId || null,
        tipoGastoCajaChicaId: form.tipoGastoCajaChicaId || null,
        fecha: form.fecha || undefined,
      });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.mensaje || 'Error al registrar el gasto');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="cc-modal-overlay">
      <div className="cc-modal cc-modal-sm">
        <div className="cc-modal-header">
          <h3>Registrar Gasto / Vale</h3>
          <button className="cc-modal-close" onClick={onClose}>✕</button>
        </div>
        <p className="cc-saldo-hint">Saldo disponible: <strong>${formatMoney(saldoDisponible)}</strong></p>
        <form onSubmit={handleSubmit} className="cc-form">
          <div className="cc-form-row">
            <label>
              Monto *
              <input name="monto" type="number" step="0.01" min="0.01" max={saldoDisponible} value={form.monto} onChange={handle} placeholder="0.00" required />
            </label>
            <label>
              Fecha
              <input name="fecha" type="date" value={form.fecha} onChange={handle} />
            </label>
          </div>
          <label>
            Concepto *
            <input name="concepto" value={form.concepto} onChange={handle} placeholder="Ej: Materiales de oficina" required maxLength={300} />
          </label>
          <div className="cc-form-row">
            <label>
              N° Comprobante
              <input name="nroComprobante" value={form.nroComprobante} onChange={handle} placeholder="001-001-000000123" maxLength={50} />
            </label>
            <label>
              Proveedor
              <input name="proveedor" value={form.proveedor} onChange={handle} placeholder="Nombre del proveedor" maxLength={200} />
            </label>
          </div>
          <div className="cc-form-row">
            <label>
              Tipo de gasto
              <select name="tipoGastoCajaChicaId" value={form.tipoGastoCajaChicaId} onChange={handle}>
                <option value="">— Sin clasificar —</option>
                {tiposGasto.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </label>
            <label>
              N° preimpreso
              <input name="numeroPreimpreso" value={form.numeroPreimpreso} onChange={handle} placeholder="Del talonario físico (opcional)" maxLength={30} />
            </label>
          </div>
          <label>
            Cuenta de Gasto (para el asiento de reposición)
            <select name="cuentaGastoId" value={form.cuentaGastoId} onChange={handle}>
              <option value="">— Gastos Varios (genérico) —</option>
              {cuentas.filter((c) => c.tipo?.toUpperCase() === 'GASTO').map((c) => (
                <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>
              ))}
            </select>
          </label>
          {error && <p className="cc-error">{error}</p>}
          <div className="cc-form-actions">
            <button type="button" className="cc-btn cc-btn-secondary" onClick={onClose}>Cancelar</button>
            <AccionEscritura type="submit" className="cc-btn cc-btn-primary" disabled={guardando}>
              {guardando ? 'Guardando...' : '✓ Registrar gasto'}
            </AccionEscritura>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Modal Acción simple (Reponer / Incrementar / Disminuir) ─────────────────
// Reponer (Fase 3): selección manual por checkboxes en vez de "todos los
// pendientes automático" — recibe pendientesReponer (ya calculado por el
// backend, ver GET /caja-chica/:id) y arranca con todos marcados (mismo
// comportamiento que antes si no se toca nada).
function ModalAccion({ titulo, accion, cajaChicaId, totalPendiente, saldoDisponible, pendientesReponer, onClose, onSaved }) {
  const [form, setForm] = useState({
    monto: totalPendiente ? String(totalPendiente) : '', descripcion: '', fecha: '',
    metodoPago: 'efectivo', bancoId: '', referenciaPago: '',
  });
  const [seleccionados, setSeleccionados] = useState(() => new Set((pendientesReponer || []).map((p) => p.id)));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const handle = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  const toggleSeleccionado = (id) => setSeleccionados((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const esReponer = accion === 'reponer';
  const listaPendientes = pendientesReponer || [];
  const todosSeleccionados = listaPendientes.length > 0 && seleccionados.size === listaPendientes.length;
  const toggleTodos = () => setSeleccionados(todosSeleccionados ? new Set() : new Set(listaPendientes.map((p) => p.id)));
  const totalSeleccionado = listaPendientes
    .filter((p) => seleccionados.has(p.id))
    .reduce((a, p) => a + Number(p.monto), 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (esReponer && seleccionados.size === 0) {
      setError('Seleccione al menos un movimiento pendiente');
      return;
    }
    setGuardando(true);
    try {
      const payload = {
        descripcion: form.descripcion || undefined,
        fecha: form.fecha || undefined,
      };
      if (!esReponer) payload.monto = parseFloat(form.monto);
      if (esReponer) payload.movimientoIds = Array.from(seleccionados);
      if (accion === 'incrementar' || esReponer) {
        payload.metodoPago = form.metodoPago;
        payload.bancoId = form.bancoId || null;
        payload.referenciaPago = form.referenciaPago || undefined;
      }
      await api.post(`/caja-chica/${cajaChicaId}/${accion}`, payload);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.mensaje || 'Error al procesar la operación');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="cc-modal-overlay">
      <div className="cc-modal cc-modal-sm">
        <div className="cc-modal-header">
          <h3>{titulo}</h3>
          <button className="cc-modal-close" onClick={onClose}>✕</button>
        </div>
        {accion === 'disminuir' && (
          <p className="cc-saldo-hint">Saldo disponible: <strong>${formatMoney(saldoDisponible)}</strong></p>
        )}
        <form onSubmit={handleSubmit} className="cc-form">
          {!esReponer && (
            <label>
              Monto *
              <input name="monto" type="number" step="0.01" min="0.01" value={form.monto} onChange={handle} placeholder="0.00" required />
            </label>
          )}

          {esReponer && (
            <div className="cc-movimientos">
              <label className="cc-check-inline" style={{ marginBottom: '.4rem' }}>
                <input type="checkbox" checked={todosSeleccionados} onChange={toggleTodos} />
                Seleccionar todos ({listaPendientes.length})
              </label>
              <table className="cc-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Fecha</th>
                    <th>Concepto</th>
                    <th>Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {listaPendientes.map((p) => (
                    <tr key={p.id}>
                      <td><input type="checkbox" checked={seleccionados.has(p.id)} onChange={() => toggleSeleccionado(p.id)} /></td>
                      <td>{formatFecha(p.fecha)}</td>
                      <td>{p.concepto}</td>
                      <td className="cc-mono">${formatMoney(p.monto)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="cc-saldo-hint">Total seleccionado: <strong>${formatMoney(totalSeleccionado)}</strong></p>
            </div>
          )}

          <div className="cc-form-row">
            <label>
              Descripción
              <input name="descripcion" value={form.descripcion} onChange={handle} placeholder="Motivo..." />
            </label>
            <label>
              Fecha
              <input name="fecha" type="date" value={form.fecha} onChange={handle} />
            </label>
          </div>
          {(accion === 'incrementar' || esReponer) && (
            <CamposPagoBanco form={form} onChange={handle} />
          )}
          {error && <p className="cc-error">{error}</p>}
          <div className="cc-form-actions">
            <button type="button" className="cc-btn cc-btn-secondary" onClick={onClose}>Cancelar</button>
            <button type="submit" className="cc-btn cc-btn-primary" disabled={guardando}>
              {guardando ? 'Procesando...' : `✓ ${titulo}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Modal Tipos de gasto (catálogo) ─────────────────────────────────────────
const TIPO_GASTO_VACIO = { id: null, codigo: '', nombre: '', descripcion: '', activo: true };

function ModalTiposGasto({ onClose }) {
  const [tipos, setTipos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [form, setForm] = useState(TIPO_GASTO_VACIO);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const r = await api.get('/caja-chica/tipos-gasto', { params: { activo: 'todos' } });
      setTipos(r.data?.data || []);
    } catch {
      // silencioso
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const limpiar = () => { setForm(TIPO_GASTO_VACIO); setError(''); };

  const editar = (t) => setForm({ id: t.id, codigo: t.codigo, nombre: t.nombre, descripcion: t.descripcion || '', activo: t.activo });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setGuardando(true);
    try {
      const payload = { codigo: form.codigo, nombre: form.nombre, descripcion: form.descripcion || null, activo: form.activo };
      if (form.id) {
        await api.put(`/caja-chica/tipos-gasto/${form.id}`, payload);
      } else {
        await api.post('/caja-chica/tipos-gasto', payload);
      }
      limpiar();
      await cargar();
    } catch (err) {
      setError(err.response?.data?.mensaje || 'Error al guardar el tipo de gasto');
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (t) => {
    if (!window.confirm(`¿Eliminar el tipo de gasto "${t.nombre}"?`)) return;
    try {
      await api.delete(`/caja-chica/tipos-gasto/${t.id}`);
      await cargar();
    } catch (err) {
      alert(err.response?.data?.mensaje || 'Error al eliminar');
    }
  };

  return (
    <div className="cc-modal-overlay">
      <div className="cc-modal">
        <div className="cc-modal-header">
          <h3>Tipos de gasto de Caja Chica</h3>
          <button className="cc-modal-close" onClick={onClose}>✕</button>
        </div>

        <form onSubmit={handleSubmit} className="cc-form">
          <div className="cc-form-row">
            <label>
              Código *
              <input
                value={form.codigo}
                onChange={(e) => setForm((f) => ({ ...f, codigo: e.target.value }))}
                placeholder="TRANSPORTE" required maxLength={30}
              />
            </label>
            <label>
              Nombre *
              <input
                value={form.nombre}
                onChange={(e) => setForm((f) => ({ ...f, nombre: e.target.value }))}
                placeholder="Transporte" required maxLength={100}
              />
            </label>
          </div>
          <label>
            Descripción
            <input
              value={form.descripcion}
              onChange={(e) => setForm((f) => ({ ...f, descripcion: e.target.value }))}
              maxLength={200}
            />
          </label>
          <label className="cc-check-inline">
            <input
              type="checkbox"
              checked={form.activo}
              onChange={(e) => setForm((f) => ({ ...f, activo: e.target.checked }))}
            />
            Activo
          </label>
          {error && <p className="cc-error">{error}</p>}
          <div className="cc-form-actions">
            {form.id && (
              <button type="button" className="cc-btn cc-btn-secondary" onClick={limpiar}>Cancelar edición</button>
            )}
            <button type="submit" className="cc-btn cc-btn-primary" disabled={guardando}>
              {guardando ? 'Guardando...' : form.id ? '✓ Actualizar' : '+ Agregar tipo de gasto'}
            </button>
          </div>
        </form>

        <div className="cc-movimientos">
          {cargando ? (
            <div className="cc-loading">Cargando...</div>
          ) : tipos.length === 0 ? (
            <p className="cc-vacio">Sin tipos de gasto todavía.</p>
          ) : (
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Nombre</th>
                  <th>Descripción</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {tipos.map((t) => (
                  <tr key={t.id} className={!t.activo ? 'cc-row-anulado' : ''}>
                    <td className="cc-mono">{t.codigo}</td>
                    <td>{t.nombre}</td>
                    <td>{t.descripcion || '—'}</td>
                    <td>
                      {t.activo
                        ? <span className="cc-badge cc-badge-ok">Activo</span>
                        : <span className="cc-badge cc-badge-anulado">Inactivo</span>}
                    </td>
                    <td>
                      <AccionEscritura className="cc-btn-anular" onClick={() => editar(t)}>Editar</AccionEscritura>
                      {' '}
                      <AccionEscritura className="cc-btn-anular" onClick={() => eliminar(t)}>Eliminar</AccionEscritura>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Vista detalle de un fondo ────────────────────────────────────────────────
function FondoDetalle({ fondoId, onVolver, onRefreshLista }) {
  const navigate = useNavigate();
  const [fondo, setFondo] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [modal, setModal] = useState(null); // 'gasto' | 'reponer' | 'incrementar' | 'disminuir'
  const [cerrando, setCerrando] = useState(false);
  const [toast, setToast] = useState('');
  const [asientosManuales, setAsientosManuales] = useState([]);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const r = await api.get(`/caja-chica/${fondoId}`);
      setFondo(r.data.data);
    } catch {
      // silencioso
    } finally {
      setCargando(false);
    }
  }, [fondoId]);

  useEffect(() => { cargar(); }, [cargar]);

  // Asientos registrados a mano desde este fondo (botón "Asiento manual",
  // referencia CC-MANUAL-{fondoId}) — no vienen en el historial de
  // movimientos de arriba porque no generan movimientos_caja_chica.
  useEffect(() => {
    const referenciaExacta = `CC-MANUAL-${fondoId}`;
    api.get('/contabilidad/asientos', { params: { q: referenciaExacta } })
      // El filtro del backend es "contains", no exacto — CC-MANUAL-3 también
      // traería CC-MANUAL-30/33/etc. Se filtra acá al valor exacto.
      .then((r) => setAsientosManuales((r.data?.data || []).filter((a) => a.referencia === referenciaExacta)))
      .catch(() => {});
  }, [fondoId]);

  const onAccionFin = (msg) => {
    setModal(null);
    setToast(msg);
    cargar();
    onRefreshLista();
    setTimeout(() => setToast(''), 3500);
  };

  const handleAnularVale = async (movId) => {
    const motivo = window.prompt('Motivo de anulación (opcional):');
    if (motivo === null) return;
    try {
      await api.patch(`/caja-chica/${fondoId}/gastos/${movId}/anular`, { motivo });
      cargar();
      setToast('Vale anulado');
      setTimeout(() => setToast(''), 2500);
    } catch (err) {
      alert(err.response?.data?.mensaje || 'Error al anular');
    }
  };

  const handleCerrar = async () => {
    if (!window.confirm('¿Cerrar definitivamente este fondo? Esta acción no se puede revertir.')) return;
    setCerrando(true);
    try {
      await api.patch(`/caja-chica/${fondoId}/cerrar`);
      onAccionFin('Fondo cerrado');
    } catch (err) {
      alert(err.response?.data?.mensaje || 'Error al cerrar');
    } finally {
      setCerrando(false);
    }
  };

  if (cargando) return <div className="cc-loading">Cargando fondo...</div>;
  if (!fondo) return <div className="cc-error-block">No se pudo cargar el fondo</div>;

  const activo = fondo.estado === 'ACTIVO';
  const pct = fondo.montoFondo > 0
    ? Math.min(100, Math.round((fondo.saldoDisponible / fondo.montoFondo) * 100))
    : 0;

  return (
    <div className="cc-detalle">
      {toast && <div className="cc-toast">{toast}</div>}

      <div className="cc-detalle-header">
        <button className="cc-btn-volver" onClick={onVolver}>← Volver</button>
        <div className="cc-detalle-titulo">
          <h2>{fondo.codigo} — {fondo.nombre}</h2>
          <span className={`cc-badge cc-badge-${fondo.estado.toLowerCase()}`}>{fondo.estado}</span>
        </div>
      </div>

      <div className="cc-detalle-cards">
        <div className="cc-stat-card">
          <span className="cc-stat-label">Fondo autorizado</span>
          <span className="cc-stat-value">${formatMoney(fondo.montoFondo)}</span>
        </div>
        <div className="cc-stat-card cc-stat-highlight">
          <span className="cc-stat-label">Saldo disponible</span>
          <span className="cc-stat-value">${formatMoney(fondo.saldoDisponible)}</span>
          <div className="cc-progress-bar">
            <div className="cc-progress-fill" style={{ width: `${pct}%`, background: pct < 25 ? '#ef4444' : pct < 50 ? '#f59e0b' : '#22c55e' }} />
          </div>
          <span className="cc-stat-pct">{pct}%</span>
        </div>
        <div className="cc-stat-card">
          <span className="cc-stat-label">Pendiente reponer</span>
          <span className="cc-stat-value cc-stat-warn">${formatMoney(fondo.totalPendienteReponer)}</span>
        </div>
        <div className="cc-stat-card">
          <span className="cc-stat-label">Responsable</span>
          <span className="cc-stat-value cc-stat-sm">{fondo.responsable?.nombre || '—'}</span>
        </div>
      </div>

      {activo && (
        <div className="cc-acciones">
          <AccionEscritura className="cc-btn cc-btn-primary" onClick={() => setModal('gasto')}>+ Registrar gasto</AccionEscritura>
          <AccionEscritura
            className="cc-btn cc-btn-secondary"
            onClick={() => navigate('/compras/nueva')}
            title="Registre la compra en Compras y luego regístrela pagada desde Cuentas por Pagar, eligiendo Caja Chica como método"
          >
            + Registrar compra
          </AccionEscritura>
          <button
            className="cc-btn cc-btn-success"
            disabled={fondo.totalPendienteReponer <= 0}
            onClick={() => setModal('reponer')}
          >
            ↑ Reponer fondo {fondo.totalPendienteReponer > 0 ? `($${formatMoney(fondo.totalPendienteReponer)})` : ''}
          </button>
          <button className="cc-btn cc-btn-secondary" onClick={() => setModal('incrementar')}>↑ Incrementar</button>
          <button className="cc-btn cc-btn-secondary" onClick={() => setModal('disminuir')}>↓ Disminuir</button>
          <AccionEscritura
            className="cc-btn cc-btn-secondary"
            onClick={() => navigate(`/contabilidad?tab=diario&nuevoAsientoReferencia=CC-MANUAL-${fondoId}`)}
            title="Registrar un movimiento contable del fondo que no encaja en las operaciones de arriba"
          >
            🧾 Asiento manual
          </AccionEscritura>
          <button className="cc-btn cc-btn-danger" onClick={handleCerrar} disabled={cerrando}>
            {cerrando ? 'Cerrando...' : '✕ Cerrar fondo'}
          </button>
        </div>
      )}

      <div className="cc-movimientos">
        <h3>Historial de movimientos</h3>
        {fondo.movimientos.length === 0 ? (
          <p className="cc-vacio">Sin movimientos</p>
        ) : (
          <table className="cc-table">
            <thead>
              <tr>
                <th>N°</th>
                <th>Fecha</th>
                <th>Tipo</th>
                <th>Concepto</th>
                <th>Comprobante</th>
                <th>Proveedor</th>
                <th>Monto</th>
                <th>Asiento</th>
                <th>Estado</th>
                {activo && <th></th>}
              </tr>
            </thead>
            <tbody>
              {fondo.movimientos.map((m) => (
                <tr key={m.id} className={m.anulado ? 'cc-row-anulado' : ''}>
                  <td className="cc-mono">{m.numero || `#${m.id}`}</td>
                  <td>{formatFecha(m.fecha)}</td>
                  <td>
                    <span className={`cc-badge cc-tipo-${m.tipo.toLowerCase()}`}>
                      {TIPO_LABEL[m.tipo] || m.tipo}
                    </span>
                  </td>
                  <td>
                    {m.facturaCompraId
                      ? <button type="button" className="cc-link" onClick={() => navigate(`/compras/${m.facturaCompraId}`)}>{m.concepto}</button>
                      : m.concepto}
                  </td>
                  <td className="cc-mono">{m.nroComprobante || '—'}</td>
                  <td>{m.proveedor || '—'}</td>
                  <td className={`cc-monto ${TIPO_SIGNO[m.tipo] === '+' ? 'cc-positivo' : TIPO_SIGNO[m.tipo] === '-' ? 'cc-negativo' : ''}`}>
                    {TIPO_SIGNO[m.tipo]}{formatMoney(m.monto)}
                  </td>
                  <td>
                    {m.asiento
                      ? <button type="button" className="cc-link" onClick={() => navigate(`/contabilidad?tab=diario&verAsiento=${m.asiento.id}`)}>✓ {m.asiento.numero}</button>
                      : <span className="cc-sin-asiento">—</span>}
                  </td>
                  <td>
                    {m.anulado
                      ? <span className="cc-badge cc-badge-anulado">Anulado</span>
                      : <span className="cc-badge cc-badge-ok">Activo</span>}
                  </td>
                  {activo && (
                    <td>
                      {!m.anulado && m.tipo === 'GASTO' && (
                        <AccionEscritura className="cc-btn-anular" onClick={() => handleAnularVale(m.id)}>Anular</AccionEscritura>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {asientosManuales.length > 0 && (
        <div className="cc-movimientos">
          <h3>Asientos manuales del fondo</h3>
          <table className="cc-table">
            <thead>
              <tr>
                <th>N°</th>
                <th>Fecha</th>
                <th>Descripción</th>
              </tr>
            </thead>
            <tbody>
              {asientosManuales.map((a) => (
                <tr key={a.id}>
                  <td>
                    <button type="button" className="cc-link" onClick={() => navigate(`/contabilidad?tab=diario&verAsiento=${a.id}`)}>
                      {a.numero}
                    </button>
                  </td>
                  <td>{formatFecha(a.fecha)}</td>
                  <td>{a.descripcion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal === 'gasto' && (
        <ModalGasto
          cajaChicaId={fondoId}
          saldoDisponible={fondo.saldoDisponible}
          onClose={() => setModal(null)}
          onSaved={() => onAccionFin('Gasto registrado')}
        />
      )}
      {modal === 'reponer' && (
        <ModalAccion
          titulo="Reponer fondo"
          accion="reponer"
          cajaChicaId={fondoId}
          totalPendiente={fondo.totalPendienteReponer}
          saldoDisponible={fondo.saldoDisponible}
          pendientesReponer={fondo.pendientesReponer}
          onClose={() => setModal(null)}
          onSaved={() => onAccionFin('Reposición registrada con asiento contable')}
        />
      )}
      {modal === 'incrementar' && (
        <ModalAccion
          titulo="Incrementar fondo"
          accion="incrementar"
          cajaChicaId={fondoId}
          saldoDisponible={fondo.saldoDisponible}
          onClose={() => setModal(null)}
          onSaved={() => onAccionFin('Fondo incrementado')}
        />
      )}
      {modal === 'disminuir' && (
        <ModalAccion
          titulo="Disminuir fondo"
          accion="disminuir"
          cajaChicaId={fondoId}
          saldoDisponible={fondo.saldoDisponible}
          onClose={() => setModal(null)}
          onSaved={() => onAccionFin('Fondo disminuido')}
        />
      )}
    </div>
  );
}

// ─── Hub principal ────────────────────────────────────────────────────────────
export default function CajaChicaHub() {
  const [tab, setTab] = useState('activos');
  const [fondos, setFondos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [showNuevo, setShowNuevo] = useState(false);
  const [showTiposGasto, setShowTiposGasto] = useState(false);
  const [fondoSeleccionado, setFondoSeleccionado] = useState(null);
  const [toast, setToast] = useState('');

  const cargarFondos = useCallback(async () => {
    setCargando(true);
    try {
      const r = await api.get('/caja-chica');
      setFondos(r.data.data || []);
    } catch {
      // silencioso
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargarFondos(); }, [cargarFondos]);

  if (fondoSeleccionado) {
    return (
      <FondoDetalle
        fondoId={fondoSeleccionado}
        onVolver={() => setFondoSeleccionado(null)}
        onRefreshLista={cargarFondos}
      />
    );
  }

  const fondosActivos = fondos.filter((f) => f.estado === 'ACTIVO');
  const fondosCerrados = fondos.filter((f) => f.estado === 'CERRADO');
  const lista = tab === 'activos' ? fondosActivos : fondosCerrados;

  return (
    <div className="cc-hub">
      {toast && <div className="cc-toast">{toast}</div>}

      <div className="cc-hub-header">
        <div>
          <h1 className="cc-hub-title">Caja Chica</h1>
          <p className="cc-hub-subtitle">Fondos fijos de efectivo para gastos menores</p>
        </div>
        <div className="cc-hub-header-actions">
          <button className="cc-btn cc-btn-secondary" onClick={() => setShowTiposGasto(true)}>
            ⚙ Tipos de gasto
          </button>
          <AccionEscritura className="cc-btn cc-btn-primary" onClick={() => setShowNuevo(true)}>
            + Nuevo fondo
          </AccionEscritura>
        </div>
      </div>

      <MenuSecciones>
        <div className="cc-tabs">
          <button className={`cc-tab ${tab === 'activos' ? 'active' : ''}`} onClick={() => setTab('activos')}>
            Fondos activos <span className="cc-tab-count">{fondosActivos.length}</span>
          </button>
          <button className={`cc-tab ${tab === 'cerrados' ? 'active' : ''}`} onClick={() => setTab('cerrados')}>
            Fondos cerrados <span className="cc-tab-count">{fondosCerrados.length}</span>
          </button>
        </div>
      </MenuSecciones>

      {cargando ? (
        <div className="cc-loading">Cargando fondos...</div>
      ) : lista.length === 0 ? (
        <div className="cc-vacio-block">
          <p>{tab === 'activos' ? 'No hay fondos activos.' : 'No hay fondos cerrados.'}</p>
          {tab === 'activos' && (
            <AccionEscritura className="cc-btn cc-btn-primary" onClick={() => setShowNuevo(true)}>Crear primer fondo</AccionEscritura>
          )}
        </div>
      ) : (
        <div className="cc-fondos-grid">
          {lista.map((f) => {
            const pct = f.montoFondo > 0
              ? Math.min(100, Math.round((f.saldoDisponible / f.montoFondo) * 100))
              : 0;
            return (
              <div key={f.id} className="cc-fondo-card" onClick={() => setFondoSeleccionado(f.id)}>
                <div className="cc-fondo-card-header">
                  <div>
                    <span className="cc-fondo-codigo">{f.codigo}</span>
                    <span className={`cc-badge cc-badge-${f.estado.toLowerCase()}`}>{f.estado}</span>
                  </div>
                  <span className="cc-fondo-responsable">{f.responsable?.nombre || 'Sin responsable'}</span>
                </div>
                <h3 className="cc-fondo-nombre">{f.nombre}</h3>
                <div className="cc-fondo-montos">
                  <div>
                    <span className="cc-fondo-label">Fondo</span>
                    <span className="cc-fondo-monto">${formatMoney(f.montoFondo)}</span>
                  </div>
                  <div>
                    <span className="cc-fondo-label">Disponible</span>
                    <span className={`cc-fondo-monto ${pct < 25 ? 'cc-low' : ''}`}>${formatMoney(f.saldoDisponible)}</span>
                  </div>
                </div>
                <div className="cc-progress-bar">
                  <div
                    className="cc-progress-fill"
                    style={{ width: `${pct}%`, background: pct < 25 ? '#ef4444' : pct < 50 ? '#f59e0b' : '#22c55e' }}
                  />
                </div>
                <span className="cc-fondo-pct">{pct}% disponible</span>
                {f.fechaCierre && <p className="cc-fondo-cerrado-en">Cerrado: {formatFecha(f.fechaCierre)}</p>}
              </div>
            );
          })}
        </div>
      )}

      {showTiposGasto && (
        <ModalTiposGasto onClose={() => setShowTiposGasto(false)} />
      )}

      {showNuevo && (
        <ModalNuevoFondo
          onClose={() => setShowNuevo(false)}
          onSaved={() => {
            setShowNuevo(false);
            cargarFondos();
            setToast('Fondo creado y apertura registrada');
            setTimeout(() => setToast(''), 3000);
          }}
        />
      )}
    </div>
  );
}

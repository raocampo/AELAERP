import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { descargarExcel, descargarPdf } from '../../utils/exportCsv';
import { parseFechaLocal } from '../../utils/fecha';
import { IcVer, IcEditar } from '../../utils/icons';
import './ListaCompras.css';

const FILTROS_INICIALES = {
  busqueda: '',
  fechaDesde: '',
  fechaHasta: '',
  tipoGasto: '',
  origenRegistro: '',
  pendienteRevisionCedula: '',
  declaracion: '', // CUENTA | PENDIENTE | NO_CUENTA
  limit: 15,
  page: 1,
};

// Estado de la compra frente a la declaración (F104/F101) — ver backend/utils/comprasFiltro.js
const ESTADO_DECLARACION = {
  CUENTA: { texto: '✅ Cuenta', clase: 'ok', ayuda: 'Se incluye en la declaración.' },
  APROBADA: { texto: '✅ Aprobada', clase: 'ok', ayuda: 'Facturada a cédula, aprobada por el contador: se incluye en la declaración.' },
  PENDIENTE: { texto: '⏳ Falta check', clase: 'pendiente', ayuda: 'Facturada a cédula: no cuenta hasta que el contador la apruebe.' },
  GASTO_PERSONAL: { texto: '🚫 Gasto personal', clase: 'no', ayuda: 'Gasto personal: no cuenta en el crédito tributario.' },
  ANULADA: { texto: '🚫 Anulada', clase: 'no', ayuda: 'Anulada: no cuenta.' },
};

// Filtros que se envían al backend (sin paginación) para "todas las del filtro".
function filtrosParaLote(f) {
  const { page: _p, limit: _l, ...resto } = f;
  return Object.fromEntries(Object.entries(resto).filter(([, v]) => v !== '' && v != null));
}

const TIPO_GASTO_OPCIONES = [
  { value: '', label: 'Todos los tipos' },
  { value: 'SALUD', label: '🏥 Salud' },
  { value: 'EDUCACION', label: '📚 Educación' },
  { value: 'ALIMENTACION', label: '🍽 Alimentación' },
  { value: 'VIVIENDA', label: '🏠 Vivienda' },
  { value: 'VESTIMENTA', label: '👔 Vestimenta' },
  { value: 'TURISMO', label: '✈ Turismo' },
  { value: 'GASTOS_PERSONALES', label: '👤 Gastos Personales' },
  { value: 'GASTOS_PROFESIONALES', label: '💼 Gastos Profesionales' },
  { value: 'OTROS', label: '📦 Otros deducibles' },
  { value: 'SIN_CLASIFICAR', label: '⚠ Sin clasificar' },
];

const TIPO_GASTO_EDIT = [
  { value: '', label: '— Sin clasificar —' },
  { value: 'SALUD', label: '🏥 Salud' },
  { value: 'EDUCACION', label: '📚 Educación' },
  { value: 'ALIMENTACION', label: '🍽 Alimentación' },
  { value: 'VIVIENDA', label: '🏠 Vivienda' },
  { value: 'VESTIMENTA', label: '👔 Vestimenta' },
  { value: 'TURISMO', label: '✈ Turismo' },
  { value: 'GASTOS_PERSONALES', label: '👤 Gastos Personales' },
  { value: 'GASTOS_PROFESIONALES', label: '💼 Gastos Profesionales' },
  { value: 'OTROS', label: '📦 Otros deducibles' },
];

function fmtFecha(valor) {
  if (!valor) return 'Sin fecha';
  const fecha = parseFechaLocal(valor);
  return Number.isNaN(fecha.getTime()) ? 'Sin fecha' : fecha.toLocaleDateString('es-EC');
}

function fmtMoneda(valor) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2,
  }).format(Number(valor || 0));
}

// ─── Info ⋯ — detalles de origen/estado en un popover, portal a body ───
function InfoOps({ item }) {
  const [abierto, setAbierto] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const btnRef = useRef(null);
  const dropRef = useRef(null);

  useEffect(() => {
    if (!abierto) return;
    const handler = (e) => {
      if (
        dropRef.current && !dropRef.current.contains(e.target) &&
        btnRef.current && !btnRef.current.contains(e.target)
      ) setAbierto(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [abierto]);

  const handleOpen = () => {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    }
    setAbierto((v) => !v);
  };

  const tieneAviso = item.necesitaRevisionCedula === true;

  return (
    <>
      <button ref={btnRef} className={`compras-btn-dots${tieneAviso ? ' con-aviso' : ''}`} onClick={handleOpen} title="Más información">
        ···
      </button>
      {abierto && createPortal(
        <div ref={dropRef} className="compras-dropdown compras-dropdown-info" style={{ position: 'fixed', top: pos.top, right: pos.right }}>
          <div className="compras-info-fila">
            <span>Origen</span>
            <strong>{item.origenRegistro || 'MANUAL'}</strong>
          </div>
          <div className="compras-info-fila">
            <span>Asiento contable</span>
            <strong className={item.tieneAsientoContable ? 'ok' : 'warn'}>
              {item.tieneAsientoContable ? '✓ Generado' : 'Sin generar'}
            </strong>
          </div>
          <div className="compras-info-fila">
            <span>Inventario / Caja</span>
            <strong>
              {item.movimientosInventario > 0 && 'Inventario'}
              {item.movimientosInventario > 0 && item.egresoCajaRegistrado && ' + '}
              {item.egresoCajaRegistrado && 'Caja'}
              {!item.movimientosInventario && !item.egresoCajaRegistrado && 'Solo registro'}
            </strong>
          </div>
          {tieneAviso && (
            <div className="compras-info-fila compras-info-aviso">
              ⚠️ Facturado a cédula personal, no al RUC de la empresa — no cuenta para declaraciones.
            </div>
          )}
          {item.receptorEsRuc === false && item.aprobadaPorContador && (
            <div className="compras-info-fila" style={{ color: '#15803d' }}>
              ✅ Facturado a cédula — aprobado por contador, cuenta para declaraciones.
            </div>
          )}
          {item.receptorEsRuc === false && !item.aprobadaPorContador && !tieneAviso && (
            <div className="compras-info-fila" style={{ color: '#15803d' }}>
              ✅ Facturado a cédula — periodo histórico, cuenta automáticamente.
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Modal Cuenta Contable ───────────────────────────────────────
function ModalCuenta({ modalCuenta, cuentasContables, editCuentaId, setEditCuentaId, onClose, onGuardar, guardando }) {
  const [busqueda, setBusqueda] = useState('');

  const cuentasFiltradas = busqueda.trim()
    ? cuentasContables.filter((c) =>
        `${c.codigo} ${c.nombre}`.toLowerCase().includes(busqueda.toLowerCase())
      )
    : cuentasContables;

  const puedeRegenerary = modalCuenta.tieneAsientoContable && !modalCuenta.asientoCerrado;

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      onClick={onClose}
    >
      <div
        style={{ background: '#fff', borderRadius: '1rem', padding: '1.5rem', width: '100%', maxWidth: 480, maxHeight: '80vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 32px rgba(0,0,0,.2)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 style={{ margin: '0 0 .25rem', fontSize: '1rem' }}>Cuenta contable de gasto</h3>
        <p style={{ margin: '0 0 1rem', fontSize: '.82rem', color: '#64748b' }}>
          Factura {modalCuenta.numeroFactura}
        </p>

        {puedeRegenerary && (
          <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: '.6rem', padding: '.65rem .85rem', marginBottom: '.85rem', fontSize: '.82rem', color: '#92400e' }}>
            ↺ Esta compra ya tiene asiento contable. Al guardar la cuenta, el asiento se regenerará automáticamente.
          </div>
        )}
        {modalCuenta.tieneAsientoContable && modalCuenta.asientoCerrado && (
          <div style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '.6rem', padding: '.65rem .85rem', marginBottom: '.85rem', fontSize: '.82rem', color: '#991b1b' }}>
            🔒 El asiento está cerrado. Puedes cambiar la cuenta pero no regenerar el asiento.
          </div>
        )}

        <input
          autoFocus
          placeholder="Buscar cuenta por código o nombre..."
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          style={{ padding: '.55rem .8rem', border: '1.5px solid #e2e8f0', borderRadius: '.6rem', fontSize: '.88rem', marginBottom: '.6rem' }}
        />

        <div style={{ flex: 1, overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '.6rem', marginBottom: '.85rem' }}>
          <div
            className={`cuenta-opcion ${!editCuentaId ? 'cuenta-opcion-sel' : ''}`}
            onClick={() => setEditCuentaId(null)}
          >
            <span style={{ color: '#64748b', fontStyle: 'italic' }}>Default de la empresa (global)</span>
          </div>
          {cuentasFiltradas.map((c) => (
            <div
              key={c.id}
              className={`cuenta-opcion ${editCuentaId === c.id ? 'cuenta-opcion-sel' : ''}`}
              onClick={() => setEditCuentaId(c.id)}
            >
              <span style={{ fontWeight: 600, color: '#6366f1', marginRight: '.4rem' }}>{c.codigo}</span>
              {c.nombre}
            </div>
          ))}
          {cuentasFiltradas.length === 0 && (
            <div style={{ padding: '.75rem', color: '#94a3b8', fontSize: '.82rem', textAlign: 'center' }}>
              Sin resultados
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '.6rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button
            style={{ padding: '.45rem 1rem', borderRadius: '.5rem', border: '1.5px solid #e2e8f0', background: '#f8fafc', cursor: 'pointer', fontSize: '.88rem' }}
            onClick={onClose}
            disabled={guardando}
          >
            Cancelar
          </button>
          {puedeRegenerary ? (
            <AccionEscritura
              style={{ padding: '.45rem 1rem', borderRadius: '.5rem', border: 'none', background: '#0f172a', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: '.88rem' }}
              onClick={() => onGuardar(true)}
              disabled={guardando}
            >
              {guardando ? 'Procesando…' : '↺ Guardar y regenerar asiento'}
            </AccionEscritura>
          ) : (
            <AccionEscritura
              style={{ padding: '.45rem 1rem', borderRadius: '.5rem', border: 'none', background: '#6366f1', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: '.88rem' }}
              onClick={() => onGuardar(false)}
              disabled={guardando}
            >
              {guardando ? 'Guardando…' : 'Guardar'}
            </AccionEscritura>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Componente principal ────────────────────────────────────────
export default function ListaCompras() {
  const navigate = useNavigate();
  const [filtros, setFiltros] = useState(FILTROS_INICIALES);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [totalesGenerales, setTotalesGenerales] = useState({ base0: 0, base15: 0, iva: 0, total: 0 });
  const [resumenGrupos, setResumenGrupos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exportando, setExportando] = useState(false);
  const [imprimiendoPdf, setImprimiendoPdf] = useState(false);
  const [quickEdit, setQuickEdit] = useState(null);
  // Celular: acciones y filtros secundarios quedan plegados.
  const [masOpciones, setMasOpciones] = useState(false);
  const [verFiltros, setVerFiltros] = useState(false);
  // Celular: cada compra muestra solo proveedor, número y total; el resto se abre.
  const [abiertas, setAbiertas] = useState(() => new Set());
  const alternarAbierta = (id) => setAbiertas((prev) => {
    const s = new Set(prev);
    if (!s.delete(id)) s.add(id);
    return s;
  });
  const [guardandoGasto, setGuardandoGasto] = useState(false);
  const [autoClasificando, setAutoClasificando] = useState(false);
  const [marcandoReceptor, setMarcandoReceptor] = useState(false);
  const [generandoAsientoId, setGenerandoAsientoId] = useState(null);

  // Selección para acciones en lote (contador)
  const [seleccion, setSeleccion] = useState(() => new Set());
  const [todasDelFiltro, setTodasDelFiltro] = useState(false);
  const [resumenDeclaracion, setResumenDeclaracion] = useState(null);
  const [aplicandoLote, setAplicandoLote] = useState(false);
  const [tipoGastoLote, setTipoGastoLote] = useState('');

  // Cuenta contable
  const [modalCuenta, setModalCuenta] = useState(null);
  const [cuentasContables, setCuentasContables] = useState([]);
  const [editCuentaId, setEditCuentaId] = useState(null);
  const [guardandoCuenta, setGuardandoCuenta] = useState(false);

  const cargarLista = () => setFiltros((p) => ({ ...p }));

  useEffect(() => {
    let ignore = false;
    const cargar = async () => {
      setLoading(true);
      try {
        const res = await api.get('/compras', { params: filtros });
        if (!ignore) {
          setItems(res.data?.data || []);
          setTotal(res.data?.total || 0);
          setPages(res.data?.pages || 1);
          setTotalesGenerales(res.data?.totalesGenerales || { base0: 0, base15: 0, iva: 0, total: 0 });
          setResumenGrupos(res.data?.resumenGrupos || []);
          setResumenDeclaracion(res.data?.resumenDeclaracion || null);
        }
      } catch (error) {
        if (!ignore) toast.error(error.response?.data?.mensaje || 'No se pudo cargar el módulo de compras');
      } finally {
        if (!ignore) setLoading(false);
      }
    };
    cargar();
    return () => { ignore = true; };
  }, [filtros]);

  const limpiarSeleccion = () => { setSeleccion(new Set()); setTodasDelFiltro(false); };

  const actualizarFiltro = (campo, valor) => {
    // Cambiar el filtro cambia el conjunto de facturas: la selección se reinicia.
    // Cambiar de página conserva las marcadas (se pueden marcar varias páginas).
    if (campo !== 'page') limpiarSeleccion();
    else setTodasDelFiltro(false);
    setFiltros((prev) => ({ ...prev, [campo]: valor, ...(campo !== 'page' ? { page: 1 } : {}) }));
  };

  // ─── Selección ──────────────────────────────────────────────
  const idsPagina = items.map((it) => it.id);
  const paginaCompleta = idsPagina.length > 0 && idsPagina.every((id) => seleccion.has(id));
  const cantidadSeleccionada = todasDelFiltro ? total : seleccion.size;

  const alternarFila = (id) => {
    setTodasDelFiltro(false);
    setSeleccion((prev) => {
      const s = new Set(prev);
      if (s.has(id)) s.delete(id); else s.add(id);
      return s;
    });
  };

  const alternarPagina = () => {
    setTodasDelFiltro(false);
    setSeleccion((prev) => {
      const s = new Set(prev);
      if (paginaCompleta) idsPagina.forEach((id) => s.delete(id));
      else idsPagina.forEach((id) => s.add(id));
      return s;
    });
  };

  const aplicarLote = async (accion, valor) => {
    if (!cantidadSeleccionada) return;
    const textos = {
      aprobar: 'aprobar para la declaración (check del contador)',
      quitarAprobacion: 'quitar la aprobación del contador',
      gastoPersonal: 'marcar como gasto personal (no cuenta en el crédito tributario)',
      noGastoPersonal: 'desmarcar gasto personal',
      tipoGasto: `clasificar como "${TIPO_GASTO_EDIT.find((o) => o.value === valor)?.label || 'Sin clasificar'}"`,
    };
    if (!window.confirm(`¿${textos[accion][0].toUpperCase()}${textos[accion].slice(1)} en ${cantidadSeleccionada} factura(s)?`)) return;
    setAplicandoLote(true);
    try {
      const body = todasDelFiltro
        ? { filtros: filtrosParaLote(filtros), accion, valor }
        : { ids: [...seleccion], accion, valor };
      const res = await api.post('/compras/lote', body);
      toast.success(res.data?.mensaje || 'Facturas actualizadas', { duration: 6000 });
      limpiarSeleccion();
      setTipoGastoLote('');
      cargarLista();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo aplicar la acción');
    } finally {
      setAplicandoLote(false);
    }
  };

  const guardarTipoGasto = async () => {
    if (!quickEdit) return;
    setGuardandoGasto(true);
    try {
      await api.put(`/compras/${quickEdit.id}`, { tipoGasto: quickEdit.tipoGasto || null });
      setItems((prev) => prev.map((it) => it.id === quickEdit.id ? { ...it, tipoGasto: quickEdit.tipoGasto || null } : it));
      toast.success('Tipo de gasto actualizado');
      setQuickEdit(null);
    } catch {
      toast.error('No se pudo actualizar el tipo de gasto');
    } finally {
      setGuardandoGasto(false);
    }
  };

  const generarAsiento = async (id) => {
    setGenerandoAsientoId(id);
    try {
      const res = await api.post(`/compras/${id}/generar-asiento`);
      setItems((prev) => prev.map((it) => it.id === id ? { ...it, tieneAsientoContable: true } : it));
      toast.success(res.data?.mensaje || 'Asiento contable generado');
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo generar el asiento contable');
    } finally {
      setGenerandoAsientoId(null);
    }
  };

  const autoClasificar = async () => {
    setAutoClasificando(true);
    try {
      const res = await api.post('/compras/auto-clasificar');
      const { clasificadas, noClasificadas, mensaje } = res.data;
      if (clasificadas > 0) { toast.success(mensaje); cargarLista(); }
      else toast(mensaje || 'No se pudieron clasificar compras automáticamente', { icon: 'ℹ️' });
      if (noClasificadas > 0) toast(`${noClasificadas} factura(s) requieren clasificación manual (✏)`, { icon: '⚠️' });
    } catch {
      toast.error('Error al auto-clasificar');
    } finally {
      setAutoClasificando(false);
    }
  };

  const marcarReceptorRucCedula = async () => {
    setMarcandoReceptor(true);
    try {
      const res = await api.post('/compras/backfill-receptor-ruc');
      const { total, marcadas, sinDato } = res.data;
      toast.success(`${marcadas} de ${total} compra(s) revisadas${sinDato ? ` (${sinDato} sin XML para determinar)` : ''}`);
      cargarLista();
    } catch {
      toast.error('Error al revisar RUC/cédula de las compras');
    } finally {
      setMarcandoReceptor(false);
    }
  };

  const exportarExcel = async () => {
    setExportando(true);
    try {
      await descargarExcel(api, '/compras/exportar/xlsx', filtros, `compras-${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success('Excel exportado correctamente');
    } catch {
      toast.error('No se pudo exportar el Excel');
    } finally {
      setExportando(false);
    }
  };

  const imprimirPdf = async () => {
    setImprimiendoPdf(true);
    try {
      await descargarPdf(api, '/compras/exportar/pdf', filtros, `compras-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch {
      toast.error('No se pudo generar el PDF');
    } finally {
      setImprimiendoPdf(false);
    }
  };

  // ── Cuenta contable ──────────────────────────────────────────
  const abrirModalCuenta = async (item) => {
    let lista = cuentasContables;
    if (lista.length === 0) {
      try {
        const res = await api.get('/contabilidad/plan-cuentas', { params: { soloMovimiento: 'true' } });
        const data = res.data?.data;
        lista = Array.isArray(data) ? data : (data?.flat || []);
        setCuentasContables(lista);
      } catch {
        toast.error('No se pudo cargar el plan de cuentas');
        return;
      }
    }
    setEditCuentaId(item.cuentaGastoId || null);
    setModalCuenta({
      id: item.id,
      numeroFactura: item.numeroFactura,
      tieneAsientoContable: Boolean(item.tieneAsientoContable),
      asientoCerrado: Boolean(item.asientoCerrado),
    });
  };

  const guardarCuenta = async (regenerar) => {
    if (!modalCuenta) return;
    setGuardandoCuenta(true);
    try {
      await api.put(`/compras/${modalCuenta.id}`, { cuentaGastoId: editCuentaId || null });
      if (regenerar) {
        await api.post(`/compras/${modalCuenta.id}/regenerar-asiento`);
        toast.success('Cuenta actualizada y asiento regenerado');
      } else {
        toast.success(editCuentaId ? 'Cuenta contable configurada' : 'Restablecida al default global');
      }
      setItems((prev) => prev.map((it) =>
        it.id === modalCuenta.id ? { ...it, cuentaGastoId: editCuentaId } : it
      ));
      setModalCuenta(null);
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo guardar');
    } finally {
      setGuardandoCuenta(false);
    }
  };

  // Stats
  const conInventario = items.filter((it) => it.movimientosInventario > 0).length;
  const totalCompras  = totalesGenerales.total;
  const totalBase0    = totalesGenerales.base0;
  const totalBase15   = totalesGenerales.base15;
  const totalIvaItems = totalesGenerales.iva;
  const resumenPorTipo = resumenGrupos;

  const exportarResumenCsv = () => {
    const labelDe = (v) => TIPO_GASTO_OPCIONES.find(o => o.value === v)?.label?.replace(/[^\w ]/g, '').trim() || v;
    const lineas = [
      'Clasificación,Facturas,Base 0%,Base IVA,IVA,Total',
      ...resumenPorTipo.map(r => `"${labelDe(r.tipo)}",${r.count},${r.base0.toFixed(2)},${r.base15.toFixed(2)},${r.iva.toFixed(2)},${r.total.toFixed(2)}`),
      `"TOTAL",${items.length},${totalBase0.toFixed(2)},${totalBase15.toFixed(2)},${totalIvaItems.toFixed(2)},${totalCompras.toFixed(2)}`,
    ];
    const blob = new Blob(['﻿' + lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: `resumen-compras-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="compras-page">
      {/* ── Header ──────────────────────────────────────────────── */}
      <div className="compras-header">
        <div>
          <h1>Compras</h1>
          <p>Registro formal de facturas de compra con impacto opcional en productos, inventario y caja.</p>
        </div>
        <div className={`compras-header-actions${masOpciones ? ' abierto' : ''}`}>
          <button className="btn-secondary compras-volver" onClick={() => navigate('/dashboard')}>Volver</button>
          <button className="btn-secondary" onClick={exportarExcel} disabled={exportando || items.length === 0}>
            {exportando ? 'Exportando…' : '⬇ Excel'}
          </button>
          <button className="btn-secondary" onClick={imprimirPdf} disabled={imprimiendoPdf || items.length === 0}>
            {imprimiendoPdf ? 'Generando…' : '🖨 PDF'}
          </button>
          <button className="btn-secondary" onClick={autoClasificar} disabled={autoClasificando}
            title="Analiza el nombre del proveedor y productos para asignar categoría SRI automáticamente">
            {autoClasificando ? 'Clasificando…' : '⚡ Auto-clasificar'}
          </button>
          <button className="btn-secondary" onClick={marcarReceptorRucCedula} disabled={marcandoReceptor}
            title="Revise el XML original de cada compra para saber si llegó dirigida al RUC (deducible) o a una cédula personal (no válida para declaraciones)">
            {marcandoReceptor ? 'Revisando…' : '🪪 Marcar RUC/Cédula'}
          </button>
          <button className="btn-secondary" onClick={() => navigate('/compras/notas-credito')} title="Ver notas de crédito emitidas por proveedores (tipo 04 del SRI)">
            📋 NC Proveedores
          </button>
          <button className="btn-secondary" onClick={() => navigate('/compras/obsequios-pendientes')} title="Ítems de regalo/combo a $0.00 que no se pudieron emparejar automáticamente con un producto">
            🎁 Obsequios pendientes
          </button>
          <AccionEscritura className="btn-primary compras-nueva" onClick={() => navigate('/compras/nueva')}>Nueva compra</AccionEscritura>
          <button type="button" className="btn-secondary compras-mas" aria-expanded={masOpciones} onClick={() => setMasOpciones((v) => !v)}>
            {masOpciones ? 'Menos ▴' : 'Más opciones ▾'}
          </button>
        </div>
      </div>

      {/* ── KPIs ────────────────────────────────────────────────── */}
      <section className="compras-summary">
        <article className="compras-summary-card"><span>Total registros</span><strong>{total}</strong></article>
        <article className="compras-summary-card"><span>Total período</span><strong>{fmtMoneda(totalCompras)}</strong></article>
        <article className="compras-summary-card"><span>Base 0% IVA</span><strong>{fmtMoneda(totalBase0)}</strong></article>
        <article className="compras-summary-card"><span>Base con IVA</span><strong>{fmtMoneda(totalBase15)}</strong></article>
        <article className="compras-summary-card compras-summary-card--iva"><span>IVA pagado</span><strong>{fmtMoneda(totalIvaItems)}</strong></article>
        <article className="compras-summary-card"><span>Con inventario</span><strong>{conInventario}</strong></article>
      </section>

      {/* ── Resumen clasificación ────────────────────────────────── */}
      {items.length > 0 && resumenPorTipo.length > 0 && (
        <section className="compras-resumen-tipo">
          <div className="compras-resumen-tipo-header">
            <h3>Resumen por clasificación de gasto</h3>
            <button className="btn-secondary" onClick={exportarResumenCsv}>📊 Descargar resumen CSV</button>
          </div>
          <table data-sin-tarjetas className="compras-resumen-tabla">
            <thead>
              <tr>
                <th>Clasificación</th><th className="num">Facturas</th>
                <th className="num">Base 0%</th><th className="num">Base IVA</th>
                <th className="num">IVA</th><th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {resumenPorTipo.map((r) => {
                const label = TIPO_GASTO_OPCIONES.find(o => o.value === r.tipo)?.label || r.tipo;
                return (
                  <tr key={r.tipo}>
                    <td>{label}</td><td className="num">{r.count}</td>
                    <td className="num">{fmtMoneda(r.base0)}</td><td className="num">{fmtMoneda(r.base15)}</td>
                    <td className="num iva-cell">{fmtMoneda(r.iva)}</td><td className="num total-cell">{fmtMoneda(r.total)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>TOTAL</strong></td><td className="num"><strong>{total}</strong></td>
                <td className="num"><strong>{fmtMoneda(totalBase0)}</strong></td><td className="num"><strong>{fmtMoneda(totalBase15)}</strong></td>
                <td className="num iva-cell"><strong>{fmtMoneda(totalIvaItems)}</strong></td><td className="num total-cell"><strong>{fmtMoneda(totalCompras)}</strong></td>
              </tr>
            </tfoot>
          </table>
        </section>
      )}

      {/* ── Filtros ──────────────────────────────────────────────── */}
      <section className={`compras-filtros${verFiltros ? ' abierto' : ''}`}>
        <input value={filtros.busqueda} onChange={(e) => actualizarFiltro('busqueda', e.target.value)} placeholder="Buscar por proveedor, RUC o número" />
        <button type="button" className="btn-secondary compras-ver-filtros" aria-expanded={verFiltros} onClick={() => setVerFiltros((v) => !v)}>
          {verFiltros ? 'Ocultar filtros ▴' : 'Filtros ▾'}
        </button>
        <input type="date" value={filtros.fechaDesde} onChange={(e) => actualizarFiltro('fechaDesde', e.target.value)} />
        <input type="date" value={filtros.fechaHasta} onChange={(e) => actualizarFiltro('fechaHasta', e.target.value)} />
        <select value={filtros.tipoGasto} onChange={(e) => actualizarFiltro('tipoGasto', e.target.value)}>
          {TIPO_GASTO_OPCIONES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <button
          className={`btn-${filtros.origenRegistro === 'BUZON_SRI' ? 'primary' : 'secondary'}`}
          onClick={() => actualizarFiltro('origenRegistro', filtros.origenRegistro === 'BUZON_SRI' ? '' : 'BUZON_SRI')}
          title="Mostrar solo facturas importadas desde el Buzón SRI"
        >
          {filtros.origenRegistro === 'BUZON_SRI' ? '✅ Buzón SRI' : '📥 Buzón SRI'}
        </button>
        <button
          className={`btn-${filtros.pendienteRevisionCedula === 'true' ? 'primary' : 'secondary'}`}
          onClick={() => actualizarFiltro('pendienteRevisionCedula', filtros.pendienteRevisionCedula === 'true' ? '' : 'true')}
          title="Mostrar solo facturas a cédula que el contador todavía no revisó"
        >
          {filtros.pendienteRevisionCedula === 'true' ? '✅ A revisar (cédula)' : '🪪 A revisar (cédula)'}
        </button>
        <select value={filtros.declaracion} onChange={(e) => actualizarFiltro('declaracion', e.target.value)}
          title="Estado de la factura frente a la declaración (F104 / F101)">
          <option value="">Declaración: todas</option>
          <option value="CUENTA">✅ Cuentan en la declaración</option>
          <option value="PENDIENTE">⏳ Falta check del contador</option>
          <option value="NO_CUENTA">🚫 No cuentan (anuladas / gasto personal)</option>
        </select>
        <select value={filtros.limit} onChange={(e) => actualizarFiltro('limit', Number(e.target.value))} title="Facturas por página">
          {[15, 50, 100, 200].map((n) => <option key={n} value={n}>{n} por página</option>)}
        </select>
        <button className="btn-secondary" onClick={() => { limpiarSeleccion(); setFiltros(FILTROS_INICIALES); }}>Limpiar</button>
      </section>

      {/* ── Resumen frente a la declaración (todo el filtro) ─────── */}
      {resumenDeclaracion && total > 0 && (
        <div className="compras-decl-resumen">
          <span>Del filtro ({total}):</span>
          <button type="button" className={`compras-decl-chip ok ${filtros.declaracion === 'CUENTA' ? 'activo' : ''}`}
            onClick={() => actualizarFiltro('declaracion', filtros.declaracion === 'CUENTA' ? '' : 'CUENTA')}>
            ✅ {resumenDeclaracion.cuentan} cuentan
          </button>
          <button type="button" className={`compras-decl-chip pendiente ${filtros.declaracion === 'PENDIENTE' ? 'activo' : ''}`}
            onClick={() => actualizarFiltro('declaracion', filtros.declaracion === 'PENDIENTE' ? '' : 'PENDIENTE')}>
            ⏳ {resumenDeclaracion.pendientes} falta check
          </button>
          <button type="button" className={`compras-decl-chip no ${filtros.declaracion === 'NO_CUENTA' ? 'activo' : ''}`}
            onClick={() => actualizarFiltro('declaracion', filtros.declaracion === 'NO_CUENTA' ? '' : 'NO_CUENTA')}>
            🚫 {resumenDeclaracion.noCuentan} no cuentan
          </button>
        </div>
      )}

      {/* ── Acciones en lote ─────────────────────────────────────── */}
      {cantidadSeleccionada > 0 && (
        <div className="compras-lote">
          <div className="compras-lote-info">
            <strong>{cantidadSeleccionada}</strong> factura(s) seleccionada(s)
            {todasDelFiltro ? ' (todas las del filtro)' : ''}
            {!todasDelFiltro && paginaCompleta && total > seleccion.size && (
              <button type="button" className="btn-link" onClick={() => setTodasDelFiltro(true)}>
                Seleccionar las {total} facturas del filtro
              </button>
            )}
            <button type="button" className="btn-link" onClick={limpiarSeleccion}>Quitar selección</button>
          </div>
          <div className="compras-lote-acciones">
            <AccionEscritura type="button" className="btn-primary" disabled={aplicandoLote} onClick={() => aplicarLote('aprobar')}
              title="Check del contador: las facturadas a cédula pasan a contar en la declaración">
              ✅ Aprobar para declaración
            </AccionEscritura>
            <button type="button" className="btn-secondary" disabled={aplicandoLote} onClick={() => aplicarLote('quitarAprobacion')}>
              ↩ Quitar aprobación
            </button>
            <button type="button" className="btn-secondary" disabled={aplicandoLote} onClick={() => aplicarLote('gastoPersonal')}>
              👤 Gasto personal
            </button>
            <button type="button" className="btn-secondary" disabled={aplicandoLote} onClick={() => aplicarLote('noGastoPersonal')}>
              🏢 No es gasto personal
            </button>
            <span className="compras-lote-tipo">
              <select value={tipoGastoLote} onChange={(e) => setTipoGastoLote(e.target.value)} disabled={aplicandoLote}>
                <option value="">Tipo de gasto…</option>
                {TIPO_GASTO_EDIT.filter((o) => o.value).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                <option value="__QUITAR__">— Quitar clasificación —</option>
              </select>
              <button type="button" className="btn-secondary" disabled={aplicandoLote || !tipoGastoLote}
                onClick={() => aplicarLote('tipoGasto', tipoGastoLote === '__QUITAR__' ? '' : tipoGastoLote)}>
                Clasificar
              </button>
            </span>
          </div>
        </div>
      )}

      {/* ── Paginación superior ──────────────────────────────────── */}
      {pages > 1 && (
        <div className="compras-pagination">
          <button className="btn-secondary" disabled={filtros.page <= 1} onClick={() => actualizarFiltro('page', filtros.page - 1)}>← Anterior</button>
          <span className="compras-pagination-info">Página <strong>{filtros.page}</strong> de <strong>{pages}</strong> — mostrando {items.length} de {total} registros</span>
          <button className="btn-secondary" disabled={filtros.page >= pages} onClick={() => actualizarFiltro('page', filtros.page + 1)}>Siguiente →</button>
        </div>
      )}

      {/* ── Tabla ────────────────────────────────────────────────── */}
      <section className="compras-card">
        {loading ? (
          <div className="compras-empty">Cargando compras...</div>
        ) : items.length === 0 ? (
          <div className="compras-empty">
            {filtros.tipoGasto && filtros.tipoGasto !== 'SIN_CLASIFICAR'
              ? `No hay facturas clasificadas como "${TIPO_GASTO_OPCIONES.find(o => o.value === filtros.tipoGasto)?.label || filtros.tipoGasto}". Haga clic en el ícono ✏ de la columna Tipo Gasto para clasificar las facturas.`
              : filtros.tipoGasto === 'SIN_CLASIFICAR' ? 'No hay facturas sin clasificar. ¡Todo está categorizado!'
              : 'No hay facturas de compra registradas todavía. Puede empezar con una carga manual, XML o autorización SRI.'
            }
          </div>
        ) : (
          <div className="compras-table-wrap">
            <table className="compras-table">
              <thead>
                <tr>
                  <th className="compras-col-check">
                    <input type="checkbox" checked={paginaCompleta || todasDelFiltro} onChange={alternarPagina}
                      title="Seleccionar las facturas de esta página" aria-label="Seleccionar página" />
                  </th>
                  <th>Fecha</th><th>Factura</th><th>Proveedor</th>
                  <th className="compras-col-auth">Autorización</th><th>Total</th><th>Declaración</th><th>Operación</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const marcada = todasDelFiltro || seleccion.has(item.id);
                  const decl = ESTADO_DECLARACION[item.estadoDeclaracion] || null;
                  return (
                  <tr key={item.id} className={`${item.anulada ? 'fila-anulada' : ''}${marcada ? ' fila-seleccionada' : ''}${abiertas.has(item.id) ? ' abierta' : ''}`}>
                    <td className="compras-col-check" data-label="">
                      <input type="checkbox" checked={marcada} onChange={() => alternarFila(item.id)}
                        aria-label={`Seleccionar factura ${item.numeroFactura}`} />
                    </td>
                    <td data-label="Fecha">{fmtFecha(item.fechaEmision)}</td>
                    <td data-label="Factura" className="compras-cel-numero">
                      <div>
                        <strong style={{ textDecoration: item.anulada ? 'line-through' : 'none', color: item.anulada ? '#94a3b8' : undefined }}>
                          {item.numeroFactura}
                        </strong>
                        {item.anulada && <span className="compras-chip anulada" style={{ marginLeft: 6 }}>Anulada</span>}
                      </div>
                    </td>
                    <td data-label="Proveedor" className="compras-cel-proveedor">
                      <div className="compras-provider">
                        <strong>{item.razonSocialProveedor}</strong>
                        <span>{item.identificacionProveedor}</span>
                      </div>
                    </td>
                    <td data-label="Autorización" className="compras-col-auth compras-auth-cell">
                      {item.numeroAutorizacion
                        ? <span title={item.numeroAutorizacion}>{item.numeroAutorizacion}</span>
                        : <span className="compras-muted">—</span>}
                    </td>
                    <td data-label="Total" className="compras-cel-total"><strong>{fmtMoneda(item.importeTotal)}</strong></td>
                    <td data-label="Declaración">
                      {decl ? (
                        <span className={`compras-decl-badge ${decl.clase}`} title={decl.ayuda}>{decl.texto}</span>
                      ) : <span className="compras-muted">—</span>}
                    </td>
                    <td data-label="Operación" className="compras-cel-operacion">
                      <div className="compras-op-wrap">
                        <div className="compras-op-row">
                          <span className={`compras-chip${item.tipoGasto ? ` tipo-gasto-${item.tipoGasto.toLowerCase()}` : ' sin-clasificar'}`}>
                            {item.tipoGasto || '—'}
                          </span>
                          <button className="btn-icon ic-editar" title="Clasificar tipo de gasto"
                            onClick={() => setQuickEdit({ id: item.id, tipoGasto: item.tipoGasto || '' })}>
                            <IcEditar />
                          </button>
                          <button className="btn-icon ic-ver" title="Ver detalle" onClick={() => navigate(`/compras/${item.id}`)}>
                            <IcVer />
                          </button>
                          {!item.anulada && (
                            <button className="btn-icon" title="Cuenta contable" onClick={() => abrirModalCuenta(item)}>
                              📒
                            </button>
                          )}
                          {!item.tieneAsientoContable && (
                            <button
                              className="compras-btn-asiento"
                              disabled={generandoAsientoId === item.id}
                              onClick={() => generarAsiento(item.id)}
                              title="Esta compra no tiene asiento contable en el Libro Diario"
                            >
                              {generandoAsientoId === item.id ? 'Generando…' : '⚠ Generar asiento'}
                            </button>
                          )}
                          <InfoOps item={item} />
                        </div>
                      </div>
                    </td>
                    <td className="compras-cel-abrir">
                      <button type="button" aria-expanded={abiertas.has(item.id)} onClick={() => alternarAbierta(item.id)}>
                        {abiertas.has(item.id) ? 'Ocultar ▴' : 'Ver más y acciones ▾'}
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pages > 1 && (
          <div className="compras-pagination compras-pagination--bottom">
            <button className="btn-secondary" disabled={filtros.page <= 1} onClick={() => actualizarFiltro('page', filtros.page - 1)}>← Anterior</button>
            <span className="compras-pagination-info">Página <strong>{filtros.page}</strong> de <strong>{pages}</strong></span>
            <button className="btn-secondary" disabled={filtros.page >= pages} onClick={() => actualizarFiltro('page', filtros.page + 1)}>Siguiente →</button>
          </div>
        )}
      </section>

      {/* ── Modal Quick-edit tipo gasto ──────────────────────────── */}
      {quickEdit && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={() => setQuickEdit(null)}>
          <div style={{ background: '#fff', borderRadius: '1rem', padding: '1.5rem', minWidth: 320, boxShadow: '0 8px 32px rgba(0,0,0,.2)' }}
            onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginBottom: '1rem', fontSize: '1rem' }}>Clasificar tipo de gasto SRI</h3>
            <select
              style={{ width: '100%', padding: '.5rem .75rem', borderRadius: '.5rem', border: '1.5px solid #e2e8f0', fontSize: '.9rem', marginBottom: '1rem' }}
              value={quickEdit.tipoGasto}
              onChange={(e) => setQuickEdit((prev) => ({ ...prev, tipoGasto: e.target.value }))}
            >
              {TIPO_GASTO_EDIT.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <div style={{ display: 'flex', gap: '.75rem', justifyContent: 'flex-end' }}>
              <button style={{ padding: '.45rem 1rem', borderRadius: '.5rem', border: '1.5px solid #e2e8f0', background: '#f8fafc', cursor: 'pointer' }}
                onClick={() => setQuickEdit(null)} disabled={guardandoGasto}>Cancelar</button>
              <AccionEscritura style={{ padding: '.45rem 1rem', borderRadius: '.5rem', border: 'none', background: '#6366f1', color: '#fff', cursor: 'pointer', fontWeight: 600 }}
                onClick={guardarTipoGasto} disabled={guardandoGasto}>
                {guardandoGasto ? 'Guardando…' : 'Guardar'}
              </AccionEscritura>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Cuenta Contable ────────────────────────────────── */}
      {modalCuenta && (
        <ModalCuenta
          modalCuenta={modalCuenta}
          cuentasContables={cuentasContables}
          editCuentaId={editCuentaId}
          setEditCuentaId={setEditCuentaId}
          onClose={() => setModalCuenta(null)}
          onGuardar={guardarCuenta}
          guardando={guardandoCuenta}
        />
      )}
    </div>
  );
}

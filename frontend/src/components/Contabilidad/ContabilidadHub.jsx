import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import toast from 'react-hot-toast';
import { normalizarPeriodoMMYYYY } from '../../utils/periodo';
import { formatFechaCorta, hoyLocal } from '../../utils/fecha';
import { IcVer, IcEditar, IcPDF, IcDuplicar, IcCandado, IcCandadoAbierto, IcActivar, IcAnular } from '../../utils/icons';
import ConfiguracionCuentasReferencia from './ConfiguracionCuentasReferencia';
import './ContabilidadHub.css';
import MenuSecciones from '../Layout/MenuSecciones';
import { useArbolCuentas } from './useArbolCuentas';
import NombreCuenta from './NombreCuenta';

const toMoney = (n) => Number(n || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const crearDetalleVacio = () => ({ cuentaId: '', centroCostoId: '', descripcion: '', debe: '', haber: '' });

const TABS_VALIDOS = ['resumen', 'diario', 'mayor', 'cierre', 'periodos', 'plan', 'centros-costo'];

// ─── Paginación cliente-side para tablas largas (mismo patrón que ATS.jsx) ──
const POR_PAGINA = 50;

function usePagina(items) {
  const [pagina, setPagina] = useState(1);
  const totalPaginas = Math.max(1, Math.ceil(items.length / POR_PAGINA));
  const paginaReal = Math.min(pagina, totalPaginas);
  const slice = items.slice((paginaReal - 1) * POR_PAGINA, paginaReal * POR_PAGINA);
  return { slice, pagina: paginaReal, totalPaginas, setPagina };
}

function Paginador({ pagina, totalPaginas, total, setPagina }) {
  if (totalPaginas <= 1) return null;
  return (
    <div className="conta-paginador">
      <button disabled={pagina === 1} onClick={() => setPagina(1)}>«</button>
      <button disabled={pagina === 1} onClick={() => setPagina((p) => p - 1)}>‹ Anterior</button>
      <span>Página <strong>{pagina}</strong> de <strong>{totalPaginas}</strong> ({total} registros)</span>
      <button disabled={pagina === totalPaginas} onClick={() => setPagina((p) => p + 1)}>Siguiente ›</button>
      <button disabled={pagina === totalPaginas} onClick={() => setPagina(totalPaginas)}>»</button>
    </div>
  );
}

// ─── Selector de cuenta con búsqueda por texto (código o nombre) ────────────
function normalizarTexto(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

const ALTO_LISTA_DESEADO = 260; // debe calzar con max-height de .conta-selector-cuenta-lista
const MARGEN_VIEWPORT = 8;

function SelectorCuentaBuscable({ cuentas, value, onChange, placeholder = 'Buscar cuenta por código o nombre...' }) {
  const [texto, setTexto] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [pos, setPos] = useState({ left: 0, width: 0, top: null, bottom: null, maxHeight: ALTO_LISTA_DESEADO });
  const inputRef = useRef(null);
  const listaRef = useRef(null);

  useEffect(() => {
    const actual = cuentas.find((c) => String(c.id) === String(value));
    setTexto(actual ? `${actual.codigo} - ${actual.nombre}` : '');
  }, [value, cuentas]);

  // La lista se dibuja vía portal en <body> (position: fixed) — evita que un
  // contenedor ancestro con scroll (ej. .conta-table-scroll, max-height +
  // overflow) recorte el desplegable cuando la fila está cerca del borde
  // visible. Además "voltea" hacia arriba si no hay espacio suficiente abajo
  // (ej. última fila de una tabla corta, cerca del pie del modal) — mismo
  // patrón que cualquier combobox: usa el lado con más espacio disponible y
  // limita su alto a ese espacio real en vez de desbordar la ventana.
  // Confirmado 2026-07-29: en "Editar asiento" el desplegable de la última
  // fila quedaba recortado/fuera de vista tanto para Debe como para Haber.
  // useLayoutEffect (no useEffect): calcula la posición ANTES de que el
  // navegador pinte — con useEffect hay un frame donde top/bottom siguen en
  // null (valor inicial) y el portal cae en su posición de flujo normal
  // (al final de <body>, muy abajo en la página) antes de "saltar" a la
  // posición correcta; con datos reales eso se veía como el desplegable
  // apareciendo lejos del campo, para Debe y para Haber por igual.
  useLayoutEffect(() => {
    if (!abierto) return;
    const actualizarPos = () => {
      if (!inputRef.current) return;
      const r = inputRef.current.getBoundingClientRect();
      const espacioAbajo = window.innerHeight - r.bottom - MARGEN_VIEWPORT;
      const espacioArriba = r.top - MARGEN_VIEWPORT;
      const abrirArriba = espacioAbajo < ALTO_LISTA_DESEADO && espacioArriba > espacioAbajo;

      if (abrirArriba) {
        setPos({
          left: r.left, width: r.width,
          bottom: window.innerHeight - r.top + 2, top: null,
          maxHeight: Math.max(100, Math.min(ALTO_LISTA_DESEADO, espacioArriba)),
        });
      } else {
        setPos({
          left: r.left, width: r.width,
          top: r.bottom + 2, bottom: null,
          maxHeight: Math.max(100, Math.min(ALTO_LISTA_DESEADO, espacioAbajo)),
        });
      }
    };
    actualizarPos();
    const cerrarPorScroll = (e) => {
      if (listaRef.current && listaRef.current.contains(e.target)) return;
      setAbierto(false);
    };
    window.addEventListener('scroll', cerrarPorScroll, true);
    window.addEventListener('resize', actualizarPos);
    return () => {
      window.removeEventListener('scroll', cerrarPorScroll, true);
      window.removeEventListener('resize', actualizarPos);
    };
  }, [abierto]);

  const filtro = normalizarTexto(texto);
  const resultados = (filtro
    ? cuentas.filter((c) => normalizarTexto(`${c.codigo} ${c.nombre}`).includes(filtro))
    : cuentas
  ).slice(0, 30);

  return (
    <div className="conta-selector-cuenta">
      <input
        ref={inputRef}
        value={texto}
        placeholder={placeholder}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); }}
        onFocus={(e) => { setAbierto(true); e.target.select(); }}
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
      />
      {abierto && createPortal(
        <div
          ref={listaRef}
          className="conta-selector-cuenta-lista"
          style={{
            position: 'fixed',
            left: pos.left, width: pos.width, right: 'auto', margin: 0,
            top: pos.top ?? 'auto', bottom: pos.bottom ?? 'auto',
            maxHeight: pos.maxHeight,
          }}
        >
          {resultados.length === 0 && <div className="conta-selector-cuenta-vacio">Sin coincidencias</div>}
          {resultados.map((c) => (
            <button
              type="button"
              key={c.id}
              className="conta-selector-cuenta-item"
              onClick={() => { onChange(String(c.id)); setAbierto(false); }}
            >
              <strong>{c.codigo}</strong> — {c.nombre}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}

const ContabilidadHub = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(() => {
    const urlTab = searchParams.get('tab');
    return TABS_VALIDOS.includes(urlTab) ? urlTab : 'resumen';
  });

  const [origenDoc, setOrigenDoc] = useState(null);
  const [cargandoOrigen, setCargandoOrigen] = useState(false);

  const [plan, setPlan] = useState([]);
  const [subTabRef, setSubTabRef] = useState('cuentas-ventas');
  const [subTabPlan, setSubTabPlan] = useState('nueva-cuenta');
  const [asientos, setAsientos] = useState([]);
  const [balance, setBalance] = useState(null);
  const [estadoResultados, setEstadoResultados] = useState(null);
  const [balanceGeneral, setBalanceGeneral] = useState(null);

  const [periodos, setPeriodos] = useState([]);
  const [loadingPeriodos, setLoadingPeriodos] = useState(false);
  const [periodoForm, setPeriodoForm] = useState({
    id: null,
    codigo: '',
    fechaInicio: '',
    fechaFin: '',
    estado: 'ABIERTO',
    observacion: '',
  });

  const [planLoading, setPlanLoading] = useState(false);
  const [instalandoPlanBase, setInstalandoPlanBase] = useState(false);
  const [instalandoSupercias, setInstalandoSupercias] = useState(false);
  const [restaurandoPlanBase, setRestaurandoPlanBase] = useState(false);
  const [planFiltros, setPlanFiltros] = useState({ q: '', tipo: '', activo: 'todos', soloMovimiento: false });

  const [importPC, setImportPC] = useState({ abierto: false, archivo: null, preview: null, loading: false, resultado: null, reemplazar: false, dragging: false });
  const [estadoPlan, setEstadoPlan] = useState(null);
  const [configAsientos, setConfigAsientos] = useState({
    codigoCuentaComprasGasto: '', codigoCuentaInventario: '', codigoCuentaIvaCompras: '',
    codigoCuentaCxP: '', codigoCuentaCajaCompras: '', codigoCuentaCostoVentas: '',
  });
  const [guardandoConfigAsientos, setGuardandoConfigAsientos] = useState(false);
  const [cuentaForm, setCuentaForm] = useState({
    id: null,
    codigo: '',
    nombre: '',
    nivel: 1,
    tipo: 'ACTIVO',
    naturaleza: 'DEBITO',
    codigoPadre: '',
    aceptaMovimiento: true,
    activo: true,
  });

  const [centrosCosto, setCentrosCosto] = useState([]);
  const [centrosCostoLoading, setCentrosCostoLoading] = useState(false);
  const [centroCostoForm, setCentroCostoForm] = useState({
    id: null,
    codigo: '',
    nombre: '',
    descripcion: '',
    activo: true,
  });

  const [diarioLoading, setDiarioLoading] = useState(false);
  const [diarioAsientos, setDiarioAsientos] = useState([]);
  const [diarioFiltros, setDiarioFiltros] = useState({ desde: '', hasta: '', tipo: '', q: '', cerrado: 'todos', periodo: '' });
  const [diarioSubTab, setDiarioSubTab] = useState('libro'); // 'libro' | 'correccion'
  const [modalAsientoAbierto, setModalAsientoAbierto] = useState(false);
  const [asientoCorreccionId, setAsientoCorreccionId] = useState('');
  const [asientoForm, setAsientoForm] = useState({
    id: null,
    fecha: hoyLocal(),
    descripcion: '',
    tipo: 'MANUAL',
    referencia: '',
    detalles: [crearDetalleVacio(), crearDetalleVacio()],
  });
  const [asientoSoloLectura, setAsientoSoloLectura] = useState(false);

  const [mayorLoading, setMayorLoading] = useState(false);
  const [mayorFiltros, setMayorFiltros] = useState({ cuentaId: '', desde: '', hasta: '' });
  const [mayorDetalle, setMayorDetalle] = useState(null);
  const [mayorizacionLote, setMayorizacionLote] = useState(null);
  // Desglose en línea de una cuenta dentro de la mayorización por lote — el
  // usuario pidió poder ver los movimientos de la cuenta ahí mismo, sin
  // tener que ir a "Libro Mayor" y volver a elegir la cuenta.
  const [cuentaDesglosadaId, setCuentaDesglosadaId] = useState(null);
  const [desgloseCuenta, setDesgloseCuenta] = useState(null);
  const [cargandoDesglose, setCargandoDesglose] = useState(false);
  const movimientosPag = usePagina(mayorDetalle?.movimientos || []);
  const mayorizacionPag = usePagina(mayorizacionLote?.tabla || []);

  const [cierreLoading, setCierreLoading] = useState(false);
  const arbol = useArbolCuentas();
  const [masPlan, setMasPlan] = useState(false);
  const [cierreSubTab, setCierreSubTab] = useState('situacion'); // 'situacion' | 'resultados' | 'comprobacion' | 'flujo' | 'patrimonio'
  const [flujoEfectivo, setFlujoEfectivo] = useState(null);
  const [cambiosPatrimonio, setCambiosPatrimonio] = useState(null);
  const [anioCierre, setAnioCierre] = useState(String(new Date().getFullYear()));
  const [cerrandoEjercicio, setCerrandoEjercicio] = useState(false);
  const [anioApertura, setAnioApertura] = useState(String(new Date().getFullYear()));
  const [abriendoEjercicio, setAbriendoEjercicio] = useState(false);
  const [notasEEFF, setNotasEEFF] = useState([]);
  const [notasAnio, setNotasAnio] = useState(String(new Date().getFullYear()));
  const [notaForm, setNotaForm] = useState(null); // null = cerrado; {} = nueva; {id,...} = editando
  const [guardandoNota, setGuardandoNota] = useState(false);
  const [estadosFiltros, setEstadosFiltros] = useState({ periodo: '', desde: '', hasta: '', fechaBalance: '' });
  const [asientoInicialForm, setAsientoInicialForm] = useState({
    periodo: '',
    fecha: hoyLocal(),
    descripcion: '',
    detalles: [crearDetalleVacio(), crearDetalleVacio()],
  });

  const cargar = async () => {
    setLoading(true);
    try {
      const [planRes, asientosRes, balanceRes, resultadosRes, bgRes, periodosRes, flujoRes, patrimonioRes] = await Promise.all([
        api.get('/contabilidad/plan-cuentas'),
        api.get('/contabilidad/asientos', { params: { limit: 8 } }),
        api.get('/contabilidad/balance-comprobacion'),
        api.get('/contabilidad/estado-resultados'),
        api.get('/contabilidad/balance-general'),
        api.get('/contabilidad/periodos'),
        api.get('/contabilidad/flujo-efectivo'),
        api.get('/contabilidad/cambios-patrimonio'),
      ]);

      setPlan(planRes.data?.data?.flat || []);
      setAsientos(asientosRes.data?.data || []);
      setBalance(balanceRes.data?.data || null);
      setEstadoResultados(resultadosRes.data?.data || null);
      setBalanceGeneral(bgRes.data?.data || null);
      setPeriodos(periodosRes.data?.data?.items || []);
      setFlujoEfectivo(flujoRes.data?.data || null);
      setCambiosPatrimonio(patrimonioRes.data?.data || null);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar contabilidad');
    } finally {
      setLoading(false);
    }
  };

  const cargarPeriodos = useCallback(async () => {
    setLoadingPeriodos(true);
    try {
      const res = await api.get('/contabilidad/periodos');
      setPeriodos(res.data?.data?.items || []);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar períodos contables');
    } finally {
      setLoadingPeriodos(false);
    }
  }, []);

  const cargarEstadoPlan = useCallback(async () => {
    try {
      const res = await api.get('/contabilidad/plan-cuentas/estado');
      setEstadoPlan(res.data?.data || null);
    } catch {
      // no bloquea el flujo
    }
  }, []);

  const cargarConfigAsientos = useCallback(async () => {
    try {
      const res = await api.get('/contabilidad/configuracion-asientos');
      const d = res.data?.data || {};
      setConfigAsientos({
        codigoCuentaComprasGasto: d.codigoCuentaComprasGasto || '',
        codigoCuentaInventario:   d.codigoCuentaInventario   || '',
        codigoCuentaIvaCompras:   d.codigoCuentaIvaCompras   || '',
        codigoCuentaCxP:          d.codigoCuentaCxP          || '',
        codigoCuentaCajaCompras:  d.codigoCuentaCajaCompras  || '',
        codigoCuentaCostoVentas:  d.codigoCuentaCostoVentas  || '',
      });
    } catch {
      // no bloquea el flujo — quedan los defaults del sistema
    }
  }, []);

  const guardarConfigAsientos = async () => {
    setGuardandoConfigAsientos(true);
    try {
      const res = await api.put('/contabilidad/configuracion-asientos', configAsientos);
      toast.success('Configuración de asientos guardada');
      const d = res.data?.data || {};
      setConfigAsientos({
        codigoCuentaComprasGasto: d.codigoCuentaComprasGasto || '',
        codigoCuentaInventario:   d.codigoCuentaInventario   || '',
        codigoCuentaIvaCompras:   d.codigoCuentaIvaCompras   || '',
        codigoCuentaCxP:          d.codigoCuentaCxP          || '',
        codigoCuentaCajaCompras:  d.codigoCuentaCajaCompras  || '',
        codigoCuentaCostoVentas:  d.codigoCuentaCostoVentas  || '',
      });
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al guardar la configuración');
    } finally {
      setGuardandoConfigAsientos(false);
    }
  };

  const cargarPlan = useCallback(async () => {
    setPlanLoading(true);
    try {
      const res = await api.get('/contabilidad/plan-cuentas', {
        params: {
          q: planFiltros.q || undefined,
          tipo: planFiltros.tipo || undefined,
          activo: planFiltros.activo,
          soloMovimiento: planFiltros.soloMovimiento,
        },
      });
      setPlan(res.data?.data?.flat || []);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar plan de cuentas');
    } finally {
      setPlanLoading(false);
    }
  }, [planFiltros]);

  const cargarCentrosCosto = useCallback(async () => {
    setCentrosCostoLoading(true);
    try {
      const res = await api.get('/contabilidad/centros-costo', { params: { activo: 'todos' } });
      setCentrosCosto(res.data?.data || []);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar centros de costo');
    } finally {
      setCentrosCostoLoading(false);
    }
  }, []);

  const cargarDiario = useCallback(async () => {
    setDiarioLoading(true);
    try {
      const periodo = diarioFiltros.periodo ? normalizarPeriodoMMYYYY(diarioFiltros.periodo) : '';
      const res = await api.get('/contabilidad/asientos', {
        params: {
          limit: 100,
          desde: diarioFiltros.desde || undefined,
          hasta: diarioFiltros.hasta || undefined,
          tipo: diarioFiltros.tipo || undefined,
          q: diarioFiltros.q || undefined,
          cerrado: diarioFiltros.cerrado,
          periodo: periodo || undefined,
        },
      });
      setDiarioAsientos(res.data?.data || []);
      if (periodo && periodo !== diarioFiltros.periodo) {
        setDiarioFiltros((prev) => ({ ...prev, periodo }));
      }
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar libro diario');
    } finally {
      setDiarioLoading(false);
    }
  }, [diarioFiltros]);

  const cargarEstadosFinancieros = useCallback(async () => {
    setCierreLoading(true);
    try {
      const periodo = estadosFiltros.periodo ? normalizarPeriodoMMYYYY(estadosFiltros.periodo) : '';
      const paramsBase = {
        periodo: periodo || undefined,
        desde: estadosFiltros.desde || undefined,
        hasta: estadosFiltros.hasta || undefined,
      };

      const flujoParams = { desde: estadosFiltros.desde || undefined, hasta: estadosFiltros.hasta || undefined };
      const [balanceRes, resultadosRes, bgRes, flujoRes, patrimonioRes] = await Promise.all([
        api.get('/contabilidad/balance-comprobacion', { params: paramsBase }),
        api.get('/contabilidad/estado-resultados', { params: paramsBase }),
        api.get('/contabilidad/balance-general', { params: { fecha: estadosFiltros.fechaBalance || undefined } }),
        api.get('/contabilidad/flujo-efectivo', { params: flujoParams }),
        api.get('/contabilidad/cambios-patrimonio', { params: flujoParams }),
      ]);

      setBalance(balanceRes.data?.data || null);
      setEstadoResultados(resultadosRes.data?.data || null);
      setBalanceGeneral(bgRes.data?.data || null);
      setFlujoEfectivo(flujoRes.data?.data || null);
      setCambiosPatrimonio(patrimonioRes.data?.data || null);
      if (periodo && periodo !== estadosFiltros.periodo) {
        setEstadosFiltros((prev) => ({ ...prev, periodo }));
      }
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar estados financieros');
    } finally {
      setCierreLoading(false);
    }
  }, [estadosFiltros]);

  const cerrarEjercicioAnual = async () => {
    const anio = parseInt(anioCierre, 10);
    if (!anio) return toast.error('Escriba un año válido');
    if (!window.confirm(
      `¿Cerrar el ejercicio ${anio}? Esto genera un asiento definitivo (bloqueado) que deja en cero ` +
      `todas las cuentas de ingresos, gastos y costos con movimiento en ${anio}, trasladando el ` +
      `resultado neto a la cuenta de patrimonio "Utilidad del Ejercicio". No se puede deshacer con un botón — ` +
      `solo anulando el asiento manualmente si fue un error.`
    )) return;
    setCerrandoEjercicio(true);
    try {
      const res = await api.post('/contabilidad/cierre-ejercicio', { anio });
      toast.success(res.data?.mensaje || 'Ejercicio cerrado correctamente');
      await cargarEstadosFinancieros();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cerrar el ejercicio');
    } finally {
      setCerrandoEjercicio(false);
    }
  };

  const abrirEjercicioSiguiente = async () => {
    const anio = parseInt(anioApertura, 10);
    if (!anio) return toast.error('Escriba un año válido');
    const anioCerrado = anio - 1;
    if (!window.confirm(
      `¿Abrir el ejercicio ${anio}? Esto genera el asiento de apertura que traslada el resultado ` +
      `del ejercicio ${anioCerrado} (ya cerrado) a la cuenta de patrimonio "Resultados/Ganancias ` +
      `Acumuladas". Requiere que ${anioCerrado} ya esté cerrado. No se puede deshacer con un botón — ` +
      `solo anulando el asiento manualmente si fue un error.`
    )) return;
    setAbriendoEjercicio(true);
    try {
      const res = await api.post('/contabilidad/apertura-ejercicio', { anioCerrado });
      toast.success(res.data?.mensaje || 'Ejercicio abierto correctamente');
      await cargarEstadosFinancieros();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al abrir el ejercicio siguiente');
    } finally {
      setAbriendoEjercicio(false);
    }
  };

  const cargarNotasEEFF = useCallback(async () => {
    const anio = parseInt(notasAnio, 10);
    if (!anio) return;
    try {
      const res = await api.get('/contabilidad/notas-eeff', { params: { anio } });
      setNotasEEFF(res.data?.data || []);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar las notas a los EEFF');
    }
  }, [notasAnio]);

  useEffect(() => { cargarNotasEEFF(); }, [cargarNotasEEFF]);

  const siguienteNumeroNota = () => notasEEFF.reduce((max, n) => Math.max(max, n.numero), 0) + 1;

  const guardarNota = async () => {
    if (!notaForm?.titulo?.trim() || !notaForm?.contenido?.trim()) {
      return toast.error('Título y contenido son obligatorios');
    }
    setGuardandoNota(true);
    try {
      const payload = { numero: notaForm.numero, titulo: notaForm.titulo.trim(), contenido: notaForm.contenido.trim() };
      if (notaForm.id) {
        await api.put(`/contabilidad/notas-eeff/${notaForm.id}`, payload);
      } else {
        await api.post('/contabilidad/notas-eeff', { ...payload, anio: parseInt(notasAnio, 10) });
      }
      toast.success('Nota guardada');
      setNotaForm(null);
      await cargarNotasEEFF();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al guardar la nota');
    } finally {
      setGuardandoNota(false);
    }
  };

  const eliminarNota = async (nota) => {
    if (!window.confirm(`¿Eliminar la Nota ${nota.numero} — ${nota.titulo}?`)) return;
    try {
      await api.delete(`/contabilidad/notas-eeff/${nota.id}`);
      toast.success('Nota eliminada');
      await cargarNotasEEFF();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al eliminar la nota');
    }
  };

  const cargarLibroMayor = useCallback(async () => {
    if (!mayorFiltros.cuentaId) {
      setMayorDetalle(null);
      return;
    }

    setMayorLoading(true);
    try {
      const res = await api.get(`/contabilidad/mayor/${mayorFiltros.cuentaId}`, {
        params: {
          desde: mayorFiltros.desde || undefined,
          hasta: mayorFiltros.hasta || undefined,
        },
      });
      setMayorDetalle(res.data?.data || null);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar libro mayor');
    } finally {
      setMayorLoading(false);
    }
  }, [mayorFiltros]);

  const descargarReporteContable = async (tipoReporte, formato, filtros = {}) => {
    try {
      const res = await api.get(`/contabilidad/reportes/${tipoReporte}`, {
        params: {
          ...filtros,
          formato,
        },
        responseType: 'blob',
      });

      const contentDisposition = res.headers?.['content-disposition'] || '';
      const match = contentDisposition.match(/filename="?([^"]+)"?/i);
      const filename = match?.[1] || `reporte_${tipoReporte}.${formato === 'pdf' ? 'pdf' : 'csv'}`;

      const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = blobUrl;
      a.setAttribute('download', filename);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);

      toast.success(`Reporte ${tipoReporte.toUpperCase()} descargado (${formato.toUpperCase()})`);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || `No se pudo descargar reporte ${tipoReporte}`);
    }
  };

  const cargarMayorizacionLote = useCallback(async () => {
    setMayorLoading(true);
    try {
      const res = await api.get('/contabilidad/mayorizacion', {
        params: {
          desde: mayorFiltros.desde || undefined,
          hasta: mayorFiltros.hasta || undefined,
        },
      });
      setMayorizacionLote(res.data?.data || null);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error en mayorización por lote');
    } finally {
      setMayorLoading(false);
    }
  }, [mayorFiltros.desde, mayorFiltros.hasta]);

  const toggleDesgloseCuenta = async (row) => {
    if (cuentaDesglosadaId === row.cuentaId) {
      setCuentaDesglosadaId(null);
      setDesgloseCuenta(null);
      return;
    }
    setCuentaDesglosadaId(row.cuentaId);
    setDesgloseCuenta(null);
    setCargandoDesglose(true);
    try {
      const res = await api.get(`/contabilidad/mayor/${row.cuentaId}`, {
        params: {
          desde: mayorFiltros.desde || undefined,
          hasta: mayorFiltros.hasta || undefined,
        },
      });
      setDesgloseCuenta(res.data?.data || null);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cargar el desglose de la cuenta');
      setCuentaDesglosadaId(null);
    } finally {
      setCargandoDesglose(false);
    }
  };

  useEffect(() => {
    cargar();
  }, []);

  useEffect(() => {
    if (tab === 'periodos' && periodos.length === 0) {
      cargarPeriodos();
    }
    if (tab === 'plan') {
      cargarPlan();
      cargarEstadoPlan();
      cargarConfigAsientos();
    }
    if (tab === 'diario') {
      cargarDiario();
      cargarCentrosCosto();
      if (plan.length === 0) {
        setPlanFiltros((prev) => (prev.soloMovimiento && prev.activo === 'true' ? prev : { ...prev, soloMovimiento: true, activo: 'true' }));
      }
    }
    if (tab === 'mayor') {
      if (plan.length === 0) {
        setPlanFiltros((prev) => (prev.soloMovimiento && prev.activo === 'true' ? prev : { ...prev, soloMovimiento: true, activo: 'true' }));
      }
      if (mayorFiltros.cuentaId) {
        cargarLibroMayor();
      }
      cargarMayorizacionLote();
    }
    if (tab === 'cierre') {
      cargarEstadosFinancieros();
    }
    if (tab === 'centros-costo') {
      cargarCentrosCosto();
    }
  }, [tab, periodos.length, plan.length, mayorFiltros.cuentaId, cargarPeriodos, cargarPlan, cargarEstadoPlan, cargarConfigAsientos, cargarDiario, cargarLibroMayor, cargarMayorizacionLote, cargarEstadosFinancieros, cargarCentrosCosto]);

  const guardarPeriodo = async (e) => {
    e.preventDefault();
    try {
      const codigoNormalizado = normalizarPeriodoMMYYYY(periodoForm.codigo);
      if (!codigoNormalizado) {
        toast.error('Código de período inválido. Use MM/YYYY, por ejemplo 03/2026');
        return;
      }

      const payload = {
        codigo: codigoNormalizado,
        fechaInicio: periodoForm.fechaInicio,
        fechaFin: periodoForm.fechaFin,
        estado: periodoForm.estado,
        observacion: periodoForm.observacion || null,
      };

      if (periodoForm.id) {
        await api.put(`/contabilidad/periodos/${periodoForm.id}`, payload);
        toast.success('Período actualizado');
      } else {
        await api.post('/contabilidad/periodos', payload);
        toast.success('Período creado');
      }

      setPeriodoForm({ id: null, codigo: '', fechaInicio: '', fechaFin: '', estado: 'ABIERTO', observacion: '' });
      await cargarPeriodos();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo guardar el período');
    }
  };

  const autoCrearPeriodos = async () => {
    try {
      const res = await api.post('/contabilidad/periodos/auto-crear');
      toast.success(res.data?.data?.mensaje || 'Períodos creados');
      await cargarPeriodos();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al auto-crear períodos');
    }
  };

  const abrirTodosPeriodos = async () => {
    if (!window.confirm('¿Abrir todos los períodos? La contadora podrá cerrarlos individualmente cuando cuadre cada uno.')) return;
    try {
      const res = await api.post('/contabilidad/periodos/abrir-todos');
      toast.success(res.data?.mensaje || 'Todos los períodos abiertos');
      await cargarPeriodos();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al abrir períodos');
    }
  };

  const cambiarEstadoPeriodo = async (item) => {
    const nuevoEstado = item.estado === 'ABIERTO' ? 'CERRADO' : 'ABIERTO';
    const accion = nuevoEstado === 'CERRADO' ? 'cerrar' : 'abrir';
    if (!window.confirm(`¿${accion.charAt(0).toUpperCase() + accion.slice(1)} el período ${item.codigo}?`)) return;
    try {
      await api.put(`/contabilidad/periodos/${item.id}`, {
        codigo: item.codigo,
        fechaInicio: item.fechaInicio?.slice(0, 10),
        fechaFin: item.fechaFin?.slice(0, 10),
        estado: nuevoEstado,
        observacion: item.observacion,
        nombre: item.nombre,
      });
      toast.success(`Período ${item.codigo} ${nuevoEstado === 'CERRADO' ? 'cerrado' : 'abierto'}`);
      await cargarPeriodos();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'Error al cambiar estado');
    }
  };

  const editarPeriodo = (item) => {
    setPeriodoForm({
      id: item.id,
      codigo: item.codigo,
      fechaInicio: item.fechaInicio?.slice(0, 10),
      fechaFin: item.fechaFin?.slice(0, 10),
      estado: item.estado,
      observacion: item.observacion || '',
    });
  };

  const guardarCuenta = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        codigo: cuentaForm.codigo,
        nombre: cuentaForm.nombre,
        nivel: Number(cuentaForm.nivel),
        tipo: cuentaForm.tipo,
        naturaleza: cuentaForm.naturaleza,
        codigoPadre: cuentaForm.codigoPadre || null,
        aceptaMovimiento: Boolean(cuentaForm.aceptaMovimiento),
        activo: Boolean(cuentaForm.activo),
      };

      if (cuentaForm.id) {
        await api.put(`/contabilidad/plan-cuentas/${cuentaForm.id}`, payload);
        toast.success('Cuenta contable actualizada');
      } else {
        await api.post('/contabilidad/plan-cuentas', payload);
        toast.success('Cuenta contable creada');
      }

      setCuentaForm({
        id: null,
        codigo: '',
        nombre: '',
        nivel: 1,
        tipo: 'ACTIVO',
        naturaleza: 'DEBITO',
        codigoPadre: '',
        aceptaMovimiento: false,
        activo: true,
      });
      await cargarPlan();
      await cargar();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo guardar la cuenta contable');
    }
  };

  const editarCuenta = (cuenta) => {
    setCuentaForm({
      id: cuenta.id,
      codigo: cuenta.codigo,
      nombre: cuenta.nombre,
      nivel: cuenta.nivel,
      tipo: cuenta.tipo,
      naturaleza: cuenta.naturaleza,
      codigoPadre: cuenta.codigoPadre || '',
      aceptaMovimiento: Boolean(cuenta.aceptaMovimiento),
      activo: Boolean(cuenta.activo),
    });
  };

  const eliminarCuenta = async (id) => {
    if (!window.confirm('¿Seguro que desea eliminar esta cuenta contable?')) return;
    try {
      await api.delete(`/contabilidad/plan-cuentas/${id}`);
      toast.success('Cuenta eliminada');
      await cargarPlan();
      await cargar();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo eliminar la cuenta');
    }
  };

  const limpiarCentroCostoForm = () => {
    setCentroCostoForm({ id: null, codigo: '', nombre: '', descripcion: '', activo: true });
  };

  const guardarCentroCosto = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        codigo: centroCostoForm.codigo,
        nombre: centroCostoForm.nombre,
        descripcion: centroCostoForm.descripcion || null,
        activo: Boolean(centroCostoForm.activo),
      };

      if (centroCostoForm.id) {
        await api.put(`/contabilidad/centros-costo/${centroCostoForm.id}`, payload);
        toast.success('Centro de costo actualizado');
      } else {
        await api.post('/contabilidad/centros-costo', payload);
        toast.success('Centro de costo creado');
      }

      limpiarCentroCostoForm();
      await cargarCentrosCosto();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo guardar el centro de costo');
    }
  };

  const editarCentroCosto = (centro) => {
    setCentroCostoForm({
      id: centro.id,
      codigo: centro.codigo,
      nombre: centro.nombre,
      descripcion: centro.descripcion || '',
      activo: Boolean(centro.activo),
    });
  };

  const eliminarCentroCosto = async (id) => {
    if (!window.confirm('¿Seguro que desea eliminar este centro de costo?')) return;
    try {
      await api.delete(`/contabilidad/centros-costo/${id}`);
      toast.success('Centro de costo eliminado');
      await cargarCentrosCosto();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo eliminar el centro de costo');
    }
  };

  const instalarPlanSupercias = async (overwriteExisting = false) => {
    const msg = overwriteExisting
      ? '¿Sincronizar el Plan NIIF Supercias? Se actualizarán las cuentas existentes con el mismo código.'
      : '¿Instalar el Plan NIIF Supercias (308 cuentas)? Se agregarán a las cuentas existentes.';
    if (!window.confirm(msg)) return;
    setInstalandoSupercias(true);
    try {
      const res = await api.post('/contabilidad/plan-cuentas/semilla-supercias', { overwriteExisting });
      const info = res.data?.data || {};
      toast.success(
        overwriteExisting
          ? `Plan NIIF sincronizado: ${info.creadas || 0} creadas, ${info.actualizadas || 0} actualizadas`
          : `Plan NIIF instalado: ${info.creadas || 0} cuentas creadas`,
      );
      await cargarPlan();
      await cargarEstadoPlan();
      await cargar();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo instalar el plan NIIF Supercias');
    } finally {
      setInstalandoSupercias(false);
    }
  };

  const instalarPlanBase = async (overwriteExisting = false) => {
    setInstalandoPlanBase(true);
    try {
      const res = await api.post('/contabilidad/plan-cuentas/semilla', { overwriteExisting });
      const info = res.data?.data || {};
      toast.success(
        overwriteExisting
          ? `Plan base sincronizado: ${info.creadas || 0} creadas, ${info.actualizadas || 0} actualizadas`
          : `Plan base instalado: ${info.creadas || 0} cuentas creadas`,
      );
      await cargarPlan();
      await cargar();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo instalar el plan de cuentas base');
    } finally {
      setInstalandoPlanBase(false);
    }
  };

  const restaurarPlanBase = async () => {
    if (!window.confirm(
      'Esta acción elimina las cuentas que NO forman parte del plan base AELA y que no tienen movimientos contables, ' +
      'luego restaura el plan base completo.\n\n' +
      'Las cuentas con movimientos contables NO se eliminan.\n\n' +
      '¿Desea continuar?'
    )) return;
    setRestaurandoPlanBase(true);
    try {
      const res = await api.post('/contabilidad/plan-cuentas/restaurar-base');
      const info = res.data?.data || {};
      toast.success(res.data?.mensaje || 'Plan base AELA restaurado');
      if (info.noEliminadas?.length > 0) {
        toast.info(`${info.noEliminadas.length} cuentas con movimientos no se eliminaron (se conservan)`);
      }
      await cargarPlan();
      await cargarEstadoPlan();
      await cargar();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo restaurar el plan base');
    } finally {
      setRestaurandoPlanBase(false);
    }
  };

  const descargarPlantillaPlan = async () => {
    try {
      const resp = await api.get('/contabilidad/plan-cuentas/plantilla', { responseType: 'blob' });
      const url  = window.URL.createObjectURL(new Blob([resp.data]));
      const link = document.createElement('a');
      link.href  = url;
      link.setAttribute('download', 'plantilla-plan-cuentas.xlsx');
      document.body.appendChild(link); link.click(); link.remove();
    } catch {
      toast.error('No se pudo descargar la plantilla');
    }
  };

  const previewImportPlan = async (archivo) => {
    if (!archivo) return;
    setImportPC((p) => ({ ...p, loading: true, preview: null, resultado: null }));
    try {
      const form = new FormData();
      form.append('archivo', archivo);
      const { data } = await api.post('/contabilidad/plan-cuentas/importar/preview', form);
      setImportPC((p) => ({ ...p, loading: false, preview: data.data }));
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al procesar el archivo');
      setImportPC((p) => ({ ...p, loading: false }));
    }
  };

  const ejecutarImportPlan = async () => {
    if (!importPC.archivo) return;
    setImportPC((p) => ({ ...p, loading: true }));
    try {
      const form = new FormData();
      form.append('archivo', importPC.archivo);
      form.append('reemplazar', String(importPC.reemplazar));
      const { data } = await api.post('/contabilidad/plan-cuentas/importar/ejecutar', form);
      setImportPC((p) => ({ ...p, loading: false, preview: null, archivo: null, resultado: data }));
      toast.success(data.mensaje);
      await cargarPlan();
      await cargarEstadoPlan();
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al importar');
      setImportPC((p) => ({ ...p, loading: false }));
    }
  };

  // Cargar doc origen cuando la referencia del asiento apunta a una compra/factura
  useEffect(() => {
    const ref = asientoForm.referencia;
    const tipo = asientoForm.tipo;
    if (!ref || !tipo) { setOrigenDoc(null); return; }

    let url = null;
    let docTipo = null;
    let docId = null;

    if (['COMPRA', 'ANULACION'].includes(tipo)) {
      const m = ref.match(/^COMP-(?:ANUL-)?(\d+)$/);
      if (m) { url = `/compras/${m[1]}`; docTipo = 'compra'; docId = m[1]; }
    } else if (['FACTURA', 'COSTO_VENTA'].includes(tipo)) {
      const m = ref.match(/^FAC-(?:COSTO-)?(\d+)$/);
      if (m) { url = `/facturas/${m[1]}`; docTipo = 'factura'; docId = m[1]; }
    }

    if (!url) { setOrigenDoc(null); return; }

    setCargandoOrigen(true);
    api.get(url)
      .then((res) => setOrigenDoc({ tipo: docTipo, id: docId, data: res.data?.data || null }))
      .catch(() => setOrigenDoc(null))
      .finally(() => setCargandoOrigen(false));
  }, [asientoForm.referencia, asientoForm.tipo]);

  const limpiarAsientoForm = () => {
    setAsientoForm({
      id: null,
      fecha: hoyLocal(),
      descripcion: '',
      tipo: 'MANUAL',
      referencia: '',
      detalles: [crearDetalleVacio(), crearDetalleVacio()],
    });
    setAsientoSoloLectura(false);
    setOrigenDoc(null);
    setModalAsientoAbierto(false);
  };

  const abrirNuevoAsiento = () => {
    setAsientoForm({
      id: null,
      fecha: hoyLocal(),
      descripcion: '',
      tipo: 'MANUAL',
      referencia: '',
      detalles: [crearDetalleVacio(), crearDetalleVacio()],
    });
    setAsientoSoloLectura(false);
    setOrigenDoc(null);
    setModalAsientoAbierto(true);
  };

  const cambiarDetalle = (index, key, value) => {
    setAsientoForm((prev) => ({
      ...prev,
      detalles: prev.detalles.map((d, i) => (i === index ? { ...d, [key]: value } : d)),
    }));
  };

  const agregarLineaDetalle = () => {
    setAsientoForm((prev) => ({ ...prev, detalles: [...prev.detalles, crearDetalleVacio()] }));
  };

  const eliminarLineaDetalle = (index) => {
    setAsientoForm((prev) => {
      if (prev.detalles.length <= 2) return prev;
      return { ...prev, detalles: prev.detalles.filter((_, i) => i !== index) };
    });
  };

  const guardarAsiento = async (e) => {
    e.preventDefault();
    if (asientoSoloLectura) return;
    if (asientoForm.detalles.some((d) => !d.cuentaId)) {
      toast.error('Seleccione una cuenta para cada línea del asiento');
      return;
    }
    try {
      const payload = {
        fecha: asientoForm.fecha,
        descripcion: asientoForm.descripcion,
        tipo: asientoForm.tipo,
        referencia: asientoForm.referencia || null,
        detalles: asientoForm.detalles.map((d) => ({
          cuentaId: Number(d.cuentaId),
          centroCostoId: d.centroCostoId ? Number(d.centroCostoId) : null,
          descripcion: d.descripcion || null,
          debe: Number(d.debe || 0),
          haber: Number(d.haber || 0),
        })),
      };

      if (asientoForm.id) {
        await api.put(`/contabilidad/asientos/${asientoForm.id}`, payload);
        toast.success('Asiento actualizado');
      } else {
        await api.post('/contabilidad/asientos', payload);
        toast.success('Asiento creado');
      }

      limpiarAsientoForm();
      await cargarDiario();
      await cargar();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo guardar el asiento');
    }
  };

  const TIPOS_ASIENTO_AUTOMATICOS = ['MANUAL', 'AJUSTE'];
  const TIPOS_ASIENTO_TODOS = [
    'MANUAL', 'AJUSTE', 'INICIAL', 'FACTURA', 'COSTO_VENTA', 'NOTA_VENTA', 'ANULACION_NOTA',
    'MOVIMIENTO_BANCO', 'CAJA', 'COMPRA', 'NOMINA', 'RETENCION_RECIBIDA', 'DOC_RECIBIDO',
    'RETENCION', 'NC', 'ANULACION',
  ];

  const cargarAsientoEnFormulario = async (id, soloLectura) => {
    try {
      const res = await api.get(`/contabilidad/asientos/${id}`);
      const asiento = res.data?.data;
      if (!asiento) return;

      if (!soloLectura && !TIPOS_ASIENTO_AUTOMATICOS.includes(asiento.tipo)) {
        const confirmado = window.confirm(
          `Este es un asiento automático (tipo ${asiento.tipo}), generado por el sistema a partir de un documento fuente (factura, compra, nómina, etc.).\n\n` +
          'Editarlo directamente puede hacer que deje de coincidir con los montos del documento original.\n\n' +
          '¿Desea continuar de todos modos?'
        );
        if (!confirmado) return;
      }

      setAsientoForm({
        id: asiento.id,
        fecha: String(asiento.fecha).slice(0, 10),
        descripcion: asiento.descripcion || '',
        tipo: asiento.tipo || 'MANUAL',
        referencia: asiento.referencia || '',
        detalles: (asiento.detalles || []).map((d) => ({
          cuentaId: d.cuentaId,
          centroCostoId: d.centroCostoId || '',
          descripcion: d.descripcion || '',
          debe: Number(d.debe || 0),
          haber: Number(d.haber || 0),
        })),
      });
      setAsientoSoloLectura(soloLectura);
      setModalAsientoAbierto(true);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo cargar el asiento');
    }
  };

  const editarAsiento = (id) => cargarAsientoEnFormulario(id, false);
  const verAsiento = (id) => cargarAsientoEnFormulario(id, true);

  // Caja Chica → "Asiento manual" / link a un asiento ya creado: llega acá
  // con ?nuevoAsientoReferencia=CC-MANUAL-{fondoId} o ?verAsiento={id} en la
  // URL en vez de pasar el estado del modal por props/contexto. Una sola vez
  // al montar.
  useEffect(() => {
    const refParam = searchParams.get('nuevoAsientoReferencia');
    const verParam = searchParams.get('verAsiento');
    if (refParam) {
      abrirNuevoAsiento();
      setAsientoForm((prev) => ({ ...prev, referencia: refParam }));
    } else if (verParam) {
      verAsiento(parseInt(verParam, 10));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const imprimirAsiento = async (id) => {
    try {
      const res = await api.get(`/contabilidad/asientos/${id}/pdf`, { responseType: 'blob' });
      const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = blobUrl;
      a.setAttribute('download', `asiento_${id}.pdf`);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo generar el PDF del asiento');
    }
  };

  // Carga el asiento como base para uno NUEVO (id: null) — útil para
  // asientos repetitivos (provisiones, alquileres, depreciaciones) donde
  // solo cambia la fecha o algún monto. Un asiento automático se duplica
  // como MANUAL: el tipo original (FACTURA, COMPRA, etc.) está reservado
  // para asientos generados por el sistema desde su documento fuente.
  const duplicarAsiento = async (id) => {
    try {
      const res = await api.get(`/contabilidad/asientos/${id}`);
      const asiento = res.data?.data;
      if (!asiento) return;

      setAsientoForm({
        id: null,
        fecha: hoyLocal(),
        descripcion: asiento.descripcion || '',
        tipo: TIPOS_ASIENTO_AUTOMATICOS.includes(asiento.tipo) ? asiento.tipo : 'MANUAL',
        referencia: asiento.referencia || '',
        detalles: (asiento.detalles || []).map((d) => ({
          cuentaId: d.cuentaId,
          centroCostoId: d.centroCostoId || '',
          descripcion: d.descripcion || '',
          debe: Number(d.debe || 0),
          haber: Number(d.haber || 0),
        })),
      });
      setAsientoSoloLectura(false);
      setOrigenDoc(null);
      setModalAsientoAbierto(true);
      toast.success('Asiento duplicado — revise los datos y guárdelo como uno nuevo');
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo duplicar el asiento');
    }
  };

  const cerrarAsiento = async (id) => {
    if (!window.confirm('¿Desea cerrar este asiento?')) return;
    try {
      await api.post(`/contabilidad/asientos/${id}/cerrar`);
      toast.success('Asiento cerrado');
      await cargarDiario();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo cerrar el asiento');
    }
  };

  const bloquearAsiento = async (id) => {
    if (!window.confirm('¿Bloquear este asiento? Solo el Contador o Administrador podrá modificarlo.')) return;
    try {
      await api.post(`/contabilidad/asientos/${id}/bloquear`);
      toast.success('Asiento bloqueado 🔒');
      await cargarDiario();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo bloquear el asiento');
    }
  };

  const desbloquearAsiento = async (id) => {
    if (!window.confirm('¿Desbloquear este asiento?')) return;
    try {
      await api.post(`/contabilidad/asientos/${id}/desbloquear`);
      toast.success('Asiento desbloqueado 🔓');
      await cargarDiario();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo desbloquear el asiento');
    }
  };

  const anularAsiento = async (id) => {
    if (!window.confirm('¿Desea anular este asiento? Se creará un reverso automático.')) return;
    try {
      await api.post(`/contabilidad/asientos/${id}/anular`, { fecha: hoyLocal() });
      toast.success('Asiento anulado');
      await cargarDiario();
      await cargar();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo anular el asiento');
    }
  };

  const cambiarDetalleAsientoInicial = (index, key, value) => {
    setAsientoInicialForm((prev) => ({
      ...prev,
      detalles: prev.detalles.map((d, i) => (i === index ? { ...d, [key]: value } : d)),
    }));
  };

  const agregarLineaInicial = () => {
    setAsientoInicialForm((prev) => ({ ...prev, detalles: [...prev.detalles, crearDetalleVacio()] }));
  };

  const quitarLineaInicial = (index) => {
    setAsientoInicialForm((prev) => {
      if (prev.detalles.length <= 2) return prev;
      return { ...prev, detalles: prev.detalles.filter((_, i) => i !== index) };
    });
  };

  const guardarAsientoInicial = async (e) => {
    e.preventDefault();
    if (asientoInicialForm.detalles.some((d) => !d.cuentaId)) {
      toast.error('Seleccione una cuenta para cada línea del asiento');
      return;
    }
    try {
      const periodo = asientoInicialForm.periodo ? normalizarPeriodoMMYYYY(asientoInicialForm.periodo) : '';
      if (asientoInicialForm.periodo && !periodo) {
        toast.error('Período inválido. Use MM/YYYY, por ejemplo 03/2026');
        return;
      }

      const payload = {
        periodo: periodo || undefined,
        fecha: asientoInicialForm.fecha,
        descripcion: asientoInicialForm.descripcion || undefined,
        detalles: asientoInicialForm.detalles.map((d) => ({
          cuentaId: Number(d.cuentaId),
          descripcion: d.descripcion || null,
          debe: Number(d.debe || 0),
          haber: Number(d.haber || 0),
        })),
      };

      await api.post('/contabilidad/asiento-inicial', payload);
      toast.success('Asiento inicial registrado');
      setAsientoInicialForm({
        periodo: '',
        fecha: hoyLocal(),
        descripcion: '',
        detalles: [crearDetalleVacio(), crearDetalleVacio()],
      });
      await cargarDiario();
      await cargarEstadosFinancieros();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo registrar asiento inicial');
    }
  };

  const totalDebeInicial = asientoInicialForm.detalles.reduce((acc, d) => acc + Number(d.debe || 0), 0);
  const totalHaberInicial = asientoInicialForm.detalles.reduce((acc, d) => acc + Number(d.haber || 0), 0);

  const totalDebeForm = asientoForm.detalles.reduce((acc, d) => acc + Number(d.debe || 0), 0);
  const totalHaberForm = asientoForm.detalles.reduce((acc, d) => acc + Number(d.haber || 0), 0);
  const cuentasMovimiento = plan.filter((c) => c.aceptaMovimiento && c.activo);
  const asientosCorregibles = diarioAsientos.filter((a) => (a.tipo === 'MANUAL' || a.tipo === 'AJUSTE') && !a.cerrado);
  const hayPlanBase = plan.length > 0;

  return (
    <div className="conta-container">
      <div className="conta-header">
        <div>
          <h1>📘 Contabilidad</h1>
          <p>Módulo contable central con períodos, plan de cuentas, asientos y estados financieros.</p>
        </div>
        <div className="conta-actions">
          <button className="btn-secondary" onClick={() => navigate('/finanzas')}>Ir a Finanzas</button>
          <button className="btn-secondary" onClick={() => navigate('/reportes-tributarios')}>Reportes tributarios</button>
          <button className="btn-primary" onClick={cargar}>Actualizar</button>
        </div>
      </div>

      <MenuSecciones>
        <div className="conta-tabs">
          <button className={tab === 'resumen' ? 'active' : ''} onClick={() => setTab('resumen')}>Resumen</button>
          <button className={tab === 'diario' ? 'active' : ''} onClick={() => setTab('diario')}>Libro Diario / Corrección</button>
          <button className={tab === 'mayor' ? 'active' : ''} onClick={() => setTab('mayor')}>Libro Mayor</button>
          <button className={tab === 'cierre' ? 'active' : ''} onClick={() => setTab('cierre')}>Cierre y Estados</button>
          <button className={tab === 'periodos' ? 'active' : ''} onClick={() => setTab('periodos')}>Períodos Contables</button>
          <button className={tab === 'plan' ? 'active' : ''} onClick={() => { setPlanFiltros({ q: '', tipo: '', activo: 'todos', soloMovimiento: false }); setTab('plan'); }}>Plan de Cuentas</button>
          <button className={tab === 'centros-costo' ? 'active' : ''} onClick={() => setTab('centros-costo')}>Centros de Costo</button>
        </div>
      </MenuSecciones>

      {tab === 'resumen' && (loading ? (
        <div className="conta-loading">Cargando contabilidad...</div>
      ) : (
        <>
          <div className="conta-kpis">
            <div className="conta-kpi"><span>Plan de cuentas</span><strong>{plan.length}</strong></div>
            <div className="conta-kpi"><span>Períodos abiertos</span><strong>{periodos.filter((p) => p.estado === 'ABIERTO').length}</strong></div>
            <div className="conta-kpi"><span>Total asientos</span><strong>{asientos.length}</strong></div>
            <div className="conta-kpi"><span>Balance Debe</span><strong>{toMoney(balance?.resumen?.totalDebe)}</strong></div>
            <div className="conta-kpi"><span>Balance Haber</span><strong>{toMoney(balance?.resumen?.totalHaber)}</strong></div>
            <div className="conta-kpi"><span>Utilidad periodo</span><strong>{toMoney(estadoResultados?.utilidad)}</strong></div>
            <div className="conta-kpi"><span>Total activos</span><strong>{toMoney(balanceGeneral?.totalActivos)}</strong></div>
          </div>

          <div className="conta-grid">
            <div className="conta-card">
              <h3>Asientos recientes</h3>
              <div style={{ overflowX: 'auto' }}><table className="conta-table filas-compactas" data-sin-tarjetas>
                <thead>
                  <tr>
                    <th>Número</th>
                    <th>Fecha</th>
                    <th>Tipo</th>
                    <th>Descripción</th>
                  </tr>
                </thead>
                <tbody>
                  {asientos.map((a) => (
                    <tr key={a.id}>
                      <td>{a.numero}</td>
                      <td>{formatFechaCorta(a.fecha)}</td>
                      <td>{a.tipo.replace(/_/g, ' ')}</td>
                      <td>{a.descripcion}</td>
                    </tr>
                  ))}
                  {asientos.length === 0 && (
                    <tr><td colSpan="4" className="conta-empty">Aún no hay asientos contables.</td></tr>
                  )}
                </tbody>
              </table></div>
            </div>

            <div className="conta-card">
              <h3>Estado de resultados</h3>
              <div className="conta-mini-list">
                <div><span>Ingresos</span><strong>{toMoney(estadoResultados?.totalIngresos)}</strong></div>
                <div><span>Gastos</span><strong>{toMoney(estadoResultados?.totalGastos)}</strong></div>
                <div><span>Costos</span><strong>{toMoney(estadoResultados?.totalCostos)}</strong></div>
                <div><span>Utilidad</span><strong>{toMoney(estadoResultados?.utilidad)}</strong></div>
                <div><span>Balance general</span><strong>{balanceGeneral?.balanceado ? 'Balanceado' : 'Revisar'}</strong></div>
              </div>
            </div>
          </div>
        </>
      ))}

      {tab === 'diario' && (
        <div className="conta-tab-body">
          {/* Sub-tab nav */}
          <MenuSecciones>
            <div className="conta-subtab-nav">
              <button
                className={`conta-subtab${diarioSubTab === 'libro' ? ' active' : ''}`}
                onClick={() => setDiarioSubTab('libro')}
              >
                📒 Libro Diario
              </button>
              <button
                className={`conta-subtab${diarioSubTab === 'correccion' ? ' active' : ''}`}
                onClick={() => setDiarioSubTab('correccion')}
              >
                ✏️ Corrección
              </button>
              <AccionEscritura className="btn-primary conta-subtab-action" onClick={abrirNuevoAsiento}>
                + Nuevo Asiento
              </AccionEscritura>
            </div>
          </MenuSecciones>

          {/* Sub-tab: Libro Diario */}
          {diarioSubTab === 'libro' && (
            <div className="conta-card">
              <div className="conta-filters">
                <input
                  placeholder="Buscar descripción/referencia"
                  value={diarioFiltros.q}
                  onChange={(e) => setDiarioFiltros((prev) => ({ ...prev, q: e.target.value }))}
                />
                <input
                  placeholder="Período MM/YYYY"
                  value={diarioFiltros.periodo}
                  onChange={(e) => setDiarioFiltros((prev) => ({ ...prev, periodo: e.target.value }))}
                  onBlur={() => {
                    const normalizado = normalizarPeriodoMMYYYY(diarioFiltros.periodo);
                    if (normalizado) {
                      setDiarioFiltros((prev) => ({ ...prev, periodo: normalizado }));
                    }
                  }}
                />
                <input type="date" value={diarioFiltros.desde} onChange={(e) => setDiarioFiltros((prev) => ({ ...prev, desde: e.target.value }))} />
                <input type="date" value={diarioFiltros.hasta} onChange={(e) => setDiarioFiltros((prev) => ({ ...prev, hasta: e.target.value }))} />
                <select value={diarioFiltros.tipo} onChange={(e) => setDiarioFiltros((prev) => ({ ...prev, tipo: e.target.value }))}>
                  <option value="">Todos los tipos</option>
                  <option value="MANUAL">MANUAL</option>
                  <option value="AJUSTE">AJUSTE</option>
                  <option value="FACTURA">FACTURA</option>
                  <option value="COMPRA">COMPRA</option>
                  <option value="CAJA">CAJA</option>
                  <option value="NOMINA">NÓMINA</option>
                  <option value="ANULACION">ANULACIÓN</option>
                </select>
                <select value={diarioFiltros.cerrado} onChange={(e) => setDiarioFiltros((prev) => ({ ...prev, cerrado: e.target.value }))}>
                  <option value="todos">Todos</option>
                  <option value="false">Abiertos</option>
                  <option value="true">Cerrados</option>
                </select>
                <button className="btn-secondary" onClick={cargarDiario}>Filtrar</button>
                <div className="conta-btn-group">
                  <button className="btn-secondary" onClick={() => descargarReporteContable('diario', 'xlsx', diarioFiltros)}>
                    📊 Exportar Excel
                  </button>
                  <button className="btn-secondary" onClick={() => descargarReporteContable('diario', 'csv', diarioFiltros)}>
                    Exportar CSV
                  </button>
                  <button className="btn-secondary" onClick={() => descargarReporteContable('diario', 'pdf', diarioFiltros)}>
                    PDF del Diario
                  </button>
                </div>
              </div>
              {diarioLoading ? (
                <div className="conta-loading">Cargando libro diario...</div>
              ) : (
                <div style={{ overflowX: 'auto' }}><table className="conta-table">
                  <thead>
                    <tr>
                      <th>N.°</th>
                      <th>Fecha</th>
                      <th>Tipo</th>
                      <th>Descripción</th>
                      <th>Debe</th>
                      <th>Haber</th>
                      <th>Estado</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diarioAsientos.map((a) => (
                      <tr key={a.id}>
                        <td>{a.numero}</td>
                        <td>{formatFechaCorta(a.fecha)}</td>
                        <td>{a.tipo}</td>
                        <td>{a.descripcion}</td>
                        <td>{toMoney(a.totalDebe)}</td>
                        <td>{toMoney(a.totalHaber)}</td>
                        <td>
                          {a.bloqueado
                            ? <span title="Bloqueado">🔒 BLOQUEADO</span>
                            : (a.cerrado ? 'CERRADO' : 'ABIERTO')
                          }
                        </td>
                        <td>
                          <div className="tbl-acciones">
                            <button className="btn-icon ic-ver" title="Ver detalle" onClick={() => verAsiento(a.id)}><IcVer/></button>
                            {!a.cerrado && !a.bloqueado && (
                              <AccionEscritura className="btn-icon ic-editar" title="Editar asiento" onClick={() => editarAsiento(a.id)}><IcEditar/></AccionEscritura>
                            )}
                            <button className="btn-icon ic-pdf" title="Imprimir asiento (PDF)" onClick={() => imprimirAsiento(a.id)}><IcPDF/></button>
                            <AccionEscritura className="btn-icon ic-duplicar" title="Duplicar asiento (crear uno nuevo a partir de este)" onClick={() => duplicarAsiento(a.id)}><IcDuplicar/></AccionEscritura>
                            {!a.cerrado && (
                              <button className="btn-icon ic-cerrar" title="Cerrar asiento" onClick={() => cerrarAsiento(a.id)}><IcActivar/></button>
                            )}
                            {!a.bloqueado && (
                              <AccionEscritura className="btn-icon ic-bloquear" title="Bloquear asiento" onClick={() => bloquearAsiento(a.id)}><IcCandado/></AccionEscritura>
                            )}
                            {a.bloqueado && (
                              <AccionEscritura className="btn-icon ic-desbloquear" title="Desbloquear asiento" onClick={() => desbloquearAsiento(a.id)}><IcCandadoAbierto/></AccionEscritura>
                            )}
                            {a.tipo !== 'ANULACION' && (
                              <AccionEscritura className="btn-icon ic-anular" title="Anular asiento" onClick={() => anularAsiento(a.id)}><IcAnular/></AccionEscritura>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {diarioAsientos.length === 0 && (
                      <tr><td colSpan="8" className="conta-empty">No hay asientos para el filtro aplicado.</td></tr>
                    )}
                  </tbody>
                </table></div>
              )}
            </div>
          )}

          {/* Sub-tab: Corrección */}
          {diarioSubTab === 'correccion' && (
            <div className="conta-card">
              <h3>Corrección de asientos contables</h3>
              <p className="conta-subtab-hint">
                Seleccione un asiento abierto (MANUAL o AJUSTE) para cargarlo en el formulario de edición.
              </p>
              <div className="conta-filters">
                <select value={asientoCorreccionId} onChange={(e) => setAsientoCorreccionId(e.target.value)}>
                  <option value="">Seleccione asiento abierto (MANUAL/AJUSTE)...</option>
                  {asientosCorregibles.map((a) => (
                    <option key={a.id} value={a.id}>
                      #{a.numero} | {formatFechaCorta(a.fecha)} | {a.tipo} | {a.descripcion}
                    </option>
                  ))}
                </select>
                <button
                  className="btn-primary"
                  type="button"
                  onClick={() => asientoCorreccionId && editarAsiento(Number(asientoCorreccionId))}
                  disabled={!asientoCorreccionId}
                >
                  Abrir en formulario
                </button>
              </div>
              {asientosCorregibles.length === 0 && (
                <div className="conta-empty">No hay asientos abiertos MANUAL/AJUSTE disponibles para corrección.</div>
              )}
            </div>
          )}

          {/* Modal: formulario de asiento (nuevo / ver / editar). Sin cierre
              al clickear el overlay: un asiento puede tener varias líneas de
              debe/haber ya escritas — un click accidental afuera no debe
              perderlas. Se cierra solo con "✕" o "Cancelar". */}
          {modalAsientoAbierto && (
            <div className="conta-modal-overlay">
              <div className="conta-modal" onClick={(e) => e.stopPropagation()}>
                <div className="conta-modal-header">
                  <h3>
                    {asientoForm.id
                      ? (asientoSoloLectura
                        ? `Asiento #${asientoForm.id} — solo lectura`
                        : `Editar asiento #${asientoForm.id}`)
                      : 'Nuevo asiento contable'}
                  </h3>
                  <button className="conta-modal-close" onClick={limpiarAsientoForm}>✕</button>
                </div>

                {asientoForm.id && !TIPOS_ASIENTO_AUTOMATICOS.includes(asientoForm.tipo) && !asientoSoloLectura && (
                  <div className="conta-warning">
                    ⚠ Este es un asiento automático (tipo {asientoForm.tipo}). Editarlo puede romper la
                    trazabilidad con el documento fuente (factura, compra, nómina, etc.).
                  </div>
                )}
                {cargandoOrigen && (
                  <div className="conta-origen-doc conta-origen-loading">Cargando documento origen...</div>
                )}
                {!cargandoOrigen && origenDoc?.data && (
                  <div className="conta-origen-doc">
                    <div className="conta-origen-header">
                      <strong>{origenDoc.tipo === 'compra' ? '🛒 Compra relacionada' : '🧾 Factura relacionada'}</strong>
                      <button type="button" className="btn-link" onClick={() => window.open(`/${origenDoc.tipo === 'compra' ? 'compras' : 'facturas'}/${origenDoc.id}`, '_blank', 'noopener')}>
                        → Ir al documento (nueva pestaña)
                      </button>
                    </div>
                    {origenDoc.tipo === 'compra' && (
                      <div className="conta-origen-grid">
                        <span><strong>Proveedor:</strong> {origenDoc.data.proveedor?.razonSocial || origenDoc.data.proveedorNombre || '—'}</span>
                        <span><strong>N° Factura:</strong> {origenDoc.data.numeroFactura || '—'}</span>
                        <span><strong>Total:</strong> ${Number(origenDoc.data.total || 0).toFixed(2)}</span>
                        <span><strong>Fecha:</strong> {formatFechaCorta(origenDoc.data.fechaEmision)}</span>
                      </div>
                    )}
                    {origenDoc.tipo === 'factura' && (
                      <div className="conta-origen-grid">
                        <span><strong>Cliente:</strong> {origenDoc.data.cliente?.razonSocial || origenDoc.data.clienteNombre || '—'}</span>
                        <span><strong>N° Factura:</strong> {origenDoc.data.numero || origenDoc.data.claveAcceso?.slice(-37, -27) || '—'}</span>
                        <span><strong>Total:</strong> ${Number(origenDoc.data.total || origenDoc.data.importeTotal || 0).toFixed(2)}</span>
                        <span><strong>Fecha:</strong> {formatFechaCorta(origenDoc.data.fecha || origenDoc.data.fechaEmision)}</span>
                      </div>
                    )}
                  </div>
                )}

                <form onSubmit={guardarAsiento}>
                  {asientoSoloLectura ? (
                    <div className="conta-asiento-meta">
                      <div><span>Fecha</span><strong>{asientoForm.fecha}</strong></div>
                      <div><span>Tipo</span><strong>{asientoForm.tipo}</strong></div>
                      <div><span>Referencia</span><strong>{asientoForm.referencia || '—'}</strong></div>
                      <div className="full-width"><span>Descripción</span><strong>{asientoForm.descripcion}</strong></div>
                    </div>
                  ) : (
                  <div className="conta-form-grid">
                    <div>
                      <label>Fecha</label>
                      <input type="date" value={asientoForm.fecha} onChange={(e) => setAsientoForm((prev) => ({ ...prev, fecha: e.target.value }))} required />
                    </div>
                    <div>
                      <label>Tipo</label>
                      <select value={asientoForm.tipo} onChange={(e) => setAsientoForm((prev) => ({ ...prev, tipo: e.target.value }))}>
                        {TIPOS_ASIENTO_TODOS.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label>Referencia</label>
                      <input value={asientoForm.referencia} onChange={(e) => setAsientoForm((prev) => ({ ...prev, referencia: e.target.value }))} />
                    </div>
                    <div className="full-width">
                      <label>Descripción</label>
                      <input value={asientoForm.descripcion} onChange={(e) => setAsientoForm((prev) => ({ ...prev, descripcion: e.target.value }))} required />
                    </div>
                  </div>
                  )}

                  <div className="conta-detail-box">
                    {asientoSoloLectura ? (
                      <div className="conta-table-scroll">
                        <table className="conta-table conta-asiento-lectura">
                          <thead>
                            <tr>
                              <th>Cuenta</th>
                              <th>Descripción</th>
                              <th className="text-right">Debe</th>
                              <th className="text-right">Haber</th>
                            </tr>
                          </thead>
                          <tbody>
                            {asientoForm.detalles.map((detalle, index) => {
                              const cta = cuentasMovimiento.find((c) => String(c.id) === String(detalle.cuentaId));
                              const cc = centrosCosto.find((c) => String(c.id) === String(detalle.centroCostoId));
                              return (
                                <tr key={index}>
                                  <td>
                                    <span className="conta-cod">{cta?.codigo}</span>{' '}
                                    <span>{cta?.nombre || '—'}</span>
                                    {cc && <span className="conta-cc-badge">{cc.nombre}</span>}
                                  </td>
                                  <td>{detalle.descripcion || '—'}</td>
                                  <td className="text-right conta-monto-cell">
                                    {Number(detalle.debe || 0) > 0 ? Number(detalle.debe).toFixed(2) : ''}
                                  </td>
                                  <td className="text-right conta-monto-cell">
                                    {Number(detalle.haber || 0) > 0 ? Number(detalle.haber).toFixed(2) : ''}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="conta-table-scroll">
                        <table className="conta-table">
                          <thead>
                            <tr>
                              <th>Cuenta</th>
                              <th>Centro de Costo</th>
                              <th>Descripción</th>
                              <th>Debe</th>
                              <th>Haber</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {asientoForm.detalles.map((detalle, index) => (
                              <tr key={`det-${index}`}>
                                <td>
                                  <SelectorCuentaBuscable
                                    cuentas={cuentasMovimiento}
                                    value={detalle.cuentaId}
                                    onChange={(id) => cambiarDetalle(index, 'cuentaId', id)}
                                  />
                                </td>
                                <td>
                                  <select value={detalle.centroCostoId} onChange={(e) => cambiarDetalle(index, 'centroCostoId', e.target.value)}>
                                    <option value="">— Sin centro de costo —</option>
                                    {centrosCosto.filter((c) => c.activo).map((c) => (
                                      <option key={c.id} value={c.id}>{c.codigo} - {c.nombre}</option>
                                    ))}
                                  </select>
                                </td>
                                <td>
                                  <input value={detalle.descripcion} onChange={(e) => cambiarDetalle(index, 'descripcion', e.target.value)} />
                                </td>
                                <td>
                                  <input type="number" min="0" step="0.01" value={detalle.debe} onChange={(e) => cambiarDetalle(index, 'debe', e.target.value)} />
                                </td>
                                <td>
                                  <input type="number" min="0" step="0.01" value={detalle.haber} onChange={(e) => cambiarDetalle(index, 'haber', e.target.value)} />
                                </td>
                                <td>
                                  <AccionEscritura type="button" className="btn-link danger" onClick={() => eliminarLineaDetalle(index)}>Quitar</AccionEscritura>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <div className="conta-form-actions">
                      {!asientoSoloLectura && (
                        <button type="button" className="btn-secondary" onClick={agregarLineaDetalle}>+ Línea</button>
                      )}
                      <span className={`conta-balance ${Number(totalDebeForm.toFixed(2)) === Number(totalHaberForm.toFixed(2)) ? 'ok' : 'warn'}`}>
                        Debe: {toMoney(totalDebeForm)} | Haber: {toMoney(totalHaberForm)}
                      </span>
                    </div>
                    <div className="conta-form-actions">
                      {!asientoSoloLectura && (
                        <AccionEscritura type="submit" className="btn-primary">{asientoForm.id ? 'Actualizar asiento' : 'Crear asiento'}</AccionEscritura>
                      )}
                      {asientoForm.id && (
                        <button type="button" className="btn-secondary" onClick={() => imprimirAsiento(asientoForm.id)}>🖨 Imprimir</button>
                      )}
                      <button type="button" className="btn-secondary" onClick={limpiarAsientoForm}>
                        {asientoSoloLectura ? 'Cerrar' : 'Cancelar'}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'periodos' && (
        <div className="conta-tab-body">
          <div className="conta-card">
            <h3>{periodoForm.id ? 'Editar período contable' : 'Nuevo período contable'}</h3>
            <form className="conta-form-grid" onSubmit={guardarPeriodo}>
              <div>
                <label>Código (MM/YYYY)</label>
                <input
                  value={periodoForm.codigo}
                  onChange={(e) => setPeriodoForm((prev) => ({ ...prev, codigo: e.target.value }))}
                  onBlur={() => {
                    const normalizado = normalizarPeriodoMMYYYY(periodoForm.codigo);
                    if (normalizado) {
                      setPeriodoForm((prev) => ({ ...prev, codigo: normalizado }));
                    }
                  }}
                  required
                />
              </div>
              <div>
                <label>Estado</label>
                <select value={periodoForm.estado} onChange={(e) => setPeriodoForm((prev) => ({ ...prev, estado: e.target.value }))}>
                  <option value="ABIERTO">ABIERTO</option>
                  <option value="CERRADO">CERRADO</option>
                </select>
              </div>
              <div>
                <label>Fecha inicio</label>
                <input type="date" value={periodoForm.fechaInicio} onChange={(e) => setPeriodoForm((prev) => ({ ...prev, fechaInicio: e.target.value }))} required />
              </div>
              <div>
                <label>Fecha fin</label>
                <input type="date" value={periodoForm.fechaFin} onChange={(e) => setPeriodoForm((prev) => ({ ...prev, fechaFin: e.target.value }))} required />
              </div>
              <div className="full-width">
                <label>Observación</label>
                <input value={periodoForm.observacion} onChange={(e) => setPeriodoForm((prev) => ({ ...prev, observacion: e.target.value }))} />
              </div>
              <div className="conta-form-actions full-width">
                <AccionEscritura type="submit" className="btn-primary">{periodoForm.id ? 'Actualizar período' : 'Crear período'}</AccionEscritura>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setPeriodoForm({ id: null, codigo: '', fechaInicio: '', fechaFin: '', estado: 'ABIERTO', observacion: '' })}
                >
                  Limpiar
                </button>
                <button type="button" className="btn-secondary" onClick={cargarPeriodos}>Recargar</button>
                <AccionEscritura type="button" className="btn-secondary" onClick={autoCrearPeriodos} title="Crea automáticamente los períodos anuales detectados en los asientos">Crear períodos sugeridos</AccionEscritura>
              </div>
            </form>
          </div>

          <div className="conta-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>Períodos registrados</h3>
              <button className="btn-secondary" onClick={abrirTodosPeriodos} title="Abre todos los períodos para que la contadora registre asientos en cualquiera">
                Abrir todos
              </button>
            </div>
            {loadingPeriodos ? (
              <div className="conta-loading">Cargando períodos...</div>
            ) : (
              <table className="conta-table">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Inicio</th>
                    <th>Fin</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {periodos.map((item) => (
                    <tr key={item.id}>
                      <td>{item.codigo}</td>
                      <td>{formatFechaCorta(item.fechaInicio)}</td>
                      <td>{formatFechaCorta(item.fechaFin)}</td>
                      <td>
                        <span className={`conta-badge ${item.estado === 'ABIERTO' ? 'ok' : 'warn'}`}>{item.estado}</span>
                      </td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <AccionEscritura className="btn-link" onClick={() => editarPeriodo(item)}>Editar</AccionEscritura>
                        <AccionEscritura
                          className="btn-link"
                          style={{ color: item.estado === 'ABIERTO' ? '#dc2626' : '#16a34a' }}
                          onClick={() => cambiarEstadoPeriodo(item)}
                        >
                          {item.estado === 'ABIERTO' ? 'Cerrar' : 'Abrir'}
                        </AccionEscritura>
                      </td>
                    </tr>
                  ))}
                  {periodos.length === 0 && (
                    <tr><td colSpan="5" className="conta-empty">No hay períodos contables registrados.</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'mayor' && (
        <div className="conta-tab-body">
          <div className="conta-card">
            <h3>Consulta de libro mayor</h3>
            <div className="conta-filters">
              <SelectorCuentaBuscable
                cuentas={cuentasMovimiento}
                value={mayorFiltros.cuentaId}
                onChange={(id) => setMayorFiltros((prev) => ({ ...prev, cuentaId: id }))}
              />
              <input type="date" value={mayorFiltros.desde} onChange={(e) => setMayorFiltros((prev) => ({ ...prev, desde: e.target.value }))} />
              <input type="date" value={mayorFiltros.hasta} onChange={(e) => setMayorFiltros((prev) => ({ ...prev, hasta: e.target.value }))} />
              <div></div>
              <button className="btn-secondary" onClick={cargarLibroMayor}>Consultar</button>
              <div className="conta-btn-group">
                <button
                  className="btn-secondary"
                  onClick={() => descargarReporteContable('mayor', 'xlsx', mayorFiltros)}
                  title="Excel real (.xlsx) con encabezados en negrita, columnas de moneda formateadas y una hoja por cuenta"
                >
                  📊 Exportar Excel
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => descargarReporteContable('mayor', 'csv', mayorFiltros)}
                >
                  Exportar CSV
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => descargarReporteContable('mayor', 'pdf', mayorFiltros)}
                >
                  PDF de Mayor
                </button>
              </div>
            </div>

            {mayorLoading ? (
              <div className="conta-loading">Cargando libro mayor...</div>
            ) : mayorDetalle ? (
              <>
                <div className="conta-kpis conta-kpis-compact">
                  <div className="conta-kpi"><span>Cuenta</span><strong>{mayorDetalle.cuenta?.codigo}</strong></div>
                  <div className="conta-kpi"><span>Movimientos</span><strong>{mayorDetalle.movimientos?.length || 0}</strong></div>
                  <div className="conta-kpi"><span>Saldo final</span><strong>{toMoney(mayorDetalle.saldoFinal)}</strong></div>
                </div>
                <table className="conta-table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Asiento</th>
                      <th>Tipo</th>
                      <th>Detalle</th>
                      <th>Debe</th>
                      <th>Haber</th>
                      <th>Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movimientosPag.slice.map((m) => (
                      <tr key={m.id}>
                        <td>{formatFechaCorta(m.fecha)}</td>
                        <td>{m.numero}</td>
                        <td>{m.tipo}</td>
                        <td>{m.descripcionDetalle || m.descripcionAsiento}</td>
                        <td>{toMoney(m.debe)}</td>
                        <td>{toMoney(m.haber)}</td>
                        <td>{toMoney(m.saldo)}</td>
                      </tr>
                    ))}
                    {(mayorDetalle.movimientos || []).length === 0 && (
                      <tr><td colSpan="7" className="conta-empty">Sin movimientos en el rango seleccionado.</td></tr>
                    )}
                  </tbody>
                </table>
                <Paginador {...movimientosPag} total={mayorDetalle.movimientos?.length || 0} />
              </>
            ) : (
              <div className="conta-empty">Seleccione una cuenta y consulte su mayor.</div>
            )}
          </div>

          <div className="conta-card">
            <h3>Mayorización por lote</h3>
            <p className="conta-subtab-hint">
              Calcula el resumen de movimientos y saldos de todas las cuentas con actividad en el rango de fechas seleccionado arriba.
            </p>
            <div className="conta-form-actions" style={{ marginBottom: 16 }}>
              <button className="btn-primary" onClick={cargarMayorizacionLote}>Procesar mayorización</button>
            </div>

            {mayorLoading ? (
              <div className="conta-loading">Procesando mayorización...</div>
            ) : mayorizacionLote ? (
              <>
                <div className="conta-kpis conta-kpis-compact">
                  <div className="conta-kpi"><span>Cuentas</span><strong>{mayorizacionLote.resumen?.cuentas || 0}</strong></div>
                  <div className="conta-kpi"><span>Movimientos</span><strong>{mayorizacionLote.resumen?.movimientos || 0}</strong></div>
                  <div className="conta-kpi"><span>Total Debe</span><strong>{toMoney(mayorizacionLote.resumen?.totalDebe)}</strong></div>
                  <div className="conta-kpi"><span>Total Haber</span><strong>{toMoney(mayorizacionLote.resumen?.totalHaber)}</strong></div>
                </div>

                <table className="conta-table">
                  <thead>
                    <tr>
                      <th style={{ width: 28 }}></th>
                      <th>Código</th>
                      <th>Cuenta</th>
                      <th>Tipo</th>
                      <th>Movimientos</th>
                      <th>Debe</th>
                      <th>Haber</th>
                      <th>Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mayorizacionPag.slice.map((row) => {
                      const desglosada = cuentaDesglosadaId === row.cuentaId;
                      return (
                      <Fragment key={row.cuentaId}>
                        <tr>
                          <td>
                            {row.movimientos > 0 && (
                              <button
                                type="button"
                                className="btn-icon"
                                style={{ fontSize: '18px', fontWeight: 700 }}
                                title={desglosada ? 'Ocultar movimientos' : 'Ver movimientos de esta cuenta'}
                                onClick={() => toggleDesgloseCuenta(row)}
                              >
                                {desglosada ? '▴' : '▾'}
                              </button>
                            )}
                          </td>
                          <td>{row.codigo}</td>
                          <td>{row.nombre}</td>
                          <td>{row.tipo}</td>
                          <td>{row.movimientos}</td>
                          <td>{toMoney(row.totalDebe)}</td>
                          <td>{toMoney(row.totalHaber)}</td>
                          <td>{toMoney(row.saldo)}</td>
                        </tr>
                        {desglosada && (
                          <tr key={`${row.cuentaId}-desglose`}>
                            <td></td>
                            <td colSpan="7" style={{ background: '#f8fafc', padding: '.75rem 1rem' }}>
                              {cargandoDesglose ? (
                                <span className="conta-loading">Cargando movimientos…</span>
                              ) : !desgloseCuenta?.movimientos?.length ? (
                                <span className="conta-empty">Esta cuenta no tiene movimientos en el rango seleccionado.</span>
                              ) : (
                                <table className="conta-table conta-table-compact">
                                  <thead>
                                    <tr>
                                      <th>Fecha</th>
                                      <th>Asiento</th>
                                      <th>Referencia</th>
                                      <th>Descripción</th>
                                      <th>Debe</th>
                                      <th>Haber</th>
                                      <th>Saldo</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {desgloseCuenta.movimientos.map((m) => (
                                      <tr key={m.id}>
                                        <td>{formatFechaCorta(m.fecha)}</td>
                                        <td>{m.numero}</td>
                                        <td>{m.referencia || '—'}</td>
                                        <td>{m.descripcionDetalle || m.descripcionAsiento || '—'}</td>
                                        <td>{m.debe ? toMoney(m.debe) : ''}</td>
                                        <td>{m.haber ? toMoney(m.haber) : ''}</td>
                                        <td>{toMoney(m.saldo)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                      );
                    })}
                    {(mayorizacionLote.tabla || []).length === 0 && (
                      <tr><td colSpan="8" className="conta-empty">No existen movimientos para mayorización en el rango.</td></tr>
                    )}
                  </tbody>
                </table>
                <Paginador {...mayorizacionPag} total={mayorizacionLote.tabla?.length || 0} />
              </>
            ) : (
              <div className="conta-empty">Ejecute la mayorización para ver el resumen por cuentas.</div>
            )}
          </div>
        </div>
      )}

      {tab === 'plan' && (
        <div className="conta-tab-body">
          <MenuSecciones>
            <div className="conta-tabs">
              <AccionEscritura className={subTabPlan === 'nueva-cuenta' ? 'active' : ''} onClick={() => setSubTabPlan('nueva-cuenta')}>Nueva cuenta</AccionEscritura>
              <button className={subTabPlan === 'config-asientos' ? 'active' : ''} onClick={() => setSubTabPlan('config-asientos')}>Config. asientos</button>
              <button className={subTabPlan === 'config-cuentas' ? 'active' : ''} onClick={() => setSubTabPlan('config-cuentas')}>Config. cuentas</button>
              <AccionEscritura className={subTabPlan === 'importar' ? 'active' : ''} onClick={() => setSubTabPlan('importar')}>Importar Excel</AccionEscritura>
            </div>
          </MenuSecciones>

          {subTabPlan === 'nueva-cuenta' && (
          <div className="conta-card">
            <h3>{cuentaForm.id ? 'Editar cuenta contable' : 'Nueva cuenta contable'}</h3>
            <form className="conta-form-grid" onSubmit={guardarCuenta}>
              <div>
                <label>Código</label>
                <input value={cuentaForm.codigo} onChange={(e) => setCuentaForm((prev) => ({ ...prev, codigo: e.target.value }))} required />
              </div>
              <div>
                <label>Nombre</label>
                <input value={cuentaForm.nombre} onChange={(e) => setCuentaForm((prev) => ({ ...prev, nombre: e.target.value }))} required />
              </div>
              <div>
                <label>Nivel</label>
                <input type="number" min="1" value={cuentaForm.nivel} onChange={(e) => setCuentaForm((prev) => ({ ...prev, nivel: e.target.value }))} required />
              </div>
              <div>
                <label>Tipo</label>
                <select value={cuentaForm.tipo} onChange={(e) => setCuentaForm((prev) => ({ ...prev, tipo: e.target.value }))}>
                  <option value="ACTIVO">ACTIVO</option>
                  <option value="PASIVO">PASIVO</option>
                  <option value="PATRIMONIO">PATRIMONIO</option>
                  <option value="INGRESO">INGRESO</option>
                  <option value="GASTO">GASTO</option>
                  <option value="COSTO">COSTO</option>
                </select>
              </div>
              <div>
                <label>Naturaleza</label>
                <select value={cuentaForm.naturaleza} onChange={(e) => setCuentaForm((prev) => ({ ...prev, naturaleza: e.target.value }))}>
                  <option value="DEBITO">DÉBITO</option>
                  <option value="CREDITO">CRÉDITO</option>
                </select>
              </div>
              <div>
                <label>Código padre (opcional)</label>
                <input value={cuentaForm.codigoPadre} onChange={(e) => setCuentaForm((prev) => ({ ...prev, codigoPadre: e.target.value }))} />
              </div>
              <div className="conta-check-row">
                <label><input type="checkbox" checked={cuentaForm.aceptaMovimiento} onChange={(e) => setCuentaForm((prev) => ({ ...prev, aceptaMovimiento: e.target.checked }))} /> Acepta movimiento</label>
                <label><input type="checkbox" checked={cuentaForm.activo} onChange={(e) => setCuentaForm((prev) => ({ ...prev, activo: e.target.checked }))} /> Activa</label>
              </div>
              <small className="conta-subtab-hint full-width" style={{ margin: 0 }}>
                Desmarca "Acepta movimiento" solo si esta es una cuenta de grupo/mayor (agrupa
                otras cuentas). Si es una cuenta de detalle, debe quedar marcada — de lo
                contrario no aparecerá para elegirla en asientos manuales ni en otras pantallas.
              </small>
              <div className="conta-form-actions full-width">
                <AccionEscritura type="submit" className="btn-primary">{cuentaForm.id ? 'Actualizar cuenta' : 'Crear cuenta'}</AccionEscritura>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setCuentaForm({ id: null, codigo: '', nombre: '', nivel: 1, tipo: 'ACTIVO', naturaleza: 'DEBITO', codigoPadre: '', aceptaMovimiento: true, activo: true })}
                >
                  Limpiar
                </button>
              </div>
            </form>
          </div>
          )}

          {subTabPlan === 'config-asientos' && (
          <div className="conta-card">
            <h3>⚙️ Configuración de asientos automáticos — Compras y Ventas</h3>
            <p className="conta-import-sub">
              Elija a qué cuenta de su Plan de Cuentas se contabiliza cada compra y el costo
              de cada venta automáticamente. Si dejas un campo sin elegir, se usa la cuenta
              genérica por defecto del sistema.
            </p>
            <div className="conta-form-grid">
              {[
                { campo: 'codigoCuentaComprasGasto', label: 'Gasto por compra (ítems no inventariables)', tipos: ['GASTO', 'COSTO'] },
                { campo: 'codigoCuentaInventario',    label: 'Inventario (ítems inventariables)',          tipos: ['ACTIVO'] },
                { campo: 'codigoCuentaIvaCompras',    label: 'IVA crédito tributario compras',             tipos: ['ACTIVO'] },
                { campo: 'codigoCuentaCxP',           label: 'Cuentas por pagar proveedores',               tipos: ['PASIVO'] },
                { campo: 'codigoCuentaCajaCompras',   label: 'Caja/Bancos (si se paga de contado)',         tipos: ['ACTIVO'] },
                { campo: 'codigoCuentaCostoVentas',   label: 'Costo de ventas (mercadería vendida)',        tipos: ['GASTO', 'COSTO'] },
              ].map(({ campo, label, tipos }) => (
                <div key={campo}>
                  <label>{label}</label>
                  <select
                    value={configAsientos[campo]}
                    onChange={(e) => setConfigAsientos((prev) => ({ ...prev, [campo]: e.target.value }))}
                  >
                    <option value="">— Usar cuenta por defecto del sistema —</option>
                    {plan
                      .filter((c) => c.aceptaMovimiento && c.activo && tipos.includes(c.tipo))
                      .map((c) => (
                        <option key={c.codigo} value={c.codigo}>{c.codigo} — {c.nombre}</option>
                      ))}
                  </select>
                </div>
              ))}
              <div className="conta-form-actions full-width">
                <AccionEscritura type="button" className="btn-primary" disabled={guardandoConfigAsientos} onClick={guardarConfigAsientos}>
                  {guardandoConfigAsientos ? 'Guardando...' : 'Guardar configuración'}
                </AccionEscritura>
              </div>
            </div>
          </div>
          )}

          {subTabPlan === 'config-cuentas' && (
          <div className="conta-card">
            <h3>⚙️ Configuración de cuentas contables</h3>
            <p className="conta-import-sub">
              Relaciona cada referencia (ventas, compras, retenciones SRI, nómina) con la cuenta
              de su Plan de Cuentas. Si deja una sin configurar, el sistema usa la cuenta por defecto.
            </p>
            <MenuSecciones>
              <div className="conta-tabs">
                <button className={subTabRef === 'cuentas-ventas' ? 'active' : ''} onClick={() => setSubTabRef('cuentas-ventas')}>Ventas</button>
                <button className={subTabRef === 'cuentas-compras' ? 'active' : ''} onClick={() => setSubTabRef('cuentas-compras')}>Compras</button>
                <button className={subTabRef === 'ret-compras' ? 'active' : ''} onClick={() => setSubTabRef('ret-compras')}>Ret. Compras</button>
                <button className={subTabRef === 'ret-ventas' ? 'active' : ''} onClick={() => setSubTabRef('ret-ventas')}>Ret. Ventas</button>
                <button className={subTabRef === 'empleados' ? 'active' : ''} onClick={() => setSubTabRef('empleados')}>Empleados</button>
                <button className={subTabRef === 'general' ? 'active' : ''} onClick={() => setSubTabRef('general')}>General</button>
              </div>
            </MenuSecciones>
            {subTabRef === 'cuentas-ventas' && <ConfiguracionCuentasReferencia categoria="VENTAS" titulo="Cuentas de Ventas" plan={plan} />}
            {subTabRef === 'cuentas-compras' && <ConfiguracionCuentasReferencia categoria="COMPRAS" titulo="Cuentas de Compras" plan={plan} />}
            {subTabRef === 'ret-compras' && <ConfiguracionCuentasReferencia categoria="RETENCION_COMPRA" titulo="Retenciones Compras (por código SRI)" plan={plan} />}
            {subTabRef === 'ret-ventas' && <ConfiguracionCuentasReferencia categoria="RETENCION_VENTA" titulo="Retenciones Ventas (por código SRI)" plan={plan} />}
            {subTabRef === 'empleados' && <ConfiguracionCuentasReferencia categoria="NOMINA" titulo="Nómina — Empleados" plan={plan} />}
            {subTabRef === 'general' && <ConfiguracionCuentasReferencia categoria="GENERAL" titulo="General" plan={plan} />}
          </div>
          )}

          {subTabPlan === 'importar' && (
          <div className="conta-card">
            <div className="conta-import-header">
              <div>
                <h3>Importar plan de cuentas desde Excel</h3>
                <p className="conta-import-sub">Carga masiva desde otro sistema o usando la plantilla descargable</p>
              </div>
              <div className="conta-import-header-btns">
                <button className="btn-secondary" onClick={descargarPlantillaPlan}>
                  ⬇ Descargar plantilla
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => setImportPC((p) => ({ ...p, abierto: !p.abierto, preview: null, resultado: null, archivo: null }))}
                >
                  {importPC.abierto ? 'Cerrar' : 'Abrir importador'}
                </button>
              </div>
            </div>

            {importPC.abierto && (
              <div className="conta-import-body">
                {/* Banner contextual: estado del sistema */}
                {estadoPlan && (
                  <div className={`conta-import-banner ${estadoPlan.planVacio ? 'banner-inicio' : estadoPlan.tieneMovimientos ? 'banner-uso' : 'banner-vacio'}`}>
                    {estadoPlan.planVacio ? (
                      <>
                        <strong>Inicio desde cero</strong> — Esta empresa aún no tiene plan de cuentas.
                        Puede importar el plan completo desde Excel o usar el plan base AELA.
                        Se recomienda usar el modo <em>Reemplazar plan completo</em>.
                      </>
                    ) : estadoPlan.tieneMovimientos ? (
                      <>
                        <strong>Sistema en operación</strong> — El plan tiene {estadoPlan.totalCuentas} cuentas y {estadoPlan.totalAsientos} asientos contables.
                        Solo podrá agregar cuentas nuevas o eliminar las que no tengan movimientos.
                      </>
                    ) : (
                      <>
                        <strong>Plan sin movimientos</strong> — El plan tiene {estadoPlan.totalCuentas} cuentas pero aún no hay asientos contables.
                        Puede reemplazar el plan completo sin restricciones.
                      </>
                    )}
                  </div>
                )}

                {/* Paso 1: seleccionar archivo */}
                {!importPC.preview && !importPC.resultado && (
                  <div className="conta-import-upload">
                    <p className="conta-import-instruccion">
                      1. Descargue la plantilla, llene el plan y vuelva a subir el archivo .xlsx
                    </p>
                    <label
                      className={`conta-dropzone${importPC.dragging ? ' dragging' : ''}`}
                      onDragOver={(e) => { e.preventDefault(); setImportPC((p) => ({ ...p, dragging: true })); }}
                      onDragEnter={(e) => { e.preventDefault(); setImportPC((p) => ({ ...p, dragging: true })); }}
                      onDragLeave={(e) => {
                        // Solo quitar el estado si el cursor salió del label completo
                        if (!e.currentTarget.contains(e.relatedTarget)) {
                          setImportPC((p) => ({ ...p, dragging: false }));
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setImportPC((p) => ({ ...p, dragging: false }));
                        const f = e.dataTransfer.files[0];
                        if (f && (f.name.endsWith('.xlsx') || f.name.endsWith('.xls'))) {
                          setImportPC((p) => ({ ...p, archivo: f }));
                          previewImportPlan(f);
                        } else if (f) {
                          toast.error('Solo se aceptan archivos .xlsx o .xls');
                        }
                      }}
                    >
                      <input
                        type="file"
                        accept=".xlsx,.xls"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files[0];
                          if (f) {
                            setImportPC((p) => ({ ...p, archivo: f }));
                            previewImportPlan(f);
                          }
                          e.target.value = '';
                        }}
                      />
                      <span className="conta-dropzone-icon">{importPC.dragging ? '📥' : '📂'}</span>
                      <span>
                        {importPC.loading
                          ? 'Procesando…'
                          : importPC.dragging
                            ? 'Suelte el archivo aquí'
                            : 'Arrastre su archivo aquí o haga clic para buscar'}
                      </span>
                      <span className="conta-dropzone-hint">.xlsx · .xls</span>
                      {importPC.archivo && !importPC.loading && !importPC.dragging && (
                        <span className="conta-dropzone-fname">{importPC.archivo.name}</span>
                      )}
                    </label>
                  </div>
                )}

                {/* Loading */}
                {importPC.loading && (
                  <div className="conta-loading">Validando el archivo…</div>
                )}

                {/* Paso 2: vista previa */}
                {importPC.preview && !importPC.loading && (
                  <div className="conta-import-preview">
                    <div className="conta-import-resumen">
                      <span className="badge-ok">✓ {importPC.preview.validos} válidas</span>
                      {importPC.preview.errores > 0 && (
                        <span className="badge-error">✗ {importPC.preview.errores} con error</span>
                      )}
                      <span className="badge-total">Total: {importPC.preview.total} filas</span>
                    </div>

                    {/* Diagnóstico cuando todas las filas fallan — columnas no reconocidas */}
                    {importPC.preview.validos === 0 && importPC.preview.errores > 0 && (
                      <div className="conta-import-diag">
                        <strong>No se reconocieron las columnas del archivo.</strong>
                        {importPC.preview.columnas?.length > 0 && (
                          <span> Columnas detectadas en su Excel: <em>{importPC.preview.columnas.join(' · ')}</em></span>
                        )}
                        <br />
                        Columnas esperadas: <code>codigo</code>, <code>nombre</code>, <code>tipo</code> (ACTIVO | PASIVO | PATRIMONIO | INGRESO | GASTO | COSTO).
                        {' '}Descarga la plantilla para ver el formato exacto.
                      </div>
                    )}

                    {/* Opción reemplazar */}
                    {estadoPlan && !estadoPlan.planVacio && (
                      <div className={`conta-import-reemplazar ${importPC.reemplazar ? 'activo' : ''}`}>
                        <label className="conta-check-row">
                          <input
                            type="checkbox"
                            checked={importPC.reemplazar}
                            onChange={(e) => setImportPC((p) => ({ ...p, reemplazar: e.target.checked }))}
                          />
                          <strong>Reemplazar plan completo</strong>
                          {' '}— las cuentas del plan actual que NO estén en este Excel serán eliminadas
                          {estadoPlan.tieneMovimientos && (
                            <span className="conta-import-reemplazar-warn">
                              {' '}(las cuentas con movimientos contables se conservarán)
                            </span>
                          )}
                        </label>
                      </div>
                    )}

                    {/* Auto-activar reemplazar si plan vacío (inicio desde cero) */}
                    {estadoPlan?.planVacio && importPC.reemplazar === false && (
                      // inicio desde cero: el reemplazar no aplica (no hay nada que borrar)
                      null
                    )}

                    <div className="conta-import-tabla-wrap">
                      <table className="conta-table conta-import-tabla">
                        <thead>
                          <tr>
                            <th>Fila</th>
                            <th>Código</th>
                            <th>Nombre</th>
                            <th>Tipo</th>
                            <th>Nivel</th>
                            <th>Mov.</th>
                            <th>Estado</th>
                          </tr>
                        </thead>
                        <tbody>
                          {importPC.preview.filas.map((f) => (
                            <tr key={f.fila} className={f.estado === 'error' ? 'conta-import-row-error' : ''}>
                              <td>{f.fila}</td>
                              <td><code>{f.codigo}</code></td>
                              <td>{f.estado === 'ok' ? f.data.nombre : f.nombre}</td>
                              <td>{f.estado === 'ok' ? f.data.tipo : '—'}</td>
                              <td>{f.estado === 'ok' ? f.data.nivel : '—'}</td>
                              <td>{f.estado === 'ok' ? (f.data.aceptaMovimiento ? 'Sí' : 'No') : '—'}</td>
                              <td>
                                {f.estado === 'ok'
                                  ? <span className="badge-ok">✓ OK</span>
                                  : <span className="badge-error" title={f.errores?.join(', ')}>✗ {f.errores?.[0]}</span>
                                }
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="conta-import-actions">
                      <button
                        className="btn-secondary"
                        onClick={() => setImportPC((p) => ({ ...p, preview: null, archivo: null, reemplazar: false }))}
                      >
                        ← Cambiar archivo
                      </button>
                      {importPC.preview.validos > 0 && (
                        <AccionEscritura
                          className="btn-primary"
                          onClick={ejecutarImportPlan}
                          disabled={importPC.loading}
                        >
                          {importPC.reemplazar
                            ? `Reemplazar plan (${importPC.preview.validos} cuentas)`
                            : `Importar ${importPC.preview.validos} cuenta${importPC.preview.validos !== 1 ? 's' : ''}`
                          }
                        </AccionEscritura>
                      )}
                    </div>
                  </div>
                )}

                {/* Paso 3: resultado */}
                {importPC.resultado && !importPC.loading && (
                  <div className="conta-import-resultado">
                    <div className="conta-import-resultado-ok">
                      ✅ {importPC.resultado.mensaje}
                    </div>
                    {importPC.resultado.data?.eliminadas > 0 && (
                      <div className="conta-import-resultado-info">
                        🗑 {importPC.resultado.data.eliminadas} cuentas del plan anterior eliminadas
                      </div>
                    )}
                    {importPC.resultado.data?.noEliminadas?.length > 0 && (
                      <div className="conta-import-resultado-warn">
                        <strong>⚠ {importPC.resultado.data.noEliminadas.length} cuentas conservadas</strong> (tienen movimientos contables):
                        <ul className="conta-import-errores-lista">
                          {importPC.resultado.data.noEliminadas.map((c, i) => (
                            <li key={i}>{c.codigo} — {c.nombre} ({c.razon})</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {importPC.resultado.data?.erroresDetalle?.length > 0 && (
                      <ul className="conta-import-errores-lista">
                        {importPC.resultado.data.erroresDetalle.map((e, i) => (
                          <li key={i}>Fila {e.fila} ({e.codigo}): {e.error}</li>
                        ))}
                      </ul>
                    )}
                    <AccionEscritura
                      className="btn-secondary"
                      onClick={() => setImportPC({ abierto: true, archivo: null, preview: null, loading: false, resultado: null, reemplazar: false })}
                    >
                      Importar otro archivo
                    </AccionEscritura>
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {subTabPlan === 'nueva-cuenta' && (
          <div className="conta-card">
            <h3>Plan de cuentas</h3>
            {/* Banner orientativo según estado del plan */}
            <div className="conta-note">
              {hayPlanBase ? (
                <p>
                  El plan de cuentas de esta empresa tiene <strong>{plan.length} cuentas</strong>. El contador puede editar,
                  ampliar o desactivar cuentas. Para añadir cuentas faltantes del catálogo AELA usa <strong>Cargar plan base AELA</strong>;
                  para actualizarlo use <strong>Sincronizar</strong>. Para el catálogo oficial de la Supercias (308 cuentas NIIF) use
                  los botones del Plan NIIF.
                </p>
              ) : (
                <div className="conta-plan-opciones-inicio">
                  <div className="conta-plan-opcion">
                    <strong>Plan base AELA</strong> — estructura simplificada (~88 cuentas). Ideal para PYMES, RIMPE y negocios pequeños.
                    <button className="btn-primary" onClick={() => instalarPlanBase(false)} disabled={instalandoPlanBase} style={{ marginLeft: 12 }}>
                      {instalandoPlanBase ? 'Instalando...' : 'Instalar plan AELA'}
                    </button>
                  </div>
                  <div className="conta-plan-opcion">
                    <strong>Plan NIIF Supercias</strong> — Catálogo Único de Cuentas oficial (308 cuentas). Para S.A. y Cía. Ltda. que reportan a la Superintendencia de Compañías.
                    <button className="btn-secondary" onClick={() => instalarPlanSupercias(false)} disabled={instalandoSupercias} style={{ marginLeft: 12 }}>
                      {instalandoSupercias ? 'Instalando...' : 'Instalar plan NIIF'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="conta-filters">
              <input
                placeholder="Buscar por código o nombre"
                value={planFiltros.q}
                onChange={(e) => setPlanFiltros((prev) => ({ ...prev, q: e.target.value }))}
              />
              <select value={planFiltros.tipo} onChange={(e) => setPlanFiltros((prev) => ({ ...prev, tipo: e.target.value }))}>
                <option value="">Todos los tipos</option>
                <option value="ACTIVO">ACTIVO</option>
                <option value="PASIVO">PASIVO</option>
                <option value="PATRIMONIO">PATRIMONIO</option>
                <option value="INGRESO">INGRESO</option>
                <option value="GASTO">GASTO</option>
                <option value="COSTO">COSTO</option>
              </select>
              <select value={planFiltros.activo} onChange={(e) => setPlanFiltros((prev) => ({ ...prev, activo: e.target.value }))}>
                <option value="todos">Todos</option>
                <option value="true">Activos</option>
                <option value="false">Inactivos</option>
              </select>
              <label className="conta-check-inline">
                <input
                  type="checkbox"
                  checked={planFiltros.soloMovimiento}
                  onChange={(e) => setPlanFiltros((prev) => ({ ...prev, soloMovimiento: e.target.checked }))}
                />
                Solo movimiento
              </label>
              <button className="btn-secondary" onClick={cargarPlan}>Filtrar</button>
              {hayPlanBase && (
                <>
                  <button type="button" className="btn-secondary plan-mas" aria-expanded={masPlan} onClick={() => setMasPlan((v) => !v)}>
                    {masPlan ? 'Menos ▴' : 'Más opciones ▾'}
                  </button>
                  <div className={`plan-acciones${masPlan ? ' abiertas' : ''}`}>
                  <AccionEscritura className="btn-secondary" onClick={() => instalarPlanBase(false)} disabled={instalandoPlanBase} title="Agrega cuentas AELA faltantes sin borrar las existentes">
                    {instalandoPlanBase ? 'Procesando...' : 'Cargar plan base AELA'}
                  </AccionEscritura>
                  <button className="btn-secondary" onClick={() => instalarPlanBase(true)} disabled={instalandoPlanBase} title="Actualiza nombres y estructura AELA base">
                    Sincronizar AELA
                  </button>
                  <button
                    onClick={restaurarPlanBase}
                    disabled={restaurandoPlanBase}
                    title="Elimina cuentas sin movimientos que no son del plan AELA y restaura el plan base completo"
                    className="btn-danger"
                  >
                    {restaurandoPlanBase ? 'Restaurando...' : '↩ Restaurar plan AELA'}
                  </button>
                  <button className="btn-secondary" onClick={() => instalarPlanSupercias(false)} disabled={instalandoSupercias} title="Agrega cuentas NIIF Supercias faltantes">
                    {instalandoSupercias ? 'Procesando...' : 'Cargar plan NIIF'}
                  </button>
                  <button className="btn-secondary" onClick={() => instalarPlanSupercias(true)} disabled={instalandoSupercias} title="Sincroniza con el catálogo oficial Supercias">
                    Sincronizar NIIF
                  </button>
                  </div>
                </>
              )}
            </div>

            {planLoading ? (
              <div className="conta-loading">Cargando plan de cuentas...</div>
            ) : (
              <>
              <div className="cuenta-barra">
                <span>Toque una cuenta para ver sus subcuentas.</span>
                <button type="button" className="btn-secondary" onClick={arbol.alternarTodo}>
                  {arbol.todo ? 'Contraer todo' : 'Desplegar todo'}
                </button>
              </div>
              <table className="conta-table plan-arbol" data-sin-tarjetas>
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Nombre</th>
                    <th>Tipo</th>
                    <th>Nivel</th>
                    <th>Mov.</th>
                    <th>Activo</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {arbol.filas(plan, Boolean(planFiltros.q || planFiltros.tipo || planFiltros.soloMovimiento || planFiltros.activo === 'false')).map((cuenta) => (
                    <tr key={cuenta.id} style={{ '--nivel': cuenta.nivel }}>
                      <td className="plan-codigo">{cuenta.codigo}</td>
                      <td><NombreCuenta fila={{ ...cuenta, codigo: cuenta.codigo, nombre: cuenta.nombre }} arbol={arbol}>{!cuenta.activo && <em className="cuenta-inactiva"> inactiva</em>}</NombreCuenta></td>
                      <td>{cuenta.tipo}</td>
                      <td>{cuenta.nivel}</td>
                      <td>{cuenta.aceptaMovimiento ? 'Sí' : 'No'}</td>
                      <td>{cuenta.activo ? 'Sí' : 'No'}</td>
                      <td>
                        <AccionEscritura className="btn-link" onClick={() => editarCuenta(cuenta)}>Editar</AccionEscritura>
                        <AccionEscritura className="btn-link danger" onClick={() => eliminarCuenta(cuenta.id)}>Eliminar</AccionEscritura>
                      </td>
                    </tr>
                  ))}
                  {plan.length === 0 && (
                    <tr><td colSpan="7" className="conta-empty">No hay cuentas para el filtro aplicado.</td></tr>
                  )}
                </tbody>
              </table>
              </>
            )}
          </div>
          )}
        </div>
      )}

      {tab === 'centros-costo' && (
        <div className="conta-tab-body">
          <div className="conta-card">
            <h3>{centroCostoForm.id ? 'Editar centro de costo' : 'Nuevo centro de costo'}</h3>
            <p className="conta-import-sub">
              Los centros de costo son una dimensión opcional que se puede asignar a cada línea de
              un asiento contable (ej. sucursal, departamento, proyecto) sin duplicar el plan de cuentas.
            </p>
            <form className="conta-form-grid" onSubmit={guardarCentroCosto}>
              <div>
                <label>Código</label>
                <input value={centroCostoForm.codigo} onChange={(e) => setCentroCostoForm((prev) => ({ ...prev, codigo: e.target.value }))} required />
              </div>
              <div>
                <label>Nombre</label>
                <input value={centroCostoForm.nombre} onChange={(e) => setCentroCostoForm((prev) => ({ ...prev, nombre: e.target.value }))} required />
              </div>
              <div className="full-width">
                <label>Descripción (opcional)</label>
                <input value={centroCostoForm.descripcion} onChange={(e) => setCentroCostoForm((prev) => ({ ...prev, descripcion: e.target.value }))} />
              </div>
              <div className="conta-check-row">
                <label><input type="checkbox" checked={centroCostoForm.activo} onChange={(e) => setCentroCostoForm((prev) => ({ ...prev, activo: e.target.checked }))} /> Activo</label>
              </div>
              <div className="conta-form-actions full-width">
                <AccionEscritura type="submit" className="btn-primary">{centroCostoForm.id ? 'Actualizar centro de costo' : 'Crear centro de costo'}</AccionEscritura>
                <button type="button" className="btn-secondary" onClick={limpiarCentroCostoForm}>Limpiar</button>
              </div>
            </form>
          </div>

          <div className="conta-card">
            <h3>Centros de costo</h3>
            {centrosCostoLoading ? (
              <div className="conta-loading">Cargando centros de costo...</div>
            ) : (
              <table className="conta-table">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Nombre</th>
                    <th>Descripción</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {centrosCosto.map((c) => (
                    <tr key={c.id}>
                      <td>{c.codigo}</td>
                      <td>{c.nombre}</td>
                      <td>{c.descripcion || '-'}</td>
                      <td>{c.activo ? 'Activo' : 'Inactivo'}</td>
                      <td>
                        <AccionEscritura className="btn-link" onClick={() => editarCentroCosto(c)}>Editar</AccionEscritura>
                        <AccionEscritura className="btn-link danger" onClick={() => eliminarCentroCosto(c.id)}>Eliminar</AccionEscritura>
                      </td>
                    </tr>
                  ))}
                  {centrosCosto.length === 0 && (
                    <tr><td colSpan="5" className="conta-empty">No hay centros de costo creados.</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'cierre' && (
        <div className="conta-tab-body">
          <div className="conta-card">
            <h3>Asiento inicial del período</h3>
            <form onSubmit={guardarAsientoInicial}>
              <div className="conta-form-grid">
                <div>
                  <label>Período (MM/YYYY)</label>
                  <input
                    value={asientoInicialForm.periodo}
                    onChange={(e) => setAsientoInicialForm((prev) => ({ ...prev, periodo: e.target.value }))}
                    onBlur={() => {
                      const normalizado = normalizarPeriodoMMYYYY(asientoInicialForm.periodo);
                      if (normalizado) {
                        setAsientoInicialForm((prev) => ({ ...prev, periodo: normalizado }));
                      }
                    }}
                    placeholder="03/2026"
                  />
                </div>
                <div>
                  <label>Fecha</label>
                  <input type="date" value={asientoInicialForm.fecha} onChange={(e) => setAsientoInicialForm((prev) => ({ ...prev, fecha: e.target.value }))} required />
                </div>
                <div className="full-width">
                  <label>Descripción</label>
                  <input value={asientoInicialForm.descripcion} onChange={(e) => setAsientoInicialForm((prev) => ({ ...prev, descripcion: e.target.value }))} placeholder="Asiento inicial" />
                </div>
              </div>

              <div className="conta-detail-box">
                <table className="conta-table">
                  <thead>
                    <tr>
                      <th>Cuenta</th>
                      <th>Descripción</th>
                      <th>Debe</th>
                      <th>Haber</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {asientoInicialForm.detalles.map((d, index) => (
                      <tr key={`ini-${index}`}>
                        <td>
                          <SelectorCuentaBuscable
                            cuentas={cuentasMovimiento}
                            value={d.cuentaId}
                            onChange={(id) => cambiarDetalleAsientoInicial(index, 'cuentaId', id)}
                          />
                        </td>
                        <td><input value={d.descripcion} onChange={(e) => cambiarDetalleAsientoInicial(index, 'descripcion', e.target.value)} /></td>
                        <td><input type="number" min="0" step="0.01" value={d.debe} onChange={(e) => cambiarDetalleAsientoInicial(index, 'debe', e.target.value)} /></td>
                        <td><input type="number" min="0" step="0.01" value={d.haber} onChange={(e) => cambiarDetalleAsientoInicial(index, 'haber', e.target.value)} /></td>
                        <td><button type="button" className="btn-link danger" onClick={() => quitarLineaInicial(index)}>Quitar</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="conta-form-actions">
                  <button type="button" className="btn-secondary" onClick={agregarLineaInicial}>+ Línea</button>
                  <span className={`conta-balance ${Number(totalDebeInicial.toFixed(2)) === Number(totalHaberInicial.toFixed(2)) ? 'ok' : 'warn'}`}>
                    Debe: {toMoney(totalDebeInicial)} | Haber: {toMoney(totalHaberInicial)}
                  </span>
                  <AccionEscritura type="submit" className="btn-primary">Registrar asiento inicial</AccionEscritura>
                </div>
              </div>
            </form>
          </div>

          <div className="conta-card">
            <h3>Estados financieros y consultas</h3>

            {/* Filtros */}
            <div className="conta-filters-labeled">
              <div className="conta-filter-field">
                <label>Período (MM/YYYY)</label>
                <input
                  placeholder="01/2025"
                  value={estadosFiltros.periodo}
                  onChange={(e) => setEstadosFiltros((prev) => ({ ...prev, periodo: e.target.value }))}
                  onBlur={() => {
                    const normalizado = normalizarPeriodoMMYYYY(estadosFiltros.periodo);
                    if (normalizado) setEstadosFiltros((prev) => ({ ...prev, periodo: normalizado }));
                  }}
                />
              </div>
              <div className="conta-filter-field">
                <label>Desde</label>
                <input type="date" value={estadosFiltros.desde} onChange={(e) => setEstadosFiltros((prev) => ({ ...prev, desde: e.target.value }))} />
              </div>
              <div className="conta-filter-field">
                <label>Hasta</label>
                <input type="date" value={estadosFiltros.hasta} onChange={(e) => setEstadosFiltros((prev) => ({ ...prev, hasta: e.target.value }))} />
              </div>
              <div className="conta-filter-field">
                <label>Corte Balance</label>
                <input type="date" value={estadosFiltros.fechaBalance} onChange={(e) => setEstadosFiltros((prev) => ({ ...prev, fechaBalance: e.target.value }))} />
              </div>
            </div>
            <div className="conta-filters" style={{ marginBottom: 12 }}>
              <button className="btn-secondary" onClick={cargarEstadosFinancieros}>Actualizar estados</button>
              <button className="btn-secondary" onClick={() => descargarReporteContable('estados', 'csv', estadosFiltros)}>Exportar CSV</button>
              <button className="btn-secondary" onClick={() => descargarReporteContable('estados', 'pdf', estadosFiltros)}>PDF (resumen)</button>
              <button className="btn-secondary" onClick={() => descargarReporteContable('balance-general', 'pdf', { fecha: estadosFiltros.fechaBalance })} title="Detalle completo del Estado de Situación Financiera, con línea de firma para Gerente y Contador">
                📄 Balance General (para firmar)
              </button>
            </div>

            {/* KPIs rápidos */}
            <div className="conta-kpis conta-kpis-compact" style={{ marginBottom: 12 }}>
              <div className="conta-kpi"><span>Total Activos</span><strong>{toMoney(balanceGeneral?.totalActivos)}</strong></div>
              <div className="conta-kpi"><span>Total Pasivos</span><strong>{toMoney(balanceGeneral?.totalPasivos)}</strong></div>
              <div className="conta-kpi"><span>Patrimonio Neto</span><strong>{toMoney(balanceGeneral?.totalPatrimonioNeto)}</strong></div>
              <div className="conta-kpi"><span>Resultado Ejercicio</span><strong>{toMoney(balanceGeneral?.resultadoEjercicio ?? estadoResultados?.utilidad)}</strong></div>
              <div className={`conta-kpi ${balanceGeneral?.balanceado ? '' : 'conta-kpi-warn'}`}><span>Balanceado</span><strong>{balanceGeneral?.balanceado ? 'Sí' : 'No'}</strong></div>
            </div>

            {/* Sub-tabs de estados */}
            <MenuSecciones>
              <div className="conta-subtab-nav">
                <button className={`conta-subtab${cierreSubTab === 'situacion'    ? ' active' : ''}`} onClick={() => setCierreSubTab('situacion')}>Estado de Situación Financiera</button>
                <button className={`conta-subtab${cierreSubTab === 'resultados'   ? ' active' : ''}`} onClick={() => setCierreSubTab('resultados')}>Estado de Resultados</button>
                <button className={`conta-subtab${cierreSubTab === 'comprobacion' ? ' active' : ''}`} onClick={() => setCierreSubTab('comprobacion')}>Balance de Comprobación</button>
                <button className={`conta-subtab${cierreSubTab === 'flujo'        ? ' active' : ''}`} onClick={() => setCierreSubTab('flujo')}>Flujo de Efectivo</button>
                <button className={`conta-subtab${cierreSubTab === 'patrimonio'   ? ' active' : ''}`} onClick={() => setCierreSubTab('patrimonio')}>Cambios en el Patrimonio</button>
                <button className={`conta-subtab${cierreSubTab === 'notas'       ? ' active' : ''}`} onClick={() => setCierreSubTab('notas')}>Notas a los EEFF</button>
              </div>
            </MenuSecciones>

            {cierreLoading ? (
              <div className="conta-loading">Procesando estados...</div>
            ) : (
              <>
                {['situacion', 'resultados', 'comprobacion'].includes(cierreSubTab) && (
                  <div className="cuenta-barra">
                    <span>Toque una cuenta para ver sus subcuentas.</span>
                    <button type="button" className="btn-secondary" onClick={arbol.alternarTodo}>
                      {arbol.todo ? 'Contraer todo' : 'Desplegar todo'}
                    </button>
                  </div>
                )}
                {/* ── Estado de Situación Financiera ── */}
                {cierreSubTab === 'situacion' && (
                  <table className="conta-table conta-table-estados">
                    <thead>
                      <tr><th>Cuenta</th><th className="text-right">Débito</th><th className="text-right">Crédito</th><th className="text-right">Saldo</th></tr>
                    </thead>
                    <tbody>
                      {/* ACTIVO */}
                      {arbol.filas(balanceGeneral?.activos).map((f) => (
                        <tr key={f.id} className={f.esGrupo ? 'fila-grupo' : 'fila-hoja'} style={{ '--nivel': f.nivel }}>
                          <td className="col-cuenta"><NombreCuenta fila={f} arbol={arbol} /></td>
                          <td className="text-right">{f.totalDebe ? toMoney(f.totalDebe) : ''}</td>
                          <td className="text-right">{f.totalHaber ? toMoney(f.totalHaber) : ''}</td>
                          <td className="text-right saldo-col">{toMoney(f.saldo)}</td>
                        </tr>
                      ))}
                      {/* PASIVO */}
                      {arbol.filas(balanceGeneral?.pasivos).map((f) => (
                        <tr key={f.id} className={f.esGrupo ? 'fila-grupo' : 'fila-hoja'} style={{ '--nivel': f.nivel }}>
                          <td className="col-cuenta"><NombreCuenta fila={f} arbol={arbol} /></td>
                          <td className="text-right">{f.totalDebe ? toMoney(f.totalDebe) : ''}</td>
                          <td className="text-right">{f.totalHaber ? toMoney(f.totalHaber) : ''}</td>
                          <td className="text-right saldo-col">{toMoney(f.saldo)}</td>
                        </tr>
                      ))}
                      {/* PATRIMONIO */}
                      {arbol.filas(balanceGeneral?.patrimonio).map((f) => (
                        <tr key={f.id} className={f.esGrupo ? 'fila-grupo' : 'fila-hoja'} style={{ '--nivel': f.nivel }}>
                          <td className="col-cuenta"><NombreCuenta fila={f} arbol={arbol} /></td>
                          <td className="text-right">{f.totalDebe ? toMoney(f.totalDebe) : ''}</td>
                          <td className="text-right">{f.totalHaber ? toMoney(f.totalHaber) : ''}</td>
                          <td className="text-right saldo-col">{toMoney(f.saldo)}</td>
                        </tr>
                      ))}
                      {/* Resultado del Ejercicio (virtual) */}
                      {balanceGeneral?.resultadoEjercicio !== undefined && (
                        <tr className="fila-resultado-ejercicio">
                          <td className="col-cuenta"><span className="cuenta-indent" style={{ '--nivel': 2 }}>Ganancia/Pérdida Neta del Período</span></td>
                          <td className="text-right"></td>
                          <td className="text-right"></td>
                          <td className="text-right saldo-col">{toMoney(balanceGeneral.resultadoEjercicio)}</td>
                        </tr>
                      )}
                      {/* Total PASIVO + PATRIMONIO */}
                      <tr className="fila-total-final">
                        <td><strong>PASIVO + PATRIMONIO NETO</strong></td>
                        <td></td><td></td>
                        <td className="text-right"><strong>{toMoney((balanceGeneral?.totalPasivos || 0) + ((balanceGeneral?.totalPatrimonioNeto ?? balanceGeneral?.totalPatrimonio) || 0))}</strong></td>
                      </tr>
                    </tbody>
                  </table>
                )}

                {/* ── Estado de Resultados ── */}
                {cierreSubTab === 'resultados' && (
                  <table className="conta-table conta-table-estados">
                    <thead>
                      <tr><th>Cuenta</th><th className="text-right">Débito</th><th className="text-right">Crédito</th><th className="text-right">Saldo</th></tr>
                    </thead>
                    <tbody>
                      {arbol.filas(estadoResultados?.filas || estadoResultados?.tabla).map((f) => (
                        <tr key={f.id} className={f.esGrupo ? 'fila-grupo' : 'fila-hoja'} style={{ '--nivel': f.nivel }}>
                          <td className="col-cuenta"><NombreCuenta fila={f} arbol={arbol} /></td>
                          <td className="text-right">{f.totalDebe ? toMoney(f.totalDebe) : ''}</td>
                          <td className="text-right">{f.totalHaber ? toMoney(f.totalHaber) : ''}</td>
                          <td className="text-right saldo-col">{toMoney(f.saldo)}</td>
                        </tr>
                      ))}
                      {/* Ganancia Neta del Período */}
                      <tr className="fila-resultado-ejercicio">
                        <td className="col-cuenta"><strong>GANANCIA NETA DEL PERÍODO</strong></td>
                        <td className="text-right"></td>
                        <td className="text-right"></td>
                        <td className="text-right saldo-col"><strong>{toMoney(estadoResultados?.gananciaNetaPeriodo ?? estadoResultados?.utilidad)}</strong></td>
                      </tr>
                    </tbody>
                  </table>
                )}

                {/* ── Balance de Comprobación ── */}
                {cierreSubTab === 'comprobacion' && (
                  <>
                    <div className="conta-kpis conta-kpis-compact" style={{ marginBottom: 8 }}>
                      <div className="conta-kpi"><span>Total Débito</span><strong>{toMoney(balance?.resumen?.totalDebe)}</strong></div>
                      <div className="conta-kpi"><span>Total Crédito</span><strong>{toMoney(balance?.resumen?.totalHaber)}</strong></div>
                    </div>
                    <table className="conta-table conta-table-estados">
                      <thead>
                        <tr><th>Cuenta</th><th className="text-right">Débito</th><th className="text-right">Crédito</th><th className="text-right">Saldo</th></tr>
                      </thead>
                      <tbody>
                        {arbol.filas(balance?.filas || balance?.tabla).map((f) => (
                          <tr key={f.id} className={f.esGrupo ? 'fila-grupo' : 'fila-hoja'} style={{ '--nivel': f.nivel }}>
                            <td className="col-cuenta"><NombreCuenta fila={f} arbol={arbol} /></td>
                            <td className="text-right">{f.totalDebe ? toMoney(f.totalDebe) : ''}</td>
                            <td className="text-right">{f.totalHaber ? toMoney(f.totalHaber) : ''}</td>
                            <td className="text-right saldo-col">{toMoney(f.saldo)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}

                {/* ── Estado de Flujo de Efectivo ── */}
                {cierreSubTab === 'flujo' && (
                  <>
                    <div className="conta-note" style={{ marginBottom: 12 }}>
                      <p>Método indirecto: parte de la utilidad neta del período y la ajusta por
                      cambios en capital de trabajo, activos fijos y financiamiento. Calculado a
                      partir de las variaciones del Estado de Situación Financiera entre el inicio
                      y el fin del rango seleccionado (usa los mismos filtros de fecha de arriba).</p>
                    </div>
                    {flujoEfectivo && !flujoEfectivo.cuadra && (
                      <div className="conta-warning" style={{ marginBottom: 12 }}>
                        ⚠ El flujo calculado (${toMoney(flujoEfectivo.flujoNetoCalculado)}) no coincide
                        con la variación real de efectivo (${toMoney(flujoEfectivo.variacionEfectivoReal)}).
                        Puede deberse a un plan de cuentas importado que no usa los nombres estándar
                        "ACTIVO CORRIENTE"/"NO CORRIENTE" — revise con su contador antes de usar este reporte.
                      </div>
                    )}
                    <div className="conta-kpis conta-kpis-compact" style={{ marginBottom: 12 }}>
                      <div className="conta-kpi"><span>Efectivo Inicial</span><strong>{toMoney(flujoEfectivo?.efectivoInicial)}</strong></div>
                      <div className="conta-kpi"><span>Efectivo Final</span><strong>{toMoney(flujoEfectivo?.efectivoFinal)}</strong></div>
                      <div className={`conta-kpi ${flujoEfectivo?.cuadra ? '' : 'conta-kpi-warn'}`}><span>Cuadra</span><strong>{flujoEfectivo?.cuadra ? 'Sí' : 'No'}</strong></div>
                    </div>
                    <table className="conta-table conta-table-estados">
                      <thead>
                        <tr><th>Concepto</th><th className="text-right">Valor</th></tr>
                      </thead>
                      <tbody>
                        <tr className="fila-grupo"><td colSpan={2}>ACTIVIDADES DE OPERACIÓN</td></tr>
                        <tr className="fila-hoja"><td className="col-cuenta"><span className="cuenta-indent" style={{ '--nivel': 2 }}>Utilidad neta del período</span></td><td className="text-right saldo-col">{toMoney(flujoEfectivo?.operacion?.utilidadNeta)}</td></tr>
                        <tr className="fila-hoja"><td className="col-cuenta"><span className="cuenta-indent" style={{ '--nivel': 2 }}>Variación cuentas por cobrar e inventario</span></td><td className="text-right saldo-col">{toMoney(flujoEfectivo?.operacion?.variacionCuentasPorCobrarEInventario)}</td></tr>
                        <tr className="fila-hoja"><td className="col-cuenta"><span className="cuenta-indent" style={{ '--nivel': 2 }}>Variación cuentas por pagar</span></td><td className="text-right saldo-col">{toMoney(flujoEfectivo?.operacion?.variacionCuentasPorPagar)}</td></tr>
                        <tr className="fila-total-final"><td><strong>Efectivo neto de operación</strong></td><td className="text-right"><strong>{toMoney(flujoEfectivo?.operacion?.total)}</strong></td></tr>

                        <tr className="fila-grupo"><td colSpan={2}>ACTIVIDADES DE INVERSIÓN</td></tr>
                        <tr className="fila-hoja"><td className="col-cuenta"><span className="cuenta-indent" style={{ '--nivel': 2 }}>Variación de activo fijo</span></td><td className="text-right saldo-col">{toMoney(flujoEfectivo?.inversion?.variacionActivoFijo)}</td></tr>
                        <tr className="fila-total-final"><td><strong>Efectivo neto de inversión</strong></td><td className="text-right"><strong>{toMoney(flujoEfectivo?.inversion?.total)}</strong></td></tr>

                        <tr className="fila-grupo"><td colSpan={2}>ACTIVIDADES DE FINANCIAMIENTO</td></tr>
                        <tr className="fila-hoja"><td className="col-cuenta"><span className="cuenta-indent" style={{ '--nivel': 2 }}>Variación deuda a largo plazo</span></td><td className="text-right saldo-col">{toMoney(flujoEfectivo?.financiamiento?.variacionDeudaLargoPlazo)}</td></tr>
                        <tr className="fila-hoja"><td className="col-cuenta"><span className="cuenta-indent" style={{ '--nivel': 2 }}>Variación de patrimonio (capital, dividendos)</span></td><td className="text-right saldo-col">{toMoney(flujoEfectivo?.financiamiento?.variacionPatrimonio)}</td></tr>
                        <tr className="fila-total-final"><td><strong>Efectivo neto de financiamiento</strong></td><td className="text-right"><strong>{toMoney(flujoEfectivo?.financiamiento?.total)}</strong></td></tr>

                        <tr className="fila-resultado-ejercicio"><td><strong>FLUJO NETO DE EFECTIVO DEL PERÍODO</strong></td><td className="text-right"><strong>{toMoney(flujoEfectivo?.flujoNetoCalculado)}</strong></td></tr>
                      </tbody>
                    </table>
                  </>
                )}

                {/* ── Estado de Cambios en el Patrimonio ── */}
                {cierreSubTab === 'patrimonio' && (
                  <>
                    <div className="conta-note" style={{ marginBottom: 12 }}>
                      <p>Una fila por cada cuenta de patrimonio con saldo (capital, reservas,
                      resultados acumulados) — saldo al inicio y fin del rango seleccionado.
                      La utilidad neta del período se muestra aparte porque hoy no se traslada
                      automáticamente a patrimonio (no hay cierre de ejercicio anual todavía).</p>
                    </div>
                    <div className="conta-kpis conta-kpis-compact" style={{ marginBottom: 12 }}>
                      <div className="conta-kpi"><span>Patrimonio Inicial</span><strong>{toMoney(cambiosPatrimonio?.totalInicial)}</strong></div>
                      <div className="conta-kpi"><span>Patrimonio Final</span><strong>{toMoney(cambiosPatrimonio?.totalFinal)}</strong></div>
                      <div className="conta-kpi"><span>Utilidad Neta del Período (sin trasladar)</span><strong>{toMoney(cambiosPatrimonio?.utilidadNetaPeriodo)}</strong></div>
                    </div>
                    <table className="conta-table conta-table-estados estados-patrimonio">
                      <thead>
                        <tr><th>Cuenta</th><th className="text-right">Saldo Inicial</th><th className="text-right">Movimiento</th><th className="text-right">Saldo Final</th></tr>
                      </thead>
                      <tbody>
                        {(cambiosPatrimonio?.componentes || []).map((c) => (
                          <tr key={c.codigo} className="fila-hoja">
                            <td className="col-cuenta"><span className="conta-cod">{c.codigo}</span> {c.nombre}</td>
                            <td className="text-right">{toMoney(c.saldoInicial)}</td>
                            <td className="text-right">{toMoney(c.movimientoPeriodo)}</td>
                            <td className="text-right saldo-col">{toMoney(c.saldoFinal)}</td>
                          </tr>
                        ))}
                        {(cambiosPatrimonio?.componentes || []).length === 0 && (
                          <tr><td colSpan={4} className="conta-empty">Sin movimientos de patrimonio en el rango seleccionado</td></tr>
                        )}
                        <tr className="fila-total-final">
                          <td><strong>TOTAL PATRIMONIO</strong></td>
                          <td className="text-right"><strong>{toMoney(cambiosPatrimonio?.totalInicial)}</strong></td>
                          <td className="text-right"><strong>{toMoney(cambiosPatrimonio?.totalMovimiento)}</strong></td>
                          <td className="text-right"><strong>{toMoney(cambiosPatrimonio?.totalFinal)}</strong></td>
                        </tr>
                      </tbody>
                    </table>
                  </>
                )}

                {/* ── Notas a los EEFF ── */}
                {cierreSubTab === 'notas' && (
                  <>
                    <div className="conta-note" style={{ marginBottom: 12 }}>
                      <p>Texto libre que acompaña al paquete de estados financieros (entidad y
                      actividades, políticas contables, detalle de rubros, contingencias, hechos
                      posteriores, etc.). Se numeran por año fiscal y se agregan como apéndice al
                      final del PDF de "Balance General (para firmar)" cuando la fecha de corte
                      cae en ese año.</p>
                    </div>
                    <div className="conta-filters" style={{ marginBottom: 12 }}>
                      <label>Año fiscal</label>
                      <input type="number" value={notasAnio} onChange={(e) => setNotasAnio(e.target.value)} style={{ maxWidth: 120 }} />
                      {!notaForm && (
                        <AccionEscritura className="btn-secondary" onClick={() => setNotaForm({ numero: siguienteNumeroNota(), titulo: '', contenido: '' })}>
                          + Nueva nota
                        </AccionEscritura>
                      )}
                    </div>

                    {notaForm && (
                      <div className="conta-card" style={{ marginBottom: 16 }}>
                        <h4>{notaForm.id ? `Editar Nota ${notaForm.numero}` : 'Nueva nota'}</h4>
                        <div className="conta-form-grid">
                          <div style={{ maxWidth: 100 }}>
                            <label>Número</label>
                            <input type="number" value={notaForm.numero} onChange={(e) => setNotaForm({ ...notaForm, numero: parseInt(e.target.value) || 0 })} />
                          </div>
                          <div style={{ flex: 1 }}>
                            <label>Título</label>
                            <input type="text" value={notaForm.titulo} onChange={(e) => setNotaForm({ ...notaForm, titulo: e.target.value })} placeholder="Ej: Entidad y actividades" />
                          </div>
                        </div>
                        <div style={{ marginTop: 8 }}>
                          <label>Contenido</label>
                          <textarea
                            rows={6}
                            value={notaForm.contenido}
                            onChange={(e) => setNotaForm({ ...notaForm, contenido: e.target.value })}
                            placeholder="Redacción de la nota..."
                            style={{ width: '100%' }}
                          />
                        </div>
                        <div className="conta-form-actions" style={{ marginTop: 8 }}>
                          <button className="btn-secondary" onClick={() => setNotaForm(null)}>Cancelar</button>
                          <AccionEscritura className="btn-primary" disabled={guardandoNota} onClick={guardarNota}>
                            {guardandoNota ? 'Guardando...' : 'Guardar nota'}
                          </AccionEscritura>
                        </div>
                      </div>
                    )}

                    {notasEEFF.length === 0 ? (
                      <div className="conta-empty">Sin notas para el año {notasAnio}</div>
                    ) : (
                      notasEEFF.map((n) => (
                        <div key={n.id} className="conta-card" style={{ marginBottom: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                            <h4 style={{ margin: 0 }}>Nota {n.numero} — {n.titulo}</h4>
                            <div className="conta-form-actions">
                              <AccionEscritura className="btn-secondary" onClick={() => setNotaForm({ id: n.id, numero: n.numero, titulo: n.titulo, contenido: n.contenido })}>Editar</AccionEscritura>
                              <AccionEscritura className="btn-danger-outline" onClick={() => eliminarNota(n)}>Eliminar</AccionEscritura>
                            </div>
                          </div>
                          <p style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{n.contenido}</p>
                        </div>
                      ))
                    )}
                  </>
                )}
              </>
            )}
          </div>

          <div className="conta-card">
            <h3>⚠️ Cierre de ejercicio anual</h3>
            <p className="conta-import-sub">
              Genera el asiento definitivo que deja en cero las cuentas de ingresos, gastos y
              costos del año elegido y traslada el resultado neto a patrimonio. Acción irreversible
              con un botón — el asiento queda bloqueado, solo se revierte anulándolo manualmente.
            </p>
            <div className="conta-form-grid">
              <div>
                <label>Año a cerrar</label>
                <input type="number" value={anioCierre} onChange={(e) => setAnioCierre(e.target.value)} style={{ maxWidth: 140 }} />
              </div>
              <div className="conta-form-actions" style={{ alignItems: 'flex-end' }}>
                <button className="btn-danger-outline" disabled={cerrandoEjercicio} onClick={cerrarEjercicioAnual}>
                  {cerrandoEjercicio ? 'Cerrando...' : `🔒 Cerrar ejercicio ${anioCierre}`}
                </button>
              </div>
            </div>
          </div>

          <div className="conta-card">
            <h3>📂 Apertura del ejercicio siguiente</h3>
            <p className="conta-import-sub">
              Traslada el resultado del ejercicio ya cerrado a la cuenta de patrimonio "Resultados/Ganancias
              Acumuladas", automatizando el paso que hasta ahora había que hacer a mano después de cerrar.
            </p>
            <div className="conta-form-grid">
              <div>
                <label>Año a abrir</label>
                <input type="number" value={anioApertura} onChange={(e) => setAnioApertura(e.target.value)} style={{ maxWidth: 140 }} />
              </div>
              <div className="conta-form-actions" style={{ alignItems: 'flex-end' }}>
                <button className="btn-danger-outline" disabled={abriendoEjercicio} onClick={abrirEjercicioSiguiente}>
                  {abriendoEjercicio ? 'Abriendo...' : `📂 Abrir ejercicio ${anioApertura}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ContabilidadHub;

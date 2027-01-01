import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { descargarCsv } from '../../utils/exportCsv';
import { IcEditar, IcEliminar } from '../../utils/icons';
import { adivinarUnidadesDesdeNombre } from '../../utils/adivinarPaquete';
import { CODIGOS_MATERIALES_CONSTRUCCION, materialConstruccionPorCodigo } from '../../utils/catalogosSri';
import { Link, useSearchParams } from 'react-router-dom';
import { comprimirImagenMenu } from '../../utils/imagenMenu';
import DropZone from '../shared/DropZone';
import BotonEscaner from '../shared/BotonEscaner';
import RegistrarSeriesProducto from '../Equipos/RegistrarSeriesProducto';
import StockPorSucursal from './StockPorSucursal';
import { useLectorCodigo } from '../../context/useLectorCodigo';
import { campoDestinoLector, NOMBRE_CAMPO_CODIGO as NOMBRE_CAMPO } from '../../utils/lectorProducto';
import { nombreMovimiento, sentidoMovimiento } from '../../utils/movimientosInventario';
import { normalizarDecimal } from '../../utils/formato';
import { formatFechaHora } from '../../utils/fecha';
import './GestionProductos.css';
import MenuSecciones from '../Layout/MenuSecciones';

const FORM_INICIAL = {
  id: null,
  codigoPrincipal: '',
  codigoAuxiliar: '',
  nombre: '',
  precioUnitario: '',
  costoUnitario: '',
  tarifaIva: 15,
  actividadTuristica: '',
  unidadMedida: 'UND',
  inventariable: false,
  stockActual: '0',
  stockMinimo: '0',
  unidadesPorPaquete: '1',
  nombrePaquete: '',
  precioPaquete: '',
  infoAdicional: '',
  activo: true,
  categoriaMenu: '',
  descripcionMenu: '',
  imagenMenuUrl: '',
  visibleEnMenu: false,
  ordenMenu: 0,
  controlSerie: false,
  equipoTipoId: '',
};

const MOVIMIENTO_INICIAL = {
  productoId: '',
  tipo: 'ENTRADA',
  cantidad: '',
  referencia: '',
  observacion: '',
  costoUnitario: '',
  sucursalId: '', // Sucursales fase 3: vacío = la sucursal de la caja de este equipo
};

export default function GestionProductos({ initialTab = 'catalogo' }) {
  const { sistema, recargarSistema } = useAuth();
  const [tab, setTab] = useState(initialTab);
  const [masInventario, setMasInventario] = useState(false);
  const [productos, setProductos] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [movimientos, setMovimientos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [guardandoMovimiento, setGuardandoMovimiento] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  // /productos?nuevo=<código>: viene del aviso "Crear producto" de POS, factura, compras…
  const [searchParams, setSearchParams] = useSearchParams();
  const codigoNuevoUrl = searchParams.get('nuevo');
  const [form, setForm] = useState(() => (codigoNuevoUrl ? { ...FORM_INICIAL, codigoPrincipal: codigoNuevoUrl.slice(0, 50) } : FORM_INICIAL));
  // Campo de código que llenan la cámara o el celular (null = automático).
  const [campoLector, setCampoLector] = useState(null);
  const [movimientoForm, setMovimientoForm] = useState(MOVIMIENTO_INICIAL);
  const [archivoExcel, setArchivoExcel] = useState(null);
  const [archivoXml, setArchivoXml] = useState(null);
  const [claveAcceso, setClaveAcceso] = useState('');
  const [registrarEntradaInventario, setRegistrarEntradaInventario] = useState(true);
  const [margenUtilidad, setMargenUtilidad] = useState(''); // % de utilidad para importación XML
  const [importando, setImportando] = useState(false);
  const [resultadoImportacion, setResultadoImportacion] = useState(null);
  const [exportandoInv, setExportandoInv] = useState(false);
  const [exportandoInvExcel, setExportandoInvExcel] = useState(false);
  const [modalProducto,   setModalProducto]   = useState(() => Boolean(codigoNuevoUrl));
  const [modalMovimiento, setModalMovimiento] = useState(false);
  // Fusionar productos duplicados (2026-09-15)
  const [modalFusion, setModalFusion] = useState(null); // producto origen (duplicado) o null
  const [fusionBusqueda, setFusionBusqueda] = useState('');
  const [fusionResultados, setFusionResultados] = useState([]);
  const [fusionBuscando, setFusionBuscando] = useState(false);
  const [fusionDestino, setFusionDestino] = useState(null);
  const [fusionUnidades, setFusionUnidades] = useState('1');
  const [fusionEnviando, setFusionEnviando] = useState(false);
  const [fusionCandidatos, setFusionCandidatos] = useState([]);
  const [fusionCargandoCandidatos, setFusionCargandoCandidatos] = useState(false);
  const [fusionSugerencia, setFusionSugerencia] = useState(1);
  const [modalEliminarInv, setModalEliminarInv] = useState(false);
  const [eliminarProductosInv, setEliminarProductosInv] = useState(false);
  const [eliminandoInv, setEliminandoInv] = useState(false);
  // Lista — paginación
  const [listPage,    setListPage]    = useState(1);
  const [listPerPage, setListPerPage] = useState(15);
  // Movimientos — filtro + paginación
  const [movPage,       setMovPage]       = useState(1);
  const [movPerPage]                      = useState(10);
  const [movFiltroTipo, setMovFiltroTipo] = useState('');
  // Filtro por producto: la lista general trae solo los últimos 200
  // movimientos MEZCLADOS entre todos los productos — insuficiente para ver
  // el historial completo de uno solo si hay mucho movimiento. Al filtrar
  // se pide directo al backend con ese productoId (soportado desde antes,
  // solo no estaba expuesto en esta UI).
  const [movFiltroProducto, setMovFiltroProducto] = useState(null); // { id, nombre } | null
  const [movimientosProducto, setMovimientosProducto] = useState(null); // null = sin filtro activo
  const [cargandoMovProducto, setCargandoMovProducto] = useState(false);
  const busquedaInicial = useRef(busqueda);

  const inventarioActivo = Boolean(sistema?.inventarioHabilitado);
  // Sucursales fase 3: stock por sucursal y transferencias.
  const porSucursal = inventarioActivo && Boolean(sistema?.sucursalesHabilitado);
  const [sucursalesInv, setSucursalesInv] = useState([]);
  useEffect(() => {
    if (!porSucursal) return;
    api.get('/inventario/stock-sucursales', { params: { limit: 1 } })
      .then(({ data }) => setSucursalesInv((data?.data?.sucursales || []).filter((s) => s.activo)))
      .catch(() => setSucursalesInv([]));
  }, [porSucursal]);
  // Módulo Equipos (fase 1): productos que se venden por unidad con IMEI/serie.
  const equiposActivo = Boolean(sistema?.equiposHabilitado);
  const [tiposEquipo, setTiposEquipo] = useState([]);
  // Registrar los IMEI/series del stock existente de un producto.
  const [seriesProductoId, setSeriesProductoId] = useState(null);
  const cerrarSeries = useCallback(() => setSeriesProductoId(null), []);
  useEffect(() => {
    if (!equiposActivo) return undefined;
    let vivo = true;
    api.get('/equipos/tipos')
      .then((r) => { if (vivo) setTiposEquipo((r.data?.data || []).filter((t) => t.activo !== false)); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [equiposActivo]);

  const cargar = useCallback(async ({ busquedaActual = '' } = {}) => {
    setCargando(true);
    try {
      const consultas = [
        api.get('/productos', { params: { busqueda: busquedaActual, limit: 200 } }),
        api.get('/productos/resumen'),
      ];

      if (inventarioActivo) {
        // El mismo cuadro "Buscar por código o nombre" de arriba también
        // filtra esta lista — antes solo afectaba Catálogo/Lista, dando la
        // impresión de que "Actualizar" no hacía nada en Movimientos.
        consultas.push(api.get('/inventario/movimientos', { params: { limit: 200, busqueda: busquedaActual || undefined } }));
      }

      const [productosRes, resumenRes, movimientosRes] = await Promise.all(consultas);
      setProductos(productosRes.data?.data || []);
      setResumen(resumenRes.data?.data || null);
      setMovimientos(movimientosRes?.data?.data || []);
      // Una búsqueda general nueva tiene prioridad sobre el filtro de "ver
      // historial completo de un producto" (si había uno activo, quedaría
      // mostrando datos viejos e ignorando la búsqueda recién hecha).
      if (busquedaActual) { setMovFiltroProducto(null); setMovimientosProducto(null); }
    } catch (error) {
      toast.error(error.response?.data?.mensaje || error.response?.data?.error || 'No se pudo cargar productos');
    } finally {
      setCargando(false);
    }
  }, [inventarioActivo]);

  useEffect(() => {
    cargar({ busquedaActual: busquedaInicial.current });
  }, [cargar]);

  const productosInventariables = useMemo(
    () => productos.filter((item) => item.inventariable),
    [productos],
  );

  const limpiarForm = () => { setForm(FORM_INICIAL); setCampoLector(null); };

  // Quitar ?nuevo= de la dirección una vez abierto el formulario.
  useEffect(() => {
    if (searchParams.get('nuevo')) {
      setSearchParams((p) => { p.delete('nuevo'); return p; }, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const abrirNuevoConCodigo = (codigo) => {
    setForm({ ...FORM_INICIAL, codigoPrincipal: String(codigo || '').slice(0, 50) });
    setCampoLector(null);
    setModalProducto(true);
  };

  /** Busca otro producto que ya use ese código (principal o auxiliar). */
  const productoConCodigo = async (codigo, exceptoId) => {
    const r = await api.get('/productos/buscar', { params: { q: codigo } });
    const buscado = codigo.toUpperCase();
    return (r.data?.data || []).find((p) => p.id !== exceptoId
      && [p.codigoPrincipal, p.codigoAuxiliar].some((c) => String(c || '').trim().toUpperCase() === buscado)) || null;
  };

  /** Pone un código leído (cámara o celular) en el campo indicado del formulario. */
  const ponerCodigoLeido = async (campo, valor) => {
    const codigo = String(valor || '').trim().slice(0, 50);
    if (!codigo) return;
    setForm((prev) => ({ ...prev, [campo]: codigo }));
    try {
      const otro = await productoConCodigo(codigo, form.id);
      if (otro) toast(`Atención: el código ${codigo} ya lo usa "${otro.nombre}".`, { icon: '⚠️', duration: 6000 });
      else toast.success(`${NOMBRE_CAMPO[campo]}: ${codigo}`);
    } catch { /* sin verificación: el backend valida al guardar */ }
  };

  // Celular vinculado (📱 Lector celular):
  //  - con el formulario abierto, llena el código principal o el auxiliar;
  //  - con el formulario cerrado, busca el producto o abre "Nuevo producto" con ese código.
  useLectorCodigo(async (valor) => {
    const codigo = String(valor || '').trim();
    if (!codigo) return;
    if (modalProducto) { ponerCodigoLeido(campoDestinoLector(form, campoLector), codigo); return; }
    try {
      const existente = await productoConCodigo(codigo);
      if (existente) {
        setTab('catalogo');
        setBusqueda(codigo);
        cargar({ busquedaActual: codigo });
        toast.success(`Ya existe: ${existente.nombre}`);
      } else {
        abrirNuevoConCodigo(codigo);
        toast(`Código ${codigo} nuevo: complete los datos del producto.`, { icon: '🆕' });
      }
    } catch {
      abrirNuevoConCodigo(codigo);
    }
  });

  const editarProducto = (producto) => {
    setForm({
      id: producto.id,
      codigoPrincipal: producto.codigoPrincipal || '',
      codigoAuxiliar: producto.codigoAuxiliar || '',
      nombre: producto.nombre || '',
      precioUnitario: producto.precioUnitario,
      costoUnitario: producto.costoUnitario,
      tarifaIva: producto.tarifaIva ?? 15,
      actividadTuristica: producto.actividadTuristica || '',
      unidadMedida: producto.unidadMedida || 'UND',
      inventariable: Boolean(producto.inventariable),
      stockActual: producto.stockActual ?? '0',
      stockMinimo: producto.stockMinimo ?? '0',
      unidadesPorPaquete: producto.unidadesPorPaquete ?? 1,
      nombrePaquete: producto.nombrePaquete || '',
      precioPaquete: producto.precioPaquete ?? '',
      infoAdicional: producto.infoAdicional || '',
      activo: Boolean(producto.activo),
      categoriaMenu: producto.categoriaMenu || '',
      descripcionMenu: producto.descripcionMenu || '',
      imagenMenuUrl: producto.imagenMenuUrl || '',
      visibleEnMenu: Boolean(producto.visibleEnMenu),
      ordenMenu: producto.ordenMenu ?? 0,
      controlSerie: Boolean(producto.controlSerie),
      equipoTipoId: producto.equipoTipoId ?? '',
    });
    setCampoLector(null);
    setModalProducto(true);
  };

  const guardarProducto = async (e) => {
    e.preventDefault();
    // El `required` de HTML5 no bloquea un valor de solo espacios (" ") —
    // sin este check, guardar con el nombre "vaciado a un espacio" pasaba
    // silenciosamente y dejaba el producto sin nombre real (rompe el POS:
    // la línea del carrito queda sin descripción).
    if (!form.codigoPrincipal.trim() || !form.nombre.trim()) {
      toast.error('Código y nombre no pueden quedar vacíos');
      return;
    }
    // Equipos: el tipo del producto decide si se pide IMEI o serie y la garantía.
    if (equiposActivo && form.controlSerie && !form.equipoTipoId) {
      toast.error('Elija el tipo de equipo del producto (Celulares, Computadoras, Electrodomésticos u Otros)');
      return;
    }
    setGuardando(true);
    try {
      const payload = {
        ...form,
        precioUnitario: Number(form.precioUnitario || 0),
        costoUnitario: Number(form.costoUnitario || 0),
        stockActual: Number(form.stockActual || 0),
        stockMinimo: Number(form.stockMinimo || 0),
        unidadesPorPaquete: Math.max(1, parseInt(form.unidadesPorPaquete || 1, 10) || 1),
        nombrePaquete: form.nombrePaquete?.trim() || null,
        precioPaquete: form.precioPaquete === '' || form.precioPaquete === null
          ? null : Number(form.precioPaquete),
      };

      if (form.id) {
        await api.put(`/productos/${form.id}`, payload);
        toast.success('Producto actualizado');
      } else {
        await api.post('/productos', payload);
        toast.success('Producto creado');
      }

      await recargarSistema();
      limpiarForm();
      setModalProducto(false);
      await cargar({ busquedaActual: busqueda });
    } catch (error) {
      toast.error(error.response?.data?.mensaje || error.response?.data?.error || 'No se pudo guardar el producto');
    } finally {
      setGuardando(false);
    }
  };

  const eliminarProducto = async (id) => {
    if (!window.confirm('¿Desea eliminar este producto?')) return;
    try {
      await api.delete(`/productos/${id}`);
      toast.success('Producto eliminado');
      await cargar({ busquedaActual: busqueda });
    } catch (error) {
      toast.error(error.response?.data?.mensaje || error.response?.data?.error || 'No se pudo eliminar');
    }
  };

  const abrirFusion = (producto) => {
    setModalFusion(producto);
    setFusionBusqueda('');
    setFusionResultados([]);
    setFusionDestino(null);
    // No se pre-llena con la unidad adivinada del nombre — un paquete que
    // "suena" a X8 puede venderse igual completo, sin dividirse (ej. una
    // lonchera de salchichas). Se arranca en 1 (sin dividir) y la
    // sugerencia se ofrece aparte, para que el usuario decida a propósito.
    setFusionUnidades('1');
    setFusionSugerencia(adivinarUnidadesDesdeNombre(producto.nombre));
    setFusionCandidatos([]);
    setFusionCargandoCandidatos(true);
    api.get(`/productos/${producto.id}/candidatos-fusion`)
      .then((r) => setFusionCandidatos(r.data?.data || []))
      .catch(() => {})
      .finally(() => setFusionCargandoCandidatos(false));
  };

  useEffect(() => {
    if (!modalFusion || fusionBusqueda.trim().length < 2) { setFusionResultados([]); return; }
    let ignore = false;
    setFusionBuscando(true);
    const timer = setTimeout(() => {
      api.get('/productos/buscar', { params: { q: fusionBusqueda.trim() } })
        .then((r) => { if (!ignore) setFusionResultados((r.data?.data || []).filter((p) => p.id !== modalFusion.id)); })
        .catch(() => {})
        .finally(() => { if (!ignore) setFusionBuscando(false); });
    }, 250);
    return () => { ignore = true; clearTimeout(timer); };
  }, [fusionBusqueda, modalFusion]);

  const confirmarFusion = async () => {
    if (!modalFusion || !fusionDestino) return;
    setFusionEnviando(true);
    try {
      const res = await api.post(`/productos/${modalFusion.id}/fusionar`, {
        productoDestinoId: fusionDestino.id,
        unidadesEquivalentes: Math.max(1, parseInt(fusionUnidades, 10) || 1),
      });
      toast.success(res.data?.mensaje || 'Productos fusionados');
      setModalFusion(null);
      await cargar({ busquedaActual: busqueda });
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo fusionar el producto');
    } finally {
      setFusionEnviando(false);
    }
  };

  const registrarMovimiento = async (e) => {
    e.preventDefault();
    setGuardandoMovimiento(true);
    try {
      await api.post('/inventario/movimientos', {
        ...movimientoForm,
        cantidad: Number(movimientoForm.cantidad || 0),
        costoUnitario: movimientoForm.costoUnitario === '' ? undefined : Number(movimientoForm.costoUnitario),
        sucursalId: porSucursal && movimientoForm.sucursalId ? Number(movimientoForm.sucursalId) : undefined,
      });
      toast.success('Movimiento de inventario registrado');
      setMovimientoForm(MOVIMIENTO_INICIAL);
      setModalMovimiento(false);
      await cargar({ busquedaActual: busqueda });
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo registrar el movimiento');
    } finally {
      setGuardandoMovimiento(false);
    }
  };

  const eliminarTodoInventario = async () => {
    setEliminandoInv(true);
    try {
      const res = await api.post('/inventario/eliminar-todo', { eliminarProductos: eliminarProductosInv });
      toast.success(res.data?.mensaje || 'Inventario eliminado');
      setModalEliminarInv(false);
      setEliminarProductosInv(false);
      await cargar({ busquedaActual: busqueda });
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo eliminar el inventario');
    } finally {
      setEliminandoInv(false);
    }
  };

  const filtrarMovimientosPorProducto = async (producto) => {
    setMovFiltroProducto(producto);
    setMovPage(1);
    if (!producto) { setMovimientosProducto(null); return; }
    setCargandoMovProducto(true);
    try {
      const res = await api.get('/inventario/movimientos', { params: { productoId: producto.id, limit: 500 } });
      setMovimientosProducto(res.data?.data || []);
    } catch {
      toast.error('No se pudo cargar el historial de este producto');
      setMovimientosProducto([]);
    } finally {
      setCargandoMovProducto(false);
    }
  };

  const exportarMovimientosCsv = async () => {
    setExportandoInv(true);
    try {
      const fecha = new Date().toISOString().slice(0, 10);
      await descargarCsv(api, '/inventario/movimientos/exportar/csv', {}, `inventario-movimientos-${fecha}.csv`);
      toast.success('CSV exportado correctamente');
    } catch {
      toast.error('No se pudo exportar el CSV de inventario');
    } finally {
      setExportandoInv(false);
    }
  };

  const exportarInventarioExcel = async () => {
    setExportandoInvExcel(true);
    try {
      const res = await api.get('/productos/exportar/excel', { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      const fecha = new Date().toISOString().slice(0, 10);
      link.setAttribute('download', `aela-inventario-${fecha}.xlsx`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success('Inventario exportado correctamente');
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo exportar el inventario');
    } finally {
      setExportandoInvExcel(false);
    }
  };

  const descargarPlantilla = async () => {
    try {
      const res = await api.get('/productos/importacion/plantilla', { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'aela-plantilla-productos.xlsx');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo descargar la plantilla');
    }
  };

  const ejecutarImportacionArchivo = async (endpoint, archivo, origenLabel) => {
    if (!archivo) {
      toast.error(`Seleccione un archivo ${origenLabel}`);
      return;
    }

    setImportando(true);
    try {
      const formData = new FormData();
      formData.append('archivo', archivo);
      formData.append('registrarEntradaInventario', String(registrarEntradaInventario));
      if (margenUtilidad !== '') formData.append('margenUtilidad', String(Number(margenUtilidad) || 0));
      const res = await api.post(endpoint, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      setResultadoImportacion(res.data?.data || null);
      toast.success(res.data?.mensaje || 'Importación completada');
      await cargar({ busquedaActual: busqueda });
      setTab('lista');
    } catch (error) {
      toast.error(error.response?.data?.mensaje || `No se pudo importar el archivo ${origenLabel}`);
    } finally {
      setImportando(false);
    }
  };

  const importarDesdeExcel = async () => ejecutarImportacionArchivo('/productos/importacion/excel', archivoExcel, 'Excel');
  const importarDesdeXml = async () => ejecutarImportacionArchivo('/productos/importacion/xml', archivoXml, 'XML');

  const importarDesdeAutorizacion = async () => {
    if (!claveAcceso.trim()) {
      toast.error('Ingrese la clave de acceso o número de autorización');
      return;
    }

    setImportando(true);
    try {
      const res = await api.post('/productos/importacion/autorizacion', {
        claveAcceso: claveAcceso.trim(),
        registrarEntradaInventario,
        margenUtilidad: Number(margenUtilidad) || 0,
      });
      setResultadoImportacion(res.data?.data || null);
      toast.success(res.data?.mensaje || 'Importación desde autorización completada');
      await cargar({ busquedaActual: busqueda });
      setTab('lista');
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo importar desde la autorización del SRI');
    } finally {
      setImportando(false);
    }
  };

  // Datos derivados para lista paginada
  const productosPaginados = useMemo(() => {
    const inicio = (listPage - 1) * listPerPage;
    return productos.slice(inicio, inicio + listPerPage);
  }, [productos, listPage, listPerPage]);
  const listTotalPages = Math.ceil(productos.length / listPerPage);

  // Datos derivados para movimientos filtrados + paginados
  const movFiltrados = useMemo(() => {
    const base = movFiltroProducto ? (movimientosProducto || []) : movimientos;
    if (!movFiltroTipo) return base;
    return base.filter((m) => m.tipo === movFiltroTipo);
  }, [movimientos, movimientosProducto, movFiltroProducto, movFiltroTipo]);
  const movTotalPages = Math.ceil(movFiltrados.length / movPerPage);
  const movEnPagina   = movFiltrados.slice((movPage - 1) * movPerPage, movPage * movPerPage);

  return (
    <div className="prod-page">
      <div className="prod-header">
        <div>
          <h1>Productos e Inventario</h1>
          <p>Catálogo comercial, control de stock y movimientos manuales para la operación diaria.</p>
        </div>
        <div className="prod-header-actions">
          <input
            className="prod-search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por código o nombre"
          />
          <button className="btn-secondary" onClick={() => cargar({ busquedaActual: busqueda })}>Actualizar</button>
        </div>
      </div>

      <MenuSecciones>
        <div className="prod-tabs">
          <button className={`prod-tab ${tab === 'catalogo' ? 'active' : ''}`} onClick={() => setTab('catalogo')}>
            Catálogo
          </button>
          <button className={`prod-tab ${tab === 'lista' ? 'active' : ''}`} onClick={() => setTab('lista')}>
            Lista
          </button>
          <button className={`prod-tab ${tab === 'importacion' ? 'active' : ''}`} onClick={() => setTab('importacion')}>
            Importación
          </button>
          {inventarioActivo && (
            <button className={`prod-tab ${tab === 'inventario' ? 'active' : ''}`} onClick={() => setTab('inventario')}>
              Inventario
            </button>
          )}
          {porSucursal && (
            <button className={`prod-tab ${tab === 'sucursales' ? 'active' : ''}`} onClick={() => setTab('sucursales')}>
              Por sucursal
            </button>
          )}
        </div>
      </MenuSecciones>

      {tab === 'sucursales' && porSucursal && (
        <StockPorSucursal busqueda={busqueda} onCambio={() => cargar({ busquedaActual: busqueda })} />
      )}

      {resumen && (
        <div className="prod-kpis">
          <div className="prod-kpi"><span>Total productos</span><strong>{resumen.total || 0}</strong></div>
          <div className="prod-kpi"><span>Inventariables</span><strong>{resumen.inventariables || 0}</strong></div>
          {inventarioActivo && <div className="prod-kpi"><span>Stock bajo</span><strong>{resumen.stockBajo || 0}</strong></div>}
          {inventarioActivo && <div className="prod-kpi"><span>Sin stock</span><strong>{resumen.sinStock || 0}</strong></div>}
        </div>
      )}

      {tab === 'catalogo' && (
        <section className="prod-card">
          <div className="prod-section-head">
            <h2>Productos recientes</h2>
            <AccionEscritura className="btn-primary" onClick={() => { limpiarForm(); setModalProducto(true); }}>
              + Nuevo producto
            </AccionEscritura>
          </div>
          <div className="prod-mini-list">
            {productos.slice(0, 12).map((producto) => (
              <button key={producto.id} className="prod-mini-item" onClick={() => editarProducto(producto)}>
                <strong>{producto.codigoPrincipal}</strong>
                <span>{producto.nombre}</span>
                <small>${Number(producto.precioUnitario || 0).toFixed(2)}</small>
              </button>
            ))}
            {productos.length === 0 && <div className="prod-empty">No hay productos registrados.</div>}
          </div>
        </section>
      )}

      {tab === 'lista' && (
        <section className="prod-card">
          <div className="prod-section-head">
            <h2>Listado completo <span className="prod-count">({productos.length})</span></h2>
            <div className="prod-pag-controls">
              <label className="prod-perpage-label">
                Mostrar
                <select value={listPerPage} onChange={(e) => { setListPerPage(Number(e.target.value)); setListPage(1); }}>
                  <option value={10}>10</option>
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={9999}>Todos</option>
                </select>
              </label>
            </div>
          </div>
          {cargando ? (
            <div className="prod-empty">Cargando productos...</div>
          ) : (
            <>
              <div className="prod-table-wrap">
                <table className="prod-table prod-lista-compacta" data-sin-tarjetas>
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Nombre</th>
                      <th>Precio</th>
                      {inventarioActivo && <th className="text-right">Stock</th>}
                      <th>IVA</th>
                      <th>Estado</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {productosPaginados.map((producto) => (
                      <tr key={producto.id}>
                        <td>{producto.codigoPrincipal}</td>
                        <td>
                          <div className="prod-name">{producto.nombre}</div>
                          {producto.codigoAuxiliar && <small style={{ color: '#64748b', fontSize: '.8rem' }}>{producto.codigoAuxiliar}</small>}
                        </td>
                        <td>${Number(producto.precioUnitario || 0).toFixed(2)}</td>
                        {inventarioActivo && (
                          <td className="text-right" style={{ color: Number(producto.stockActual || 0) < 0 ? '#ef4444' : Number(producto.stockActual || 0) === 0 ? '#f59e0b' : undefined }}>
                            {producto.inventariable ? Number(producto.stockActual || 0).toFixed(2) : '—'}
                          </td>
                        )}
                        <td>{producto.tarifaIva}%</td>
                        <td><span style={{ color: producto.activo ? '#16a34a' : '#94a3b8', fontSize: '.82rem', fontWeight: 600 }}>{producto.activo ? 'Activo' : 'Inactivo'}</span></td>
                        <td className="prod-table-actions">
                          <div className="tbl-acciones">
                            <AccionEscritura className="btn-icon ic-editar" title="Editar" onClick={() => editarProducto(producto)}><IcEditar/></AccionEscritura>
                            {equiposActivo && producto.controlSerie && (
                              <button className="btn-icon" title="IMEI / series de las unidades en stock" onClick={() => setSeriesProductoId(producto.id)}>📱</button>
                            )}
                            <AccionEscritura className="btn-icon" title="Fusionar con otro producto (es un duplicado)" onClick={() => abrirFusion(producto)}>🔗</AccionEscritura>
                            <AccionEscritura className="btn-icon ic-eliminar" title="Eliminar" onClick={() => eliminarProducto(producto.id)}><IcEliminar/></AccionEscritura>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {productos.length === 0 && (
                      <tr><td colSpan={inventarioActivo ? 7 : 6} className="prod-empty">No hay productos para mostrar.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {listTotalPages > 1 && (
                <div className="prod-pagination">
                  <button className="btn-secondary" disabled={listPage <= 1} onClick={() => setListPage((p) => p - 1)}>← Ant.</button>
                  <span className="prod-pag-info">Pág. <strong>{listPage}</strong> / <strong>{listTotalPages}</strong> — {productos.length} productos</span>
                  <button className="btn-secondary" disabled={listPage >= listTotalPages} onClick={() => setListPage((p) => p + 1)}>Sig. →</button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'inventario' && inventarioActivo && (
        <section className="prod-card">
          <div className="prod-section-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '.75rem', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Movimientos <span className="prod-count">({movFiltrados.length})</span></h2>
              <select className="prod-filtro-select" value={movFiltroTipo}
                onChange={(e) => { setMovFiltroTipo(e.target.value); setMovPage(1); }}>
                <option value="">Todos los tipos</option>
                <option value="ENTRADA">Entradas</option>
                <option value="SALIDA">Salidas</option>
                <option value="AJUSTE_POSITIVO">Ajuste +</option>
                <option value="AJUSTE_NEGATIVO">Ajuste −</option>
                <option value="VENTA_FACTURA">Venta factura</option>
                <option value="VENTA_NOTA">Venta nota</option>
                {porSucursal && <option value="TRANSFERENCIA_SALIDA">Transferencia (salida)</option>}
                {porSucursal && <option value="TRANSFERENCIA_ENTRADA">Transferencia (entrada)</option>}
              </select>
              {movFiltroProducto && (
                <span className="prod-filtro-chip">
                  Producto: <strong>{movFiltroProducto.nombre}</strong> — historial completo
                  <button type="button" className="prod-filtro-chip-x" onClick={() => filtrarMovimientosPorProducto(null)} title="Quitar filtro">✕</button>
                </span>
              )}
              {!movFiltroProducto && (
                <span style={{ fontSize: '.78rem', color: '#64748b' }}>
                  Clic en un producto de la lista para ver su historial completo
                </span>
              )}
            </div>
            <button type="button" className="btn-secondary prod-inv-mas" aria-expanded={masInventario}
              onClick={() => setMasInventario((v) => !v)}>
              {masInventario ? 'Menos ▴' : 'Más opciones ▾'}
            </button>
            <div className={`prod-inv-acciones${masInventario ? ' abiertas' : ''}`} style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
              <button className="btn-secondary" onClick={exportarMovimientosCsv}
                disabled={exportandoInv || movimientos.length === 0}>
                {exportandoInv ? 'Exportando…' : '⬇ CSV movimientos'}
              </button>
              <button className="btn-secondary" onClick={exportarInventarioExcel} disabled={exportandoInvExcel}>
                {exportandoInvExcel ? 'Exportando…' : '⬇ Exportar inventario (Excel)'}
              </button>
              <button className="btn-secondary" onClick={() => setTab('importacion')}>
                📤 Actualizar por plantilla Excel
              </button>
              <AccionEscritura className="btn-danger" onClick={() => setModalEliminarInv(true)}>
                🗑 Eliminar todo el inventario
              </AccionEscritura>
              <AccionEscritura className="btn-primary" onClick={() => { setMovimientoForm(MOVIMIENTO_INICIAL); setModalMovimiento(true); }}>
                + Registrar movimiento
              </AccionEscritura>
            </div>
          </div>
          {cargandoMovProducto && <p style={{ color: '#64748b', fontSize: '.85rem' }}>Cargando historial del producto…</p>}
          <div className="prod-table-wrap">
            <table className="prod-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Producto</th>
                  <th>Tipo</th>
                  <th className="text-right">Stock anterior</th>
                  <th className="text-right">Cantidad</th>
                  <th className="text-right">Stock nuevo</th>
                  <th>Referencia</th>
                  {porSucursal && <th>Sucursal</th>}
                </tr>
              </thead>
              <tbody>
                {movEnPagina.map((movimiento) => (
                  <tr key={movimiento.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '.82rem' }}>{formatFechaHora(movimiento.createdAt)}</td>
                    <td>
                      {movimiento.producto?.id ? (
                        <button
                          type="button"
                          className="prod-link-btn prod-link-nowrap"
                          title="Ver historial completo de este producto"
                          onClick={() => filtrarMovimientosPorProducto({ id: movimiento.producto.id, nombre: movimiento.producto.nombre })}
                        >
                          {movimiento.producto.nombre}
                        </button>
                      ) : (movimiento.producto?.nombre || '—')}
                    </td>
                    <td><span className={`prod-tipo-chip ${sentidoMovimiento(movimiento)}`} title={movimiento.tipo}>{nombreMovimiento(movimiento.tipo)}</span></td>
                    <td className="text-right">{Number(movimiento.stockAnterior || 0).toFixed(2)}</td>
                    <td className="text-right">{Number(movimiento.cantidad || 0).toFixed(2)}</td>
                    <td className="text-right">{Number(movimiento.stockNuevo || 0).toFixed(2)}</td>
                    <td style={{ fontSize: '.8rem', color: '#64748b' }}>{movimiento.referencia || '—'}</td>
                    {porSucursal && <td style={{ fontSize: '.8rem' }}>{movimiento.sucursal?.nombre || '—'}</td>}
                  </tr>
                ))}
                {movFiltrados.length === 0 && (
                  <tr><td colSpan={porSucursal ? 8 : 7} className="prod-empty">
                    {busqueda
                      ? `No hay movimientos de un producto que coincida con "${busqueda}".`
                      : movFiltroTipo ? 'No hay movimientos de ese tipo.' : 'No hay movimientos de inventario todavía.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          {movTotalPages > 1 && (
            <div className="prod-pagination">
              <button className="btn-secondary" disabled={movPage <= 1} onClick={() => setMovPage((p) => p - 1)}>← Ant.</button>
              <span className="prod-pag-info">Pág. <strong>{movPage}</strong> / <strong>{movTotalPages}</strong> — {movFiltrados.length} movimientos</span>
              <button className="btn-secondary" disabled={movPage >= movTotalPages} onClick={() => setMovPage((p) => p + 1)}>Sig. →</button>
            </div>
          )}
        </section>
      )}

      {tab === 'importacion' && (
        <div className="prod-import-stack-outer">
          <section className="prod-card">
            <h2>Importación masiva</h2>
            <div className="prod-import-stack">
              <div className="prod-import-box">
                <h3>1. Plantilla Excel</h3>
                <p>Descargue una plantilla lista para cargar productos desde otro sistema o desde un archivo propio.</p>
                <button type="button" className="btn-secondary" onClick={descargarPlantilla}>
                  Descargar plantilla Excel
                </button>
              </div>

              <div className="prod-import-box">
                <h3>2. Importar desde Excel</h3>
                <p>Soporta columnas comunes como código, nombre, precio, costo, IVA, stock y producto inventariable.</p>
                <p style={{ color: '#64748b', fontSize: '.82rem' }}>
                  Vuelva a subir la misma plantilla cuando quiera actualizar precios, costos o stock: los productos se
                  emparejan por <strong>código</strong> y se actualizan sin duplicarse — los que no aparecen en el
                  archivo quedan intactos.
                </p>
                <DropZone
                  accept=".xlsx,.xls,.csv"
                  icon="📊"
                  label="Arrastre o seleccione el archivo Excel"
                  sublabel="Acepta .xlsx  .xls  .csv"
                  files={archivoExcel ? [archivoExcel] : []}
                  onChange={([f]) => setArchivoExcel(f || null)}
                />
                <AccionEscritura type="button" className="btn-primary" onClick={importarDesdeExcel} disabled={importando}>
                  {importando ? 'Importando...' : 'Importar Excel'}
                </AccionEscritura>
              </div>

              <div className="prod-import-box">
                <h3>3. Importar desde XML de compra</h3>
                <p>Cargue el XML de una factura de compra y AELA tomará los detalles para crear o actualizar productos.</p>
                <p><strong>El precio del XML será el costo de compra.</strong> Define el % de utilidad para calcular el precio de venta automáticamente.</p>
                <DropZone
                  accept=".xml,text/xml,application/xml"
                  icon="📄"
                  label="Arrastre o seleccione el XML de compra"
                  sublabel="Factura de compra .xml"
                  files={archivoXml ? [archivoXml] : []}
                  onChange={([f]) => setArchivoXml(f || null)}
                />
                <AccionEscritura type="button" className="btn-primary" onClick={importarDesdeXml} disabled={importando}>
                  {importando ? 'Importando...' : 'Importar XML'}
                </AccionEscritura>
              </div>

              <div className="prod-import-box">
                <h3>4. Importar desde autorización SRI</h3>
                <p>Pegue la clave de acceso o número de autorización del comprobante y AELA intentará recuperar el XML autorizado.</p>
                <input
                  value={claveAcceso}
                  onChange={(e) => setClaveAcceso(e.target.value)}
                  placeholder="Clave de acceso / número de autorización"
                />
                <AccionEscritura type="button" className="btn-primary" onClick={importarDesdeAutorizacion} disabled={importando}>
                  {importando ? 'Consultando...' : 'Importar desde SRI'}
                </AccionEscritura>
              </div>

              <div className="prod-import-box">
                <h3>⚙️ Configuración de precios (XML / SRI)</h3>
                <p>Aplica a importaciones desde XML y desde autorización SRI.</p>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span>% Utilidad (margen sobre costo)</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input
                      type="number" min="0" step="0.5" max="999"
                      value={margenUtilidad}
                      onChange={(e) => setMargenUtilidad(e.target.value)}
                      placeholder="Ej: 30"
                      style={{ width: '100px' }}
                    />
                    <span style={{ color: '#666', fontSize: '0.85em' }}>
                      {margenUtilidad !== '' && Number(margenUtilidad) > 0
                        ? `Precio venta = costo × ${(1 + Number(margenUtilidad) / 100).toFixed(4)}`
                        : 'Dejar vacío o 0 para no calcular precio de venta'}
                    </span>
                  </div>
                </label>
              </div>

              <label className="prod-check full">
                <input
                  type="checkbox"
                  checked={registrarEntradaInventario}
                  onChange={(e) => setRegistrarEntradaInventario(e.target.checked)}
                />
                <span>Registrar también la entrada de inventario usando las cantidades importadas</span>
              </label>
            </div>
          </section>

          <section className="prod-card">
            <h2>Resultado de importación</h2>
            {resultadoImportacion ? (() => {
              const todosItems = resultadoImportacion.items || [];
              const LIMITE_IMP = 15;
              const itemsVisibles = todosItems.slice(0, LIMITE_IMP);
              const hayMas = todosItems.length > LIMITE_IMP;
              return (
                <div className="prod-mini-list">
                  <div className="prod-import-summary">
                    <div><span>Creados</span><strong>{resultadoImportacion.creados || 0}</strong></div>
                    <div><span>Actualizados</span><strong>{resultadoImportacion.actualizados || 0}</strong></div>
                    <div><span>Omitidos</span><strong>{resultadoImportacion.omitidos || 0}</strong></div>
                    <div><span>Movimientos</span><strong>{resultadoImportacion.movimientos || 0}</strong></div>
                  </div>
                  {resultadoImportacion.codigosDesambiguados?.length > 0 && (
                    <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '.75rem 1rem', fontSize: '.85rem' }}>
                      <strong>⚠ {resultadoImportacion.codigosDesambiguados.length} código(s) repetido(s) en el archivo con nombres distintos</strong> —
                      se les asignó un código nuevo para no perder ninguno. Verifique y corrija el código real cuando lo tenga.
                      <ul style={{ margin: '.5rem 0 0', paddingLeft: '1.2rem' }}>
                        {resultadoImportacion.codigosDesambiguados.map((c, i) => (
                          <li key={i}>
                            <code>{c.codigoOriginal}</code> → <code>{c.codigoNuevo}</code> — {c.nombre}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="prod-table-wrap">
                    <table className="prod-table">
                      <thead>
                        <tr>
                          <th>Código</th>
                          <th>Nombre</th>
                          <th>Costo</th>
                          <th>PVP</th>
                          <th className="text-right">Stock</th>
                        </tr>
                      </thead>
                      <tbody>
                        {itemsVisibles.map((item) => (
                          <tr key={item.id || item.codigoPrincipal}>
                            <td>{item.codigoPrincipal}</td>
                            <td>{item.nombre}</td>
                            <td>${Number(item.costoUnitario || 0).toFixed(2)}</td>
                            <td>{Number(item.precioUnitario || 0) > 0
                              ? `$${Number(item.precioUnitario).toFixed(2)}`
                              : <span style={{ color: '#f59e0b', fontSize: '.8rem' }}>Pendiente</span>}
                            </td>
                            <td className="text-right">{Number(item.stockActual || 0).toFixed(2)}</td>
                          </tr>
                        ))}
                        {todosItems.length === 0 && (
                          <tr><td colSpan="5" className="prod-empty">La importación no devolvió productos visibles.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {hayMas && (
                    <p style={{ fontSize: '.82rem', color: '#64748b', padding: '.5rem 0 0', textAlign: 'center' }}>
                      Mostrando {LIMITE_IMP} de {todosItems.length} productos importados. Vaya a <strong>Lista</strong> para verlos todos.
                    </p>
                  )}
                </div>
              );
            })() : (
              <div className="prod-empty">
                Aquí verá el resumen de la última importación de productos desde Excel, XML o autorización del SRI.
              </div>
            )}
          </section>
        </div>
      )}

      {/* ── MODAL PRODUCTO ── */}
      {modalProducto && (
        <div className="prod-modal-overlay">
          <div className="prod-modal" onClick={(e) => e.stopPropagation()}>
            <div className="prod-modal-head">
              <h2>{form.id ? 'Editar producto' : 'Nuevo producto'}</h2>
              <button className="prod-modal-close" onClick={() => setModalProducto(false)}>✕</button>
            </div>
            <form className="prod-form prod-modal-body" onSubmit={guardarProducto}>
              <div className="prod-lector-destino full">
                <span>📷 / 📱 El código leído se carga en:</span>
                {[['', 'Automático'], ['codigoPrincipal', 'Principal'], ['codigoAuxiliar', 'Auxiliar']].map(([valor, texto]) => (
                  <button key={texto} type="button"
                    className={`prod-lector-chip ${(campoLector || '') === valor ? 'activo' : ''}`}
                    onClick={() => setCampoLector(valor || null)}>
                    {texto}
                  </button>
                ))}
                <small>Ahora: <strong>{NOMBRE_CAMPO[campoDestinoLector(form, campoLector)]}</strong></small>
              </div>
              <div className="prod-campo-codigo">
                <label htmlFor="prod-codigo-principal"><span>Código principal</span></label>
                <div className="prod-codigo-fila">
                  <input id="prod-codigo-principal" value={form.codigoPrincipal} required
                    onFocus={() => setCampoLector('codigoPrincipal')}
                    onChange={(e) => setForm((prev) => ({ ...prev, codigoPrincipal: e.target.value }))} />
                  <BotonEscaner texto="" continuo={false} titulo="Leer el código principal"
                    onCodigo={(c) => ponerCodigoLeido('codigoPrincipal', c)} />
                </div>
              </div>
              <div className="prod-campo-codigo">
                <label htmlFor="prod-codigo-auxiliar"><span>Código auxiliar</span></label>
                <div className="prod-codigo-fila">
                  <input id="prod-codigo-auxiliar" value={form.codigoAuxiliar} list="codigos-materiales-construccion"
                    onFocus={() => setCampoLector('codigoAuxiliar')}
                    onChange={(e) => setForm((prev) => ({ ...prev, codigoAuxiliar: e.target.value }))} />
                  <BotonEscaner texto="" continuo={false} titulo="Leer el código auxiliar"
                    onCodigo={(c) => ponerCodigoLeido('codigoAuxiliar', c)} />
                </div>
                <datalist id="codigos-materiales-construccion">
                  {CODIGOS_MATERIALES_CONSTRUCCION.map((m) => <option key={m.codigo} value={m.codigo}>{m.descripcion}</option>)}
                </datalist>
                {materialConstruccionPorCodigo(form.codigoAuxiliar) && (
                  <small style={{ color: '#047857' }}>
                    Material de construcción SRI: {materialConstruccionPorCodigo(form.codigoAuxiliar).descripcion}
                  </small>
                )}
              </div>
              <label className="full">
                <span>Nombre</span>
                <input value={form.nombre} onChange={(e) => setForm((prev) => ({ ...prev, nombre: e.target.value }))} required />
              </label>
              <label>
                <span>{sistema?.negocioPopular ? 'Precio de venta (incluye IVA)' : 'Precio de venta (sin IVA)'}</span>
                <input type="number" min="0" step="0.0001" placeholder="0.0000" value={form.precioUnitario} onChange={(e) => setForm((prev) => ({ ...prev, precioUnitario: e.target.value }))} required />
                {sistema?.negocioPopular && (
                  <small>Negocio Popular no desglosa IVA — este es el precio final que paga el cliente.</small>
                )}
              </label>
              <label>
                <span>Costo unitario</span>
                <input type="number" min="0" step="0.0001" placeholder="0.0000" value={form.costoUnitario} onChange={(e) => setForm((prev) => ({ ...prev, costoUnitario: e.target.value }))} />
              </label>
              <label>
                <span>IVA{sistema?.negocioPopular ? ' (referencial)' : ''}</span>
                <select value={form.tarifaIva} onChange={(e) => setForm((prev) => ({ ...prev, tarifaIva: Number(e.target.value) }))}>
                  <option value={0}>0% — Tarifa 0%</option>
                  <option value={5}>5%</option>
                  <option value={15}>15%</option>
                  <option value={6}>No Objeto de IVA</option>
                  <option value={7}>Exento de IVA</option>
                </select>
                {sistema?.negocioPopular && (
                  <small>No se cobra por separado — solo se usa si más adelante cambia de régimen.</small>
                )}
              </label>
              <label>
                <span>Actividad turística (solo servicios habilitados)</span>
                <select value={form.actividadTuristica} onChange={(e) => setForm((prev) => ({ ...prev, actividadTuristica: e.target.value }))}>
                  <option value="">No aplica</option>
                  {Object.entries(sistema?.actividadesTuristicas || {}).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
                </select>
                <small>Conserve el IVA habitual del 15%. El 8% se selecciona al vender en fechas y establecimientos habilitados.</small>
              </label>
              <label>
                <span>Unidad</span>
                <input value={form.unidadMedida} onChange={(e) => setForm((prev) => ({ ...prev, unidadMedida: e.target.value }))} />
              </label>
              <label className="full">
                <span>Información adicional</span>
                <textarea rows="2" value={form.infoAdicional} onChange={(e) => setForm((prev) => ({ ...prev, infoAdicional: e.target.value }))} />
              </label>
              <label className="prod-check full">
                <input type="checkbox" checked={form.inventariable} onChange={(e) => setForm((prev) => ({ ...prev, inventariable: e.target.checked }))} />
                <span>Este producto maneja stock</span>
              </label>
              {inventarioActivo && form.inventariable && (
                <>
                  <label>
                    <span>Stock actual</span>
                    <input type="number" step="0.001" value={form.stockActual} onChange={(e) => setForm((prev) => ({ ...prev, stockActual: e.target.value }))} />
                  </label>
                  <label>
                    <span>Stock mínimo</span>
                    <input type="number" min="0" step="0.001" value={form.stockMinimo} onChange={(e) => setForm((prev) => ({ ...prev, stockMinimo: e.target.value }))} />
                  </label>
                  <label>
                    <span>Unidades por paquete</span>
                    <input
                      type="number" min="1" step="1"
                      value={form.unidadesPorPaquete}
                      onChange={(e) => setForm((prev) => ({ ...prev, unidadesPorPaquete: e.target.value }))}
                    />
                    <small>El proveedor lo vende empacado (ej. funda de 10) pero el stock siempre se lleva en unidades sueltas. Deje en 1 si no aplica.</small>
                  </label>
                  {Number(form.unidadesPorPaquete) > 1 && (
                    <>
                      <label>
                        <span>Nombre del paquete</span>
                        <input
                          placeholder="Ej: Funda x10, Caja"
                          value={form.nombrePaquete}
                          onChange={(e) => setForm((prev) => ({ ...prev, nombrePaquete: e.target.value }))}
                        />
                      </label>
                      <label>
                        <span>Precio de venta del paquete completo</span>
                        <input
                          type="number" min="0" step="0.01"
                          placeholder="Déjelo vacío si no se vende el paquete entero"
                          value={form.precioPaquete}
                          onChange={(e) => setForm((prev) => ({ ...prev, precioPaquete: e.target.value }))}
                        />
                      </label>
                    </>
                  )}
                </>
              )}
              <label className="prod-check full">
                <input type="checkbox" checked={form.activo} onChange={(e) => setForm((prev) => ({ ...prev, activo: e.target.checked }))} />
                <span>Producto activo</span>
              </label>

              {equiposActivo && (
                <div className="prod-menu-digital full">
                  <h3>Equipos (IMEI / serie)</h3>
                  <label className="prod-check full">
                    <input
                      type="checkbox"
                      checked={Boolean(form.controlSerie)}
                      onChange={(e) => setForm((prev) => ({ ...prev, controlSerie: e.target.checked }))}
                    />
                    <span>Se vende con IMEI / número de serie (celulares, laptops, electrodomésticos)</span>
                  </label>
                  {form.controlSerie && (
                    <label className="full">
                      <span>Tipo de equipo (identificadores y garantía)</span>
                      <select value={form.equipoTipoId ?? ''} onChange={(e) => setForm((prev) => ({ ...prev, equipoTipoId: e.target.value }))}>
                        <option value="">— Elegir —</option>
                        {tiposEquipo.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                      </select>
                      {(() => {
                        const t = tiposEquipo.find((x) => String(x.id) === String(form.equipoTipoId));
                        if (!t) return null;
                        const ids = (Array.isArray(t.identificadores) ? t.identificadores : []).map((d) => d.etiqueta || d.clave).join(', ');
                        return (
                          <small style={{ display: 'block', color: '#0f766e', fontWeight: 600 }}>
                            Pide: {ids || 'Serie'} · Garantía: {t.garantiaMesesNuevo} meses nuevo, {t.garantiaMesesReacond} meses reacondicionado/usado
                          </small>
                        );
                      })()}
                      <small>
                        Al vender se pedirá el IMEI/serie de cada unidad y se imprimirá en la factura con la garantía
                        (Reglamento de Comprobantes de Venta, Art. 19). Las unidades nuevas se registran desde la compra; las que ya
                        tiene en stock, con el botón 📱 del producto en la lista.
                      </small>
                    </label>
                  )}
                </div>
              )}

              {sistema?.restauranteHabilitado && (
                <div className="prod-menu-digital full">
                  <h3>Menú Digital (QR)</h3>
                  <p className="prod-menu-ayuda full">También puede organizar todo el menú (categorías, orden y fotos) desde <Link to="/restaurante/menu">Restaurante → Menú digital</Link>.</p>
                  <label className="prod-check full">
                    <input
                      type="checkbox"
                      checked={form.visibleEnMenu}
                      onChange={(e) => setForm((prev) => ({ ...prev, visibleEnMenu: e.target.checked }))}
                    />
                    <span>Mostrar este plato en el menú digital público</span>
                  </label>
                  {form.visibleEnMenu && (
                    <>
                      <label>
                        <span>Categoría</span>
                        <input
                          value={form.categoriaMenu}
                          onChange={(e) => setForm((prev) => ({ ...prev, categoriaMenu: e.target.value }))}
                          placeholder="Entradas, Platos Fuertes, Bebidas, Postres..."
                        />
                      </label>
                      <label>
                        <span>Orden dentro de la categoría</span>
                        <input
                          type="number"
                          value={form.ordenMenu}
                          onChange={(e) => setForm((prev) => ({ ...prev, ordenMenu: parseInt(e.target.value, 10) || 0 }))}
                        />
                      </label>
                      <label className="full">
                        <span>Descripción para el cliente</span>
                        <textarea
                          rows="2"
                          value={form.descripcionMenu}
                          onChange={(e) => setForm((prev) => ({ ...prev, descripcionMenu: e.target.value }))}
                          placeholder="Ej. Pollo a la plancha con arroz, ensalada y patacones"
                        />
                      </label>
                      <label className="full">
                        <span>Foto del plato</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            // Reducida en el navegador (~800 px): el menú carga rápido en el celular.
                            try {
                              const foto = await comprimirImagenMenu(file);
                              setForm((prev) => ({ ...prev, imagenMenuUrl: foto }));
                            } catch (err) {
                              toast.error(err.message || 'No se pudo procesar la foto');
                            }
                          }}
                        />
                        {form.imagenMenuUrl && (
                          <img src={form.imagenMenuUrl} alt="Vista previa" className="prod-menu-preview" />
                        )}
                      </label>
                    </>
                  )}
                </div>
              )}

              <div className="prod-actions full">
                <button type="button" className="btn-secondary" onClick={limpiarForm}>Limpiar</button>
                <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>
                  {guardando ? 'Guardando...' : form.id ? 'Actualizar producto' : 'Crear producto'}
                </AccionEscritura>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL ELIMINAR TODO EL INVENTARIO ── */}
      {modalEliminarInv && (
        <div className="prod-modal-overlay" onClick={() => setModalEliminarInv(false)}>
          <div className="prod-modal" onClick={(e) => e.stopPropagation()}>
            <div className="prod-modal-head">
              <h2>Eliminar todo el inventario</h2>
              <button className="prod-modal-close" onClick={() => setModalEliminarInv(false)}>✕</button>
            </div>
            <div className="prod-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <p style={{ margin: 0 }}>
                Esta acción reinicia el stock a <strong>0</strong> de todos los productos inventariables
                {eliminarProductosInv ? ' y elimina el producto del catálogo' : ''}. Se registra un movimiento de
                ajuste por cada producto afectado para dejar rastro en el historial.
              </p>
              <label className="prod-check" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  checked={eliminarProductosInv}
                  onChange={(e) => setEliminarProductosInv(e.target.checked)}
                  style={{ marginTop: '3px' }}
                />
                <span>
                  Eliminar también los productos del catálogo (no solo el stock) — útil si hay productos mal creados
                  o duplicados. Los productos con historial de compras vinculado no podrán borrarse; en ese caso solo
                  se reiniciará su stock a 0.
                </span>
              </label>
              <p style={{ margin: 0, color: '#ef4444', fontWeight: 600 }}>Esta acción no se puede deshacer.</p>
              <div className="prod-actions">
                <button className="btn-secondary" onClick={() => setModalEliminarInv(false)}>Cancelar</button>
                <AccionEscritura className="btn-danger" onClick={eliminarTodoInventario} disabled={eliminandoInv}>
                  {eliminandoInv ? 'Eliminando…' : eliminarProductosInv ? 'Eliminar productos e inventario' : 'Reiniciar stock a 0'}
                </AccionEscritura>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL MOVIMIENTO ── */}
      {modalMovimiento && (
        <div className="prod-modal-overlay" onClick={() => setModalMovimiento(false)}>
          <div className="prod-modal" onClick={(e) => e.stopPropagation()}>
            <div className="prod-modal-head">
              <h2>Registrar movimiento</h2>
              <button className="prod-modal-close" onClick={() => setModalMovimiento(false)}>✕</button>
            </div>
            <form className="prod-form prod-modal-body" onSubmit={registrarMovimiento}>
              <label className="full">
                <span>Producto</span>
                <select value={movimientoForm.productoId}
                  onChange={(e) => setMovimientoForm((prev) => ({ ...prev, productoId: e.target.value }))} required>
                  <option value="">Seleccione un producto</option>
                  {productosInventariables.map((p) => (
                    <option key={p.id} value={p.id}>{p.codigoPrincipal} — {p.nombre}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Tipo</span>
                <select value={movimientoForm.tipo} onChange={(e) => setMovimientoForm((prev) => ({ ...prev, tipo: e.target.value }))}>
                  <option value="ENTRADA">Entrada</option>
                  <option value="SALIDA">Salida</option>
                  <option value="AJUSTE_POSITIVO">Ajuste positivo</option>
                  <option value="AJUSTE_NEGATIVO">Ajuste negativo</option>
                </select>
              </label>
              {porSucursal && sucursalesInv.length > 0 && (
                <label>
                  <span>Sucursal</span>
                  <select value={movimientoForm.sucursalId}
                    onChange={(e) => setMovimientoForm((prev) => ({ ...prev, sucursalId: e.target.value }))}>
                    <option value="">La de la caja de este equipo</option>
                    {sucursalesInv.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                  </select>
                </label>
              )}
              <label>
                <span>Cantidad</span>
                <input type="text" inputMode="decimal" value={movimientoForm.cantidad}
                  onChange={(e) => setMovimientoForm((prev) => ({ ...prev, cantidad: normalizarDecimal(e.target.value) }))} required />
              </label>
              <label>
                <span>Costo unitario</span>
                <input type="text" inputMode="decimal" value={movimientoForm.costoUnitario}
                  onChange={(e) => setMovimientoForm((prev) => ({ ...prev, costoUnitario: normalizarDecimal(e.target.value) }))} />
              </label>
              <label>
                <span>Referencia</span>
                <input value={movimientoForm.referencia}
                  onChange={(e) => setMovimientoForm((prev) => ({ ...prev, referencia: e.target.value }))} />
              </label>
              <label className="full">
                <span>Observación</span>
                <textarea rows="2" value={movimientoForm.observacion}
                  onChange={(e) => setMovimientoForm((prev) => ({ ...prev, observacion: e.target.value }))} />
              </label>
              <div className="prod-actions full">
                <button type="button" className="btn-secondary" onClick={() => setModalMovimiento(false)}>Cancelar</button>
                <AccionEscritura type="submit" className="btn-primary" disabled={guardandoMovimiento}>
                  {guardandoMovimiento ? 'Registrando...' : 'Registrar movimiento'}
                </AccionEscritura>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL FUSIONAR PRODUCTOS DUPLICADOS ── */}
      {seriesProductoId && <RegistrarSeriesProducto productoId={seriesProductoId} onCerrar={cerrarSeries} />}
      {modalFusion && (
        <div className="prod-modal-overlay" onClick={() => setModalFusion(null)}>
          <div className="prod-modal" onClick={(e) => e.stopPropagation()}>
            <div className="prod-modal-head">
              <h2>Fusionar producto duplicado</h2>
              <button className="prod-modal-close" onClick={() => setModalFusion(null)}>✕</button>
            </div>
            <div className="prod-modal-body">
              <p style={{ marginTop: 0, color: '#64748b', fontSize: '0.85rem' }}>
                <strong>{modalFusion.codigoPrincipal}</strong> — {modalFusion.nombre} quedará <strong>inactivo</strong> y
                su código quedará vinculado al producto que elija: la próxima compra con ese código ya irá directo
                a él, sin volver a crear un duplicado.
              </p>

              {!fusionDestino ? (() => {
                const buscando = fusionBusqueda.trim().length >= 2;
                const lista = buscando ? fusionResultados : fusionCandidatos;
                const cargando = buscando ? fusionBuscando : fusionCargandoCandidatos;
                return (
                  <>
                    <input
                      autoFocus
                      placeholder="Buscar por código o nombre (o elija una sugerencia abajo)..."
                      value={fusionBusqueda}
                      onChange={(e) => setFusionBusqueda(e.target.value)}
                      style={{
                        width: '100%', boxSizing: 'border-box', border: '1px solid #e2e8f0',
                        borderRadius: 10, padding: '10px 12px', fontSize: '.95rem', color: '#1e293b',
                      }}
                    />
                    {!buscando && (
                      <p style={{ fontSize: '.78rem', color: '#64748b', margin: '.5rem 0 0' }}>
                        {fusionCargandoCandidatos ? 'Buscando posibles coincidencias…' : lista.length > 0 ? 'Posibles coincidencias (por nombre parecido):' : 'No encontré coincidencias automáticas — busca manualmente arriba.'}
                      </p>
                    )}
                    <div style={{ maxHeight: 260, overflowY: 'auto', marginTop: '0.5rem' }}>
                      {cargando && <div className="prod-empty">Buscando...</div>}
                      {!cargando && buscando && lista.length === 0 && (
                        <div className="prod-empty">Sin resultados</div>
                      )}
                      {lista.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setFusionDestino(p)}
                          style={{
                            display: 'flex', justifyContent: 'space-between', width: '100%',
                            padding: '0.5rem 0.75rem', marginBottom: '0.25rem', textAlign: 'left',
                            background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, cursor: 'pointer',
                          }}
                        >
                          <span><strong>{p.codigoPrincipal}</strong> — {p.nombre}</span>
                          <span style={{ color: '#64748b' }}>Stock: {Number(p.stockActual || 0).toFixed(2)}</span>
                        </button>
                      ))}
                    </div>
                  </>
                );
              })() : (
                <>
                  <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 8, padding: '0.6rem 0.75rem', marginBottom: '0.75rem' }}>
                    Sobrevive: <strong>{fusionDestino.codigoPrincipal}</strong> — {fusionDestino.nombre}
                    <div style={{ fontSize: '.8rem', color: '#64748b' }}>Stock actual: {Number(fusionDestino.stockActual || 0).toFixed(2)}</div>
                    <button type="button" className="btn-secondary" style={{ marginTop: 6 }} onClick={() => setFusionDestino(null)}>
                      Cambiar producto
                    </button>
                  </div>
                  <p style={{ fontSize: '.85rem', color: '#1e293b', margin: '0 0 .3rem', fontWeight: 600 }}>
                    ¿"{modalFusion.nombre}" se vende TAL CUAL (como "{fusionDestino.nombre}"), o representa varias
                    unidades de "{fusionDestino.nombre}" que se venden sueltas?
                  </p>
                  <label style={{ display: 'block', marginBottom: '0.3rem' }}>
                    Unidades de "{fusionDestino.nombre}" que representa cada "{modalFusion.nombre}"
                    <input
                      type="number" min="1" step="1"
                      value={fusionUnidades}
                      onChange={(e) => setFusionUnidades(e.target.value)}
                    />
                  </label>
                  <p style={{ fontSize: '.78rem', color: '#64748b', margin: '0 0 .5rem' }}>
                    Deja <strong>1</strong> si se vende completo, sin dividir (ej. un paquete cerrado que se vende
                    tal cual).
                    {fusionSugerencia > 1 && Number(fusionUnidades) !== fusionSugerencia && (
                      <>
                        {' '}El nombre sugiere que trae {fusionSugerencia} unidades — si esas SÍ se venden sueltas,{' '}
                        <button
                          type="button"
                          onClick={() => setFusionUnidades(String(fusionSugerencia))}
                          style={{ background: 'none', border: 'none', padding: 0, color: '#7C3AED', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
                        >
                          usar {fusionSugerencia}
                        </button>.
                      </>
                    )}
                  </p>
                  <p style={{ fontSize: '.8rem', color: '#64748b' }}>
                    El stock de "{modalFusion.nombre}" ({Number(modalFusion.stockActual || 0).toFixed(2)}) se sumará
                    como {Number(modalFusion.stockActual || 0).toFixed(2)} × {Math.max(1, parseInt(fusionUnidades, 10) || 1)} ={' '}
                    <strong>{(Number(modalFusion.stockActual || 0) * Math.max(1, parseInt(fusionUnidades, 10) || 1)).toFixed(2)}</strong> al
                    stock de "{fusionDestino.nombre}".
                  </p>
                </>
              )}

              <div className="prod-actions full">
                <button className="btn-secondary" onClick={() => setModalFusion(null)} disabled={fusionEnviando}>Cancelar</button>
                {fusionDestino && (
                  <AccionEscritura className="btn-primary" onClick={confirmarFusion} disabled={fusionEnviando}>
                    {fusionEnviando ? 'Fusionando...' : 'Confirmar fusión'}
                  </AccionEscritura>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

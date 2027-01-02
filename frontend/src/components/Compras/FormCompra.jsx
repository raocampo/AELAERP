import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import { useEffect, useState } from 'react';
import AvisoBancarizacion from './AvisoBancarizacion';
import SugerenciaProveedor from './SugerenciaProveedor';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import CrearProductoRapido from '../shared/CrearProductoRapido';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { toInputFecha, hoyLocal } from '../../utils/fecha';
import DropZone from '../shared/DropZone';
import BotonEscaner from '../shared/BotonEscaner';
import { useLectorCodigo } from '../../context/useLectorCodigo';
import { guardarParaSincronizar } from '../../utils/syncQueue';
import { precargarCatalogos, buscarEnCatalogo } from '../../utils/catalogosOffline';
import { esErrorDeRed } from '../../utils/offlineUtils';
import { tienePermiso } from '../../utils/roles';
import './FormCompra.css';

const FORMAS_PAGO = [
  { codigo: '01', label: 'Sin utilización del sistema financiero' },
  { codigo: '15', label: 'Compensación de deudas' },
  { codigo: '16', label: 'Tarjeta de débito' },
  { codigo: '17', label: 'Dinero electrónico' },
  { codigo: '18', label: 'Tarjeta prepago' },
  { codigo: '19', label: 'Tarjeta de crédito' },
  { codigo: '20', label: 'Otros con utilización del sistema financiero' },
  { codigo: '21', label: 'Endoso de títulos' },
];

const hoy = () => hoyLocal();

const detalleVacio = () => ({
  codigoPrincipal: '',
  codigoAuxiliar: '',
  descripcion: '',
  cantidad: '',
  precioUnitario: '',
  precioVentaReferencial: '',
  utilidadPct: '',
  porcentajeIva: 15,
  esNoObjetoIva: false,
  esExentoIva: false,
  descuento: '0',
  inventariable: true,
});

function fmtFechaInput(valor) {
  if (!valor) return hoy();
  const result = toInputFecha(valor);
  return result || hoy();
}

function calcularLinea(detalle) {
  const cantidad = parseFloat(detalle.cantidad) || 0;
  const precioUnitario = parseFloat(detalle.precioUnitario) || 0;
  const descuento = Number((parseFloat(detalle.descuento) || 0).toFixed(4));
  const subtotal = Number(Math.max((cantidad * precioUnitario) - descuento, 0).toFixed(2));
  const iva = (!detalle.esNoObjetoIva && !detalle.esExentoIva && detalle.porcentajeIva > 0)
    ? Number((subtotal * (detalle.porcentajeIva / 100)).toFixed(2))
    : 0;
  return {
    subtotal,
    iva,
    total: subtotal + iva,
  };
}

function labelProveedor(proveedor) {
  if (!proveedor) return '';
  return `${proveedor.razonSocial} · ${proveedor.identificacion}`;
}

export default function FormCompra() {
  const navigate = useNavigate();
  const { sistema, usuario, esLite } = useAuth();
  // Registrar el pago junto con la compra pide lo mismo que Cuentas por Pagar.
  const puedePagar = !esLite && Boolean(sistema?.contabilidadHabilitada)
    && tienePermiso(usuario?.rol, 'cxp.gestionar', usuario?.permisosExtra);
  const [pago, setPago] = useState({ metodoPago: '', bancoId: '', cajaChicaId: '', referencia: '' });
  const [bancos, setBancos] = useState([]);
  const [fondos, setFondos] = useState([]);
  useEffect(() => {
    if (!puedePagar) return;
    api.get('/bancos').then((r) => setBancos((r.data?.data || []).filter((b) => b.activo))).catch(() => {});
    api.get('/caja-chica', { params: { estado: 'ACTIVO' } }).then((r) => setFondos(r.data?.data || [])).catch(() => {});
  }, [puedePagar]);
  // Código leído que no existe: abre la ventana "Crear producto" con él.
  const [codigoNuevo, setCodigoNuevo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [importando, setImportando] = useState(false);
  const [documentoImportado, setDocumentoImportado] = useState(null);
  const [buscandoSRI, setBuscandoSRI] = useState(false);
  const [mensajeSRI, setMensajeSRI] = useState('');
  const [claveAcceso, setClaveAcceso] = useState('');
  const [guardado, setGuardado] = useState(null);
  const [resumenGuardado, setResumenGuardado] = useState(null);
  const [proveedorBusqueda, setProveedorBusqueda] = useState('');
  const [proveedoresSugeridos, setProveedoresSugeridos] = useState([]);
  const [buscandoProveedorMaestro, setBuscandoProveedorMaestro] = useState(false);
  const [proveedorSeleccionado, setProveedorSeleccionado] = useState(null);
  const [form, setForm] = useState({
    proveedorId: null,
    tipoIdentificacionProveedor: '04',
    identificacionProveedor: '',
    razonSocialProveedor: '',
    nombreComercialProveedor: '',
    direccionProveedor: '',
    numeroFactura: '',
    numeroAutorizacion: '',
    claveAcceso: '',
    tipoComprobante: 'FACTURA',
    fechaEmision: hoy(),
    formaPago: '20',
    condicionPago: '',
    fechaVencimiento: '',
    observaciones: '',
    tipoGasto: '',
    esGastoPersonal: false,
    categoriaGastoPersonal: '',
    origenRegistro: 'MANUAL',
    xmlOrigen: '',
    crearProductosFaltantes: true,
    actualizarProductosExistentes: true,
    registrarInventario: Boolean(sistema?.inventarioHabilitado),
    registrarEgresoCaja: false,
    // Compras de importación (DIM/DAU) — solo aplica si tipoComprobante === 'IMPORTACION'
    numeroDim: '',
    fechaDim: hoy(),
    paisOrigenProveedor: '',
    valorFob: '',
    valorFlete: '',
    valorSeguro: '',
    valorDai: '',
    valorFodinfa: '',
    valorIce: '',
    valorIsd: '',
    tasaIvaImportacion: '15',
    tributosAduanerosPagados: true,
  });
  const [detalles, setDetalles] = useState([detalleVacio()]);
  const [codigoScanner, setCodigoScanner] = useState('');

  // Modo sin conexión: con internet se guarda una copia de proveedores y
  // productos en este equipo para poder buscarlos si se cae la conexión.
  useEffect(() => { precargarCatalogos(); }, []);

  useEffect(() => {
    let ignore = false;
    const termino = proveedorBusqueda.trim();

    if (proveedorSeleccionado && termino === labelProveedor(proveedorSeleccionado)) {
      setProveedoresSugeridos([]);
      return undefined;
    }

    if (termino.length < 2) {
      setProveedoresSugeridos([]);
      return undefined;
    }

    const timer = setTimeout(async () => {
      setBuscandoProveedorMaestro(true);
      try {
        const res = await api.get('/proveedores/buscar', { params: { q: termino } });
        if (!ignore) setProveedoresSugeridos(res.data?.data || []);
      } catch (error) {
        const local = esErrorDeRed(error) ? await buscarEnCatalogo('proveedores', termino) : [];
        if (!ignore) setProveedoresSugeridos(local);
      } finally {
        if (!ignore) setBuscandoProveedorMaestro(false);
      }
    }, 250);

    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [proveedorBusqueda, proveedorSeleccionado]);

  const reiniciarFormulario = () => {
    setGuardado(null);
    setPago({ metodoPago: '', bancoId: '', cajaChicaId: '', referencia: '' });
    setResumenGuardado(null);
    setDocumentoImportado(null);
    setClaveAcceso('');
    setProveedorBusqueda('');
    setProveedoresSugeridos([]);
    setProveedorSeleccionado(null);
    setForm({
      proveedorId: null,
      tipoIdentificacionProveedor: '04',
      identificacionProveedor: '',
      razonSocialProveedor: '',
      nombreComercialProveedor: '',
      direccionProveedor: '',
      numeroFactura: '',
      numeroAutorizacion: '',
      claveAcceso: '',
      tipoComprobante: 'FACTURA',
      fechaEmision: hoy(),
      formaPago: '20',
      condicionPago: '',
      fechaVencimiento: '',
      observaciones: '',
      origenRegistro: 'MANUAL',
      xmlOrigen: '',
      esGastoPersonal: false,
      categoriaGastoPersonal: '',
      crearProductosFaltantes: true,
      actualizarProductosExistentes: true,
      registrarInventario: Boolean(sistema?.inventarioHabilitado),
      registrarEgresoCaja: false,
      numeroDim: '',
      fechaDim: hoy(),
      paisOrigenProveedor: '',
      valorFob: '',
      valorFlete: '',
      valorSeguro: '',
      valorDai: '',
      valorFodinfa: '',
      valorIce: '',
      valorIsd: '',
      tasaIvaImportacion: '15',
      tributosAduanerosPagados: true,
    });
    setDetalles([detalleVacio()]);
  };

  const actualizarForm = (campo, valor) => {
    setForm((prev) => ({ ...prev, [campo]: valor }));
  };

  const aplicarProveedorSeleccionado = (proveedor, mensaje = 'Proveedor maestro cargado') => {
    setProveedorSeleccionado(proveedor);
    setProveedorBusqueda(labelProveedor(proveedor));
    setProveedoresSugeridos([]);
    setMensajeSRI(mensaje);
    setForm((prev) => ({
      ...prev,
      proveedorId: proveedor.id || null,
      tipoIdentificacionProveedor: proveedor.tipoIdentificacion || prev.tipoIdentificacionProveedor,
      identificacionProveedor: proveedor.identificacion || prev.identificacionProveedor,
      razonSocialProveedor: proveedor.razonSocial || prev.razonSocialProveedor,
      nombreComercialProveedor: proveedor.nombreComercial || '',
      direccionProveedor: proveedor.direccion || '',
    }));
  };

  const limpiarProveedorSeleccionado = () => {
    setProveedorSeleccionado(null);
    setProveedoresSugeridos([]);
    setForm((prev) => ({ ...prev, proveedorId: null }));
  };

  const consultarSRIProveedor = async (idParam) => {
    const limpio = (idParam ?? form.identificacionProveedor).trim();
    if (!/^\d{10}$/.test(limpio) && !/^\d{13}$/.test(limpio)) {
      if (limpio.length > 0) setMensajeSRI('Ingrese 10 dígitos (cédula) o 13 dígitos (RUC)');
      return;
    }

    setBuscandoSRI(true);
    setMensajeSRI('');
    try {
      const res = await api.get(`/proveedores/sri/${limpio}`);
      const d = res.data;
      if (d.success && d.data) {
        const c = d.data;
        if (c.id) {
          aplicarProveedorSeleccionado(c, d.fuente === 'bd' ? 'Proveedor encontrado en el maestro' : 'Proveedor cargado desde SRI');
        } else {
          limpiarProveedorSeleccionado();
          actualizarForm('tipoIdentificacionProveedor', c.tipoIdentificacion || form.tipoIdentificacionProveedor);
          actualizarForm('razonSocialProveedor', c.razonSocial || '');
          actualizarForm('nombreComercialProveedor', c.nombreComercial || '');
          actualizarForm('direccionProveedor', c.direccion || '');
        }
        if (d.requiereDatosManuales) {
          setMensajeSRI('Identificación válida — complete los datos del proveedor manualmente');
        } else {
          const fuente = d.fuente === 'sri' ? 'SRI' : d.fuente === 'empresa-local' ? 'sistema' : 'BD';
          setMensajeSRI(`✓ Encontrado en ${fuente}: ${c.razonSocial}`);
        }
      } else if (d.servicioNoDisponible) {
        setMensajeSRI('SRI no disponible — ingrese los datos del proveedor manualmente');
      } else if (d.encontrado === false) {
        setMensajeSRI('No encontrado en SRI — ingrese los datos manualmente');
      } else {
        setMensajeSRI('No se pudo obtener información — ingrese los datos manualmente');
      }
    } catch (err) {
      if (esErrorDeRed(err)) {
        const [local] = await buscarEnCatalogo('proveedores', limpio, 1);
        if (local && local.identificacion === limpio) {
          aplicarProveedorSeleccionado(local, 'Sin conexión: proveedor tomado de la copia guardada en este equipo');
        } else {
          setMensajeSRI('Sin conexión — no se puede consultar el SRI; ingrese los datos del proveedor manualmente');
        }
        return;
      }
      const msg = err.response?.data?.mensaje;
      setMensajeSRI(msg || 'Error al consultar el SRI — ingrese los datos manualmente');
    } finally {
      setBuscandoSRI(false);
    }
  };

  // Con plan Lite se mantiene la casilla «Invent.» de siempre.
  const conDestino = sistema?.planBasico === false;
  const destinoDe = (detalle) => detalle.destinoCompra || (detalle.inventariable ? 'INVENTARIO' : 'GASTO');
  const elegirDestino = (index, destinoCompra) => setDetalles((prev) => prev.map((d, i) => (i === index
    ? { ...d, destinoCompra, destinoConfirmado: true, inventariable: destinoCompra === 'INVENTARIO' }
    : d)));

  const actualizarDetalle = (index, campo, valor) => {
    setDetalles((prev) => prev.map((item, idx) => {
      if (idx !== index) return item;
      const next = { ...item, [campo]: valor };
      const costo = parseFloat(campo === 'precioUnitario' ? valor : next.precioUnitario) || 0;

      if (campo === 'utilidadPct') {
        // Utilidad% → calcular PVP
        const pct = parseFloat(valor);
        if (costo > 0 && !Number.isNaN(pct)) {
          next.precioVentaReferencial = (costo * (1 + pct / 100)).toFixed(4);
        }
      } else if (campo === 'precioVentaReferencial') {
        // PVP → calcular utilidad%
        const pvp = parseFloat(valor);
        if (costo > 0 && pvp > 0) {
          next.utilidadPct = (((pvp / costo) - 1) * 100).toFixed(2);
        } else {
          next.utilidadPct = '';
        }
      } else if (campo === 'precioUnitario') {
        // Costo cambió — recalcular PVP según utilidad vigente, o utilidad según PVP vigente
        const pct = parseFloat(next.utilidadPct);
        const pvp = parseFloat(next.precioVentaReferencial);
        if (costo > 0 && !Number.isNaN(pct) && pct !== 0) {
          next.precioVentaReferencial = (costo * (1 + pct / 100)).toFixed(4);
        } else if (costo > 0 && pvp > 0) {
          next.utilidadPct = (((pvp / costo) - 1) * 100).toFixed(2);
        }
      }
      return next;
    }));
  };

  const actualizarIva = (index, valor) => {
    setDetalles((prev) => prev.map((item, idx) => {
      if (idx !== index) return item;
      if (valor === 'NO_OBJETO') return { ...item, esNoObjetoIva: true, esExentoIva: false, porcentajeIva: 0 };
      if (valor === 'EXENTO')    return { ...item, esNoObjetoIva: false, esExentoIva: true, porcentajeIva: 0 };
      return { ...item, esNoObjetoIva: false, esExentoIva: false, porcentajeIva: Number(valor) };
    }));
  };

  const agregarLinea = () => setDetalles((prev) => [...prev, detalleVacio()]);
  const eliminarLinea = (index) => setDetalles((prev) => prev.filter((_, idx) => idx !== index));

  // Pistola de código de barras: agrega una línea de detalle ya poblada desde
  // el catálogo. A diferencia de Facturación (que usa precioUnitario del
  // producto como PVP), aquí el campo relevante es el COSTO del producto.
  const agregarLineaDesdeProducto = (prod) => {
    setDetalles((prev) => {
      const base = prev.length === 1 && !prev[0].codigoPrincipal && !prev[0].descripcion
        ? prev.slice(0, -1) // reemplaza la única línea vacía inicial
        : prev;
      return [...base, {
        codigoPrincipal: prod.codigoPrincipal,
        codigoAuxiliar:  prod.codigoAuxiliar || '',
        descripcion:     prod.nombre,
        cantidad:        '1',
        precioUnitario:  String(prod.costoUnitario || 0),
        precioVentaReferencial: String(prod.precioUnitario || 0),
        utilidadPct:     '',
        porcentajeIva:   prod.tarifaIva ?? 15,
        esNoObjetoIva:   false,
        esExentoIva:     false,
        descuento:       '0',
        inventariable:   prod.inventariable ?? true,
      }];
    });
    setCodigoScanner('');
  };

  // `codigoLeido`: viene de la cámara o del celular vinculado como lector.
  const buscarPorScanner = async (codigoLeido) => {
    const codigo = String(typeof codigoLeido === 'string' ? codigoLeido : codigoScanner).trim();
    if (!codigo) return;
    try {
      let items;
      try {
        const res = await api.get('/productos/buscar', { params: { q: codigo } });
        items = res.data?.data || [];
      } catch (error) {
        if (!esErrorDeRed(error)) throw error;
        items = await buscarEnCatalogo('productos', codigo);
      }
      const exacto = items.find((p) =>
        String(p.codigoPrincipal || '').trim().toUpperCase() === codigo.toUpperCase() ||
        String(p.codigoAuxiliar || '').trim().toUpperCase() === codigo.toUpperCase()
      );
      if (exacto) { agregarLineaDesdeProducto(exacto); return; }
      if (items.length === 1) { agregarLineaDesdeProducto(items[0]); return; }
      if (items.length > 1) { toast('Varios productos coinciden — use un código más específico'); return; }
      setCodigoScanner('');
      setCodigoNuevo(codigo); // abre "Crear producto" con el código ya cargado
    } catch {
      toast.error('Error al buscar el producto');
    }
  };

  // Códigos leídos con el celular vinculado (botón 📱 Lector celular).
  useLectorCodigo((codigo) => buscarPorScanner(codigo));

  const aplicarImportacion = (data, origen = 'XML') => {
    setDocumentoImportado(data);
    const proveedor = data?.proveedor || {};
    const comprobante = data?.comprobante || {};

    setForm((prev) => ({
      ...prev,
      proveedorId: prev.identificacionProveedor === proveedor.identificacionProveedor ? prev.proveedorId : null,
      tipoIdentificacionProveedor: proveedor.tipoIdentificacionProveedor || prev.tipoIdentificacionProveedor,
      identificacionProveedor: proveedor.identificacionProveedor || prev.identificacionProveedor,
      razonSocialProveedor: proveedor.razonSocialProveedor || prev.razonSocialProveedor,
      nombreComercialProveedor: proveedor.nombreComercialProveedor || prev.nombreComercialProveedor,
      direccionProveedor: proveedor.direccionProveedor || prev.direccionProveedor,
      numeroFactura: comprobante.numeroFactura || prev.numeroFactura,
      numeroAutorizacion: comprobante.numeroAutorizacion || prev.numeroAutorizacion,
      claveAcceso: comprobante.claveAcceso || prev.claveAcceso,
      fechaEmision: fmtFechaInput(comprobante.fechaEmision),
      formaPago: data?.pagos?.[0]?.formaPago || prev.formaPago,
      origenRegistro: origen,
      xmlOrigen: data?.xmlOrigen || '',
    }));
    if (!proveedorSeleccionado || proveedorSeleccionado.identificacion !== proveedor.identificacionProveedor) {
      setProveedorSeleccionado(null);
    }
    setProveedorBusqueda(proveedor.razonSocialProveedor || '');
    setProveedoresSugeridos([]);
    setClaveAcceso(comprobante.claveAcceso || comprobante.numeroAutorizacion || '');

    if (Array.isArray(data?.detalles) && data.detalles.length > 0) {
      setDetalles(data.detalles.map((detalle) => ({
        codigoPrincipal: detalle.codigoPrincipal || '',
        codigoAuxiliar: detalle.codigoAuxiliar || '',
        descripcion: detalle.descripcion || '',
        cantidad: String(detalle.cantidad || ''),
        precioUnitario: String(detalle.precioUnitario ?? ''),
        precioVentaReferencial: Number(detalle.precioVentaReferencial ?? detalle.precioUnitario ?? 0).toFixed(4),
        utilidadPct: detalle.utilidadPct != null ? String(detalle.utilidadPct) : '',
        porcentajeIva: [6, 7].includes(detalle.porcentajeIva) ? 0 : Number(detalle.porcentajeIva ?? 15),
        esNoObjetoIva: detalle.porcentajeIva === 6,
        esExentoIva: detalle.porcentajeIva === 7,
        descuento: String(detalle.descuento || 0),
        inventariable: detalle.inventariable !== false,
      })));
    }
  };

  const importarXml = async (event) => {
    const archivo = event.target.files?.[0];
    if (!archivo) return;

    setImportando(true);
    try {
      const formData = new FormData();
      formData.append('archivo', archivo);
      const res = await api.post('/compras/importar/xml', formData);
      aplicarImportacion(res.data?.data, 'XML');
      toast.success('XML cargado correctamente');
    } catch (error) {
      toast.error(esErrorDeRed(error)
        ? 'Leer el XML necesita conexión. Sin internet puede registrar la compra a mano.'
        : (error.response?.data?.mensaje || 'No se pudo leer el XML'));
    } finally {
      setImportando(false);
      event.target.value = '';
    }
  };

  const importarAutorizacion = async () => {
    if (!claveAcceso.trim()) {
      toast.error('Ingrese la clave de acceso o autorización');
      return;
    }

    setImportando(true);
    try {
      const res = await api.post('/compras/importar/autorizacion', { claveAcceso });
      aplicarImportacion(res.data?.data, 'AUTORIZACION');
      toast.success('Autorización recuperada correctamente');
    } catch (error) {
      toast.error(esErrorDeRed(error)
        ? 'Consultar la autorización en el SRI necesita conexión. Sin internet puede registrar la compra a mano.'
        : (error.response?.data?.mensaje || 'No se pudo consultar la autorización SRI'));
    } finally {
      setImportando(false);
    }
  };

  const coincideXml = form.tipoComprobante === 'FACTURA' &&
    documentoImportado?.proveedor.identificacionProveedor === form.identificacionProveedor.trim() &&
    documentoImportado.comprobante.numeroFactura === form.numeroFactura.trim() &&
    documentoImportado.detalles.length === detalles.length &&
    detalles.every((detalle, index) => {
      const original = documentoImportado.detalles[index];
      const tarifa = detalle.esNoObjetoIva ? 6 : detalle.esExentoIva ? 7 : Number(detalle.porcentajeIva);
      return tarifa === original.porcentajeIva &&
        ['cantidad', 'precioUnitario', 'descuento'].every((campo) => Number(detalle[campo]) === original[campo]);
    });

  const resumen = coincideXml ? documentoImportado.totales : detalles.reduce((acc, detalle) => {
    const calc = calcularLinea(detalle);
    const pct = Number(detalle.porcentajeIva);
    if (detalle.esNoObjetoIva) acc.subtotalNoObjeto += calc.subtotal;
    else if (detalle.esExentoIva) acc.subtotalExento += calc.subtotal;
    else if (pct === 5) acc.subtotal5 += calc.subtotal;
    else if (pct === 8) acc.subtotal8 += calc.subtotal;
    else if (pct === 12 || pct === 14) acc.subtotal12 += calc.subtotal;
    else if (pct === 15) acc.subtotal15 += calc.subtotal;
    else acc.subtotal0 += calc.subtotal;
    acc.totalIva += calc.iva;
    acc.total += calc.total;
    acc.totalDescuento += parseFloat(detalle.descuento) || 0;
    return acc;
  }, {
    subtotal0: 0,
    subtotal5: 0,
    subtotal8: 0,
    subtotal12: 0,
    subtotal15: 0,
    subtotalNoObjeto: 0,
    subtotalExento: 0,
    totalIva: 0,
    total: 0,
    totalDescuento: 0,
  });

  const totalGeneral = coincideXml ? resumen.importeTotal : resumen.total;
  // 'caja' usa el egreso de caja de la compra; los demás, un pago a proveedor.
  const medioPago = form.registrarEgresoCaja ? 'caja' : pago.metodoPago;
  const pagada = medioPago !== '';
  const elegirPago = (valor) => {
    actualizarForm('registrarEgresoCaja', valor === 'caja');
    setPago((p) => ({ ...p, metodoPago: valor === 'caja' ? '' : valor }));
  };

  const guardar = async (event) => {
    event.preventDefault();

    if (!form.identificacionProveedor.trim() || !form.razonSocialProveedor.trim()) {
      toast.error('Complete los datos del proveedor');
      return;
    }
    if (!form.numeroFactura.trim()) {
      toast.error('Ingrese el número de factura de compra');
      return;
    }
    if (detalles.length === 0) {
      toast.error('Debe registrar al menos una línea');
      return;
    }

    setLoading(true);
    let payload = null;
    try {
      payload = {
        proveedorId: form.proveedorId,
        tipoIdentificacionProveedor: form.tipoIdentificacionProveedor,
        identificacionProveedor: form.identificacionProveedor.trim(),
        razonSocialProveedor: form.razonSocialProveedor.trim(),
        nombreComercialProveedor: form.nombreComercialProveedor.trim(),
        direccionProveedor: form.direccionProveedor.trim(),
        numeroFactura: form.numeroFactura.trim(),
        numeroAutorizacion: form.numeroAutorizacion.trim(),
        claveAcceso: form.claveAcceso.trim(),
        tipoComprobante: form.tipoComprobante,
        fechaEmision: form.fechaEmision,
        observaciones: form.observaciones.trim(),
        ...(!esLite && form.condicionPago ? { condicionPago: form.condicionPago, fechaVencimiento: form.condicionPago === 'CREDITO' ? form.fechaVencimiento : null } : {}),
        tipoGasto: form.tipoGasto || null,
        esGastoPersonal: form.esGastoPersonal,
        categoriaGastoPersonal: form.esGastoPersonal ? (form.categoriaGastoPersonal || null) : null,
        origenRegistro: form.origenRegistro,
        xmlOrigen: form.xmlOrigen,
        crearProductosFaltantes: form.esGastoPersonal ? false : form.crearProductosFaltantes,
        actualizarProductosExistentes: form.actualizarProductosExistentes,
        registrarInventario: (sistema?.inventarioHabilitado && !form.esGastoPersonal) ? form.registrarInventario : false,
        registrarEgresoCaja: sistema?.cajaDiariaHabilitada ? form.registrarEgresoCaja : false,
        pago: puedePagar && pago.metodoPago && !form.registrarEgresoCaja ? pago : null,
        ...(form.tipoComprobante === 'IMPORTACION' ? {
          numeroDim: form.numeroDim.trim(),
          fechaDim: form.fechaDim,
          paisOrigenProveedor: form.paisOrigenProveedor.trim(),
          valorFob: form.valorFob,
          valorFlete: form.valorFlete,
          valorSeguro: form.valorSeguro,
          valorDai: form.valorDai,
          valorFodinfa: form.valorFodinfa,
          valorIce: form.valorIce,
          valorIsd: form.valorIsd,
          tasaIvaImportacion: form.tasaIvaImportacion,
          tributosAduanerosPagados: form.tributosAduanerosPagados,
        } : {}),
        pagos: coincideXml && documentoImportado.pagos[0]?.formaPago === form.formaPago ? undefined : [{
          formaPago: form.formaPago,
          total: totalGeneral.toFixed(2),
        }],
        detalles: detalles.map((detalle) => ({
          codigoPrincipal: detalle.codigoPrincipal,
          codigoAuxiliar: detalle.codigoAuxiliar,
          descripcion: detalle.descripcion,
          cantidad: detalle.cantidad,
          precioUnitario: detalle.precioUnitario,
          precioVentaReferencial: detalle.precioVentaReferencial || detalle.precioUnitario,
          utilidadPct: detalle.utilidadPct !== '' ? parseFloat(detalle.utilidadPct) : null,
          porcentajeIva: detalle.porcentajeIva,
          esNoObjetoIva: detalle.esNoObjetoIva,
          esExentoIva: detalle.esExentoIva,
          descuento: detalle.descuento,
          inventariable: detalle.inventariable,
          ...(conDestino ? {
            destinoCompra: destinoDe(detalle),
            destinoConfirmado: Boolean(detalle.destinoConfirmado),
            noDeducible: Boolean(detalle.noDeducible),
          } : {}),
        })),
      };

      const res = await api.post('/compras', payload);
      setGuardado(res.data?.data || null);
      setResumenGuardado(res.data?.resumen || null);
      toast.success('Factura de compra registrada');
    } catch (error) {
      if (payload && esErrorDeRed(error)) {
        // Sin conexión: se guarda en este equipo y se envía al volver el
        // internet. Si llegara dos veces, el servidor la rechaza (409: misma
        // factura del mismo proveedor) y la cola la da por enviada.
        await guardarParaSincronizar('/compras', {
          body: payload,
          entidad: 'compra',
          descripcion: `Compra ${payload.numeroFactura} · ${payload.razonSocialProveedor}`,
        });
        setGuardado({
          numeroFactura: payload.numeroFactura,
          razonSocialProveedor: payload.razonSocialProveedor,
          importeTotal: totalGeneral,
          sinConexion: true,
        });
        setResumenGuardado(null);
        toast.success('Sin conexión: la compra quedó guardada en este equipo.');
      } else {
        toast.error(error.response?.data?.mensaje || 'No se pudo registrar la compra');
      }
    } finally {
      setLoading(false);
    }
  };

  if (guardado) {
    return (
      <div className="compra-page">
        <div className="compra-success">
          <div className="compra-success-icon">{guardado.sinConexion ? '⏳' : '✓'}</div>
          <h1>{guardado.sinConexion ? 'Compra guardada sin conexión' : 'Compra registrada'}</h1>
          <p>{guardado.numeroFactura} · {guardado.razonSocialProveedor}</p>
          <strong>{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(guardado.importeTotal || 0))}</strong>

          {guardado.sinConexion ? (
            <p className="compra-helper-text">
              Quedó guardada en este equipo y se enviará sola al volver el internet; entonces se
              actualizarán el inventario, los productos y la caja. Si el servidor la rechaza, aparecerá
              un aviso en rojo arriba para revisarla.
            </p>
          ) : (
          <div className="compra-success-grid">
            <span>Productos creados: <strong>{resumenGuardado?.productosCreados || 0}</strong></span>
            <span>Productos actualizados: <strong>{resumenGuardado?.productosActualizados || 0}</strong></span>
            <span>Movimientos de inventario: <strong>{resumenGuardado?.movimientosInventario || 0}</strong></span>
            <span>Egreso en caja: <strong>{resumenGuardado?.egresoCajaRegistrado ? 'Sí' : 'No'}</strong></span>
          </div>
          )}

          <div className="compra-header-actions">
            <button className="btn-secondary" onClick={() => navigate('/compras')}>Ver compras</button>
            <AccionEscritura className="btn-primary" onClick={reiniciarFormulario}>Nueva compra</AccionEscritura>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="compra-page">
      <div className="compra-header">
        <div>
          <h1>Nueva factura de compra</h1>
          <p>Registre compras manuales o precargadas desde XML/autorización, con actualización opcional del catálogo e inventario.</p>
        </div>
        <div className="compra-header-actions">
          <button className="btn-secondary" onClick={() => navigate('/compras')}>Volver al listado</button>
          <button className="btn-secondary" onClick={() => navigate('/dashboard')}>Dashboard</button>
        </div>
      </div>

      <form className="compra-grid" onSubmit={guardar}>
        <section className="compra-card compra-card-wide">
          <div className="compra-section-header">
            <div>
              <h2>Precarga</h2>
              <p>Use XML o clave de acceso del SRI para completar proveedor, factura y detalle.</p>
            </div>
          </div>

          <div className="compra-import-grid">
            <div>
              <span style={{ fontWeight: 700, fontSize: '0.9rem', display: 'block', marginBottom: '6px' }}>Importar XML</span>
              <DropZone
                accept=".xml,text/xml"
                icon="📄"
                label="Arrastre o seleccione el XML"
                sublabel="Factura de compra .xml"
                disabled={importando}
                onChange={([f]) => { if (f) importarXml({ target: { files: [f] } }); }}
              />
            </div>
            <div className="compra-keybox">
              <input
                value={claveAcceso}
                onChange={(e) => setClaveAcceso(e.target.value)}
                placeholder="Clave de acceso o autorización"
              />
              <AccionEscritura type="button" className="btn-secondary" onClick={importarAutorizacion} disabled={importando}>
                {importando ? 'Consultando...' : 'Traer del SRI'}
              </AccionEscritura>
            </div>
          </div>
        </section>

        <section className="compra-card">
          <h2>Proveedor</h2>
          <div className="compra-fields">
            <label className="wide">
              <span>Proveedor guardado</span>
              <div className="compra-provider-master">
                <input
                  value={proveedorBusqueda}
                  onChange={(e) => setProveedorBusqueda(e.target.value)}
                  placeholder="Buscar por RUC, cédula o razón social"
                />
                <button type="button" className="btn-secondary" onClick={() => navigate('/proveedores')}>
                  Abrir maestro
                </button>
              </div>

              {buscandoProveedorMaestro && (
                <small className="compra-helper-text">Buscando proveedores guardados...</small>
              )}

              {proveedoresSugeridos.length > 0 && (
                <div className="compra-provider-results">
                  {proveedoresSugeridos.map((proveedor) => (
                    <button
                      key={proveedor.id}
                      type="button"
                      className="compra-provider-option"
                      onClick={() => aplicarProveedorSeleccionado(proveedor)}
                    >
                      <strong>{proveedor.razonSocial}</strong>
                      <span>{proveedor.identificacion}{proveedor.nombreComercial ? ` · ${proveedor.nombreComercial}` : ''}</span>
                    </button>
                  ))}
                </div>
              )}

              {form.proveedorId && proveedorSeleccionado && (
                <div className="compra-provider-linked">
                  <span>Vinculado al maestro: <strong>{labelProveedor(proveedorSeleccionado)}</strong></span>
                  <button type="button" onClick={limpiarProveedorSeleccionado}>Quitar vínculo</button>
                </div>
              )}
            </label>
            <label>
              <span>Tipo identificación</span>
              <select value={form.tipoIdentificacionProveedor} onChange={(e) => actualizarForm('tipoIdentificacionProveedor', e.target.value)}>
                <option value="04">RUC</option>
                <option value="05">Cédula</option>
                <option value="06">Pasaporte</option>
              </select>
            </label>
            <label>
              <span>Identificación</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  style={{ flex: 1 }}
                  value={form.identificacionProveedor}
                  onChange={(e) => {
                    actualizarForm('identificacionProveedor', e.target.value);
                    if (proveedorSeleccionado && e.target.value.trim() !== proveedorSeleccionado.identificacion) {
                      limpiarProveedorSeleccionado();
                    }
                    setMensajeSRI('');
                  }}
                  onBlur={(e) => { if (!buscandoSRI) consultarSRIProveedor(e.target.value); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); consultarSRIProveedor(form.identificacionProveedor); } }}
                  placeholder="RUC (13 dígitos) o cédula (10 dígitos)"
                />
                <button
                  type="button"
                  onClick={() => consultarSRIProveedor(form.identificacionProveedor)}
                  disabled={buscandoSRI}
                  style={{
                    padding: '0 12px', borderRadius: 8, border: '1px solid #c8d8ef',
                    background: '#f0f6ff', color: '#2563eb', fontWeight: 600,
                    cursor: buscandoSRI ? 'wait' : 'pointer', whiteSpace: 'nowrap', fontSize: 13,
                  }}
                >
                  {buscandoSRI ? '…' : '🔍 SRI'}
                </button>
              </div>
              {buscandoSRI && <small style={{ color: '#2563eb', marginTop: 2, display: 'block' }}>Consultando SRI...</small>}
              {mensajeSRI && !buscandoSRI && (
                <small style={{ color: mensajeSRI.startsWith('✓') ? '#2a7a2a' : '#b85a00', marginTop: 2, display: 'block' }}>
                  {mensajeSRI}
                </small>
              )}
            </label>
            <label className="wide">
              <span>Razón social</span>
              <input value={form.razonSocialProveedor} onChange={(e) => actualizarForm('razonSocialProveedor', e.target.value)} />
            </label>
            <label>
              <span>Nombre comercial</span>
              <input value={form.nombreComercialProveedor} onChange={(e) => actualizarForm('nombreComercialProveedor', e.target.value)} />
            </label>
            <label className="wide">
              <span>Dirección</span>
              <input value={form.direccionProveedor} onChange={(e) => actualizarForm('direccionProveedor', e.target.value)} />
            </label>
          </div>
          {!esLite && (
            <SugerenciaProveedor
              proveedorId={form.proveedorId}
              fechaEmision={form.fechaEmision}
              onUsarCredito={(fechaVencimiento) => setForm((prev) => ({ ...prev, condicionPago: 'CREDITO', fechaVencimiento }))}
            />
          )}
        </section>

        <section className="compra-card">
          <h2>Comprobante</h2>
          <div className="compra-fields">
            <label>
              <span>Tipo de comprobante</span>
              <select value={form.tipoComprobante} onChange={(e) => actualizarForm('tipoComprobante', e.target.value)}>
                <option value="FACTURA">📄 Factura</option>
                <option value="NOTA_VENTA">🧾 Nota de Venta (proveedor RIMPE Negocio Popular)</option>
                {sistema?.importacionesHabilitado && (
                  <option value="IMPORTACION">🚢 Importación (DIM/DAU)</option>
                )}
              </select>
              {form.tipoComprobante === 'NOTA_VENTA' && (
                <small className="compra-helper-text">
                  Documento sin derecho a crédito tributario de IVA — se declara en el ATS
                  como "02 Nota de Venta", no como factura.
                </small>
              )}
              {form.tipoComprobante === 'IMPORTACION' && (
                <small className="compra-helper-text">
                  Se declara en el ATS como "20 Documento de Importación". El IVA de
                  importación sí da derecho a crédito tributario.
                </small>
              )}
            </label>
            <label>
              <span>{form.tipoComprobante === 'NOTA_VENTA' ? 'Número de nota de venta' : 'Número de factura'}</span>
              <input value={form.numeroFactura} onChange={(e) => actualizarForm('numeroFactura', e.target.value)} placeholder="001-001-000000001" />
              <small className="compra-helper-text">Formato 001-001-000000001: hasta 17 caracteres, con un secuencial de hasta 9 dígitos.</small>
            </label>
            <label>
              <span>Número autorización</span>
              <input value={form.numeroAutorizacion} onChange={(e) => actualizarForm('numeroAutorizacion', e.target.value)} />
            </label>
            <label>
              <span>Clave de acceso</span>
              <input value={form.claveAcceso} onChange={(e) => actualizarForm('claveAcceso', e.target.value)} />
            </label>
            <label>
              <span>Fecha emisión</span>
              <input type="date" value={form.fechaEmision} onChange={(e) => actualizarForm('fechaEmision', e.target.value)} />
            </label>
            <label>
              <span>Forma de pago</span>
              <select value={form.formaPago} onChange={(e) => actualizarForm('formaPago', e.target.value)}>
                {FORMAS_PAGO.map((item) => (
                  <option key={item.codigo} value={item.codigo}>{item.codigo} - {item.label}</option>
                ))}
              </select>
            </label>
            {!esLite && (
              <label>
                <span>Condición</span>
                <select value={form.condicionPago} onChange={(e) => actualizarForm('condicionPago', e.target.value)}>
                  <option value="">Según el comprobante</option>
                  <option value="CONTADO">Contado</option>
                  <option value="CREDITO">Crédito</option>
                </select>
              </label>
            )}
            {!esLite && form.condicionPago === 'CREDITO' && (
              <label>
                <span>Vence</span>
                <input type="date" required value={form.fechaVencimiento} min={form.fechaEmision} onChange={(e) => actualizarForm('fechaVencimiento', e.target.value)} />
              </label>
            )}
            <label className="wide">
              <span>Tipo de gasto (deducción SRI)</span>
              <select value={form.tipoGasto} onChange={(e) => actualizarForm('tipoGasto', e.target.value)}>
                <option value="">— Sin clasificar —</option>
                <option value="SALUD">🏥 Salud</option>
                <option value="EDUCACION">📚 Educación</option>
                <option value="ALIMENTACION">🍽 Alimentación</option>
                <option value="VIVIENDA">🏠 Vivienda</option>
                <option value="VESTIMENTA">👔 Vestimenta</option>
                <option value="TURISMO">✈ Turismo</option>
                <option value="GASTOS_PERSONALES">👤 Gastos Personales</option>
                <option value="GASTOS_PROFESIONALES">💼 Gastos Profesionales</option>
                <option value="OTROS">📦 Otros deducibles</option>
              </select>
            </label>
            <label className="compra-check wide" style={{ borderTop: '1px dashed #e2e8f0', paddingTop: '.6rem' }}>
              <input
                type="checkbox"
                checked={form.esGastoPersonal}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setForm((prev) => ({
                    ...prev,
                    esGastoPersonal: checked,
                    categoriaGastoPersonal: checked ? prev.categoriaGastoPersonal : '',
                    // Un gasto personal (ej. medicina para consumo propio) nunca
                    // debe crear productos ni entrar al inventario de reventa.
                    crearProductosFaltantes: checked ? false : prev.crearProductosFaltantes,
                    registrarInventario: checked ? false : prev.registrarInventario,
                  }));
                }}
              />
              <span>Es gasto personal (excluir de declaración IVA F104, no afecta inventario)</span>
            </label>
            {form.esGastoPersonal && (
              <label className="wide">
                <span>Categoría de gasto personal</span>
                <select value={form.categoriaGastoPersonal} onChange={(e) => actualizarForm('categoriaGastoPersonal', e.target.value)}>
                  <option value="">— Seleccione categoría —</option>
                  <option value="personal">Gastos personales</option>
                  <option value="profesional">Gastos profesionales</option>
                  <option value="otros_deducibles">Otros deducibles</option>
                </select>
              </label>
            )}
            <label className="wide">
              <span>Observaciones</span>
              <textarea value={form.observaciones} onChange={(e) => actualizarForm('observaciones', e.target.value)} rows={3} />
            </label>
          </div>
        </section>

        {form.tipoComprobante === 'IMPORTACION' && (
          <section className="compra-card">
            <h2>Datos de Importación (DIM/DAU)</h2>
            <div className="compra-fields">
              <label>
                <span>Número DIM/DAU</span>
                <input value={form.numeroDim} onChange={(e) => actualizarForm('numeroDim', e.target.value)} placeholder="Declaración Aduanera de Importación" />
              </label>
              <label>
                <span>Fecha DIM/DAU</span>
                <input type="date" value={form.fechaDim} onChange={(e) => actualizarForm('fechaDim', e.target.value)} />
              </label>
              <label>
                <span>País de origen (ISO-2)</span>
                <input value={form.paisOrigenProveedor} onChange={(e) => actualizarForm('paisOrigenProveedor', e.target.value.toUpperCase())} placeholder="CN, US, CO…" maxLength={2} />
              </label>
              <label>
                <span>Valor FOB ($)</span>
                <input type="number" step="0.01" min="0" value={form.valorFob} onChange={(e) => actualizarForm('valorFob', e.target.value)} />
              </label>
              <label>
                <span>Flete ($)</span>
                <input type="number" step="0.01" min="0" value={form.valorFlete} onChange={(e) => actualizarForm('valorFlete', e.target.value)} />
              </label>
              <label>
                <span>Seguro ($)</span>
                <input type="number" step="0.01" min="0" value={form.valorSeguro} onChange={(e) => actualizarForm('valorSeguro', e.target.value)} />
              </label>
              <label>
                <span>Valor CIF (calculado)</span>
                <input type="text" disabled value={(Number(form.valorFob || 0) + Number(form.valorFlete || 0) + Number(form.valorSeguro || 0)).toFixed(2)} />
              </label>
              <label>
                <span>DAI — Arancel (Ad-Valorem) ($)</span>
                <input type="number" step="0.01" min="0" value={form.valorDai} onChange={(e) => actualizarForm('valorDai', e.target.value)} />
              </label>
              <label>
                <span>FODINFA ($)</span>
                <input
                  type="number" step="0.01" min="0"
                  value={form.valorFodinfa}
                  onChange={(e) => actualizarForm('valorFodinfa', e.target.value)}
                  placeholder={((Number(form.valorFob || 0) + Number(form.valorFlete || 0) + Number(form.valorSeguro || 0)) * 0.005).toFixed(2)}
                />
                <small className="compra-helper-text">0.5% del CIF por defecto si se deja vacío — editable con el valor real del DIM.</small>
              </label>
              <label>
                <span>ICE ($, si aplica)</span>
                <input type="number" step="0.01" min="0" value={form.valorIce} onChange={(e) => actualizarForm('valorIce', e.target.value)} />
              </label>
              <label>
                <span>Tarifa IVA importación</span>
                <select value={form.tasaIvaImportacion} onChange={(e) => actualizarForm('tasaIvaImportacion', e.target.value)}>
                  <option value="15">15%</option>
                  <option value="5">5%</option>
                  <option value="0">0%</option>
                </select>
                <small className="compra-helper-text">Base: CIF + DAI + FODINFA + ICE. El IVA calculado es crédito tributario.</small>
              </label>
              <label>
                <span>ISD — Salida de Divisas ($, si aplica)</span>
                <input type="number" step="0.01" min="0" value={form.valorIsd} onChange={(e) => actualizarForm('valorIsd', e.target.value)} />
                <small className="compra-helper-text">
                  Tarifa general 5%, con exenciones/reducciones según partida arancelaria y
                  decretos vigentes — verificar con la contadora cuál aplica a esta importación.
                </small>
              </label>
              <label className="compra-check">
                <input type="checkbox" checked={form.tributosAduanerosPagados} onChange={(e) => actualizarForm('tributosAduanerosPagados', e.target.checked)} />
                <span>Tributos aduaneros ya pagados a la SENAE</span>
              </label>
              {!form.tributosAduanerosPagados && (
                <small className="compra-helper-text">
                  Se registrará como "Tributos Aduaneros por Pagar" en vez de un pago desde Bancos.
                </small>
              )}
            </div>
          </section>
        )}

        <section className="compra-card compra-card-wide">
          <div className="compra-section-header">
            <div>
              <h2>Detalle de compra</h2>
              <p>Cada línea puede crear o enlazar productos existentes para alimentar inventario.</p>
            </div>
            <button type="button" className="btn-secondary" onClick={agregarLinea}>Agregar línea</button>
          </div>

          <div className="compra-scanner-bar">
            <span>Escanear código de barras:</span>
            <input
              value={codigoScanner}
              onChange={(e) => setCodigoScanner(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); buscarPorScanner(); } }}
              placeholder="Código de barras o código interno del producto..."
            />
            <button type="button" className="btn-secondary" onClick={() => buscarPorScanner()}>Agregar por código</button>
            <BotonEscaner onCodigo={(codigo) => buscarPorScanner(codigo)} titulo="Agregar productos con la cámara" />
            {codigoNuevo && (
              <CrearProductoRapido compra codigo={codigoNuevo} onCerrar={() => setCodigoNuevo(null)}
                onCreado={(p) => { setCodigoNuevo(null); if (p) agregarLineaDesdeProducto(p); }} />
            )}
          </div>

          <div className="compra-table-wrap">
            <table className="compra-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Auxiliar</th>
                  <th>Descripción</th>
                  <th>Cant.</th>
                  <th>Costo</th>
                  <th title="Utilidad sobre el costo (%)">Utilidad %</th>
                  <th title="Precio de venta al público">PVP</th>
                  <th>IVA</th>
                  <th>Desc.</th>
                  <th>{conDestino ? 'Destino' : 'Invent.'}</th>
                  <th>Total</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {detalles.map((detalle, index) => {
                  const calc = coincideXml ? documentoImportado.detalles[index] : calcularLinea(detalle);
                  return (
                    <tr key={`${index}-${detalle.codigoPrincipal}`}>
                      <td><input value={detalle.codigoPrincipal} onChange={(e) => actualizarDetalle(index, 'codigoPrincipal', e.target.value)} /></td>
                      <td><input value={detalle.codigoAuxiliar} onChange={(e) => actualizarDetalle(index, 'codigoAuxiliar', e.target.value)} /></td>
                      <td><input value={detalle.descripcion} onChange={(e) => actualizarDetalle(index, 'descripcion', e.target.value)} /></td>
                      <td><input type="number" step={coincideXml ? "any" : "0.001"} min="0" value={detalle.cantidad} onChange={(e) => actualizarDetalle(index, 'cantidad', e.target.value)} /></td>
                      <td><input type="number" step={coincideXml ? "any" : "0.0001"} min="0" value={detalle.precioUnitario} onChange={(e) => actualizarDetalle(index, 'precioUnitario', e.target.value)} /></td>
                      <td>
                        <input
                          type="number" step="0.01" min="0"
                          value={detalle.utilidadPct}
                          onChange={(e) => actualizarDetalle(index, 'utilidadPct', e.target.value)}
                          placeholder="0.00"
                          style={{ width: 70 }}
                          title="Utilidad sobre el costo. Cambia el PVP automáticamente."
                        />
                      </td>
                      <td>
                        <input
                          type="number" step="0.0001" min="0"
                          value={detalle.precioVentaReferencial}
                          onChange={(e) => actualizarDetalle(index, 'precioVentaReferencial', e.target.value)}
                          placeholder="0.0000"
                          title="Precio de venta. Cambia la Utilidad% automáticamente."
                        />
                      </td>
                      <td>
                        <select
                          value={detalle.esNoObjetoIva ? 'NO_OBJETO' : detalle.esExentoIva ? 'EXENTO' : detalle.porcentajeIva}
                          onChange={(e) => actualizarIva(index, e.target.value)}
                        >
                          <option value={0}>0%</option>
                          <option value={5}>5%</option>
                          <option value={8}>8% (feriado)</option>
                          <option value={12}>12%</option>
                          <option value={14}>14%</option>
                          <option value={15}>15%</option>
                          <option value="NO_OBJETO">No objeto de IVA</option>
                          <option value="EXENTO">Exenta de IVA</option>
                        </select>
                      </td>
                      <td><input type="number" step={coincideXml ? "any" : "0.0001"} min="0" value={detalle.descuento} onChange={(e) => actualizarDetalle(index, 'descuento', e.target.value)} /></td>
                      <td>
                        {conDestino ? (
                          <div className="compra-destino">
                            <select aria-label="Destino de la línea" value={destinoDe(detalle)} onChange={(e) => elegirDestino(index, e.target.value)}>
                              <option value="INVENTARIO">Inventario</option>
                              <option value="GASTO">Gasto</option>
                              <option value="ACTIVO_FIJO">Activo fijo</option>
                            </select>
                            <label>
                              <input type="checkbox" checked={Boolean(detalle.noDeducible)} onChange={(e) => actualizarDetalle(index, 'noDeducible', e.target.checked)} />
                              No deducible
                            </label>
                          </div>
                        ) : (
                          <input type="checkbox" checked={detalle.inventariable} onChange={(e) => actualizarDetalle(index, 'inventariable', e.target.checked)} />
                        )}
                      </td>
                      <td className="money">{calc.total.toFixed(2)}</td>
                      <td>
                        {detalles.length > 1 && (
                          <AccionEscritura type="button" className="compra-delete" onClick={() => eliminarLinea(index)}>×</AccionEscritura>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="compra-card">
          <h2>Automatizaciones</h2>
          {form.esGastoPersonal && (
            <p style={{ color: '#b45309', fontSize: '.85rem', marginTop: 0 }}>
              Marcada como gasto personal — no se crearán productos ni movimientos de inventario.
            </p>
          )}
          <label className="compra-check">
            <input
              type="checkbox"
              checked={form.crearProductosFaltantes}
              onChange={(e) => actualizarForm('crearProductosFaltantes', e.target.checked)}
              disabled={form.esGastoPersonal}
            />
            <span>Crear productos faltantes automáticamente</span>
          </label>
          <label className="compra-check">
            <input type="checkbox" checked={form.actualizarProductosExistentes} onChange={(e) => actualizarForm('actualizarProductosExistentes', e.target.checked)} />
            <span>Actualizar costo de productos existentes</span>
          </label>
          <label className="compra-check">
            <input
              type="checkbox"
              checked={form.registrarInventario}
              onChange={(e) => actualizarForm('registrarInventario', e.target.checked)}
              disabled={!sistema?.inventarioHabilitado || form.esGastoPersonal}
            />
            <span>Registrar entrada en inventario</span>
          </label>
          {!puedePagar ? (
            <label className="compra-check">
              <input
                type="checkbox"
                checked={form.registrarEgresoCaja}
                onChange={(e) => actualizarForm('registrarEgresoCaja', e.target.checked)}
                disabled={!sistema?.cajaDiariaHabilitada}
              />
              <span>Registrar pago como egreso de caja</span>
            </label>
          ) : (
            <div className="compra-pago">
              <h3 id="compra-pago-titulo">Pago de esta compra</h3>
              <div className="compra-pago-opciones" role="radiogroup" aria-labelledby="compra-pago-titulo">
                <button type="button" role="radio" aria-checked={!pagada} className={pagada ? '' : 'activa'} onClick={() => elegirPago('')}>
                  <strong>Queda por pagar</strong>
                  <small>Va a Cuentas por Pagar</small>
                </button>
                <button type="button" role="radio" aria-checked={pagada} className={pagada ? 'activa' : ''}
                  onClick={() => { if (!pagada) elegirPago(sistema?.cajaDiariaHabilitada ? 'caja' : 'efectivo'); }}>
                  <strong>Ya está pagada</strong>
                  <small>No genera deuda</small>
                </button>
              </div>
              {pagada && (
                <div className="compra-fields compra-pago-detalle">
                  <label className="wide">
                    <span>¿Cómo se pagó?</span>
                    <select value={medioPago} onChange={(e) => elegirPago(e.target.value)}>
                      {sistema?.cajaDiariaHabilitada && <option value="caja">Efectivo de la caja del día</option>}
                      <option value="efectivo">Efectivo (no sale de la caja)</option>
                      <option value="transferencia">Transferencia</option>
                      <option value="tarjeta">Tarjeta</option>
                      <option value="app">App bancaria / billetera (DeUna, etc.)</option>
                      <option value="cheque">Cheque</option>
                      {fondos.length > 0 && <option value="caja_chica">Caja chica</option>}
                    </select>
                  </label>
                  {['transferencia', 'tarjeta', 'app', 'cheque'].includes(pago.metodoPago) && (
                    <>
                      <label>
                        <span>Banco</span>
                        <select value={pago.bancoId} onChange={(e) => setPago((p) => ({ ...p, bancoId: e.target.value }))}>
                          <option value="">Sin especificar</option>
                          {bancos.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                        </select>
                      </label>
                      <label>
                        <span>{pago.metodoPago === 'cheque' ? 'N° de cheque' : 'Referencia'}</span>
                        <input value={pago.referencia} placeholder="Opcional" onChange={(e) => setPago((p) => ({ ...p, referencia: e.target.value }))} />
                      </label>
                    </>
                  )}
                  {pago.metodoPago === 'caja_chica' && (
                    <label className="wide">
                      <span>Fondo de caja chica</span>
                      <select value={pago.cajaChicaId} onChange={(e) => setPago((p) => ({ ...p, cajaChicaId: e.target.value }))}>
                        <option value="">Seleccione el fondo</option>
                        {fondos.map((x) => <option key={x.id} value={x.id}>{x.codigo} — {x.nombre}</option>)}
                      </select>
                    </label>
                  )}
                </div>
              )}
              <p className="compra-pago-resumen" aria-live="polite">
                {pagada
                  ? <>Al guardar se registra el pago de <strong>${(Number(totalGeneral) || 0).toFixed(2)}</strong>.</>
                  : <>Quedan <strong>${(Number(totalGeneral) || 0).toFixed(2)}</strong> por pagar al proveedor.</>}
              </p>
            </div>
          )}

          {conDestino && <AvisoBancarizacion monto={totalGeneral} />}

          {!sistema?.inventarioHabilitado && (
            <p className="compra-note">Inventario está deshabilitado en Configuración del Sistema, así que solo se actualizará el catálogo.</p>
          )}
        </section>

        <section className="compra-card">
          <h2>Resumen</h2>
          <div className="compra-total-row">
            <span>Subtotal 0%</span>
            <strong>{resumen.subtotal0.toFixed(2)}</strong>
          </div>
          {resumen.subtotal8 > 0 && <div className="compra-total-row"><span>Subtotal 8% turismo</span><strong>{resumen.subtotal8.toFixed(2)}</strong></div>}
          {resumen.subtotal5 > 0 && (
            <div className="compra-total-row">
              <span>Subtotal 5%</span>
              <strong>{resumen.subtotal5.toFixed(2)}</strong>
            </div>
          )}
          {resumen.subtotal12 > 0 && (
            <div className="compra-total-row">
              <span>Subtotal 12% / 8%</span>
              <strong>{resumen.subtotal12.toFixed(2)}</strong>
            </div>
          )}
          <div className="compra-total-row">
            <span>Subtotal 15%</span>
            <strong>{resumen.subtotal15.toFixed(2)}</strong>
          </div>
          {resumen.subtotalNoObjeto > 0 && (
            <div className="compra-total-row">
              <span>No objeto de IVA</span>
              <strong>{resumen.subtotalNoObjeto.toFixed(2)}</strong>
            </div>
          )}
          {resumen.subtotalExento > 0 && (
            <div className="compra-total-row">
              <span>Exenta de IVA</span>
              <strong>{resumen.subtotalExento.toFixed(2)}</strong>
            </div>
          )}
          <div className="compra-total-row">
            <span>Descuento</span>
            <strong>{resumen.totalDescuento.toFixed(2)}</strong>
          </div>
          <div className="compra-total-row">
            <span>IVA</span>
            <strong>{resumen.totalIva.toFixed(2)}</strong>
          </div>
          <div className="compra-total-row total">
            <span>Total</span>
            <strong>{totalGeneral.toFixed(2)}</strong>
          </div>

          <button type="submit" className="btn-primary compra-submit" disabled={loading}>
            {loading ? 'Guardando compra...' : `Registrar compra por ${totalGeneral.toFixed(2)}`}
          </button>
        </section>
      </form>
    </div>
  );
}

import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// COMPONENTE: FORMULARIO NUEVA FACTURA
// frontend/src/components/Facturacion/FormFactura.jsx
// ====================================

import { useState, useEffect, useRef } from 'react';
import { errorConsumidorFinal } from '../../utils/consumidorFinal';
import ModalIdentificarCliente from '../Clientes/ModalIdentificarCliente';
import { completarCodigosManuales } from '../../utils/productoManual';
import { useNavigate, useLocation } from 'react-router-dom';
import { format } from 'date-fns';
import api from '../../services/api';
import toast from 'react-hot-toast';
import CrearProductoRapido from '../shared/CrearProductoRapido';
import { fmtLinea, normalizarDecimal } from '../../utils/formato';
import { distribuirDescuentoGeneral, subtotalBase } from '../../utils/descuentoGeneral';
import { requiereBanco } from '../../utils/formasPago';
import { useBancos } from '../../hooks/useBancos';
import SelectorPuntoVenta from '../shared/SelectorPuntoVenta';
import SelectorIvaFactura from '../shared/SelectorIvaFactura';
import BotonEscaner from '../shared/BotonEscaner';
import { useLectorCodigo } from '../../context/useLectorCodigo';
import { errorIvaFactura } from '../../utils/ivaFactura';
import { useAuth } from '../../context/useAuth';
import EstadoRuc from '../shared/EstadoRuc';
import AvisoListaPrecios from '../shared/AvisoListaPrecios';
import { aplicarPrecios, precioConLista } from '../../utils/listasPrecios';
import SelectorSeries from '../Equipos/SelectorSeries';
import { errorSeriesCarrito, lineaConSerie, seriesParaEnviar } from '../Equipos/seriesVenta';
import { useCodigosConSerie } from '../Equipos/useCodigosConSerie';
import PagoTradeIn from '../Equipos/PagoTradeIn';
import { datosPagoSaldo } from '../Equipos/tradeInUtils';
import './FormFactura.css';

// ─── Constantes ──────────────────────────────────────────────────────────────

const TIPOS_ID = [
  { valor: '05', label: 'Cédula (05)' },
  { valor: '04', label: 'RUC (04)' },
  { valor: '06', label: 'Pasaporte (06)' },
  { valor: '07', label: 'Consumidor Final (07)' },
];

// Formas de pago (uid interno → código SRI oficial → etiqueta amigable)
const FORMAS_PAGO_SRI = [
  { uid: '01',  sriCodigo: '01', label: 'Efectivo / Sin sist. financiero',              icon: '💵' },
  { uid: '16',  sriCodigo: '16', label: 'Tarjeta de Débito',                             icon: '💳' },
  { uid: '19',  sriCodigo: '19', label: 'Tarjeta de Crédito',                            icon: '💳' },
  { uid: 'CHQ', sriCodigo: '20', label: 'Cheque',                                        icon: '🧾' },
  { uid: 'TRF', sriCodigo: '20', label: 'Transferencia / Depósito',                     icon: '🏦' },
  { uid: '20',  sriCodigo: '20', label: 'Otros con utilización del sistema financiero',  icon: '🏦' },
  { uid: 'APP', sriCodigo: '17', label: 'Aplicación Móvil',                              icon: '📱' },
  { uid: '15',  sriCodigo: '15', label: 'Compensación de Deudas',                       icon: '📄' },
  { uid: '18',  sriCodigo: '18', label: 'Tarjeta Prepago',                               icon: '🎁' },
  { uid: '21',  sriCodigo: '21', label: 'Endoso de Títulos',                             icon: '📜' },
  // El SRI no tiene código «crédito»: va como 20 con plazo (backend/utils/credito.js).
  { uid: 'CRE', sriCodigo: '20', label: 'Crédito',                                       icon: '🕒' },
];

const CONDICIONES_CREDITO = 'Venta a crédito. El comprador se obliga a pagar el total hasta la fecha de vencimiento indicada en este comprobante.';
const CLAVE_CONDICIONES = 'aela_condiciones_credito';

const UNIDADES_TIEMPO = ['dias', 'meses', 'años'];

const DETALLE_VACIO = {
  codigoPrincipal: '',
  codigoAuxiliar:  '',
  descripcion:     '',
  cantidad:        '1',
  precioUnitario:  '',
  descuento:       '0',
  ivaPorcentaje:   0,
};

// ─── Mapeador IVA producto → factura ─────────────────────────────────────────
// Conservar la tarifa del catálogo para señalarla si no es válida, sin
// convertir un 14% a 12% ni otra tarifa desconocida a 0% silenciosamente.
const mapearIva = (tarifaIva) => Number(tarifaIva ?? 0);

// ─── Cálculo de totales ───────────────────────────────────────────────────────
// Acumulamos con precisión completa (precios hasta 4 dec) y solo redondeamos al final.
// El SRI exige totales en 2 dec; los precios unitarios admiten hasta 6 dec en el XML.
const calcularTotales = (detalles) => {
  let sub0 = 0, sub5 = 0, sub8 = 0, sub12 = 0, sub15 = 0, subNoObj = 0, subExento = 0, totalDesc = 0, totalIva = 0;
  detalles.forEach(d => {
    const cant   = parseFloat(d.cantidad)       || 0;
    const precio = parseFloat(d.precioUnitario) || 0;
    const desc   = parseFloat(d.descuento)      || 0;
    const ivaPct = parseInt(d.ivaPorcentaje)    || 0;
    const sub    = cant * precio - desc; // precisión completa, no redondear aquí
    totalDesc += desc;
    if (ivaPct === 0)  sub0      += sub;
    if (ivaPct === 5)  sub5      += sub;
    if (ivaPct === 8)  sub8      += sub;
    if (ivaPct === 12) sub12     += sub;
    if (ivaPct === 15) sub15     += sub;
    if (ivaPct === 6)  subNoObj  += sub;
    if (ivaPct === 7)  subExento += sub;
    if ([0, 5, 8, 12, 15].includes(ivaPct))  totalIva  += sub * (ivaPct / 100);
  });
  // Redondear solo al final para respetar el SRI (2 dec en totales)
  const importeTotal = sub0 + sub5 + sub8 + sub12 + sub15 + subNoObj + subExento + totalIva;
  return {
    subSinImpuestos: parseFloat((sub0 + sub5 + sub8 + sub12 + sub15 + subNoObj + subExento).toFixed(2)),
    sub0:            parseFloat(sub0.toFixed(2)),
    sub5:            parseFloat(sub5.toFixed(2)),
    sub8:            parseFloat(sub8.toFixed(2)),
    iva8:            parseFloat((sub8 * 0.08).toFixed(2)),
    sub12:           parseFloat(sub12.toFixed(2)),
    sub15:           parseFloat(sub15.toFixed(2)),
    subNoObjeto:     parseFloat(subNoObj.toFixed(2)),
    subExento:       parseFloat(subExento.toFixed(2)),
    totalDesc:       parseFloat(totalDesc.toFixed(2)),
    iva5:            parseFloat((sub5  * 0.05).toFixed(2)),
    iva12:           parseFloat((sub12 * 0.12).toFixed(2)),
    iva15:           parseFloat((sub15 * 0.15).toFixed(2)),
    totalIva:        parseFloat(totalIva.toFixed(2)),
    importeTotal:    parseFloat(importeTotal.toFixed(2)),
  };
};

// ─── Modal de Forma de Pago ───────────────────────────────────────────────────
const APPS_MOVILES = [
  { value: 'ahorita', label: '🏦 Ahorita (Banco de Loja)' },
  { value: 'deuna',   label: '💙 De Una (Banco Pichincha)' },
  { value: 'otra',    label: '📱 Otra aplicación' },
];

const ModalPago = ({ inicial, onGuardar, onCerrar }) => {
  // Plan Lite básico: solo efectivo u otros con sistema financiero.
  const basico = useAuth().sistema?.planBasico;
  const [pago, setPago] = useState(inicial || {
    uid: '01', codigoFormaPago: '01',
    valor: '', plazo: '0', unidadTiempo: 'dias',
    numeroCheque: '', bancoEmisor: '',
    appNombre: 'ahorita', codigoTransaccion: '', nombreOtraApp: '',
    bancoId: '',
  });
  const bancos = useBancos();

  const handleChange = (e) => {
    const { name, value } = e.target;
    setPago(prev => {
      const next = { ...prev, [name]: value };
      if (name === 'uid') {
        const entry = FORMAS_PAGO_SRI.find(f => f.uid === value);
        next.codigoFormaPago = entry?.sriCodigo || value;
        if (value === 'CRE' && !Number(next.plazo)) next.plazo = '30';
      }
      return next;
    });
  };

  const handleGuardar = () => {
    if (!pago.valor || parseFloat(pago.valor) <= 0) {
      toast.error('El valor del pago debe ser mayor a 0'); return;
    }
    if (requiereBanco({ uid: pago.uid }) && !pago.bancoId) {
      toast.error('Seleccione la cuenta bancaria para este pago'); return;
    }
    if (pago.uid === 'CRE' && !(parseInt(pago.plazo) > 0)) {
      toast.error('Indique el plazo del crédito'); return;
    }
    const entry = FORMAS_PAGO_SRI.find(f => f.uid === pago.uid);
    const pagoFinal = {
      uid:             pago.uid,
      codigoFormaPago: entry?.sriCodigo || '01',
      valor:           parseFloat(pago.valor),
      plazo:           parseInt(pago.plazo) || 0,
      unidadTiempo:    pago.unidadTiempo || 'dias',
      formaPago:       entry?.label || pago.uid,
      ...(pago.bancoId && requiereBanco({ uid: pago.uid }) && { bancoId: pago.bancoId }),
    };
    if (pago.uid === 'CHQ') {
      pagoFinal.numeroCheque = pago.numeroCheque;
      pagoFinal.bancoEmisor  = pago.bancoEmisor;
    }
    if (pago.uid === 'APP') {
      const appLabel = pago.appNombre === 'ahorita' ? 'Ahorita (Banco de Loja)'
                     : pago.appNombre === 'deuna'   ? 'De Una (Banco Pichincha)'
                     : pago.nombreOtraApp || 'App Móvil';
      pagoFinal.appNombre         = appLabel;
      pagoFinal.codigoTransaccion = pago.codigoTransaccion;
      pagoFinal.formaPago         = `📱 ${appLabel}`;
    }
    onGuardar(pagoFinal);
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content modal-pago" onClick={e => e.stopPropagation()}>
        <div className="modal-pago-header">
          <h3>Detalle forma de pago</h3>
          <button type="button" className="btn-close" onClick={onCerrar}>✕</button>
        </div>

        <div className="fact-field" style={{ marginBottom: 14 }}>
          <label>Forma de Pago *</label>
          <select name="uid" value={pago.uid} onChange={handleChange}>
            {FORMAS_PAGO_SRI.filter((f) => !basico || ['01', '20'].includes(f.uid)).map(f => (
              <option key={f.uid} value={f.uid}>{f.icon} {f.label}</option>
            ))}
          </select>
        </div>

        {/* Campos extra: Cheque */}
        {pago.uid === 'CHQ' && (
          <div className="pago-modal-grid" style={{ marginBottom: 12 }}>
            <div className="fact-field">
              <label>N° de Cheque</label>
              <input name="numeroCheque" value={pago.numeroCheque} onChange={handleChange} placeholder="Ej: 001234" />
            </div>
            <div className="fact-field">
              <label>Banco emisor</label>
              <input name="bancoEmisor" value={pago.bancoEmisor} onChange={handleChange} placeholder="Ej: Banco Pichincha" />
            </div>
          </div>
        )}

        {/* Cuenta bancaria — obligatoria para transferencia, tarjeta y app móvil */}
        {requiereBanco({ uid: pago.uid }) && (
          <div className="fact-field" style={{ marginBottom: 12 }}>
            <label>Cuenta bancaria *</label>
            <select name="bancoId" value={pago.bancoId} onChange={handleChange}>
              <option value="">— Seleccione —</option>
              {bancos.map(b => <option key={b.id} value={b.id}>{b.nombre}</option>)}
            </select>
          </div>
        )}

        {/* Campos extra: App Móvil */}
        {pago.uid === 'APP' && (
          <div style={{ marginBottom: 12 }}>
            <div className="fact-field" style={{ marginBottom: 10 }}>
              <label>Aplicación</label>
              <select name="appNombre" value={pago.appNombre} onChange={handleChange}>
                {APPS_MOVILES.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
            </div>
            {pago.appNombre === 'otra' && (
              <div className="fact-field" style={{ marginBottom: 10 }}>
                <label>Nombre de la app</label>
                <input name="nombreOtraApp" value={pago.nombreOtraApp} onChange={handleChange} placeholder="Nombre de la aplicación" />
              </div>
            )}
            <div className="fact-field">
              <label>Código de transacción</label>
              <input name="codigoTransaccion" value={pago.codigoTransaccion} onChange={handleChange} placeholder="Código de referencia (opcional)" />
            </div>
          </div>
        )}

        <div className="pago-modal-grid">
          <div className="fact-field">
            <label>Valor *</label>
            <input type="text" inputMode="decimal" name="valor" value={pago.valor}
              onChange={(e) => handleChange({ target: { name: 'valor', value: normalizarDecimal(e.target.value) } })} placeholder="0.00" />
          </div>
          <div className="fact-field">
            <label>Plazo</label>
            <input type="number" name="plazo" value={pago.plazo}
              onChange={handleChange} min="0" placeholder="0" />
          </div>
          <div className="fact-field">
            <label>Tiempo</label>
            <select name="unidadTiempo" value={pago.unidadTiempo} onChange={handleChange}>
              <option value="">Seleccione</option>
              {UNIDADES_TIEMPO.map(u => (
                <option key={u} value={u}>{u.charAt(0).toUpperCase() + u.slice(1)}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="modal-actions" style={{ marginTop: 20 }}>
          <button type="button" className="btn-secondary" onClick={onCerrar}>Cancelar</button>
          <AccionEscritura type="button" className="btn-primary" onClick={handleGuardar}>Guardar</AccionEscritura>
        </div>
      </div>
    </div>
  );
};

// ─── Componente principal ─────────────────────────────────────────────────────
const FormFactura = () => {
  const navigate = useNavigate();
  const location = useLocation();

  // ID de proforma origen (cuando se llega desde "Convertir a Factura")
  const [proformaId, setProformaId] = useState(null);

  // ── Datos del cliente ─────────────────────────────────────────────────────
  const [tipoId,      setTipoId]      = useState('05');
  const [idComprador, setIdComprador] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [direccion,   setDireccion]   = useState('');
  const [email,       setEmail]       = useState('');
  const [telefono,    setTelefono]    = useState('');
  const [clienteId,   setClienteId]   = useState(null); // ID en nuestra BD

  // Autocomplete cliente (BD)
  const [busqCliente,  setBusqCliente]  = useState('');
  const [clientes,     setClientes]     = useState([]);
  const [mostrarDrop,  setMostrarDrop]  = useState(false);
  const dropCliRef = useRef();

  // Consulta SRI
  const [buscandoSRI, setBuscandoSRI] = useState(false);
  const [avisoTope, setAvisoTope] = useState(''); // abre la ventana para identificar al cliente
  const [mensajeSRI,  setMensajeSRI]  = useState('');

  // ── Detalles ─────────────────────────────────────────────────────────────
  const listaPreciosRef = useRef(null); // lista de precios del cliente elegido
  const [detalles, setDetalles] = useState([]);
  // Módulo Equipos (fase 1): IMEI/serie de cada celular/equipo vendido.
  const { sistema } = useAuth();
  const moduloEquipos = Boolean(sistema?.equiposHabilitado);
  const codigosSerie = useCodigosConSerie(moduloEquipos);
  const [lineaSeries, setLineaSeries] = useState(null); // índice de la línea en el selector de IMEI
  // Descuento sobre el total de la factura (no por ítem) — a veces se pacta
  // sobre la compra completa. El SRI no tiene un campo de "descuento
  // general" en el XML, así que se reparte a prorrata entre los ítems antes
  // de enviar — ver utils/descuentoGeneral.js.
  const [descuentoGeneral, setDescuentoGeneral] = useState('');

  // Autocomplete global de productos (para la barra de búsqueda superior)
  const [busqProd,     setBusqProd]     = useState('');
  // Código leído que no existe: abre la ventana "Crear producto" con él.
  const [codigoNuevo, setCodigoNuevo] = useState(null);
  const [prodResults,  setProdResults]  = useState([]);
  const [prodDropOpen, setProdDropOpen] = useState(false);
  const prodRef = useRef();

  // ── Pagos ─────────────────────────────────────────────────────────────────
  const [pagos,         setPagos]         = useState([]);
  const [modalPago,     setModalPago]     = useState(false);
  const [pagoInicial,   setPagoInicial]   = useState(null);
  const [pagoEditIdx,   setPagoEditIdx]   = useState(null);

  // ── Opciones ──────────────────────────────────────────────────────────────
  const [fechaEmision,  setFecha]      = useState(format(new Date(), 'yyyy-MM-dd'));
  const [observaciones, setObs]        = useState('');
  // Se recuerda en este equipo el último texto usado.
  const [condicionesCredito, setCondicionesCredito] = useState(
    () => localStorage.getItem(CLAVE_CONDICIONES) ?? CONDICIONES_CREDITO,
  );
  const [submitting,    setSubmitting] = useState(false);
  const [puntoVenta,    setPuntoVenta] = useState(null);

  // Sector transporte terrestre comercial (Res. SRI NAC-DGERCGC26-00000024) —
  // la placa del vehículo solo es obligatoria si la empresa está configurada
  // como operadora o socio/accionista de transporte.
  const [sectorTransporte, setSectorTransporte] = useState('');
  const [placaVehiculo,    setPlacaVehiculo]    = useState('');
  useEffect(() => {
    api.get('/facturas/configuracion')
      .then(res => setSectorTransporte(res.data?.data?.sectorTransporte || ''))
      .catch(() => {});
  }, []);

  // Subtotal ANTES del descuento general (para mostrarlo y validar que el
  // descuento general no sea mayor a lo que hay para descontar) y el
  // arreglo de detalles "efectivo" (con el descuento general ya repartido
  // a prorrata) que alimenta tanto la vista previa de totales como lo que
  // realmente se envía al backend al emitir.
  const subtotalAntesDescGeneral = subtotalBase(detalles);
  const detallesConDescGeneral = distribuirDescuentoGeneral(detalles, descuentoGeneral);
  const totales = calcularTotales(detallesConDescGeneral);
  const errorIva = errorIvaFactura(detalles, fechaEmision, { sistema, establecimiento: puntoVenta?.establecimiento });

  // ── Pre-llenado desde Proforma (location.state.proforma) ────────────────
  useEffect(() => {
    const proforma = location.state?.proforma;
    if (!proforma) return;

    setProformaId(proforma.id);

    // Cliente
    const tipoIdMap = { '04': '04', '05': '05', '06': '06', '07': '07' };
    const tipoIdOrigen = tipoIdMap[proforma.tipoIdentificacion] || '05';
    setTipoId(tipoIdOrigen);
    setIdComprador(proforma.identificacion || '');
    setRazonSocial(proforma.razonSocial || '');
    setDireccion(proforma.direccion || '');
    setEmail(proforma.email || '');
    setTelefono(proforma.telefono || '');
    if (proforma.clienteId) setClienteId(proforma.clienteId);
    setBusqCliente(proforma.razonSocial || '');
    setMensajeSRI(`✓ Pre-llenado desde proforma ${proforma.numero}`);

    // Detalles
    const dets = (proforma.detalles || []).map(d => ({
      codigoPrincipal: d.codigoPrincipal || d.codigo_principal || 'SRV001',
      codigoAuxiliar:  d.codigoAuxiliar  || d.codigo_auxiliar  || '',
      descripcion:     d.descripcion     || '',
      cantidad:        String(d.cantidad        ?? 1),
      precioUnitario:  String(d.precioUnitario  ?? d.precio_unitario ?? 0),
      descuento:       String(d.descuento       ?? 0),
      ivaPorcentaje:   d.ivaPorcentaje   ?? d.iva_porcentaje   ?? 0,
    }));
    if (dets.length > 0) setDetalles(dets);

    if (proforma.observaciones) setObs(proforma.observaciones);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Autocomplete cliente (BD) ─────────────────────────────────────────────
  useEffect(() => {
    if (tipoId !== '05' && tipoId !== '04') { setClientes([]); setMostrarDrop(false); return; }
    if (busqCliente.length < 2) { setClientes([]); setMostrarDrop(false); return; }
    const timer = setTimeout(async () => {
      try {
        const res = await api.get('/clientes/buscar', { params: { q: busqCliente } });
        setClientes(res.data.data?.slice(0, 8) || []);
        setMostrarDrop(true);
      } catch { setClientes([]); }
    }, 300);
    return () => clearTimeout(timer);
  }, [busqCliente, tipoId]);

  useEffect(() => {
    const h = (e) => {
      if (dropCliRef.current && !dropCliRef.current.contains(e.target)) setMostrarDrop(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const seleccionarCliente = (c) => {
    setClienteId(c.id);
    setIdComprador(c.identificacion);
    if (c.tipoIdentificacion) setTipoId(c.tipoIdentificacion);
    setRazonSocial(c.razonSocial);
    setEmail(c.email || '');
    setTelefono(c.telefono || '');
    setDireccion(c.direccion || '');
    setBusqCliente(c.razonSocial);
    setMostrarDrop(false);
    const faltantes = [!c.email && 'email', !c.telefono && 'teléfono', !c.direccion && 'dirección'].filter(Boolean);
    setMensajeSRI(
      faltantes.length > 0
        ? `✓ Cliente cargado. Faltan: ${faltantes.join(', ')} — complete los campos y se guardarán al emitir.`
        : '✓ Cliente cargado.'
    );
  };

  // ── Consulta SRI al escribir identificación completa ──────────────────────
  const consultarSRI = async (id) => {
    const limpio = id.trim();
    const esCedula = /^\d{10}$/.test(limpio);
    const esRUC    = /^\d{13}$/.test(limpio);
    if (!esCedula && !esRUC) return;
    if (tipoId === '07') return;

    // El tipo de identificación seleccionado en el <select> puede haber
    // quedado desactualizado (ej. en "Cédula" por defecto mientras se
    // escribe un RUC de 13 dígitos) — se corrige según la longitud del
    // número YA (sin esperar a la respuesta del SRI/BD local, para que
    // también aplique a clientes nuevos que no tengan ningún registro
    // previo), para que el XML nunca se envíe con un tipo que no coincide
    // con la longitud real del número (el SRI lo rechaza: "la longitud del
    // número de cédula debe ser 10").
    setTipoId(esRUC ? '04' : '05');

    setBuscandoSRI(true);
    setMensajeSRI('');
    try {
      const res = await api.get(`/clientes/sri/${limpio}`);
      if (res.data.success && res.data.data) {
        const c = res.data.data;
        setClienteId(c.id || null);
        if (c.tipoIdentificacion) setTipoId(c.tipoIdentificacion);
        if (c.razonSocial) setRazonSocial(c.razonSocial);
        if (c.direccion) setDireccion(c.direccion);
        if (!email) setEmail(c.email || '');
        if (!telefono) setTelefono(c.telefono || '');
        if (res.data.requiereDatosManuales) {
          setMensajeSRI('⚠ RUC válido — el SRI no devolvió datos. Complete razón social, dirección, email y teléfono: se guardarán como nuevo cliente al emitir.');
        } else {
          const fuente = res.data.fuente === 'sri'
            ? 'SRI (guardado en BD)'
            : res.data.fuente === 'empresa-local'
              ? 'datos locales del sistema'
              : 'BD local';
          setMensajeSRI(`✓ Encontrado en ${fuente}: ${c.razonSocial || limpio}${(!c.email || !c.telefono) ? ' — puede completar email/teléfono, se actualizarán.' : ''}`);
        }
      } else if (res.data.servicioNoDisponible) {
        setMensajeSRI('⚠ SRI no disponible — ingrese los datos manualmente: se registrará como nuevo cliente al emitir.');
      } else if (res.data.encontrado === false) {
        setMensajeSRI('⚠ No encontrado en SRI — ingrese los datos manualmente: se registrará como nuevo cliente al emitir.');
      } else {
        setMensajeSRI('⚠ No encontrado en SRI — ingrese los datos manualmente: se registrará como nuevo cliente al emitir.');
      }
    } catch {
      setMensajeSRI('Error al consultar SRI — ingrese los datos manualmente');
    } finally {
      setBuscandoSRI(false);
    }
  };

  useEffect(() => {
    if (tipoId === '07') {
      setIdComprador('9999999999999');
      setRazonSocial('CONSUMIDOR FINAL');
      setClienteId(null);
      setMensajeSRI('');
    } else if (idComprador === '9999999999999') {
      setIdComprador('');
      setRazonSocial('');
    }
  }, [idComprador, tipoId]);

  // ── Autocomplete de productos (barra global) ──────────────────────────────
  const buscarProducto = async (q) => {
    setBusqProd(q);
    if (q.length < 1) { setProdDropOpen(false); setProdResults([]); return; }
    try {
      const res = await api.get('/productos/buscar', { params: { q } });
      setProdResults(res.data.data || []);
      setProdDropOpen((res.data.data || []).length > 0);
    } catch { /* ignore */ }
  };

  // Pistola de código de barras: al presionar Enter, busca match exacto por
  // codigoPrincipal/codigoAuxiliar y agrega la línea directo (mismo patrón que
  // PuntoVenta.jsx). Si hay varios resultados, deja el dropdown abierto para elegir.
  // `codigoLeido`: viene de la cámara o del celular vinculado como lector.
  const buscarPorScanner = async (codigoLeido) => {
    const leido = typeof codigoLeido === 'string';
    const codigo = String(leido ? codigoLeido : busqProd).trim();
    if (!codigo) return;
    try {
      const res = await api.get('/productos/buscar', { params: { q: codigo } });
      const items = res.data?.data || [];
      const exacto = items.find((p) =>
        String(p.codigoPrincipal || '').trim().toUpperCase() === codigo.toUpperCase() ||
        String(p.codigoAuxiliar || '').trim().toUpperCase() === codigo.toUpperCase()
      );
      if (exacto) { agregarDesdeProducto(exacto); return; }
      if (items.length === 1) { agregarDesdeProducto(items[0]); return; }
      if (!items.length && (leido || /^[\w.-]*\d[\w.-]*$/.test(codigo))) {
        setBusqProd('');
        setProdDropOpen(false);
        setCodigoNuevo(codigo); // abre "Crear producto" con el código ya cargado
        return;
      }
      if (leido) setBusqProd(codigo);
      setProdResults(items);
      setProdDropOpen(items.length > 0);
    } catch { /* ignore */ }
  };

  // Códigos leídos con el celular vinculado (botón 📱 Lector celular).
  useLectorCodigo((codigo) => buscarPorScanner(codigo));

  // `esPaquete`: vender la presentación empacada completa (ej. "Funda x10")
  // en vez de la unidad suelta — el backend resuelve el factor real de
  // conversión desde el catálogo al descontar stock, nunca desde lo que
  // mande esta pantalla (ver utils/inventario.js).
  const agregarDesdeProducto = (prod, esPaquete = false) => {
    // Celular/equipo con control de serie: la cantidad sale de los IMEI.
    const conSerie = moduloEquipos && prod.controlSerie && !esPaquete;
    if (conSerie) setLineaSeries(detalles.length);
    setDetalles(prev => [...prev, {
      codigoPrincipal: prod.codigoPrincipal,
      codigoAuxiliar:  prod.codigoAuxiliar || '',
      descripcion:     esPaquete ? `${prod.nombre} (${prod.nombrePaquete})` : prod.nombre,
      cantidad:        '1',
      precioUnitario:  String(precioConLista(listaPreciosRef.current, prod, esPaquete)),
      descuento:       '0',
      ivaPorcentaje:   mapearIva(prod.tarifaIva),
      ...(esPaquete ? { esPaquete: true } : {}),
      ...(conSerie ? { controlSerie: true, series: [], cantidad: '0' } : {}),
    }]);
    setBusqProd('');
    setProdDropOpen(false);
    setProdResults([]);
  };

  useEffect(() => {
    const h = (e) => {
      if (prodRef.current && !prodRef.current.contains(e.target)) setProdDropOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  // ── Detalles CRUD ─────────────────────────────────────────────────────────
  const actualizarDetalle = (idx, campo, valor) =>
    setDetalles(prev => prev.map((d, i) => i === idx ? { ...d, [campo]: valor } : d));

  // Línea manual: por defecto se guarda como producto al emitir ("Añadir al
  // catálogo"); se puede desmarcar para un cobro de una sola vez.
  const agregarLineaVacia = () => setDetalles(prev => [...prev, { ...DETALLE_VACIO, manual: true, crearEnCatalogo: true }]);

  const eliminarDetalle = (idx) => {
    if (detalles.length === 0) return;
    setDetalles(prev => prev.filter((_, i) => i !== idx));
  };

  // ── Pagos ─────────────────────────────────────────────────────────────────
  const abrirModalPago = (uid = '01', idx = null) => {
    if (idx !== null) {
      setPagoInicial(pagos[idx]);
    } else {
      const entry = FORMAS_PAGO_SRI.find(f => f.uid === uid) || FORMAS_PAGO_SRI[0];
      setPagoInicial({
        uid,
        codigoFormaPago: entry?.sriCodigo || uid,
        valor: totales.importeTotal > 0 ? String(totales.importeTotal.toFixed(2)) : '',
        plazo: uid === 'CRE' ? '30' : '0', unidadTiempo: 'dias',
        numeroCheque: '', bancoEmisor: '',
        appNombre: 'ahorita', codigoTransaccion: '', nombreOtraApp: '',
        bancoId: '',
      });
    }
    setPagoEditIdx(idx);
    setModalPago(true);
  };

  const guardarPago = (pago) => {
    if (pagoEditIdx !== null) {
      setPagos(prev => prev.map((p, i) => i === pagoEditIdx ? pago : p));
    } else {
      setPagos(prev => [...prev, pago]);
    }
    setModalPago(false);
    setPagoEditIdx(null);
  };

  const eliminarPago = (idx) => setPagos(prev => prev.filter((_, i) => i !== idx));

  // Módulo Equipos (fase 4): valor de un equipo recibido en trade-in como
  // forma de pago (SRI 15, compensación de deudas).
  const totalPagado = pagos.reduce((s, p) => s + (parseFloat(p.valor) || 0), 0);
  // 2026-12-20: también un anticipo del cliente (mismo tratamiento).
  const aplicarTradeIn = (t) => setPagos(prev => {
    const datos = datosPagoSaldo(t);
    if (prev.some(p => p.saldoClave === datos.saldoClave)) return prev;
    return [...prev, {
      uid: 'TI', codigoFormaPago: '15', valor: t.monto.toFixed(2), plazo: '0', unidadTiempo: 'dias',
      ...datos, formaPago: datos.etiqueta,
    }];
  });
  // El saldo es de ese cliente: si cambia la identificación, se quita.
  useEffect(() => {
    setPagos(prev => (prev.some(p => p.saldoClave) ? prev.filter(p => !p.saldoClave) : prev));
  }, [idComprador]);

  // ── Enviar ────────────────────────────────────────────────────────────────
  const handleSubmit = async (e, procesarSri = true) => {
    e.preventDefault();
    if (!idComprador || !razonSocial) return toast.error('Faltan datos del cliente');
    if (detalles.length === 0) return toast.error('Agregue al menos un ítem a la factura');
    if (errorIva) return toast.error(errorIva);
    const errorTope = errorConsumidorFinal(tipoId, idComprador, totales.importeTotal);
    if (errorTope) return setAvisoTope(errorTope);
    if (detalles.some(d => !d.descripcion || !d.precioUnitario)) {
      return toast.error('Complete la descripción y precio de todos los ítems');
    }
    if (pagos.length === 0) return toast.error('Agregue al menos una forma de pago');
    const esCredito = pagos.some(p => p.uid === 'CRE');
    if (esCredito && pagos.length > 1) {
      return toast.error('El crédito va como única forma de pago; los abonos se registran en Cuentas por Cobrar');
    }
    if (esCredito && (tipoId === '07' || /^9{13}$/.test(idComprador))) {
      return toast.error('No se puede vender a crédito a Consumidor Final: identifique al cliente');
    }
    if (sectorTransporte && !placaVehiculo.trim()) {
      return toast.error('La placa del vehículo es obligatoria (sector transporte comercial)');
    }
    if (Number(descuentoGeneral || 0) > subtotalAntesDescGeneral) {
      return toast.error(`El descuento general ($${Number(descuentoGeneral).toFixed(2)}) no puede ser mayor al subtotal ($${subtotalAntesDescGeneral.toFixed(2)})`);
    }
    const errorSeries = errorSeriesCarrito(detalles, moduloEquipos, codigosSerie);
    if (errorSeries) return toast.error(errorSeries);

    setSubmitting(procesarSri ? 'enviar' : 'guardar');
    try {
      const res = await api.post('/facturas', {
        procesarSri,
        tipoIdentificacionComprador: tipoId,
        identificacionComprador:     idComprador,
        razonSocialComprador:        razonSocial,
        direccionComprador:          direccion    || undefined,
        emailComprador:              email        || undefined,
        telefonoComprador:           telefono     || undefined,
        detalles: completarCodigosManuales(detallesConDescGeneral).map(d => ({
          codigoPrincipal: d.codigoPrincipal || 'SRV001',
          descripcion:     d.descripcion,
          cantidad:        parseFloat(d.cantidad)       || 1,
          precioUnitario:  parseFloat(d.precioUnitario) || 0,
          descuento:       parseFloat(d.descuento)      || 0,
          ivaPorcentaje:   parseInt(d.ivaPorcentaje)    || 0,
          fechaServicioTuristico: d.fechaServicioTuristico || undefined,
          ...(d.esPaquete && { esPaquete: true }),
          ...(d.manual && d.crearEnCatalogo && { crearEnCatalogo: true }),
          ...seriesParaEnviar(d),
        })),
        pagos: pagos.map(p => ({
          formaPago:    p.codigoFormaPago,
          uid:          p.uid,
          // A crédito se debe el total, aunque las líneas hayan cambiado después.
          total:        p.uid === 'CRE' ? totales.importeTotal : p.valor,
          plazo:        p.plazo || 0,
          unidadTiempo: p.unidadTiempo || 'dias',
          ...(p.numeroCheque      && { numeroCheque:       p.numeroCheque      }),
          ...(p.bancoEmisor       && { bancoEmisor:        p.bancoEmisor       }),
          ...(p.appNombre         && { appNombre:          p.appNombre         }),
          ...(p.codigoTransaccion && { codigoTransaccion:  p.codigoTransaccion }),
          ...(p.bancoId           && { bancoId:            p.bancoId           }),
          ...(p.tradeInId         && { tradeInId:          p.tradeInId         }),
          ...(p.anticipoId        && { anticipoId:         p.anticipoId        }),
        })),
        observaciones: observaciones || undefined,
        ...(esCredito && { condicionesCredito }),
        fechaEmision,
        clienteId: clienteId || undefined,
        ...(sectorTransporte && { placaVehiculo: placaVehiculo.trim() }),
        ...(puntoVenta && { establecimiento: puntoVenta.establecimiento, puntoEmision: puntoVenta.puntoEmision }),
      });

      if (res.data?.data?.id) {
        localStorage.setItem('caja_ultima_factura', JSON.stringify({
          id: res.data.data.id,
          numeroFactura: res.data.data.numeroFactura || '',
          razonSocialComprador: res.data.data.razonSocialComprador || razonSocial,
          identificacionComprador: res.data.data.identificacionComprador || idComprador,
          createdAt: new Date().toISOString(),
        }));
      }

      const factId = res.data.data.id;
      if (esCredito) localStorage.setItem(CLAVE_CONDICIONES, condicionesCredito);

      if (proformaId) {
        try {
          await api.post(`/proformas/${proformaId}/marcar-convertida`, { facturaId: factId });
        } catch {
          // No bloquear el flujo si falla el marcado
        }
      }

      toast.success(procesarSri ? 'Factura emitida correctamente' : 'Factura guardada sin firmar ni enviar al SRI');
      navigate(`/facturas/${factId}`);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al guardar la factura');
    } finally {
      setSubmitting(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="form-factura-container">
      <EstadoRuc />
      <AvisoListaPrecios
        identificacion={idComprador}
        lineas={detalles}
        onLista={(l) => { listaPreciosRef.current = l; }}
        onPrecios={(precios) => setDetalles((prev) => aplicarPrecios(prev, precios, true))}
      />
      <div className="form-fact-header">
        <div>
          <h1>🧾 Nueva Factura</h1>
          <p className="form-fact-subtitle">Comprobante electrónico — SRI Ecuador</p>
        </div>
        <button className="btn-secondary" onClick={() => navigate(proformaId ? `/proformas/${proformaId}` : '/facturas')}>
          ← Volver
        </button>
      </div>

      {proformaId && (
        <div style={{
          background: '#ede9fe', border: '1px solid #a78bfa', borderRadius: 8,
          padding: '10px 16px', marginBottom: 16, color: '#5b21b6', fontSize: 14,
          display: 'flex', alignItems: 'center', gap: 8,
        }}>
          📋 Convirtiendo proforma a factura — los datos han sido pre-llenados. Revise y complete la forma de pago.
        </div>
      )}

      <SelectorPuntoVenta onChange={setPuntoVenta} />

      <form onSubmit={handleSubmit}>

        {/* ─── Sección 1: Datos del Cliente ─── */}
        <div className="fact-seccion">
          <h2>👤 Datos del Cliente</h2>
          <div className="fact-grid-2">
            <div className="fact-field">
              <label>Tipo de identificación *</label>
              <select value={tipoId} onChange={e => {
                setTipoId(e.target.value);
                setBusqCliente('');
                setClienteId(null);
                setMensajeSRI('');
              }}>
                {TIPOS_ID.map(t => <option key={t.valor} value={t.valor}>{t.label}</option>)}
              </select>
            </div>

            {(tipoId === '05' || tipoId === '04') && (
              <div className="fact-field" ref={dropCliRef}>
                <label>Buscar cliente existente (BD)</label>
                <input type="text" value={busqCliente}
                  onChange={e => { setBusqCliente(e.target.value); setMostrarDrop(true); }}
                  placeholder="Nombre, RUC o cédula..." />
                {mostrarDrop && clientes.length > 0 && (
                  <div className="pac-dropdown">
                    {clientes.map(c => (
                      <div key={c.id} className="pac-item" onClick={() => seleccionarCliente(c)}>
                        <span className="pac-nombre">{c.razonSocial}</span>
                        <span className="pac-cedula">{c.tipoIdentificacion === '04' ? 'RUC' : 'CI'}: {c.identificacion}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="fact-field">
              <label>N° de identificación *</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input style={{ flex: 1 }} value={idComprador}
                  onChange={e => { setIdComprador(e.target.value); setClienteId(null); setMensajeSRI(''); }}
                  onBlur={e => { if (!buscandoSRI) consultarSRI(e.target.value); }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); consultarSRI(idComprador); } }}
                  placeholder={tipoId === '07' ? '9999999999999' : tipoId === '04' ? 'RUC (13 dígitos)' : 'Cédula (10 dígitos)'}
                  readOnly={tipoId === '07'} required />
                {tipoId !== '07' && (
                  <button type="button" onClick={() => consultarSRI(idComprador)} disabled={buscandoSRI}
                    style={{
                      padding: '0 12px', borderRadius: 8, border: '1px solid #c8d8ef',
                      background: '#f0f6ff', color: '#2563eb', fontWeight: 600,
                      cursor: buscandoSRI ? 'wait' : 'pointer', whiteSpace: 'nowrap', fontSize: 13,
                    }}>
                    {buscandoSRI ? '…' : '🔍 SRI'}
                  </button>
                )}
              </div>
              {buscandoSRI && <small style={{ color: '#2563eb' }}>Consultando SRI...</small>}
              {mensajeSRI && !buscandoSRI && (
                <small style={{ color: mensajeSRI.startsWith('✓') ? '#2a7a2a' : '#b85a00' }}>
                  {mensajeSRI}
                </small>
              )}
            </div>
            <div className="fact-field">
              <label>Razón Social / Nombre *</label>
              <input value={razonSocial} onChange={e => setRazonSocial(e.target.value)}
                placeholder="Nombre o razón social" readOnly={tipoId === '07'} required />
            </div>
            <div className="fact-field">
              <label>Email (para envío)</label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                placeholder="correo@ejemplo.com" />
            </div>
            <div className="fact-field">
              <label>Teléfono</label>
              <input type="tel" value={telefono} onChange={e => setTelefono(e.target.value)}
                placeholder="02-000-0000" maxLength={50} />
            </div>
            <div className="fact-field">
              <label>Dirección</label>
              <input value={direccion} onChange={e => setDireccion(e.target.value)}
                placeholder="Calle, número, ciudad" />
            </div>
          </div>
        </div>

        {/* ─── Sección 2: Detalles ─── */}
        <div className="fact-seccion">
          <h2>📋 Detalle</h2>

          {/* Barra de búsqueda de productos */}
          <div className="fact-busq-prod-bar" ref={prodRef}>
            <span className="fact-busq-label">Código / Descripción:</span>
            <div className="fact-busq-input-wrap">
              <input
                type="text"
                value={busqProd}
                onChange={e => buscarProducto(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); buscarPorScanner(); } }}
                placeholder="Escriba una letra o palabra, o escanee un código de barras"
                className="fact-busq-input"
              />
              {prodDropOpen && prodResults.length > 0 && (
                <div className="prod-auto-drop">
                  {prodResults.map(p => (
                    <div key={p.id}>
                      <div className="prod-auto-item"
                        onMouseDown={() => agregarDesdeProducto(p)}>
                        <span className="prod-auto-codigo">{p.codigoPrincipal}</span>
                        <span className="prod-auto-nombre">{p.nombre}</span>
                        <span className="prod-auto-precio">${parseFloat(p.precioUnitario).toFixed(2)}</span>
                      </div>
                      {Number(p.unidadesPorPaquete) > 1 && p.precioPaquete != null && (
                        <div className="prod-auto-item prod-auto-item-paquete"
                          onMouseDown={() => agregarDesdeProducto(p, true)}>
                          <span className="prod-auto-codigo">📦</span>
                          <span className="prod-auto-nombre">{p.nombrePaquete || `Paquete x${p.unidadesPorPaquete}`}</span>
                          <span className="prod-auto-precio">${parseFloat(p.precioPaquete).toFixed(2)}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="btn-busq-prod" onClick={() => { if (busqProd) buscarProducto(busqProd); }}>
              🔍 Buscar en listado
            </button>
            <BotonEscaner onCodigo={(codigo) => buscarPorScanner(codigo)} titulo="Agregar productos con la cámara" />
            {codigoNuevo && (
              <CrearProductoRapido codigo={codigoNuevo} onCerrar={() => setCodigoNuevo(null)}
                onCreado={(p) => { setCodigoNuevo(null); if (p) agregarDesdeProducto(p); }} />
            )}
            {lineaSeries !== null && detalles[lineaSeries] && (
              <SelectorSeries
                linea={detalles[lineaSeries]}
                onCerrar={() => setLineaSeries(null)}
                onAceptar={(series) => {
                  setDetalles(prev => prev.map((d, i) => (
                    i === lineaSeries ? { ...d, controlSerie: true, series, cantidad: String(series.length) } : d
                  )));
                  setLineaSeries(null);
                }}
              />
            )}
          </div>

          {/* Tabla de ítems — envuelto en fact-tabla-outer para contener el scroll horizontal */}
          {errorIva && <p role="alert" className="iva-factura-aviso">{errorIva}</p>}
          <div className="fact-tabla-outer">
          <div className="fact-detalles-wrap">
            {/* Encabezado */}
            <div className="fact-det-header">
              <span style={{ flex: '0 0 66px' }}>Cód. Princ.</span>
              <span style={{ flex: '0 0 44px' }}>Aux.</span>
              <span style={{ flex: '0 0 50px', textAlign: 'center' }}>Cant.</span>
              <span style={{ flex: 1, minWidth: 100 }}>Descripción *</span>
              <span style={{ flex: '0 0 62px', textAlign: 'right' }}>P. Unit.</span>
              <span style={{ flex: '0 0 62px', textAlign: 'center' }}>IVA</span>
              <span style={{ flex: '0 0 48px', textAlign: 'right' }}>Desc.</span>
              <span style={{ flex: '0 0 60px', textAlign: 'right' }}>Total</span>
              <span style={{ flex: '0 0 20px' }}></span>
            </div>

            {detalles.length === 0 ? (
              <div className="fact-det-empty">
                No existen productos — busque arriba o agregue una línea manualmente
              </div>
            ) : (
              detalles.map((det, idx) => {
                const cant   = parseFloat(det.cantidad)       || 0;
                const precio = parseFloat(det.precioUnitario) || 0;
                const desc   = parseFloat(det.descuento)      || 0;
                const sub    = fmtLinea(cant * precio - desc);
                return (
                  <div key={idx} className="fact-det-row">
                    <div className="fact-campo" data-et="Código">
                      <input style={{ flex: '0 0 66px' }} value={det.codigoPrincipal}
                        onChange={e => actualizarDetalle(idx, 'codigoPrincipal', e.target.value)}
                        placeholder="SRV001" />
                    </div>
                    <div className="fact-campo" data-et="Auxiliar">
                      <input style={{ flex: '0 0 44px' }} value={det.codigoAuxiliar}
                        onChange={e => actualizarDetalle(idx, 'codigoAuxiliar', e.target.value)}
                        placeholder="-" />
                    </div>
                    <div className="fact-campo" data-et="Cantidad">
                      {moduloEquipos && !det.esPaquete && lineaConSerie(det, codigosSerie) ? (
                        <button type="button" style={{ flex: '0 0 50px', padding: '2px 4px' }}
                          className={(det.series || []).length && (det.series || []).length === Number(det.cantidad) ? 'btn-secondary' : 'btn-primary'}
                          title={(det.series || []).join(', ') || 'Elegir IMEI/serie'}
                          onClick={() => setLineaSeries(idx)}>
                          {Number(det.cantidad) || 0} IMEI
                        </button>
                      ) : (
                        <input type="text" inputMode="decimal" aria-label="Cantidad"
                          style={{ flex: '0 0 50px', textAlign: 'center' }}
                          value={det.cantidad}
                          onChange={e => actualizarDetalle(idx, 'cantidad', normalizarDecimal(e.target.value))} />
                      )}
                    </div>
                    <div className="fact-campo ancho arriba" data-et="Descripción">
                      <input style={{ flex: 1, minWidth: 100 }}
                        value={det.descripcion}
                        onChange={e => actualizarDetalle(idx, 'descripcion', e.target.value)}
                        placeholder="Descripción" required />
                    </div>
                    <div className="fact-campo" data-et="Precio unitario">
                      <input type="text" inputMode="decimal" aria-label="Precio unitario"
                        style={{ flex: '0 0 72px', textAlign: 'right' }}
                        value={det.precioUnitario}
                        onChange={e => actualizarDetalle(idx, 'precioUnitario', normalizarDecimal(e.target.value))}
                        placeholder="0.0000" required />
                    </div>
                    <div className="fact-campo" data-et="IVA">
                      <SelectorIvaFactura style={{ flex: '0 0 62px' }} value={det.ivaPorcentaje} fechaEmision={fechaEmision} sistema={sistema} establecimiento={puntoVenta?.establecimiento} detalle={det} onFechaServicio={(valor) => actualizarDetalle(idx, 'fechaServicioTuristico', valor)}
                        onChange={e => actualizarDetalle(idx, 'ivaPorcentaje', parseInt(e.target.value))} />
                    </div>
                    <div className="fact-campo" data-et="Descuento">
                      <input type="text" inputMode="decimal" aria-label="Descuento de la línea"
                        style={{ flex: '0 0 48px', textAlign: 'right' }}
                        value={det.descuento}
                        onChange={e => actualizarDetalle(idx, 'descuento', normalizarDecimal(e.target.value))} />
                    </div>
                    <div className="fact-campo" data-et="Total">
                      <span style={{ flex: '0 0 60px', textAlign: 'right', fontWeight: 700, fontSize: '0.78rem', lineHeight: '26px' }}>
                        ${sub}
                      </span>
                    </div>
                    <AccionEscritura type="button" className="btn-icon danger"
                      style={{ flex: '0 0 20px', padding: '2px', fontSize: '0.75rem' }}
                      onClick={() => eliminarDetalle(idx)} title="Eliminar">✕</AccionEscritura>
                    {det.manual && (
                      <label className="fact-check-catalogo" title="Al emitir, se crea como producto en Gestión de Productos (si el código no existe). Sin código, se genera uno.">
                        <input type="checkbox" checked={!!det.crearEnCatalogo}
                          onChange={e => actualizarDetalle(idx, 'crearEnCatalogo', e.target.checked)} />
                        Añadir al catálogo de productos
                      </label>
                    )}
                  </div>
                );
              })
            )}
          </div>{/* /fact-detalles-wrap */}
          </div>{/* /fact-tabla-outer */}

          <button type="button" className="btn-agregar-linea" onClick={agregarLineaVacia}
            style={{ marginTop: 10 }}>
            + Agregar línea manualmente
          </button>
        </div>

        {/* ─── Sección 3: Formas de Pago + Totales ─── */}
        <div className="fact-pago-totales-row">

          {/* Formas de pago */}
          <div className="fact-seccion fact-pago-col">
            <h2>💳 Formas de Pago</h2>

            {/* Tabla de pagos agregados */}
            <div className="fact-pagos-tabla-wrap">
              {pagos.length === 0 ? (
                <div className="fact-pagos-vacio">No existen formas de pago</div>
              ) : (
                <table className="fact-pagos-tabla">
                  <thead>
                    <tr>
                      <th>Forma de Pago</th>
                      <th>Valor</th>
                      <th>Plazo</th>
                      <th>Tiempo</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagos.map((p, i) => {
                      const etiqueta = p.formaPago || FORMAS_PAGO_SRI.find(f => f.uid === p.uid || f.sriCodigo === p.codigoFormaPago)?.label || p.codigoFormaPago;
                      return (
                        <tr key={i}>
                          <td className="pago-label">
                            {etiqueta}
                            {p.numeroCheque && <small style={{ display: 'block', color: '#666', marginTop: 2 }}>Cheque #{p.numeroCheque}{p.bancoEmisor ? ` — ${p.bancoEmisor}` : ''}</small>}
                            {p.codigoTransaccion && <small style={{ display: 'block', color: '#666', marginTop: 2 }}>Cód: {p.codigoTransaccion}</small>}
                          </td>
                          <td className="text-right">${parseFloat(p.valor).toFixed(2)}</td>
                          <td className="text-center">{p.plazo || 0}</td>
                          <td className="text-center">{p.unidadTiempo || '—'}</td>
                          <td>
                            <AccionEscritura type="button" className="btn-icon danger"
                              onClick={() => eliminarPago(i)} title="Quitar">✕</AccionEscritura>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <PagoTradeIn
              identificacion={idComprador}
              aplicados={pagos.filter(p => p.saldoClave).map(p => p.saldoClave)}
              restante={Number((totales.importeTotal - totalPagado).toFixed(2)) > 0 ? Number((totales.importeTotal - totalPagado).toFixed(2)) : null}
              onAplicar={aplicarTradeIn}
            />

            {pagos.some(p => p.uid === 'CRE') && (
              <div className="fact-field" style={{ margin: '10px 0' }}>
                <label>Condiciones del crédito (se imprimen en la factura)</label>
                <textarea value={condicionesCredito} maxLength={300} rows={3}
                  onChange={e => setCondicionesCredito(e.target.value)} />
              </div>
            )}

            {/* Botones rápidos */}
            <div className="fact-pago-btns">
              <button type="button" className="btn-pago-rapido"
                onClick={() => abrirModalPago('01')}>💵 Efectivo</button>
              <button type="button" className="btn-pago-rapido"
                onClick={() => abrirModalPago('16')}>💳 Tarjeta débito</button>
              <button type="button" className="btn-pago-rapido"
                onClick={() => abrirModalPago('19')}>💳 Tarjeta crédito</button>
              <button type="button" className="btn-pago-rapido"
                onClick={() => abrirModalPago('TRF')}>🏦 Transferencia</button>
              <button type="button" className="btn-pago-rapido"
                onClick={() => abrirModalPago('CHQ')}>🧾 Cheque</button>
              <button type="button" className="btn-pago-rapido"
                onClick={() => abrirModalPago('APP')}>📱 App Móvil</button>
              <button type="button" className="btn-pago-rapido"
                onClick={() => abrirModalPago('CRE')}>🕒 Crédito</button>
              <button type="button" className="btn-pago-rapido btn-pago-mas"
                onClick={() => abrirModalPago('01')}>+ Añadir forma de pago</button>
            </div>
          </div>

          {/* Totales */}
          <div className="fact-totales-box">
            <div className="total-fila"><span>Subtotal sin impuestos:</span><span>${totales.subSinImpuestos.toFixed(2)}</span></div>
            {totales.sub8 > 0 && <><div className="total-fila"><span>Subtotal 8% turismo:</span><span>${totales.sub8.toFixed(2)}</span></div><div className="total-fila"><span>IVA 8%:</span><span>${totales.iva8.toFixed(2)}</span></div></>}
            {totales.sub5 > 0 && (
              <div className="total-fila"><span>Subtotal 5%:</span><span>${totales.sub5.toFixed(2)}</span></div>
            )}
            {totales.sub12 > 0 && (
              <div className="total-fila"><span>Subtotal 12%:</span><span>${totales.sub12.toFixed(2)}</span></div>
            )}
            {totales.sub15 > 0 && (
              <div className="total-fila"><span>Subtotal 15%:</span><span>${totales.sub15.toFixed(2)}</span></div>
            )}
            <div className="total-fila"><span>Subtotal 0%:</span><span>${totales.sub0.toFixed(2)}</span></div>
            <div className="total-fila total-fila-dcto-general">
              <label htmlFor="fact-dcto-general">Dcto. general (sobre el total):</label>
              <input id="fact-dcto-general" type="text" inputMode="decimal"
                value={descuentoGeneral}
                onChange={e => setDescuentoGeneral(normalizarDecimal(e.target.value))}
                placeholder="0.00"
                title="Se reparte a prorrata entre los ítems al emitir (el SRI no tiene un campo de descuento general)" />
            </div>
            <div className="total-fila"><span>Total descuento:</span><span>-${totales.totalDesc.toFixed(2)}</span></div>
            {totales.iva5 > 0 && (
              <div className="total-fila"><span>IVA 5%:</span><span>${totales.iva5.toFixed(2)}</span></div>
            )}
            {totales.iva12 > 0 && (
              <div className="total-fila"><span>IVA 12%:</span><span>${totales.iva12.toFixed(2)}</span></div>
            )}
            {totales.iva15 > 0 && (
              <div className="total-fila"><span>IVA 15%:</span><span>${totales.iva15.toFixed(2)}</span></div>
            )}
            <div className="total-fila total-principal">
              <span>Valor a pagar:</span><span>${totales.importeTotal.toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* ─── Sección 4: Opciones adicionales ─── */}
        <div className="fact-seccion">
          <h2>📝 Opciones Adicionales</h2>
          <div className="fact-grid-2">
            <div className="fact-field">
              <label>Fecha de emisión</label>
              <input type="date" value={fechaEmision} onChange={e => setFecha(e.target.value)} />
            </div>
            {sectorTransporte && (
              <div className="fact-field">
                <label>Placa del vehículo *</label>
                <input type="text" value={placaVehiculo}
                  onChange={e => setPlacaVehiculo(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                  placeholder="Ej. PCM4567" maxLength={8} required />
              </div>
            )}
            <div className="fact-field full">
              <label>Observaciones</label>
              <textarea value={observaciones} onChange={e => setObs(e.target.value)}
                placeholder="Notas adicionales para la factura" rows={2} />
            </div>
          </div>
        </div>

        {/* ─── Acciones ─── */}
        <div className="form-fact-actions">
          <button type="button" className="btn-secondary" onClick={() => navigate('/facturas')}>
            Cancelar
          </button>
          <AccionEscritura type="button" className="btn-secondary" onClick={(e) => handleSubmit(e, false)} disabled={Boolean(submitting)}>
            {submitting === 'guardar' ? 'Guardando...' : '💾 Guardar sin firmar'}
          </AccionEscritura>
          <AccionEscritura type="submit" className="btn-primary" disabled={Boolean(submitting)}>
            {submitting === 'enviar' ? 'Emitiendo...' : '🧾 Firmar y enviar'}
          </AccionEscritura>
        </div>

      </form>

      {/* Modal de forma de pago */}
      {modalPago && (
        <ModalPago
          inicial={pagoInicial}
          onGuardar={guardarPago}
          onCerrar={() => { setModalPago(false); setPagoEditIdx(null); }}
        />
      )}
      {avisoTope && (
        <ModalIdentificarCliente
          mensaje={avisoTope}
          onCerrar={() => setAvisoTope('')}
          onListo={(c) => {
            setTipoId(c.tipoId);
            setIdComprador(c.identificacion);
            setRazonSocial(c.razonSocial);
            setDireccion(c.direccion);
            setEmail(c.email);
            setClienteId(c.clienteId);
            setMensajeSRI('');
            setTelefono(c.telefono);
            setAvisoTope('');
            toast.success('Cliente cargado. Revise y vuelva a emitir.');
          }}
        />
      )}
    </div>
  );
};

export default FormFactura;

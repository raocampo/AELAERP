import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import IvaTuristicoConfiguracion from './IvaTuristicoConfiguracion';
import BancarizacionConfiguracion from './BancarizacionConfiguracion';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { capacidadesModulos } from '../../utils/sistema';
import { usbDisponible, conectarImpresoraUSB, reconectarImpresoraUSB, enviarBufferUSB } from '../../utils/impresoraUsb';
import Utilitarios from './Utilitarios';
import RespaldoEmpresa from './RespaldoEmpresa';
import './ConfiguracionSistema.css';
import MenuSecciones from '../Layout/MenuSecciones';

const IMPRESORA_INICIAL = {
  impresoraModo: 'ninguna',
  impresoraIp: '',
  impresoraPuerto: 9100,
  impresoraAncho: 80,
  cajaDineroHabilitada: false,
  impresoraCocinaHabilitada: false,
  impresoraCocinaIp: '',
  impresoraCocinaPuerto: 9100,
};

const PLANES = {
  lite: {
    label: 'Lite', sublabel: 'Gratis', color: '#F9A825',
    descripcion: 'Facturación, POS, Caja y Compras (ingreso manual) para RIMPE Negocio Popular.',
    limites: '100 comprobantes/año · 3 usuarios · 200 productos',
    modulos: ['Facturas', 'Notas de Venta', 'Caja Diaria', 'POS', 'Compras (manual)', 'Inventario', 'Clientes / Productos'],
  },
  medium: {
    label: 'Medium', sublabel: 'Pyme', color: '#7C3AED',
    descripcion: 'Todo lo de Lite, sin tope de productos, más importación masiva y Talento Humano.',
    limites: 'Comprobantes ilimitados · 3 usuarios · productos ilimitados',
    modulos: ['Todo lo de Lite', 'Buzón SRI', 'Importación masiva (compras/proveedores)', 'Talento Humano'],
  },
  pro: {
    label: 'Pro', sublabel: 'Empresarial', color: '#1976D2',
    descripcion: 'Suite completa con contabilidad, tributario y multiempresa opcional.',
    limites: 'Ilimitado · Usuarios ilimitados',
    modulos: ['Todo lo de Medium', 'Retenciones', 'Liquidaciones de Compra', 'ATS', 'Tributario', 'Bancos', 'Contabilidad', 'Multiempresa (opcional)'],
  },
};

const FORM_INICIAL = {
  tipoSistema: 'pro',
  modoOperacion: 'monoempresa',
  cajaNombre: 'Caja General',
  facturacionHabilitada: true,
  cajaDiariaHabilitada: true,
  cierreCajaObligatorio: false,
  posHabilitado: false,
  documentoPosDefault: 'factura',
  impresionAutoReciboPos: false,
  impresoraKiosko: '',
  inventarioHabilitado: false,
  permitirStockNegativo: false,
  sucursalesHabilitado: false,
  prefijosRegaloCompras: ['P-', 'M-', 'OBQ-', 'COMBO-', 'REGALO-', 'BONI-'],
  comprasHabilitadas: true,
  buzonSriHabilitado: true,
  contabilidadHabilitada: true,
  retencionesHabilitadas: true,
  liquidacionesHabilitadas: true,
  atsHabilitado: true,
  tributarioHabilitado: true,
  bancosHabilitado: true,
  talentoHumanoHabilitado: false,
  vendedorHabilitado: true,
  comisionVendedorFacturar: '2.00',
  comisionVendedorCobrar: '1.00',
  sbuEcuador: '500.00',
  regimenDecimoCuarto: 'sierra',
  importacionesHabilitado: false,
  restauranteHabilitado: false,
  costosFijosMensuales: 0,
  equiposHabilitado: false,
  equiposOpciones: {
    tallerHabilitado: true,
    garantiasHabilitado: true,
    tradeInHabilitado: true,
    textoDeclaracionTradeIn: '',
    pedirClaveDesbloqueo: true,
    avisosCorreoBodega: true,
    avisosClienteAutomaticos: true,
    garantiaServicioDias: 30,
    diasAbandono: 90,
    terminosRecepcion: '',
    textoGarantiaFactura: '',
    whatsappEmpresa: '',
    consultaPublicaHabilitada: true,
    mesesMantenimientoPreventivo: 6,
    formatoOrdenImpresa: 'A4_MEDIA',
  },
};

const PESTANAS = [
  { id: 'general', icono: '🏢', label: 'General' },
  { id: 'turismo', icono: '🏨', label: 'IVA turístico' },
  { id: 'ventas', icono: '🛒', label: 'Ventas y caja' },
  { id: 'modulos', icono: '🧩', label: 'Módulos' },
  { id: 'inventario', icono: '📦', label: 'Inventario' },
  { id: 'impresion', icono: '🖨️', label: 'Impresión' },
  { id: 'utilitarios', icono: '🧰', label: 'Utilitarios' },
];

// Menú lateral de la pestaña «Módulos». `activo` dice si el módulo está
// encendido para mostrar el estado sin tener que abrirlo.
const MODULOS_MENU = [
  { id: 'avanzados',   icono: '🧾', label: 'Módulos del plan',           desc: 'Facturación, compras, contabilidad…' },
  { id: 'equipos',     icono: '🔧', label: 'Equipos y Servicio Técnico', desc: 'IMEI, garantías, taller, trade-in', activo: (f) => Boolean(f.equiposHabilitado) },
  { id: 'mesas',       icono: '🍽️', label: 'Mesas y Comandas',           desc: 'Restaurante: mesas y cocina',       activo: (f) => Boolean(f.restauranteHabilitado) },
  { id: 'vendedor',    icono: '🧑‍💼', label: 'Agente Vendedor',            desc: 'Cartera, pedidos y comisiones',    activo: (f) => Boolean(f.vendedorHabilitado) },
  { id: 'talento',     icono: '👥', label: 'Talento Humano',             desc: 'RRHH, nómina y décimos',            activo: (f) => Boolean(f.talentoHumanoHabilitado) },
  { id: 'importacion', icono: '🚢', label: 'Compras de Importación',     desc: 'DIM/DAU y tributos aduaneros',      activo: (f) => Boolean(f.importacionesHabilitado) },
];

// Menú lateral de la pestaña «Impresión».
const IMPRESION_MENU = [
  { id: 'termica', icono: '🧾', label: 'Impresora térmica',     desc: 'Ticket, etiquetas y cajón' },
  { id: 'recibo',  icono: '🖥️', label: 'Recibo POS y kiosko',   desc: 'Apertura del recibo al emitir' },
  { id: 'cocina',  icono: '🍳', label: 'Impresora de cocina',   desc: 'Comandas de Mesas' },
  { id: 'agente',  icono: '🛰️', label: 'Agente de impresión',   desc: 'Imprimir desde cualquier equipo' },
];

// Subpestañas dentro de «Equipos y Servicio Técnico».
const EQUIPOS_SUB = [
  { id: 'funciones',  icono: '✅', label: 'Funciones' },
  { id: 'parametros', icono: '⚙️', label: 'Parámetros del taller' },
  { id: 'textos',     icono: '📝', label: 'Textos impresos' },
];

const FUNCIONES_EQUIPOS = [
  (o) => o.tallerHabilitado, (o) => o.garantiasHabilitado, (o) => o.tradeInHabilitado !== false,
  (o) => o.pedirClaveDesbloqueo, (o) => o.avisosCorreoBodega !== false,
  (o) => o.avisosClienteAutomaticos !== false, (o) => o.consultaPublicaHabilitada !== false,
];

function SubPestanas({ opciones, valor, onCambio, etiqueta }) {
  return (
    <div className="syscfg-subtabs" role="tablist" aria-label={etiqueta}>
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={valor === o.id}
          className={`syscfg-subtab ${valor === o.id ? 'activa' : ''}`}
          onClick={() => onCambio(o.id)}
        >
          <span aria-hidden="true">{o.icono}</span> {o.label}
          {o.extra && <span className="syscfg-subtab-extra">{o.extra}</span>}
        </button>
      ))}
    </div>
  );
}

const MODULOS_PLAN = [
  'facturacionHabilitada', 'comprasHabilitadas', 'buzonSriHabilitado', 'retencionesHabilitadas',
  'liquidacionesHabilitadas', 'atsHabilitado', 'tributarioHabilitado', 'contabilidadHabilitada', 'bancosHabilitado',
];

export default function ConfiguracionSistema() {
  const { sistema, setSistema, recargarSistema, empresa, usuario } = useAuth();
  const [form, setForm] = useState(FORM_INICIAL);
  const [guardando, setGuardando] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [probandoSmtp, setProbandoSmtp] = useState(false);
  // Pestañas (2026-12-21): antes eran 15 recuadros seguidos en una sola
  // página. La pestaña queda en la URL (?seccion=…) para poder enlazarla.
  const [params, setParams] = useSearchParams();
  const pestana = PESTANAS.some((p) => p.id === params.get('seccion')) ? params.get('seccion') : 'general';
  const irA = (id) => setParams(id === 'general' ? {} : { seccion: id }, { replace: true });
  // Dentro de «Módulos», cada módulo tiene su propio panel (?modulo=…).
  const modulo = MODULOS_MENU.some((m) => m.id === params.get('modulo')) ? params.get('modulo') : MODULOS_MENU[0].id;
  const irAModulo = (id) => setParams({ seccion: 'modulos', modulo: id }, { replace: true });
  // Cambia un parámetro de la URL sin perder los demás (sub-secciones).
  const ponerParam = (clave, valor) => setParams((prev) => {
    const p = new URLSearchParams(prev);
    p.set(clave, valor);
    return p;
  }, { replace: true });
  const impSec = IMPRESION_MENU.some((m) => m.id === params.get('imp')) ? params.get('imp') : IMPRESION_MENU[0].id;
  const subEquipos = EQUIPOS_SUB.some((s) => s.id === params.get('sub')) ? params.get('sub') : EQUIPOS_SUB[0].id;
  const [nuevoPrefijo, setNuevoPrefijo] = useState('');

  // Impresora térmica ESC/POS — configuración propia, guardada vía
  // /impresora/config (no vía el PUT genérico de /configuracion-sistema).
  const [impCfg, setImpCfg] = useState(IMPRESORA_INICIAL);
  // La impresora se guarda con el botón general solo si se tocó algo; así,
  // si su configuración no cargó, no se pisa con los valores por defecto.
  const [impCambiada, setImpCambiada] = useState(false);
  const [probandoImpresora, setProbandoImpresora] = useState(false);
  const [usbInfo, setUsbInfo] = useState(null);

  useEffect(() => {
    let ignore = false;
    const cargar = async () => {
      try {
        const res = await api.get('/configuracion-sistema');
        if (!ignore && res.data?.success) {
          setForm({ ...FORM_INICIAL, ...res.data.data });
          setSistema(res.data.data);
        }
      } catch (error) {
        toast.error(error.response?.data?.mensaje || 'No se pudo cargar la configuración del sistema');
      } finally {
        if (!ignore) setCargando(false);
      }
    };
    cargar();
    return () => { ignore = true; };
  }, [setSistema]);

  useEffect(() => {
    if (sistema) {
      setForm((prev) => ({ ...prev, ...sistema }));
      setCargando(false);
    }
  }, [sistema]);

  useEffect(() => {
    let ignore = false;
    api.get('/impresora/config')
      .then((res) => {
        if (ignore || !res.data?.success) return;
        const datos = { ...IMPRESORA_INICIAL, ...res.data.data };
        setImpCfg(datos);
        // Reconexión silenciosa si ya se autorizó el dispositivo antes en
        // este navegador — no vuelve a pedir permiso.
        if (datos.impresoraModo === 'usb') {
          reconectarImpresoraUSB().then((info) => { if (!ignore && info) setUsbInfo(info); }).catch(() => {});
        }
      })
      .catch(() => {});
    return () => { ignore = true; };
  }, []);

  const actualizarImp = (campo, valor) => {
    setImpCfg((prev) => ({ ...prev, [campo]: valor }));
    setImpCambiada(true);
  };

  const guardarImpresora = async () => {
    await api.put('/impresora/config', {
      ...impCfg,
      impresoraHabilitada: impCfg.impresoraModo !== 'ninguna',
    });
    setImpCambiada(false);
  };

  const estadoImpresion = (id) => {
    if (id === 'termica') {
      const modo = impCfg.impresoraModo;
      return { on: modo !== 'ninguna', texto: modo === 'red' ? 'Red' : modo === 'usb' ? 'USB' : 'Sin configurar' };
    }
    if (id === 'recibo') return { on: Boolean(form.impresionAutoReciboPos), texto: form.impresionAutoReciboPos ? 'Automático' : 'Manual' };
    if (id === 'cocina') {
      const on = Boolean(form.restauranteHabilitado && impCfg.impresoraCocinaHabilitada);
      return { on, texto: on ? 'Activa' : 'Inactiva' };
    }
    return null;
  };

  const conectarUsb = async () => {
    try {
      const info = await conectarImpresoraUSB();
      setUsbInfo(info);
      toast.success(`Impresora USB conectada: ${info.nombre}`);
    } catch (error) {
      toast.error(error.message || 'No se pudo conectar la impresora USB');
    }
  };

  const probarImpresion = async () => {
    setProbandoImpresora(true);
    try {
      if (impCfg.impresoraModo === 'usb') {
        const res = await api.get('/impresora/prueba/generar', {
          params: { ancho: impCfg.impresoraAncho },
          responseType: 'arraybuffer',
        });
        await enviarBufferUSB(res.data);
        toast.success('Ticket de prueba enviado a la impresora USB');
      } else if (impCfg.impresoraModo === 'red') {
        await api.post('/impresora/test', { ip: impCfg.impresoraIp, puerto: impCfg.impresoraPuerto });
        toast.success('Conexión con la impresora de red exitosa');
      }
    } catch (error) {
      toast.error(error.response?.data?.mensaje || error.message || 'Error al probar la impresora');
    } finally {
      setProbandoImpresora(false);
    }
  };

  const actualizar = (campo, valor) => setForm((prev) => ({ ...prev, [campo]: valor }));
  const actualizarEquipos = (campo, valor) => setForm((prev) => ({
    ...prev,
    equiposOpciones: { ...FORM_INICIAL.equiposOpciones, ...(prev.equiposOpciones || {}), [campo]: valor },
  }));
  const opcEquipos = { ...FORM_INICIAL.equiposOpciones, ...(form.equiposOpciones || {}) };

  const agregarPrefijo = () => {
    const p = nuevoPrefijo.trim().toUpperCase();
    if (!p) return;
    if ((form.prefijosRegaloCompras || []).includes(p)) { setNuevoPrefijo(''); return; }
    actualizar('prefijosRegaloCompras', [...(form.prefijosRegaloCompras || []), p]);
    setNuevoPrefijo('');
  };

  const quitarPrefijo = (p) => {
    actualizar('prefijosRegaloCompras', (form.prefijosRegaloCompras || []).filter((x) => x !== p));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setGuardando(true);
    try {
      const res = await api.put('/configuracion-sistema', form);
      if (impCambiada) await guardarImpresora();
      setSistema(res.data.data);
      await recargarSistema();
      toast.success('Configuración del sistema actualizada');
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo guardar la configuración');
    } finally {
      setGuardando(false);
    }
  };

  const handleProbarSmtp = async () => {
    setProbandoSmtp(true);
    try {
      const res = await api.post('/configuracion-sistema/test-email');
      toast.success(res.data.mensaje || 'Email de prueba enviado');
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al enviar email de prueba');
    } finally {
      setProbandoSmtp(false);
    }
  };

  if (cargando) return <div className="syscfg-loading">Cargando configuración del sistema...</div>;

  const planActual = form.tipoSistema || 'pro';
  const planInfo   = PLANES[planActual] || PLANES.pro;
  const caps       = capacidadesModulos({ ...empresa, plan: planActual });

  const modulos = [
    { key: 'facturacionHabilitada',    label: 'Facturación' },
    { key: 'cajaDiariaHabilitada',     label: 'Caja Diaria' },
    { key: 'posHabilitado',            label: 'POS' },
    { key: 'inventarioHabilitado',     label: 'Inventario' },
    { key: 'comprasHabilitadas',       label: 'Compras' },
    { key: 'buzonSriHabilitado',       label: 'Buzón SRI' },
    { key: 'contabilidadHabilitada',   label: 'Contabilidad' },
    { key: 'retencionesHabilitadas',   label: 'Retenciones' },
    { key: 'liquidacionesHabilitadas', label: 'Liquidaciones' },
    { key: 'atsHabilitado',            label: 'ATS' },
    { key: 'tributarioHabilitado',     label: 'Tributario' },
    { key: 'bancosHabilitado',         label: 'Bancos' },
    { key: 'talentoHumanoHabilitado',  label: 'Talento Humano' },
    { key: 'vendedorHabilitado',       label: 'Agente Vendedor' },
  ];

  return (
    <div className="syscfg-page">
      <div className="syscfg-header">
        <div>
          <h1>Configuración del Sistema</h1>
          <p>Ajuste los módulos y preferencias operativas de su empresa.</p>
        </div>
      </div>

      <MenuSecciones>
        <nav className="syscfg-tabs" role="tablist" aria-label="Secciones de la configuración">
          {PESTANAS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={pestana === p.id}
              className={`syscfg-tab ${pestana === p.id ? 'activa' : ''}`}
              onClick={() => irA(p.id)}
            >
              <span aria-hidden="true">{p.icono}</span> {p.label}
            </button>
          ))}
        </nav>
      </MenuSecciones>

      {pestana === 'general' && sistema?.planBasico === false && <BancarizacionConfiguracion />}
      {pestana === 'general' && sistema?.planBasico === false && usuario?.rol === 'admin' && <RespaldoEmpresa />}

      {pestana === 'utilitarios' && <Utilitarios impCfg={impCfg} />}

      {pestana !== 'utilitarios' && (
      <form className={`syscfg-grid syscfg-grid-${pestana}`} onSubmit={handleSubmit}>

        {/* ── Menú lateral de módulos ───────────────────────────────────── */}
        {pestana === 'modulos' && (
        <nav className="syscfg-modnav" aria-label="Módulos">
          {MODULOS_MENU.map((m) => {
            const estado = m.activo
              ? (m.activo(form) ? 'Activo' : 'Inactivo')
              : `${MODULOS_PLAN.filter((k) => form[k]).length}/${MODULOS_PLAN.length}`;
            const encendido = m.activo ? m.activo(form) : MODULOS_PLAN.some((k) => form[k]);
            return (
              <button
                key={m.id}
                type="button"
                className={`syscfg-modnav-item ${modulo === m.id ? 'activa' : ''}`}
                aria-current={modulo === m.id ? 'page' : undefined}
                onClick={() => irAModulo(m.id)}
              >
                <span className="syscfg-modnav-icono" aria-hidden="true">{m.icono}</span>
                <span className="syscfg-modnav-texto">
                  <strong>{m.label}</strong>
                  <small>{m.desc}</small>
                </span>
                <span className={`syscfg-estado ${encendido ? 'on' : 'off'}`}>{estado}</span>
              </button>
            );
          })}
        </nav>
        )}

        {/* ── Plan activo (solo lectura) ─────────────────────────────────── */}
        {pestana === 'general' && (
        <section className="syscfg-card syscfg-card-wide syscfg-plan-card" style={{ '--plan-color': planInfo.color }}>
          <div className="syscfg-plan-top">
            <div>
              <span className="syscfg-plan-kicker">Plan del sistema</span>
              <div className="syscfg-plan-activo-header">
                <span className="syscfg-plan-label">{planInfo.label}</span>
                <span className="syscfg-plan-sublabel">{planInfo.sublabel}</span>
              </div>
              <p className="syscfg-plan-desc">{planInfo.descripcion}</p>
              <p className="syscfg-plan-limites">{planInfo.limites}</p>
            </div>
            <div className="syscfg-plan-lock">
              <span aria-hidden="true">🔒</span>
              <span>El plan lo gestiona el administrador del sistema. Para cambiarlo, contacte a soporte.</span>
            </div>
          </div>
          <ul className="syscfg-plan-chips">
            {planInfo.modulos.map((m) => <li key={m}><span aria-hidden="true">✓</span> {m}</li>)}
          </ul>
        </section>
        )}

        {pestana === 'turismo' && <IvaTuristicoConfiguracion value={form.ivaTuristicoOpciones} actividades={form.actividadesTuristicas} periodos={form.periodosIvaTuristico} onChange={(valor) => actualizar('ivaTuristicoOpciones', valor)} />}

        {/* ── Modo de operación ─────────────────────────────────────────── */}
        {pestana === 'general' && (
        <section className="syscfg-card">
          <h2>Modo de operación</h2>
          {planActual === 'pro' ? (
            <div>
              <div className="syscfg-modo-opciones">
                <label className={`syscfg-modo-opcion ${form.modoOperacion === 'monoempresa' ? 'selected' : ''}`}>
                  <input
                    type="radio"
                    name="modoOperacion"
                    value="monoempresa"
                    checked={form.modoOperacion === 'monoempresa'}
                    onChange={() => actualizar('modoOperacion', 'monoempresa')}
                  />
                  <span className="syscfg-modo-icon">🏪</span>
                  <span className="syscfg-modo-label">Monoempresa</span>
                  <span className="syscfg-modo-desc">Una sola empresa</span>
                </label>
                <label className={`syscfg-modo-opcion ${form.modoOperacion === 'multiempresa' ? 'selected' : ''}`}>
                  <input
                    type="radio"
                    name="modoOperacion"
                    value="multiempresa"
                    checked={form.modoOperacion === 'multiempresa'}
                    onChange={() => actualizar('modoOperacion', 'multiempresa')}
                  />
                  <span className="syscfg-modo-icon">🏢</span>
                  <span className="syscfg-modo-label">Multiempresa</span>
                  <span className="syscfg-modo-desc">Varias empresas desde una cuenta</span>
                </label>
              </div>
              <p className="syscfg-note" style={{ marginTop: '0.6rem' }}>
                Puede cambiar el modo en cualquier momento. En multiempresa aparece el selector de empresa en el menú lateral.
              </p>
            </div>
          ) : (
            <div className="syscfg-readonly-block">
              <span className="syscfg-badge syscfg-badge-modo">
                {form.modoOperacion === 'multiempresa' ? '🏢 Multiempresa' : '🏪 Monoempresa'}
              </span>
              <p className="syscfg-note syscfg-readonly-nota">
                🔒 El modo multiempresa requiere plan Pro.
              </p>
            </div>
          )}
        </section>
        )}

        {/* ── Caja ──────────────────────────────────────────────────────── */}
        {pestana === 'ventas' && (
        <section className="syscfg-card">
          <h2>Caja</h2>
          <label className="syscfg-field">
            <span>Nombre de la caja principal</span>
            <input
              value={form.cajaNombre}
              onChange={(e) => actualizar('cajaNombre', e.target.value)}
              placeholder="Caja General"
              disabled={!caps.cajaDiariaHabilitada}
            />
          </label>
          <label className="syscfg-check">
            <input
              type="checkbox"
              checked={form.cajaDiariaHabilitada}
              onChange={(e) => actualizar('cajaDiariaHabilitada', e.target.checked)}
              disabled={!caps.cajaDiariaHabilitada}
            />
            <span>Habilitar caja diaria{!caps.cajaDiariaHabilitada ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input
              type="checkbox"
              checked={form.cierreCajaObligatorio}
              onChange={(e) => actualizar('cierreCajaObligatorio', e.target.checked)}
              disabled={!form.cajaDiariaHabilitada || !caps.cajaDiariaHabilitada}
            />
            <span>Cierre de caja obligatorio</span>
          </label>
        </section>
        )}

        {/* ── POS ───────────────────────────────────────────────────────── */}
        {pestana === 'ventas' && (
        <section className="syscfg-card">
          <h2>Punto de Venta (POS)</h2>
          <label className="syscfg-check">
            <input
              type="checkbox"
              checked={form.posHabilitado}
              onChange={(e) => actualizar('posHabilitado', e.target.checked)}
              disabled={!caps.posHabilitado}
            />
            <span>Habilitar módulo POS{!caps.posHabilitado ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-field">
            <span>Documento predeterminado en POS</span>
            <select
              value={form.documentoPosDefault}
              onChange={(e) => actualizar('documentoPosDefault', e.target.value)}
              disabled={!form.posHabilitado || !caps.posHabilitado}
            >
              <option value="factura">Factura</option>
              <option value="nota_venta">Nota de Venta</option>
            </select>
          </label>
        </section>
        )}

        {/* ── Sucursales y Puntos de Venta ─────────────────────────────── */}
        {pestana === 'ventas' && (
        <section className="syscfg-card">
          <h2>Sucursales y Puntos de Venta</h2>
          <p className="syscfg-note">
            Para negocios con más de una sucursal, o más de una caja registradora
            emitiendo bajo el mismo punto de emisión SRI. Si su negocio tiene una
            sola caja, déjelo desactivado — no cambia nada en su flujo actual.
          </p>
          <label className="syscfg-check">
            <input
              type="checkbox"
              checked={form.sucursalesHabilitado}
              onChange={(e) => actualizar('sucursalesHabilitado', e.target.checked)}
            />
            <span>Habilitar Sucursales y Puntos de Venta (multi-caja)</span>
          </label>
        </section>
        )}

        {/* ── Compras de importación ───────────────────────────────────── */}
        {pestana === 'modulos' && modulo === 'importacion' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Compras de Importación</h2>
          <p className="syscfg-note">
            Para clientes que importan mercadería del exterior: registra el DIM/DAU,
            FOB/flete/seguro, DAI, FODINFA, ICE, IVA e ISD de importación, con el
            asiento contable correcto (proveedor del exterior + tributos aduaneros
            por separado). Si su negocio no importa, déjelo desactivado.
          </p>
          <label className="syscfg-check syscfg-principal">
            <input
              type="checkbox"
              checked={form.importacionesHabilitado}
              onChange={(e) => actualizar('importacionesHabilitado', e.target.checked)}
            />
            <span>Habilitar Compras de Importación (DIM/DAU)</span>
          </label>
        </section>
        )}

        {/* ── Mesas y Comandas (restaurante) ───────────────────────────── */}
        {pestana === 'modulos' && modulo === 'mesas' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Mesas y Comandas</h2>
          <p className="syscfg-note">
            Para negocios de restaurante: mapa de mesas, toma de pedidos y
            envío a cocina antes de cobrar. Si su negocio no es un
            restaurante, déjelo desactivado.
          </p>
          <label className="syscfg-check syscfg-principal">
            <input
              type="checkbox"
              checked={form.restauranteHabilitado}
              onChange={(e) => actualizar('restauranteHabilitado', e.target.checked)}
            />
            <span>Habilitar Mesas y Comandas</span>
          </label>
          {form.restauranteHabilitado && (
            <label className="syscfg-field" style={{ marginTop: 12, maxWidth: 260 }}>
              <span>Costos fijos mensuales ($)</span>
              <input
                type="number" min="0" step="0.01"
                value={form.costosFijosMensuales}
                onChange={(e) => actualizar('costosFijosMensuales', parseFloat(e.target.value) || 0)}
                placeholder="Arriendo, sueldos administrativos, servicios..."
              />
              <small className="syscfg-note" style={{ margin: '4px 0 0' }}>
                Usado solo para el reporte de Punto de Equilibrio (Mesas → Reportes).
              </small>
            </label>
          )}
        </section>
        )}

        {/* ── Equipos y Servicio Técnico ───────────────────────────────── */}
        {pestana === 'modulos' && modulo === 'equipos' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Equipos y Servicio Técnico</h2>
          <p className="syscfg-note">
            Para negocios que venden o reparan equipos (celulares, computadoras,
            impresoras, electrodomésticos): control por IMEI o serie, historial de
            cada equipo, garantías y taller con órdenes de servicio. Si su negocio
            no lo necesita, déjelo desactivado.
          </p>
          <label className="syscfg-check syscfg-principal">
            <input
              type="checkbox"
              checked={Boolean(form.equiposHabilitado)}
              onChange={(e) => actualizar('equiposHabilitado', e.target.checked)}
            />
            <span>Habilitar Equipos y Servicio Técnico</span>
          </label>
          {form.equiposHabilitado && (
            <div className="syscfg-equipos">
              <SubPestanas
                etiqueta="Opciones de Equipos y Servicio Técnico"
                opciones={EQUIPOS_SUB.map((s) => (s.id === 'funciones'
                  ? { ...s, extra: `${FUNCIONES_EQUIPOS.filter((fn) => fn(opcEquipos)).length}/${FUNCIONES_EQUIPOS.length}` }
                  : s))}
                valor={subEquipos}
                onCambio={(id) => ponerParam('sub', id)}
              />
              {subEquipos === 'funciones' && (<>
              <small className="syscfg-note" style={{ margin: 0 }}>
                Sirve para cualquier combinación: celulares, computadoras, impresoras y electrodomésticos a la vez.
                Se crean solos los tipos base (Celulares y tablets con IMEI, Computadoras y laptops, Impresoras y
                electrodomésticos, Otros equipos) y <strong>cada producto indica su tipo</strong> en Gestión de Productos:
                de ahí salen el IMEI o la serie que se pide y los meses de garantía. Los tipos se ajustan en
                Equipos → Tipos de equipo.
              </small>
              <div className="syscfg-checks-grid">
              <label className="syscfg-check">
                <input type="checkbox" checked={opcEquipos.tallerHabilitado} onChange={(e) => actualizarEquipos('tallerHabilitado', e.target.checked)} />
                <span>Taller: órdenes de servicio (mantenimiento y reparación)</span>
              </label>
              <label className="syscfg-check">
                <input type="checkbox" checked={opcEquipos.garantiasHabilitado} onChange={(e) => actualizarEquipos('garantiasHabilitado', e.target.checked)} />
                <span>Garantías: fecha de garantía de cada equipo vendido y reclamos</span>
              </label>
              <label className="syscfg-check">
                <input type="checkbox" checked={opcEquipos.tradeInHabilitado !== false} onChange={(e) => actualizarEquipos('tradeInHabilitado', e.target.checked)} />
                <span>Trade-in: recibir equipos usados como parte de pago (entran al stock y el valor se descuenta al facturar)</span>
              </label>
              <label className="syscfg-check">
                <input type="checkbox" checked={opcEquipos.pedirClaveDesbloqueo} onChange={(e) => actualizarEquipos('pedirClaveDesbloqueo', e.target.checked)} />
                <span>Pedir la clave o patrón de desbloqueo al recibir (se guarda cifrada y se borra al entregar)</span>
              </label>
              <label className="syscfg-check">
                <input type="checkbox" checked={opcEquipos.avisosCorreoBodega !== false} onChange={(e) => actualizarEquipos('avisosCorreoBodega', e.target.checked)} />
                <span>Avisar también por correo a bodega cuando haya que pedir un repuesto (además de la campana 🔔)</span>
              </label>
              <label className="syscfg-check">
                <input type="checkbox" checked={opcEquipos.avisosClienteAutomaticos !== false} onChange={(e) => actualizarEquipos('avisosClienteAutomaticos', e.target.checked)} />
                <span>Avisar automáticamente al cliente (notificación en su celular, si la activó en la página de su orden, y correo) cuando su orden pasa a presupuesto, espera de repuesto, listo o no reparado. Gratis: no usa WhatsApp.</span>
              </label>
              <label className="syscfg-check">
                <input type="checkbox" checked={opcEquipos.consultaPublicaHabilitada !== false} onChange={(e) => actualizarEquipos('consultaPublicaHabilitada', e.target.checked)} />
                <span>Consulta en línea: la orden impresa lleva un QR (y el WhatsApp un enlace) para que el cliente vea el estado de su reparación sin llamar</span>
              </label>
              </div>
              </>)}
              {subEquipos === 'parametros' && (
              <div className="syscfg-campos-grid">
                <label className="syscfg-field">
                  <span>Garantía del servicio (días)</span>
                  <input type="number" min="0" max="730" value={opcEquipos.garantiaServicioDias}
                    onChange={(e) => actualizarEquipos('garantiaServicioDias', parseInt(e.target.value, 10) || 0)} />
                </label>
                <label className="syscfg-field">
                  <span>Equipo abandonado después de (días)</span>
                  <input type="number" min="1" max="3650" value={opcEquipos.diasAbandono}
                    onChange={(e) => actualizarEquipos('diasAbandono', parseInt(e.target.value, 10) || 1)} />
                </label>
                <label className="syscfg-field">
                  <span>Próximo mantenimiento preventivo (meses)</span>
                  <input type="number" min="0" max="60" value={opcEquipos.mesesMantenimientoPreventivo ?? 6}
                    onChange={(e) => actualizarEquipos('mesesMantenimientoPreventivo', Math.max(0, parseInt(e.target.value, 10) || 0))} />
                  <small>Al entregar una orden de Mantenimiento se agenda el siguiente. 0 = no agendar.</small>
                </label>
                <label className="syscfg-field">
                  <span>Formato de la orden impresa</span>
                  <select value={opcEquipos.formatoOrdenImpresa || 'A4_MEDIA'} onChange={(e) => actualizarEquipos('formatoOrdenImpresa', e.target.value)}>
                    <option value="A4_MEDIA">A4: las dos copias en una hoja (media hoja cada una)</option>
                    <option value="A5">A5: cada copia en su propia hoja A5</option>
                    <option value="A5_DOBLE">A5: las dos copias en una sola hoja A5 (compacta)</option>
                  </select>
                  <small>Formato por defecto de la copia del cliente y la del taller. Se puede cambiar al imprimir cada orden.</small>
                </label>
                <label className="syscfg-field">
                  <span>WhatsApp de la empresa</span>
                  <input inputMode="tel" value={opcEquipos.whatsappEmpresa || ''} placeholder="0991091622"
                    onChange={(e) => actualizarEquipos('whatsappEmpresa', e.target.value.replace(/\D/g, '').slice(0, 15))} />
                  <small>Sale en la orden impresa. Los avisos al cliente se envían desde el WhatsApp abierto en este equipo (WhatsApp Web o la aplicación).</small>
                </label>
              </div>
              )}
              {subEquipos === 'textos' && (<>
              <label className="syscfg-field">
                <span>Condiciones impresas en el comprobante de recepción</span>
                <textarea rows={5} value={opcEquipos.terminosRecepcion}
                  onChange={(e) => actualizarEquipos('terminosRecepcion', e.target.value)} />
              </label>
              {opcEquipos.tradeInHabilitado !== false && (
                <label className="syscfg-field">
                  <span>Declaración de procedencia lícita del trade-in (sale en el acta que firma el cliente)</span>
                  <textarea rows={4} maxLength={1500} value={opcEquipos.textoDeclaracionTradeIn || ''}
                    onChange={(e) => actualizarEquipos('textoDeclaracionTradeIn', e.target.value)} />
                </label>
              )}
              {opcEquipos.garantiasHabilitado && (
                <label className="syscfg-field">
                  <span>Garantía impresa en la factura / nota de venta de equipos (máx. 300 caracteres)</span>
                  <textarea rows={3} maxLength={300} value={opcEquipos.textoGarantiaFactura || ''}
                    onChange={(e) => actualizarEquipos('textoGarantiaFactura', e.target.value)} />
                  <small>
                    Va en la Información Adicional del comprobante. {'{empresa}'} y {'{direccion}'} se reemplazan por su
                    nombre comercial y la dirección del establecimiento. La Ley de Defensa del Consumidor (Art. 11) pide
                    decir quién la otorga, qué cubre, el plazo y dónde se hace efectiva. El plazo de cada equipo
                    (meses) sale del tipo de equipo y se imprime junto al IMEI. {(opcEquipos.textoGarantiaFactura || '').length}/300
                  </small>
                </label>
              )}
              </>)}
            </div>
          )}
        </section>
        )}

        {/* ── Impresión: menú lateral ───────────────────────────────────────── */}
        {pestana === 'impresion' && (
        <nav className="syscfg-modnav" aria-label="Impresión">
          {IMPRESION_MENU.map((m) => {
            const est = estadoImpresion(m.id);
            return (
              <button
                key={m.id}
                type="button"
                className={`syscfg-modnav-item ${impSec === m.id ? 'activa' : ''}`}
                aria-current={impSec === m.id ? 'page' : undefined}
                onClick={() => ponerParam('imp', m.id)}
              >
                <span className="syscfg-modnav-icono" aria-hidden="true">{m.icono}</span>
                <span className="syscfg-modnav-texto">
                  <strong>{m.label}</strong>
                  <small>{m.desc}</small>
                </span>
                {est && <span className={`syscfg-estado ${est.on ? 'on' : 'off'}`}>{est.texto}</span>}
              </button>
            );
          })}
        </nav>
        )}

        {/* ── Impresora térmica ESC/POS ─────────────────────────────────── */}
        {pestana === 'impresion' && impSec === 'termica' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Impresora térmica</h2>
          <p className="syscfg-note">
            El recibo principal del POS ya se imprime por PDF con cualquier impresora instalada en su equipo.
            La impresora térmica es para el ticket rápido, las etiquetas con código de barras y el cajón de dinero,
            que necesitan comandos directos a la impresora.
          </p>

          <h3 className="syscfg-subtitulo">¿Cómo está conectada?</h3>
          <div className="syscfg-opciones-tarjeta" role="radiogroup" aria-label="Conexión de la impresora térmica">
            {[
              { id: 'ninguna', icono: '🚫', label: 'Sin impresora térmica', desc: 'Solo recibo PDF' },
              { id: 'red', icono: '🌐', label: 'Red (IP fija)', desc: 'Cable de red o WiFi del local' },
              { id: 'usb', icono: '🔌', label: 'USB', desc: usbDisponible() ? 'Conectada a este equipo' : 'Requiere Chrome, Edge u Opera', deshabilitada: !usbDisponible() },
            ].map((o) => (
              <label key={o.id} className={`syscfg-opcion-tarjeta ${impCfg.impresoraModo === o.id ? 'selected' : ''} ${o.deshabilitada ? 'deshabilitada' : ''}`}>
                <input
                  type="radio"
                  name="impresoraModo"
                  value={o.id}
                  checked={impCfg.impresoraModo === o.id}
                  disabled={o.deshabilitada}
                  onChange={() => actualizarImp('impresoraModo', o.id)}
                />
                <span className="syscfg-opcion-icono" aria-hidden="true">{o.icono}</span>
                <span className="syscfg-opcion-label">{o.label}</span>
                <span className="syscfg-opcion-desc">{o.desc}</span>
              </label>
            ))}
          </div>

          {impCfg.impresoraModo === 'red' && (
            <>
              <h3 className="syscfg-subtitulo">Datos de la impresora</h3>
              <div className="syscfg-campos-grid">
                <label className="syscfg-field">
                  <span>IP de la impresora</span>
                  <input
                    value={impCfg.impresoraIp || ''}
                    onChange={(e) => actualizarImp('impresoraIp', e.target.value)}
                    placeholder="192.168.1.100"
                  />
                </label>
                <label className="syscfg-field">
                  <span>Puerto</span>
                  <input
                    type="number"
                    value={impCfg.impresoraPuerto}
                    onChange={(e) => actualizarImp('impresoraPuerto', parseInt(e.target.value, 10) || 9100)}
                  />
                </label>
              </div>
              <div className="syscfg-aviso">
                <span aria-hidden="true">💡</span>
                <span>
                  Para imprimir en esta impresora desde otro computador, una tablet o un celular, instale el
                  <strong> agente de impresión</strong> en un computador del local.
                </span>
                <button type="button" className="btn-secondary" onClick={() => irA('utilitarios')}>🧰 Ir a Utilitarios</button>
              </div>
            </>
          )}

          {impCfg.impresoraModo === 'usb' && (
            <>
              <h3 className="syscfg-subtitulo">Conexión USB</h3>
              <div className="syscfg-usb-box">
                <button type="button" className="btn-secondary" onClick={conectarUsb}>
                  🔌 Conectar impresora USB
                </button>
                <span className={`syscfg-estado ${usbInfo ? 'on' : 'off'}`}>
                  {usbInfo ? `Conectada: ${usbInfo.nombre}` : 'No conectada en esta sesión'}
                </span>
                <p className="syscfg-hint">
                  El navegador le pedirá elegir el dispositivo la primera vez; después lo recuerda en este equipo y
                  navegador. Si no aparece en la lista, revise que el cable esté conectado y que Windows no la tenga
                  bloqueada con su propio controlador.
                </p>
              </div>
            </>
          )}

          {impCfg.impresoraModo !== 'ninguna' && (
            <>
              <h3 className="syscfg-subtitulo">Papel y cajón de dinero</h3>
              <div className="syscfg-campos-grid">
                <label className="syscfg-field">
                  <span>Ancho de papel</span>
                  <select
                    value={impCfg.impresoraAncho}
                    onChange={(e) => actualizarImp('impresoraAncho', parseInt(e.target.value, 10))}
                  >
                    <option value={58}>58 mm</option>
                    <option value={80}>80 mm</option>
                  </select>
                </label>
              </div>
              <label className="syscfg-check">
                <input
                  type="checkbox"
                  checked={impCfg.cajaDineroHabilitada}
                  onChange={(e) => actualizarImp('cajaDineroHabilitada', e.target.checked)}
                />
                <span>Cajón de dinero conectado a la impresora</span>
              </label>
              <div className="syscfg-inline-actions">
                <button type="button" className="btn-secondary" onClick={probarImpresion} disabled={probandoImpresora}>
                  {probandoImpresora ? 'Probando...' : '🖨️ Probar impresión'}
                </button>
              </div>
            </>
          )}
        </section>
        )}

        {/* ── Recibo del POS y kiosko ───────────────────────────────────── */}
        {pestana === 'impresion' && impSec === 'recibo' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Recibo del POS y kiosko</h2>
          <p className="syscfg-note">
            El navegador no detecta impresoras automáticamente. Aquí se define cómo se comporta la impresión del recibo
            en el POS, en un kiosko o en dispositivos móviles.
          </p>
          <label className="syscfg-check syscfg-principal">
            <input
              type="checkbox"
              checked={form.impresionAutoReciboPos}
              onChange={(e) => actualizar('impresionAutoReciboPos', e.target.checked)}
            />
            <span>Abrir el recibo automáticamente al emitir en el POS</span>
          </label>
          <div className="syscfg-campos-grid">
            <label className="syscfg-field">
              <span>Impresora sugerida para kiosko</span>
              <input
                value={form.impresoraKiosko || ''}
                onChange={(e) => actualizar('impresoraKiosko', e.target.value)}
                placeholder="EPSON TM-T20 / impresora del kiosko"
              />
              <small>Nombre de la impresora que debe elegirse en el equipo del kiosko.</small>
            </label>
          </div>
        </section>
        )}

        {/* ── Impresora de cocina (Mesas y Comandas) ────────────────────── */}
        {pestana === 'impresion' && impSec === 'cocina' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Impresora de cocina</h2>
          <p className="syscfg-note">
            Equipo aparte, ubicado en cocina: imprime el ticket cada vez que un mesero envía un pedido, sin precios ni
            totales. Si no la configura, igual puede usar Mesas y Comandas, pero tendrá que avisar a cocina de otra forma.
          </p>
          {!form.restauranteHabilitado ? (
            <div className="syscfg-aviso">
              <span aria-hidden="true">🍽️</span>
              <span>La impresora de cocina es parte del módulo <strong>Mesas y Comandas</strong>, que está desactivado.</span>
              <AccionEscritura type="button" className="btn-secondary" onClick={() => setParams({ seccion: 'modulos', modulo: 'mesas' }, { replace: true })}>
                Activar Mesas y Comandas
              </AccionEscritura>
            </div>
          ) : (
            <>
              <label className="syscfg-check syscfg-principal">
                <input
                  type="checkbox"
                  checked={impCfg.impresoraCocinaHabilitada}
                  onChange={(e) => actualizarImp('impresoraCocinaHabilitada', e.target.checked)}
                />
                <span>Habilitar impresora de cocina</span>
              </label>
              {impCfg.impresoraCocinaHabilitada && (
                <div className="syscfg-campos-grid">
                  <label className="syscfg-field">
                    <span>IP de la impresora de cocina</span>
                    <input
                      value={impCfg.impresoraCocinaIp || ''}
                      onChange={(e) => actualizarImp('impresoraCocinaIp', e.target.value)}
                      placeholder="192.168.1.101"
                    />
                  </label>
                  <label className="syscfg-field">
                    <span>Puerto</span>
                    <input
                      type="number"
                      value={impCfg.impresoraCocinaPuerto}
                      onChange={(e) => actualizarImp('impresoraCocinaPuerto', parseInt(e.target.value, 10) || 9100)}
                    />
                  </label>
                </div>
              )}
            </>
          )}
        </section>
        )}

        {/* ── Agente de impresión ───────────────────────────────────────── */}
        {pestana === 'impresion' && impSec === 'agente' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Agente de impresión</h2>
          <p className="syscfg-note">
            AELA funciona en internet y no puede llegar directamente a una impresora con IP del local (por ejemplo
            192.168.1.100). El agente es un programa pequeño que se instala en <strong>un computador del local que quede
            encendido</strong>: desde ese momento cualquier computador, tablet o celular de AELA imprime en las impresoras
            de red (la térmica y la de cocina).
          </p>
          <ol className="syscfg-pasos-grandes">
            <li><strong>Configure la IP</strong> de la impresora en «Impresora térmica» (modo Red) o en «Impresora de cocina», y guarde.</li>
            <li><strong>Descargue el agente</strong> para su sistema (Windows, macOS o Linux) en Utilitarios.</li>
            <li><strong>Genere la clave</strong> allí mismo y ábralo en el computador del local.</li>
          </ol>
          <button type="button" className="btn-primary" onClick={() => irA('utilitarios')}>🧰 Ir a Utilitarios → Agente de impresión</button>
        </section>
        )}

        {/* ── Inventario ────────────────────────────────────────────────── */}
        {pestana === 'inventario' && (
        <section className="syscfg-card">
          <h2>Inventario</h2>
          <label className="syscfg-check">
            <input
              type="checkbox"
              checked={form.inventarioHabilitado}
              onChange={(e) => actualizar('inventarioHabilitado', e.target.checked)}
              disabled={!caps.inventarioHabilitado}
            />
            <span>Habilitar control de inventario{!caps.inventarioHabilitado ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input
              type="checkbox"
              checked={form.permitirStockNegativo}
              onChange={(e) => actualizar('permitirStockNegativo', e.target.checked)}
              disabled={!form.inventarioHabilitado || !caps.inventarioHabilitado}
            />
            <span>Permitir ventas con stock negativo</span>
          </label>

          <label style={{ display: 'block', marginTop: '0.75rem' }}>
            Prefijos de regalo/combo en compras
            <div style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: '0.4rem' }}>
              Ítems facturados a $0.00 con un código que empieza con alguno de estos prefijos
              (ej. "P-1043664" ligado al producto real "1043664") suman su cantidad al producto
              real en vez de crear uno nuevo. Si el prefijo no coincide con ninguno de la lista,
              el ítem queda en "Obsequios pendientes" para asignarlo manualmente.
            </div>
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.5rem' }}>
            {(form.prefijosRegaloCompras || []).map((p) => (
              <span key={p} style={{
                display: 'inline-flex', alignItems: 'center', gap: '0.35rem',
                background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 999,
                padding: '0.2rem 0.6rem', fontSize: '0.85rem',
              }}>
                {p}
                <button type="button" onClick={() => quitarPrefijo(p)} style={{
                  border: 'none', background: 'transparent', cursor: 'pointer', color: '#6366f1', fontWeight: 'bold',
                }}>×</button>
              </span>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input
              placeholder="Nuevo prefijo, ej. OFERTA-"
              value={nuevoPrefijo}
              onChange={(e) => setNuevoPrefijo(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarPrefijo(); } }}
            />
            <button type="button" className="btn-secondary" onClick={agregarPrefijo}>Agregar</button>
          </div>
        </section>
        )}

        {/* ── Módulos avanzados ─────────────────────────────────────────── */}
        {pestana === 'modulos' && modulo === 'avanzados' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Módulos del plan</h2>
          <p className="syscfg-note">
            Active solo los módulos que su empresa usa: los que estén apagados no aparecen en el menú.
            Los que no incluye su plan se muestran deshabilitados.
          </p>
          <div className="syscfg-checks-grid">
          <label className="syscfg-check">
            <input type="checkbox" checked={form.facturacionHabilitada}
              onChange={(e) => actualizar('facturacionHabilitada', e.target.checked)}
              disabled={!caps.facturacionHabilitada} />
            <span>Facturación (Facturas, Notas de Venta, Notas de Débito, Guías de Remisión){!caps.facturacionHabilitada ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.comprasHabilitadas}
              onChange={(e) => actualizar('comprasHabilitadas', e.target.checked)}
              disabled={!caps.comprasHabilitadas} />
            <span>Compras{!caps.comprasHabilitadas ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.buzonSriHabilitado}
              onChange={(e) => actualizar('buzonSriHabilitado', e.target.checked)}
              disabled={!caps.buzonSriHabilitado} />
            <span>Buzón SRI{!caps.buzonSriHabilitado ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.retencionesHabilitadas}
              onChange={(e) => actualizar('retencionesHabilitadas', e.target.checked)}
              disabled={!caps.retencionesHabilitadas} />
            <span>Retenciones{!caps.retencionesHabilitadas ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.liquidacionesHabilitadas}
              onChange={(e) => actualizar('liquidacionesHabilitadas', e.target.checked)}
              disabled={!caps.liquidacionesHabilitadas} />
            <span>Liquidaciones de compra{!caps.liquidacionesHabilitadas ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.atsHabilitado}
              onChange={(e) => actualizar('atsHabilitado', e.target.checked)}
              disabled={!caps.atsHabilitado} />
            <span>ATS{!caps.atsHabilitado ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.tributarioHabilitado}
              onChange={(e) => actualizar('tributarioHabilitado', e.target.checked)}
              disabled={!caps.tributarioHabilitado} />
            <span>Tributario (Declaraciones, Retenciones recibidas, Reportes){!caps.tributarioHabilitado ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.contabilidadHabilitada}
              onChange={(e) => actualizar('contabilidadHabilitada', e.target.checked)}
              disabled={!caps.contabilidadHabilitada} />
            <span>Contabilidad (incluye CxC, CxP, Caja Chica){!caps.contabilidadHabilitada ? ' — no incluido en su plan' : ''}</span>
          </label>
          <label className="syscfg-check">
            <input type="checkbox" checked={form.bancosHabilitado}
              onChange={(e) => actualizar('bancosHabilitado', e.target.checked)}
              disabled={!caps.bancosHabilitado} />
            <span>Bancos{!caps.bancosHabilitado ? ' — no incluido en su plan' : ''}</span>
          </label>
          </div>
        </section>
        )}

        {/* ── Agente Vendedor ───────────────────────────────────────────── */}
        {pestana === 'modulos' && modulo === 'vendedor' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Agente Vendedor</h2>
          <label className="syscfg-check syscfg-principal">
            <input type="checkbox" checked={form.vendedorHabilitado}
              onChange={(e) => actualizar('vendedorHabilitado', e.target.checked)}
              disabled={!caps.vendedorHabilitado} />
            <span>
              Habilitar Agente Vendedor (cartera de clientes, pedidos, cobros en ruta)
              {!caps.vendedorHabilitado ? ' — no incluido en su plan' : ''}
            </span>
          </label>
          {form.vendedorHabilitado && caps.vendedorHabilitado && (
            <div className="syscfg-row" style={{ marginTop: '1rem' }}>
              <div className="syscfg-field">
                <label>Comisión al facturar el pedido (%)</label>
                <input
                  type="number" step="0.01" min="0" max="100"
                  value={form.comisionVendedorFacturar}
                  onChange={(e) => actualizar('comisionVendedorFacturar', e.target.value)}
                  style={{ maxWidth: '140px' }}
                />
                <small className="syscfg-hint">
                  % sobre el subtotal sin IVA de la factura, devengado cuando el pedido del vendedor se convierte en factura.
                </small>
              </div>
              <div className="syscfg-field">
                <label>Comisión al cobrar (%)</label>
                <input
                  type="number" step="0.01" min="0" max="100"
                  value={form.comisionVendedorCobrar}
                  onChange={(e) => actualizar('comisionVendedorCobrar', e.target.value)}
                  style={{ maxWidth: '140px' }}
                />
                <small className="syscfg-hint">
                  % sobre la porción sin IVA de cada cobro registrado contra esa factura.
                </small>
              </div>
            </div>
          )}
        </section>
        )}

        {/* ── Talento Humano ────────────────────────────────────────────── */}
        {pestana === 'modulos' && modulo === 'talento' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>Talento Humano</h2>
          <label className="syscfg-check syscfg-principal">
            <input
              type="checkbox"
              checked={form.talentoHumanoHabilitado}
              onChange={(e) => actualizar('talentoHumanoHabilitado', e.target.checked)}
              disabled={!caps.talentoHumanoHabilitado}
            />
            <span>
              Habilitar Talento Humano (RRHH, Nómina, Ausencias)
              {!caps.talentoHumanoHabilitado ? ' — no incluido en su plan' : ''}
            </span>
          </label>
          <div className="syscfg-row" style={{ marginTop: '1rem' }}>
            <div className="syscfg-field">
              <label>SBU Ecuador (Salario Básico Unificado)</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>$</span>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={form.sbuEcuador}
                  onChange={(e) => actualizar('sbuEcuador', e.target.value)}
                  style={{ maxWidth: '140px' }}
                  disabled={!caps.talentoHumanoHabilitado}
                  placeholder="500.00"
                />
              </div>
              <small className="syscfg-hint">
                La nómina usa automáticamente el SBU oficial del año del período (2024: $460, 2025: $470, 2026: $482, 2027: $500). Este valor solo se aplica a años posteriores que AELA aún no tenga registrados.
              </small>
            </div>
            <div className="syscfg-field">
              <label>Régimen de Décimo Cuarto</label>
              <select
                value={form.regimenDecimoCuarto}
                onChange={(e) => actualizar('regimenDecimoCuarto', e.target.value)}
                disabled={!caps.talentoHumanoHabilitado}
                style={{ maxWidth: '360px' }}
              >
                <option value="sierra">Sierra / Oriente (pago hasta 15 de agosto)</option>
                <option value="costa">Costa / Insular (pago hasta 15 de marzo)</option>
              </select>
              <small className="syscfg-hint">
                Define el período legal de acumulación usado en Talento Humano → Pagos Especiales para generar la corrida de décimo cuarto.
              </small>
            </div>
          </div>
        </section>
        )}

        {/* ── Correo electrónico ────────────────────────────────────────── */}
        {pestana === 'general' && (
        <section className="syscfg-card">
          <h2>📧 Correo electrónico</h2>
          <p className="syscfg-note">
            Las facturas, proformas y avisos se envían desde el servidor de correo de AELA.
            Puede comprobar que llegan con un correo de prueba a su dirección registrada.
          </p>
          <AccionEscritura
            type="button"
            className="btn-secondary syscfg-boton-prueba"
            onClick={handleProbarSmtp}
            disabled={probandoSmtp}
          >
            {probandoSmtp ? '⏳ Enviando...' : '✉️ Enviar correo de prueba'}
          </AccionEscritura>
          <details className="syscfg-detalles">
            <summary>Datos técnicos del servidor de correo</summary>
            <p className="syscfg-note" style={{ margin: '.5rem 0' }}>
              Se configura en el servidor (variables de entorno en Railway) y lo comparten todas las empresas.
            </p>
            <code className="syscfg-code-block">
              SMTP_HOST = smtp.gmail.com<br />
              SMTP_PORT = 587<br />
              SMTP_USER = sucorreo@gmail.com<br />
              SMTP_PASS = contraseña-de-app (o re_xxxx para Resend)<br />
              SMTP_FROM = AELA ERP &lt;sucorreo@gmail.com&gt;
            </code>
          </details>
        </section>
        )}

        {/* ── Resumen ───────────────────────────────────────────────────── */}
        {pestana === 'general' && (
        <section className="syscfg-card syscfg-card-wide">
          <div className="syscfg-resumen-cabecera">
            <h2>Resumen de módulos</h2>
            <div className="syscfg-badges">
              <span className={`syscfg-badge plan-${planActual}`}>{planActual.toUpperCase()}</span>
              <span className="syscfg-badge mode">
                {form.modoOperacion === 'multiempresa' ? 'MULTIEMPRESA' : 'MONOEMPRESA'}
              </span>
            </div>
          </div>
          <ul className="syscfg-resumen">
            {modulos.map((m) => (
              <li key={m.key} className={form[m.key] ? 'on' : 'off'}>
                <span aria-hidden="true">{form[m.key] ? '✓' : '–'}</span>
                {m.label}
                <small>{form[m.key] ? 'Activo' : 'Inactivo'}</small>
              </li>
            ))}
          </ul>
        </section>
        )}

        <div className="syscfg-actions">
          <span className="syscfg-actions-nota">Los cambios se aplican al guardar.</span>
          <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>
            {guardando ? 'Guardando...' : '💾 Guardar configuración'}
          </AccionEscritura>
        </div>
      </form>
      )}
    </div>
  );
}

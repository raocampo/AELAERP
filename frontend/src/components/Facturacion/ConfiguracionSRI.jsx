import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// COMPONENTE: CONFIGURACIÓN SRI
// frontend/src/components/Facturacion/ConfiguracionSRI.jsx
// ====================================

import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../../services/api';
import toast from 'react-hot-toast';
import DropZone from '../shared/DropZone';
import EstadoRuc from '../shared/EstadoRuc';
import { useAuth } from '../../context/useAuth';
import './ConfiguracionSRI.css';

// El logo ahora se guarda como data URI en la BD (no requiere URL del servidor)
const SERVER_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5600').replace(/\/api$/, '');

const FMT_FECHA = (iso) => {
  if (!iso) return '?';
  const d = new Date(iso);
  return d.toLocaleDateString('es-EC', { day: '2-digit', month: 'short', year: 'numeric' });
};

function hayMismatch(cn, razonSocial) {
  if (!cn || !razonSocial) return false;
  const normalize = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const certWords = normalize(cn).split(/\s+/).filter(w => w.length > 3);
  const empresa   = normalize(razonSocial);
  return certWords.length > 0 && !certWords.some(w => empresa.includes(w));
}

function CertValidezPanel({ certInfo, razonSocial }) {
  const { estado, cn, emisorCN, validoHasta, diasRestantes } = certInfo;
  const colorMap = { VIGENTE: '#16a34a', POR_VENCER: '#d97706', VENCIDO: '#dc2626', ERROR_PARSEO: '#64748b', CLAVE_INCORRECTA: '#dc2626' };
  const bgMap    = { VIGENTE: '#f0fdf4', POR_VENCER: '#fffbeb', VENCIDO: '#fef2f2', ERROR_PARSEO: '#f8fafc', CLAVE_INCORRECTA: '#fef2f2' };
  const color    = colorMap[estado] || '#64748b';
  const bg       = bgMap[estado]    || '#f8fafc';

  const badgeLabel = estado === 'VIGENTE'          ? `${diasRestantes} días restantes`
                   : estado === 'POR_VENCER'       ? `⚠️ Vence en ${diasRestantes} días`
                   : estado === 'VENCIDO'           ? `❌ VENCIDO hace ${Math.abs(diasRestantes)} días`
                   : estado === 'CLAVE_INCORRECTA'  ? '🔑 Contraseña incorrecta'
                   : 'No se pudo leer el cert';

  const mismatch = hayMismatch(cn, razonSocial);

  return (
    <>
      {mismatch && (
        <div className="sri-cert-validez" style={{ background: '#fef9c3', borderColor: '#fbbf24', marginBottom: 8 }}>
          <div className="sri-cert-validez-row">
            <span className="sri-cert-badge" style={{ background: '#fde68a', color: '#92400e', fontWeight: 700 }}>
              ⚠️ El certificado no corresponde a esta empresa
            </span>
          </div>
          <div className="sri-cert-validez-detalle">
            <span>El CN del cert es <strong>"{cn}"</strong> pero la empresa es <strong>"{razonSocial}"</strong>. Esto causará error de firma en el SRI.</span>
          </div>
        </div>
      )}
      <div className="sri-cert-validez" style={{ background: bg, borderColor: color + '40' }}>
        <div className="sri-cert-validez-row">
          <span className="sri-cert-badge" style={{ background: color + '18', color }}>
            {badgeLabel}
          </span>
          {cn && <span className="sri-cert-cn" title="Titular del certificado">{cn}</span>}
        </div>
        {validoHasta && (
          <div className="sri-cert-validez-detalle">
            <span>Vence el <strong>{FMT_FECHA(validoHasta)}</strong></span>
            {emisorCN && <span className="sri-cert-emisor">Emitido por: {emisorCN}</span>}
          </div>
        )}
      </div>
    </>
  );
}

const ConfiguracionSRI = () => {
  const navigate  = useNavigate();
  const location = useLocation();
  const [loading, setLoading]   = useState(true);
  const [saving,  setSaving]    = useState(false);
  const [form, setForm] = useState({
    ruc:                   '',
    razonSocial:           '',
    nombreComercial:       '',
    dirMatriz:             '',
    dirEstablecimiento:    '',
    establecimiento:       '001',
    puntoEmision:          '001',
    ambiente:              '1',
    // Info Tributaria (todos booleanos en el form)
    contribuyenteRimpe:    false,
    contribuyenteEspecial: false,   // se manda como "" o "SI"
    negocioPopular:        false,
    sectorTransporte:      '',      // '' | 'OPERADORA' | 'SOCIO'
    granContribuyente:     '',      // resolución de designación ('' = no aplica)
    obligadoContabilidad:  false,
    agenteRetencion:       false,   // se manda como "" o "SI"
    emailNotificaciones:   '',
    telefono:              '',
  });
  const { empresa, recargarSistema } = useAuth();
  const [verificando, setVerificando] = useState(false);
  const verificarAhora = async () => {
    setVerificando(true);
    try {
      const { data } = await api.post('/facturas/configuracion/verificar-regimen');
      await Promise.all([recargarSistema(empresa), cargar()]);
      toast.success(data.data?.estadoRuc ? 'Datos consultados en el SRI.' : 'Régimen consultado. El SRI no informó el estado del RUC.');
    } catch (error) {
      toast.error(error.response?.data?.error || 'No se pudo consultar el SRI.');
    } finally {
      setVerificando(false);
    }
  };
  const [tipoCertificado, setTipoCertificado] = useState('archivo');

  // Punto de emisión — secuenciales iniciales
  const [showModalPunto, setShowModalPunto] = useState(false);
  const [puntoDatos,     setPuntoDatos]     = useState(null);
  const [puntoForm,      setPuntoForm]      = useState({
    secInicialFactura:      0,
    secInicialNotaCredito:  0,
    secInicialNotaDebito:   0,
    secInicialRetencion:    0,
    secInicialLiquidacion:  0,
    secInicialGuiaRemision: 0,
    secInicialNotaVenta:    0,
  });
  const [savingPunto, setSavingPunto] = useState(false);

  const abrirModalPunto = async () => {
    const defaults = {
      secInicialFactura: 0, secInicialNotaCredito: 0, secInicialNotaDebito: 0,
      secInicialRetencion: 0, secInicialLiquidacion: 0,
      secInicialGuiaRemision: 0, secInicialNotaVenta: 0,
    };
    try {
      const res = await api.get('/puntos-emision/activo');
      const p   = res.data.punto;
      setPuntoDatos(p);
      setPuntoForm({
        secInicialFactura:      p.secInicialFactura      ?? 0,
        secInicialNotaCredito:  p.secInicialNotaCredito  ?? 0,
        secInicialNotaDebito:   p.secInicialNotaDebito   ?? 0,
        secInicialRetencion:    p.secInicialRetencion    ?? 0,
        secInicialLiquidacion:  p.secInicialLiquidacion  ?? 0,
        secInicialGuiaRemision: p.secInicialGuiaRemision ?? 0,
        secInicialNotaVenta:    p.secInicialNotaVenta    ?? 0,
      });
    } catch (err) {
      console.error('[puntos-emision] error al cargar:', err.response?.data || err.message);
      toast.error('No se pudo cargar el punto de emisión — mostrando valores por defecto');
      setPuntoDatos({ establecimiento: form.establecimiento, puntoEmision: form.puntoEmision });
      setPuntoForm(defaults);
    }
    setShowModalPunto(true);
  };

  const handlePuntoChange = (e) => {
    const { name, value } = e.target;
    const n = parseInt(value, 10);
    setPuntoForm(prev => ({ ...prev, [name]: isNaN(n) ? 0 : Math.max(0, n) }));
  };

  const guardarPunto = async () => {
    if (!puntoDatos) return;
    setSavingPunto(true);
    try {
      await api.put(`/puntos-emision/${puntoDatos.id}`, puntoForm);
      toast.success('Secuenciales actualizados');
      setShowModalPunto(false);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al guardar');
    } finally {
      setSavingPunto(false);
    }
  };

  // Logo
  const [logoUrl,   setLogoUrl]   = useState(null);
  const [logoFile,  setLogoFile]  = useState(null);
  const [logoUp,    setLogoUp]    = useState(false);
  const logoRef = useRef();

  // Firma y sello
  const [firmaUrl,  setFirmaUrl]  = useState(null);
  const [firmaFile, setFirmaFile] = useState(null);
  const [firmaUp,   setFirmaUp]   = useState(false);
  const [selloUrl,  setSelloUrl]  = useState(null);
  const [selloFile, setSelloFile] = useState(null);
  const [selloUp,   setSelloUp]   = useState(false);

  // Certificado
  const [certInfo,  setCertInfo]  = useState(null);
  const [certFile,  setCertFile]  = useState(null);
  const [certClave, setCertClave] = useState('');
  const [probando,  setProbando]  = useState(false);
  const certRef = useRef();

  useEffect(() => { cargar(); }, []);

  const cargar = async () => {
    try {
      const res = await api.get('/facturas/configuracion');
      if (res.data.data) {
        const d = res.data.data;
        setForm({
          ruc:                   d.ruc                   || '',
          razonSocial:           d.razonSocial           || '',
          nombreComercial:       d.nombreComercial       || '',
          dirMatriz:             d.dirMatriz             || '',
          dirEstablecimiento:    d.dirEstablecimiento    || '',
          establecimiento:       d.establecimiento       || '001',
          puntoEmision:          d.puntoEmision          || '001',
          ambiente:              String(d.ambiente       || 1),
          // checkboxes
          contribuyenteRimpe:    !!d.contribuyenteRimpe,
          contribuyenteEspecial: !!(d.contribuyenteEspecial && d.contribuyenteEspecial !== ''),
          negocioPopular:        !!d.negocioPopular,
          sectorTransporte:      d.sectorTransporte      || '',
          granContribuyente:     d.granContribuyente     || '',
          obligadoContabilidad:  !!d.obligadoContabilidad,
          agenteRetencion:       !!(d.agenteRetencion && d.agenteRetencion !== ''),
          emailNotificaciones:   d.emailNotificaciones   || '',
          telefono:              d.telefono              || '',
        });
        const ci = res.data.certInfo || {};
        setCertInfo({ cargado: !!d.certificadoCargado, ...ci });
        setLogoUrl(d.logoUrl   || null);
        setFirmaUrl(d.firmaUrl || null);
        setSelloUrl(d.selloUrl || null);
        setTipoCertificado(d.tipoCertificado || 'archivo');
      }
    } catch {
      toast.error('Error al cargar configuración SRI');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setForm(prev => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  };

  const [consultandoSri, setConsultandoSri] = useState(false);

  // Trae RIMPE / Contribuyente Especial / Negocio Popular / Obligado a
  // contabilidad desde el catastro SRI (local si está precargado, si no la
  // API en línea) — mismo endpoint que usa la creación de empresa. Solo
  // actualiza el formulario; el admin revisa y guarda con el botón normal.
  const consultarSri = async () => {
    const rucLimpio = String(form.ruc || '').replace(/\D/g, '');
    if (!/^\d{13}$/.test(rucLimpio)) {
      return toast.error('Ingrese un RUC de 13 dígitos antes de consultar el SRI');
    }
    setConsultandoSri(true);
    try {
      const res = await api.get(`/empresas/consultar-sri/${rucLimpio}`);
      if (res.data?.encontrado && res.data?.data) {
        const s = res.data.data;
        // Solo sobreescribe un checkbox si la fuente realmente trae ese dato
        // (campo presente en la respuesta) — algunos campos (ej. Negocio
        // Popular) no son determinables desde el catastro local y antes se
        // forzaban a "false" con Boolean(undefined), desmarcando por error
        // lo que el usuario ya había marcado a mano.
        setForm(prev => ({
          ...prev,
          razonSocial:           s.razonSocial     || prev.razonSocial,
          nombreComercial:       s.nombreComercial || prev.nombreComercial,
          dirMatriz:             prev.dirMatriz    || s.direccion || prev.dirMatriz,
          contribuyenteRimpe:    s.contribuyenteRimpe    !== undefined ? Boolean(s.contribuyenteRimpe)    : prev.contribuyenteRimpe,
          contribuyenteEspecial: s.contribuyenteEspecial !== undefined ? Boolean(s.contribuyenteEspecial) : prev.contribuyenteEspecial,
          negocioPopular:        s.negocioPopular        !== undefined ? Boolean(s.negocioPopular)        : prev.negocioPopular,
          obligadoContabilidad:  s.obligadoContabilidad  !== undefined ? Boolean(s.obligadoContabilidad)  : prev.obligadoContabilidad,
        }));
        const fuente = res.data.fuente === 'local' ? 'catastro local' : 'SRI en línea';
        toast.success(`Datos actualizados desde ${fuente}: ${s.razonSocial}`);
      } else {
        toast.error('No se encontró información en el catastro ni en el SRI para ese RUC');
      }
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'No se pudo consultar el SRI');
    } finally {
      setConsultandoSri(false);
    }
  };

  const handleGuardar = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (!form.ruc || !form.razonSocial || !form.dirMatriz) {
      return toast.error('RUC, Razón Social y Dirección son obligatorios');
    }
    if (form.ruc.length !== 13) {
      return toast.error('El RUC debe tener 13 dígitos');
    }
    setSaving(true);
    try {
      await api.put('/facturas/configuracion', {
        ...form,
        // Convertir booleanos a strings para los campos String? del esquema
        contribuyenteEspecial: form.contribuyenteEspecial ? 'SI' : '',
        agenteRetencion:       form.agenteRetencion       ? 'SI' : '',
        tipoCertificado,
      });
      toast.success('Configuración guardada');

      if (location.state?.returnTo) {
        navigate(location.state.returnTo, {
          state: location.state?.tab ? { tab: location.state.tab } : undefined,
        });
      }
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  // ─── Logo ────────────────────────────────────────────────────────────────
  const handleSubirLogo = async () => {
    if (!logoFile) return toast.error('Seleccione una imagen');
    setLogoUp(true);
    try {
      const fd = new FormData();
      fd.append('logo', logoFile);
      const res = await api.post('/facturas/configuracion/logo', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setLogoUrl(res.data.data.logoUrl);
      setLogoFile(null);
      if (logoRef.current) logoRef.current.value = '';
      toast.success('Logo subido correctamente');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al subir logo');
    } finally {
      setLogoUp(false);
    }
  };

  // ─── Firma ───────────────────────────────────────────────────────────────
  const handleSubirFirma = async () => {
    if (!firmaFile) return toast.error('Seleccione una imagen de firma');
    setFirmaUp(true);
    try {
      const fd = new FormData();
      fd.append('firma', firmaFile);
      const res = await api.post('/facturas/configuracion/firma', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setFirmaUrl(res.data.data.firmaUrl);
      setFirmaFile(null);
      toast.success('Firma subida correctamente');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al subir firma');
    } finally {
      setFirmaUp(false);
    }
  };

  // ─── Sello ───────────────────────────────────────────────────────────────
  const handleSubirSello = async () => {
    if (!selloFile) return toast.error('Seleccione una imagen de sello');
    setSelloUp(true);
    try {
      const fd = new FormData();
      fd.append('sello', selloFile);
      const res = await api.post('/facturas/configuracion/sello', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSelloUrl(res.data.data.selloUrl);
      setSelloFile(null);
      toast.success('Sello subido correctamente');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al subir sello');
    } finally {
      setSelloUp(false);
    }
  };

  // ─── Certificado ─────────────────────────────────────────────────────────
  const handleSubirCertificado = async () => {
    if (!certFile) return toast.error('Seleccione un archivo .p12');
    const fd = new FormData();
    fd.append('certificado', certFile);
    fd.append('clave', certClave);
    try {
      const res = await api.post('/facturas/configuracion/certificado', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (res.data.advertencia) {
        toast(res.data.advertencia, { icon: '⚠️', duration: 8000, style: { background: '#fef9c3', color: '#92400e', border: '1px solid #fbbf24' } });
      } else {
        toast.success('Certificado cargado correctamente');
      }
      setCertFile(null);
      setCertClave('');
      if (certRef.current) certRef.current.value = '';
      await cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al subir certificado');
    }
  };

  const handleEliminarCert = async () => {
    if (!window.confirm('¿Eliminar el certificado? El sistema pasará a modo offline.')) return;
    try {
      await api.delete('/facturas/configuracion/certificado');
      setCertInfo({ cargado: false });
      toast.success('Certificado eliminado');
    } catch {
      toast.error('Error al eliminar certificado');
    }
  };

  const handleProbarConexion = async () => {
    setProbando(true);
    try {
      const res = await api.get('/facturas/configuracion');
      const amb = parseInt(res.data.data?.ambiente);
      const url = amb === 1 ? 'https://celcer.sri.gob.ec' : 'https://cel.sri.gob.ec';
      toast.success(`Configuración OK. Ambiente: ${amb === 1 ? 'PRUEBAS' : 'PRODUCCIÓN'} (${url})`);
    } catch {
      toast.error('No se pudo verificar la configuración');
    } finally {
      setProbando(false);
    }
  };

  if (loading) return <div className="loading">Cargando configuración SRI...</div>;

  // Enlace público (sin login) para que los clientes descarguen de nuevo su
  // factura — el slug solo aplica en instancias SaaS multi-tenant, en
  // monoinstancia (Railway dedicado) el segmento va vacío.
  const tenantSlugActual = localStorage.getItem('aela_tenant_slug');
  const enlacePublicoComprobantes = `${window.location.origin}/comprobante${tenantSlugActual ? `/${tenantSlugActual}` : ''}`;

  return (
    <>
    <div className="sri-config-container">
      <div className="sri-config-header">
        <div>
          <h1>⚙️ Configuración SRI</h1>
          <p className="sri-config-subtitle">
            Datos del emisor de comprobantes electrónicos (SRI Ecuador)
          </p>
          <p className="sri-config-note">
            Los datos básicos de empresa se precargan desde el registro inicial y aquí se afinan solo para emisión electrónica.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn-secondary" onClick={() => navigate('/facturas')}>
            ← Volver
          </button>
          <button className="btn-secondary" onClick={handleProbarConexion} disabled={probando}>
            {probando ? 'Verificando...' : '🔗 Probar conexión'}
          </button>
          <AccionEscritura className="btn-primary" onClick={handleGuardar} disabled={saving}>
            {saving ? 'Guardando...' : '💾 Guardar Configuración'}
          </AccionEscritura>
        </div>
      </div>

      <EstadoRuc />
      <p>
        <AccionEscritura type="button" className="btn-secondary" onClick={verificarAhora} disabled={verificando}>
          {verificando ? 'Consultando el SRI…' : 'Verificar ahora en el SRI'}
        </AccionEscritura>
      </p>

      {/* Banner de ambiente */}
      <div className={`sri-ambiente-banner ${form.ambiente === '1' ? 'pruebas' : 'produccion'}`}>
        {form.ambiente === '1'
          ? '⚠️ MODO PRUEBAS — Las facturas NO tienen validez tributaria real.'
          : '✅ MODO PRODUCCIÓN — Las facturas tienen plena validez legal y tributaria.'}
      </div>

      {/* Backup de facturas para tus clientes — página pública (sin login)
          donde pueden volver a descargar su PDF/XML con su RUC/cédula y el
          número de factura, sin depender del portal del SRI. Compártelo
          impreso en el recibo, en tu web, o por WhatsApp. */}
      <div className="sri-section" style={{ background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
        <h2>🧾 Backup de facturas para sus clientes</h2>
        <p style={{ fontSize: '0.85rem', color: '#166534', margin: '0 0 10px' }}>
          Comparta este enlace con sus clientes: pueden descargar de nuevo su factura (PDF y XML)
          ingresando su RUC/cédula y el número de factura, sin depender del portal del SRI.
        </p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <code style={{ background: '#ffffff', border: '1px solid #bbf7d0', borderRadius: 6, padding: '6px 10px', fontSize: '0.85rem' }}>
            {enlacePublicoComprobantes}
          </code>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => { navigator.clipboard?.writeText(enlacePublicoComprobantes); toast.success('Enlace copiado'); }}
          >
            📋 Copiar
          </button>
        </div>
      </div>

      <form onSubmit={handleGuardar} className="sri-config-form">

        {/* ─── Datos del Emisor ─── */}
        <div className="sri-section">
          <h2>🏢 Datos del Emisor</h2>
          <div className="sri-grid-2">
            <div className="sri-field">
              <label>RUC *</label>
              <input name="ruc" value={form.ruc} onChange={handleChange}
                placeholder="1234567890001" maxLength={13}
                className={form.ruc && form.ruc.length !== 13 ? 'input-error' : ''}
                required />
              {form.ruc && form.ruc.length !== 13 && (
                <span className="field-hint error">El RUC debe tener 13 dígitos</span>
              )}
            </div>
            <div className="sri-field">
              <label>Razón Social *</label>
              <input name="razonSocial" value={form.razonSocial} onChange={handleChange}
                placeholder="CLÍNICA MÉDICA EJEMPLO S.A." maxLength={300} required />
            </div>
            <div className="sri-field">
              <label>Nombre Comercial</label>
              <input name="nombreComercial" value={form.nombreComercial} onChange={handleChange}
                placeholder="Nombre que aparece en facturas" maxLength={300} />
            </div>
            <div className="sri-field">
              <label>Email para notificaciones</label>
              <input type="email" name="emailNotificaciones" value={form.emailNotificaciones}
                onChange={handleChange} placeholder="facturas@clinica.com" />
              <span className="field-hint">Aparece en la Información Adicional del RIDE</span>
            </div>
            <div className="sri-field">
              <label>Teléfono</label>
              <input type="tel" name="telefono" value={form.telefono}
                onChange={handleChange} placeholder="02-123-4567" maxLength={50} />
              <span className="field-hint">Aparece en la Información Adicional del RIDE</span>
            </div>
          </div>

          <div className="sri-field full" style={{ marginTop: 14 }}>
            <label>Dirección Matriz *</label>
            <input name="dirMatriz" value={form.dirMatriz} onChange={handleChange}
              placeholder="Av. Principal 123 y Secundaria, Ciudad" maxLength={300} required />
          </div>
          <div className="sri-field full" style={{ marginTop: 14 }}>
            <label>Dirección Establecimiento <span className="field-hint">(si difiere de la matriz)</span></label>
            <input name="dirEstablecimiento" value={form.dirEstablecimiento}
              onChange={handleChange} placeholder="Dejar vacío para usar la misma dirección de la matriz" />
          </div>

          {/* Logo de la factura */}
          <div className="sri-logo-section">
            <label className="sri-logo-label">Logo de la Factura (RIDE)</label>
            <div className="sri-logo-body">
              {logoUrl ? (
                <div className="sri-logo-preview">
                  <img
                    src={logoUrl.startsWith('data:') ? logoUrl : `${SERVER_BASE}${logoUrl}`}
                    alt="Logo actual"
                    className="sri-logo-img"
                  />
                  <span className="field-hint">Logo actual — suba uno nuevo para reemplazarlo</span>
                </div>
              ) : (
                <div className="sri-logo-empty">Sin logo cargado</div>
              )}
              <div className="sri-logo-upload">
                <DropZone
                  accept="image/*"
                  icon="🖼️"
                  label="Arrastre o seleccione el logo"
                  sublabel="PNG, JPG o SVG — recomendado 300×100 px"
                  files={logoFile ? [logoFile] : []}
                  onChange={([f]) => setLogoFile(f || null)}
                />
                <button type="button" className="btn-secondary"
                  onClick={handleSubirLogo} disabled={!logoFile || logoUp}
                  style={{ marginTop: '0.5rem' }}>
                  {logoUp ? 'Subiendo...' : '⬆️ Subir logo'}
                </button>
              </div>
            </div>
          </div>

          {/* Firma y Sello */}
          <div className="sri-logo-section" style={{ marginTop: 20 }}>
            <label className="sri-logo-label">Firma y Sello (aparecen en PDF de Proformas)</label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>

              {/* Firma */}
              <div>
                <p style={{ fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 8 }}>✍️ Firma Autorizada</p>
                {firmaUrl && (
                  <div className="sri-logo-preview">
                    <img src={firmaUrl} alt="Firma actual" style={{ maxHeight: 60, maxWidth: '100%', objectFit: 'contain', border: '1px solid #e5e7eb', borderRadius: 4, padding: 4 }} />
                    <span className="field-hint">Firma actual</span>
                  </div>
                )}
                <DropZone
                  accept="image/*"
                  icon="✍️"
                  label="Arrastre o seleccione la firma"
                  sublabel="PNG transparente recomendado"
                  files={firmaFile ? [firmaFile] : []}
                  onChange={([f]) => setFirmaFile(f || null)}
                />
                <button type="button" className="btn-secondary"
                  onClick={handleSubirFirma} disabled={!firmaFile || firmaUp}
                  style={{ marginTop: '0.5rem' }}>
                  {firmaUp ? 'Subiendo...' : '⬆️ Subir firma'}
                </button>
              </div>

              {/* Sello */}
              <div>
                <p style={{ fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 8 }}>🔵 Sello Empresarial</p>
                {selloUrl && (
                  <div className="sri-logo-preview">
                    <img src={selloUrl} alt="Sello actual" style={{ maxHeight: 60, maxWidth: '100%', objectFit: 'contain', border: '1px solid #e5e7eb', borderRadius: 4, padding: 4 }} />
                    <span className="field-hint">Sello actual</span>
                  </div>
                )}
                <DropZone
                  accept="image/*"
                  icon="🔵"
                  label="Arrastre o seleccione el sello"
                  sublabel="PNG transparente recomendado"
                  files={selloFile ? [selloFile] : []}
                  onChange={([f]) => setSelloFile(f || null)}
                />
                <button type="button" className="btn-secondary"
                  onClick={handleSubirSello} disabled={!selloFile || selloUp}
                  style={{ marginTop: '0.5rem' }}>
                  {selloUp ? 'Subiendo...' : '⬆️ Subir sello'}
                </button>
              </div>

            </div>
          </div>
        </div>

        {/* ─── Numeración y Ambiente ─── */}
        <div className="sri-section">
          <h2>🔢 Numeración y Ambiente</h2>
          <div className="sri-grid-3">
            <div className="sri-field">
              <label>Establecimiento</label>
              <input name="establecimiento" value={form.establecimiento}
                onChange={handleChange} placeholder="001" maxLength={3} />
              <span className="field-hint">Código SRI del establecimiento</span>
            </div>
            <div className="sri-field">
              <label>Punto de Emisión</label>
              <input name="puntoEmision" value={form.puntoEmision}
                onChange={handleChange} placeholder="001" maxLength={3} />
              <span className="field-hint">Punto de emisión</span>
            </div>
            <div className="sri-field">
              <label>Ambiente</label>
              <select name="ambiente" value={form.ambiente} onChange={handleChange}>
                <option value="1">1 — Pruebas</option>
                <option value="2">2 — Producción</option>
              </select>
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <button type="button" className="btn-secondary" onClick={abrirModalPunto}>
              🔢 Configurar secuenciales iniciales
            </button>
            <span className="field-hint" style={{ marginLeft: 10 }}>
              Útil si ya tiene documentos emitidos en otro sistema
            </span>
          </div>
        </div>

        {/* ─── Información Tributaria Adicional ─── */}
        <div className="sri-section">
          <h2>📋 Información Tributaria Adicional</h2>
          <div style={{ marginBottom: 12 }}>
            <button type="button" className="btn-secondary" onClick={consultarSri} disabled={consultandoSri}>
              {consultandoSri ? '⏳ Consultando…' : '🔍 Consultar SRI'}
            </button>
            <span className="field-hint" style={{ marginLeft: 10 }}>
              Trae RIMPE, Contribuyente Especial, Negocio Popular y Obligado a contabilidad desde el catastro del SRI usando el RUC de arriba
            </span>
          </div>
          <div className="sri-check-grid">
            <label className="sri-check-item">
              <input type="checkbox" name="contribuyenteRimpe"
                checked={form.contribuyenteRimpe} onChange={handleChange} />
              <span>Contribuyente RIMPE</span>
            </label>
            <label className="sri-check-item">
              <input type="checkbox" name="contribuyenteEspecial"
                checked={form.contribuyenteEspecial} onChange={handleChange} />
              <span>Contribuyente Especial</span>
            </label>
            <label className="sri-check-item">
              <input type="checkbox" name="negocioPopular"
                checked={form.negocioPopular} onChange={handleChange} />
              <span>Negocio Popular</span>
            </label>
            <label className="sri-check-item">
              <input type="checkbox" name="obligadoContabilidad"
                checked={form.obligadoContabilidad} onChange={handleChange} />
              <span>Obligado a llevar contabilidad</span>
            </label>
            <label className="sri-check-item">
              <input type="checkbox" name="agenteRetencion"
                checked={form.agenteRetencion} onChange={handleChange} />
              <span>Agente de Retención</span>
            </label>
          </div>
          <div className="form-group" style={{ marginTop: 12 }}>
            <label>Sector Transporte Terrestre Comercial</label>
            <select name="sectorTransporte" value={form.sectorTransporte} onChange={handleChange}>
              <option value="">No aplica</option>
              <option value="OPERADORA">Operadora de transporte (factura a sus clientes)</option>
              <option value="SOCIO">Socio / accionista (factura a la operadora)</option>
            </select>
            <span className="field-hint">
              Solo transporte terrestre comercial autorizado (carga, escolar, turístico,
              mixto, alternativo — no taxis). Activa la placa del vehículo obligatoria y
              el código auxiliar en cada factura (Res. SRI NAC-DGERCGC26-00000024).
            </span>
          </div>
          <div className="form-group" style={{ marginTop: 12 }}>
            <label>Gran Contribuyente — N° de resolución de designación</label>
            <input name="granContribuyente" value={form.granContribuyente} onChange={handleChange}
              placeholder="Vacío si no aplica · ej. NAC-GCFOIOC21-00000868-E" maxLength={60} />
            <span className="field-hint">
              Solo si el SRI designó a la empresa como gran contribuyente. Se agrega la leyenda
              "Gran Contribuyente" con esta resolución a facturas, notas de crédito, notas de débito y
              liquidaciones de compra, en el XML y en el RIDE (Anexo 24 de la Ficha Técnica).
            </span>
          </div>
        </div>

      </form>

      {/* ─── Firma Electrónica ─── */}
      <div className="sri-section sri-cert-section">
        <h2>🔐 Firma Electrónica</h2>
        <p className="sri-cert-desc">
          La firma electrónica es emitida por el{' '}
          <strong>Banco Central del Ecuador</strong> o <strong>Security Data</strong>.
          Sin firma configurada, las facturas se generan en modo <em>pendiente de firma</em>.
        </p>

        {/* Selector tipo de firma */}
        <div className="sri-tipo-firma-selector">
          <label className="sri-tipo-firma-label">Tipo de firma electrónica:</label>
          <div className="sri-tipo-firma-options">
            <label className={`sri-tipo-option ${tipoCertificado === 'archivo' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="tipoCertificado"
                value="archivo"
                checked={tipoCertificado === 'archivo'}
                onChange={() => setTipoCertificado('archivo')}
              />
              <span className="sri-tipo-icon">💾</span>
              <div>
                <strong>Archivo .p12 / .pfx</strong>
                <small>Certificado en archivo. El sistema firma automáticamente al emitir.</small>
              </div>
            </label>
            <label className={`sri-tipo-option ${tipoCertificado === 'token' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="tipoCertificado"
                value="token"
                checked={tipoCertificado === 'token'}
                onChange={() => setTipoCertificado('token')}
              />
              <span className="sri-tipo-icon">🔑</span>
              <div>
                <strong>Token (dispositivo físico USB)</strong>
                <small>Firma con token SafeNet, eToken u otro dispositivo. Se descarga el XML sin firmar.</small>
              </div>
            </label>
          </div>
        </div>

        {/* Panel según tipo seleccionado */}
        {tipoCertificado === 'archivo' && (
          <>
            <div className={`sri-cert-status ${certInfo?.cargado ? 'cargado' : 'vacio'}`}>
              {certInfo?.cargado
                ? <><span>✅</span> Certificado .p12 cargado — el sistema firmará y enviará automáticamente al SRI</>
                : <><span>⚠️</span> Sin certificado — las facturas quedarán en estado <strong>PENDIENTE_FIRMA</strong></>
              }
            </div>

            {certInfo?.cargado && certInfo?.estado && certInfo.estado !== 'SIN_CERTIFICADO' && (
              <CertValidezPanel certInfo={certInfo} razonSocial={form.razonSocial} />
            )}

            {!certInfo?.cargado && (
              <div className="sri-cert-upload">
                <div className="sri-grid-2">
                  <div className="sri-field">
                    <label>Archivo .p12 / .pfx</label>
                    <DropZone
                      accept=".p12,.pfx"
                      icon="🔐"
                      label="Arrastre o seleccione el certificado"
                      sublabel="Acepta .p12 o .pfx"
                      files={certFile ? [certFile] : []}
                      onChange={([f]) => setCertFile(f || null)}
                    />
                  </div>
                  <div className="sri-field">
                    <label>Contraseña del certificado</label>
                    <input type="password" value={certClave}
                      onChange={e => setCertClave(e.target.value)}
                      placeholder="Contraseña del .p12" />
                  </div>
                </div>
                <button className="btn-primary" onClick={handleSubirCertificado} disabled={!certFile}>
                  ⬆️ Subir certificado
                </button>
              </div>
            )}

            {certInfo?.cargado && (
              <AccionEscritura className="btn-danger-outline" onClick={handleEliminarCert}>
                🗑️ Eliminar certificado
              </AccionEscritura>
            )}
          </>
        )}

        {tipoCertificado === 'token' && (
          <div className="sri-token-info">
            <div className="sri-cert-status cargado">
              <span>🔑</span> Modo Token activo — el sistema generará el XML sin firmar para que lo firme con su dispositivo
            </div>
            <div className="sri-token-steps">
              <h4>Flujo de emisión con Token:</h4>
              <ol>
                <li>Emita la factura normalmente desde <strong>+ Nueva Factura</strong></li>
                <li>La factura queda en estado <strong>PENDIENTE_FIRMA</strong></li>
                <li>En el detalle de la factura, descargue el <strong>XML sin firmar</strong></li>
                <li>Firma el XML con su token usando la herramienta del SRI o <strong>FirmaEC</strong></li>
                <li>Suba el XML firmado desde el detalle de la factura</li>
                <li>El sistema enviará el XML firmado al SRI automáticamente</li>
              </ol>
            </div>
            <div className="sri-token-hint">
              <strong>Herramientas de firma compatibles:</strong> FirmaEC (BCE), SRI Móvil, o cualquier firmador PKCS#11.
            </div>
          </div>
        )}

        {/* Botón guardar tipo de firma */}
        <div style={{ marginTop: 16 }}>
          <AccionEscritura
            type="button"
            className="btn-secondary"
            onClick={handleGuardar}
            disabled={saving}
          >
            💾 Guardar tipo de firma
          </AccionEscritura>
        </div>
      </div>
    </div>

    {/* ─── Modal: Secuenciales iniciales del punto de emisión ─── */}
    {showModalPunto && (
      <div
        onClick={() => setShowModalPunto(false)}
        style={{
          position: 'fixed', inset: 0, zIndex: 1000,
          background: 'rgba(15,23,42,0.55)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <div
          onClick={e => e.stopPropagation()}
          style={{
            background: '#fff', borderRadius: 16, width: '100%', maxWidth: 520,
            boxShadow: '0 20px 60px rgba(0,0,0,0.25)', overflow: 'hidden',
          }}
        >
          {/* Header */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '16px 20px', borderBottom: '1px solid #e5e7eb',
            background: '#f8fafc',
          }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: '#1e293b' }}>
              🔢 Secuenciales iniciales — Punto {puntoDatos?.establecimiento}-{puntoDatos?.puntoEmision}
            </h3>
            <button
              onClick={() => setShowModalPunto(false)}
              style={{
                background: 'none', border: 'none', fontSize: 18,
                cursor: 'pointer', color: '#64748b', lineHeight: 1,
              }}
            >✕</button>
          </div>

          {/* Body */}
          <div style={{ padding: '16px 20px' }}>
            <p style={{ fontSize: 13, color: '#6b7280', marginTop: 0, marginBottom: 16 }}>
              Ingrese el último número emitido en cada tipo de documento.
              El sistema continuará desde el número siguiente.
              Deje en <strong>0</strong> si empieza desde el inicio.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 20px' }}>
              {[
                { campo: 'secInicialFactura',      label: 'Factura' },
                { campo: 'secInicialNotaCredito',  label: 'Nota de Crédito' },
                { campo: 'secInicialNotaDebito',   label: 'Nota de Débito' },
                { campo: 'secInicialRetencion',    label: 'Comp. de Retención' },
                { campo: 'secInicialLiquidacion',  label: 'Liquidación de Compra' },
                { campo: 'secInicialGuiaRemision', label: 'Guía de Remisión' },
                { campo: 'secInicialNotaVenta',    label: 'Nota de Venta' },
              ].map(({ campo, label }) => (
                <div key={campo} className="sri-field" style={{ margin: 0 }}>
                  <label style={{ fontSize: 13 }}>{label}</label>
                  <input
                    type="number"
                    name={campo}
                    min="0"
                    value={puntoForm[campo]}
                    onChange={handlePuntoChange}
                    style={{ width: '100%' }}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Footer */}
          <div style={{
            padding: '12px 20px', borderTop: '1px solid #e5e7eb',
            display: 'flex', gap: 10, justifyContent: 'flex-end',
            background: '#f8fafc',
          }}>
            <button className="btn-secondary" onClick={() => setShowModalPunto(false)}>
              Cancelar
            </button>
            <AccionEscritura className="btn-primary" onClick={guardarPunto} disabled={savingPunto}>
              {savingPunto ? 'Guardando…' : '💾 Guardar'}
            </AccionEscritura>
          </div>
        </div>
      </div>
    )}
    </>
  );
};

export default ConfiguracionSRI;

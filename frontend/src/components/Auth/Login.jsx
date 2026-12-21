// ====================================
// LOGIN — AELA
// frontend/src/components/Auth/Login.jsx
// ====================================

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/useAuth';
import api, { SESSION_STORAGE_KEYS } from '../../services/api';
import { normalizarRol } from '../../utils/roles';
import toast from 'react-hot-toast';
import './Login.css';

// El nombre del tenant se muestra grande (estilo "logo") cuando no hay logo
// propio. Para razones sociales largas (ej. "LABORATORIO CLINICA SAN JOSE
// RUIZ Y GUARICELA Y CIA") el tamaño fijo original hacía que el texto
// ocupara toda la tarjeta de login — se reduce progresivamente según el
// largo del nombre en vez de un tamaño único para todos los casos.
function claseSiglaPorLargo(nombre) {
  const largo = (nombre || 'AELA').length;
  if (largo > 30) return 'login-brand-nombre--xs';
  if (largo > 18) return 'login-brand-nombre--sm';
  return '';
}

const RECORDAR_KEY = 'aela_login_recordado';

export default function Login() {
  const { login, bootstrap } = useAuth();
  const navigate         = useNavigate();
  const [loginId, setLoginId]   = useState(() => localStorage.getItem(RECORDAR_KEY) || '');
  const [password, setPassword] = useState('');
  const [recordar, setRecordar] = useState(() => Boolean(localStorage.getItem(RECORDAR_KEY)));
  const [cargando, setCargando] = useState(false);
  const [verificandoSetup, setVerificandoSetup] = useState(true);
  const [branding, setBranding] = useState({ nombre: null, logoUrl: null });
  const [setupRequired, setSetupRequired] = useState(false);
  const [mensajeTenant, setMensajeTenant] = useState(null);
  const [mostrarOlvidePassword, setMostrarOlvidePassword] = useState(false);
  const [configurando, setConfigurando] = useState(false);
  const [buscandoSriEmpresa, setBuscandoSriEmpresa] = useState(false);
  const [mensajeSriEmpresa, setMensajeSriEmpresa] = useState('');
  const [setupForm, setSetupForm] = useState({
    ruc: '',
    razonSocial: '',
    nombreComercial: '',
    direccion: '',
    telefono: '',
    emailEmpresa: '',
    nombre: '',
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  useEffect(() => {
    // Leer el slug de la URL (?slug=mprq) ANTES de cualquier llamada API.
    // Esto permite que los marcadores del navegador preserven el tenant.
    // Ej: aela.corpsimtelec.com/login?slug=mprq siempre carga el tenant correcto.
    const slugDeUrl = new URLSearchParams(window.location.search).get('slug')?.trim().toLowerCase();
    if (slugDeUrl) {
      const slugActual = localStorage.getItem('aela_tenant_slug');
      if (slugActual !== slugDeUrl) {
        SESSION_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
      }
      localStorage.setItem('aela_tenant_slug', slugDeUrl);
    }

    let activo = true;

    const init = async () => {
      // Consultar branding y setup-status en paralelo
      const [setupRes, brandRes] = await Promise.allSettled([
        api.get('/auth/bootstrap-status'),
        api.get('/auth/branding'),
      ]);

      if (!activo) return;

      if (setupRes.status === 'fulfilled') {
        setSetupRequired(Boolean(setupRes.value.data?.data?.setupRequired));
      } else {
        const codigo  = setupRes.reason?.response?.data?.codigo;
        const mensaje = setupRes.reason?.response?.data?.mensaje;
        const status  = setupRes.reason?.response?.status;

        if (codigo === 'TENANT_PROVISIONING' || codigo === 'TENANT_ERROR' || status === 503) {
          // Cuenta en proceso de configuración o con error — mostrar mensaje amigable
          setMensajeTenant(mensaje || 'Su cuenta está siendo configurada. Intente en unos minutos.');
        } else if (status === 404) {
          // Slug inválido/expirado — limpiar localStorage y mostrar login por defecto
          localStorage.removeItem('aela_tenant_slug');
          setMensajeTenant(null);
        } else {
          toast.error(mensaje || 'No se pudo verificar la configuración inicial');
        }
      }

      if (brandRes.status === 'fulfilled' && brandRes.value.data?.data) {
        setBranding(brandRes.value.data.data);
      }

      setVerificandoSetup(false);
    };

    init();
    return () => { activo = false; };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setCargando(true);
    try {
      const res = await login(loginId, password);
      if (res.success) {
        if (recordar) localStorage.setItem(RECORDAR_KEY, loginId);
        else localStorage.removeItem(RECORDAR_KEY);
        toast.success(`Bienvenido, ${res.usuario.nombre}`);
        navigate(normalizarRol(res.usuario?.rol) === 'vendedor' ? '/panel-vendedor' : '/dashboard');
      } else {
        toast.error(res.mensaje || 'Credenciales inválidas');
      }
    } catch (err) {
      if (err.response?.data?.setupRequired) {
        setSetupRequired(true);
      }
      toast.error(err.response?.data?.mensaje || 'Error al iniciar sesión');
    } finally {
      setCargando(false);
    }
  };

  const handleSetupChange = (e) => {
    const { name, value } = e.target;
    setSetupForm((prev) => ({ ...prev, [name]: value }));
  };

  const consultarEmpresaSri = async (rucIngresado = setupForm.ruc) => {
    const rucLimpio = String(rucIngresado || '').replace(/\D/g, '');
    if (!/^\d{13}$/.test(rucLimpio)) {
      setMensajeSriEmpresa('');
      return;
    }

    setBuscandoSriEmpresa(true);
    setMensajeSriEmpresa('');
    try {
      const res = await api.get(`/auth/empresa-sri/${rucLimpio}`);
      if (res.data?.encontrado && res.data?.data) {
        const empresa = res.data.data;
        setSetupForm((prev) => ({
          ...prev,
          ruc: empresa.ruc || prev.ruc,
          razonSocial: empresa.razonSocial || prev.razonSocial,
          nombreComercial: empresa.nombreComercial || prev.nombreComercial,
          direccion: empresa.direccion || prev.direccion,
        }));
        setMensajeSriEmpresa(`✓ Empresa encontrada en SRI: ${empresa.razonSocial}`);
        return;
      }

      setMensajeSriEmpresa('No se encontró información en el SRI. Puede continuar ingresando los datos manualmente.');
    } catch (err) {
      setMensajeSriEmpresa(err.response?.data?.mensaje || 'No se pudo consultar el SRI en este momento.');
    } finally {
      setBuscandoSriEmpresa(false);
    }
  };

  const handleBootstrap = async (e) => {
    e.preventDefault();

    if (setupForm.password.length < 8) {
      toast.error('La contraseña debe tener al menos 8 caracteres');
      return;
    }

    if (setupForm.password !== setupForm.confirmPassword) {
      toast.error('Las contraseñas no coinciden');
      return;
    }

    if (!/^\d{13}$/.test(setupForm.ruc.replace(/\D/g, ''))) {
      toast.error('El RUC debe tener 13 dígitos');
      return;
    }

    if (!/^[a-z0-9._-]{3,40}$/i.test(setupForm.username.trim())) {
      toast.error('El usuario debe tener entre 3 y 40 caracteres y solo usar letras, números, punto, guion o guion bajo');
      return;
    }

    setConfigurando(true);
    try {
      const res = await bootstrap({
        ruc: setupForm.ruc,
        razonSocial: setupForm.razonSocial,
        nombreComercial: setupForm.nombreComercial,
        direccion: setupForm.direccion,
        telefono: setupForm.telefono,
        emailEmpresa: setupForm.emailEmpresa,
        nombre: setupForm.nombre,
        username: setupForm.username,
        email: setupForm.email,
        password: setupForm.password,
      });

      if (res.success) {
        toast.success('Configuración inicial completada');
        navigate('/dashboard');
      } else {
        toast.error(res.mensaje || 'No se pudo completar la configuración inicial');
      }
    } catch (err) {
      toast.error(err.response?.data?.mensaje || 'Error al completar la configuración inicial');
    } finally {
      setConfigurando(false);
    }
  };

  const cardClassName = `login-panel-right ${setupRequired ? 'login-panel-right-setup' : ''}`;
  const shellClassName = `login-shell ${setupRequired ? 'login-shell-setup' : ''}`;

  return (
    <div className="login-page">
      <div className={shellClassName}>
        <div className="login-panel-left">
          <div className="login-brand">
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt="Logo empresa"
                className="login-logo-cliente"
              />
            ) : (
              <div className="login-brand-icon">
                <svg width="40" height="40" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
                  <rect x="14" y="18" width="36" height="25" rx="5" fill="none" stroke="white" strokeWidth="2.5"/>
                  <rect x="22" y="35" width="20" height="16" rx="4" fill="white" opacity="0.95"/>
                  <circle cx="32" cy="29" r="4.5" fill="white"/>
                </svg>
              </div>
            )}
            <span className={`login-brand-nombre ${claseSiglaPorLargo(branding.nombre)}`}>
              {branding.nombre || 'AELA'}
            </span>
            <span className="login-brand-sub">AELA ERP Ecuador</span>
            <div className="login-brand-tagline">Facturación Electrónica · Contabilidad · Nómina</div>
          </div>
          <p className="login-brand-footer">
            Desarrollado por CorpSimtelec © {new Date().getFullYear()}
          </p>
        </div>
        <div className={cardClassName}>
        {verificandoSetup ? (
          <div className="login-status-box">
            <h2 className="login-titulo">Verificando sistema</h2>
            <p className="login-subtitulo">
              Estamos comprobando si el sistema ya tiene un usuario administrador inicial.
            </p>
          </div>
        ) : mensajeTenant ? (
          <div className="login-status-box">
            <h2 className="login-titulo">Cuenta en configuración</h2>
            <p className="login-subtitulo">{mensajeTenant}</p>
            <p style={{ marginTop: 16, fontSize: 13, color: '#64748b' }}>
              Si el problema persiste, escríbanos a{' '}
              <a href="mailto:soporte@corpsimtelec.com" style={{ color: '#7C3AED' }}>soporte@corpsimtelec.com</a>
            </p>
          </div>
        ) : setupRequired ? (
          <>
            <span className="login-badge">Primer ingreso</span>
            <h2 className="login-titulo">Configuración inicial</h2>
            <p className="login-subtitulo">
              Cree la primera empresa y el usuario administrador para empezar a usar AELA ERP.
            </p>

            <form onSubmit={handleBootstrap} className="login-form">
              <div className="login-section-title">Empresa</div>
              <div className="login-grid">
                <div className="login-field">
                  <label>RUC</label>
                  <input
                    type="text"
                    name="ruc"
                    value={setupForm.ruc}
                    onChange={handleSetupChange}
                    placeholder="1790012345001"
                    maxLength={13}
                    required
                    autoFocus
                    onBlur={(e) => consultarEmpresaSri(e.target.value)}
                  />
                  {buscandoSriEmpresa && (
                    <small className="login-field-hint">Consultando datos en el SRI...</small>
                  )}
                  {mensajeSriEmpresa && !buscandoSriEmpresa && (
                    <small className={`login-field-hint ${mensajeSriEmpresa.startsWith('✓') ? 'success' : 'warning'}`}>
                      {mensajeSriEmpresa}
                    </small>
                  )}
                </div>
                <div className="login-field">
                  <label>Razón social</label>
                  <input
                    type="text"
                    name="razonSocial"
                    value={setupForm.razonSocial}
                    onChange={handleSetupChange}
                    placeholder="Mi Empresa S.A."
                    required
                  />
                </div>
              </div>

              <div className="login-field">
                <label>Nombre comercial</label>
                <input
                  type="text"
                  name="nombreComercial"
                  value={setupForm.nombreComercial}
                  onChange={handleSetupChange}
                  placeholder="Opcional"
                />
              </div>
              <div className="login-field">
                <label>Dirección matriz</label>
                <input
                  type="text"
                  name="direccion"
                  value={setupForm.direccion}
                  onChange={handleSetupChange}
                  placeholder="Se usará para precargar Configuración SRI"
                />
              </div>
              <div className="login-grid">
                <div className="login-field">
                  <label>Teléfono de la empresa</label>
                  <input
                    type="text"
                    name="telefono"
                    value={setupForm.telefono}
                    onChange={handleSetupChange}
                    placeholder="Opcional"
                  />
                </div>
                <div className="login-field">
                  <label>Correo de notificaciones</label>
                  <input
                    type="email"
                    name="emailEmpresa"
                    value={setupForm.emailEmpresa}
                    onChange={handleSetupChange}
                    placeholder="facturas@empresa.com"
                  />
                </div>
              </div>

              <div className="login-section-title">Administrador</div>
              <div className="login-grid">
                <div className="login-field">
                  <label>Nombre completo</label>
                  <input
                    type="text"
                    name="nombre"
                    value={setupForm.nombre}
                    onChange={handleSetupChange}
                    placeholder="Administrador principal"
                    required
                  />
                </div>
                <div className="login-field">
                  <label>Usuario</label>
                  <input
                    type="text"
                    name="username"
                    value={setupForm.username}
                    onChange={handleSetupChange}
                    placeholder="admin, caja01, operador.ventas"
                    required
                  />
                </div>
                <div className="login-field">
                  <label>Correo electrónico</label>
                  <input
                    type="email"
                    name="email"
                    value={setupForm.email}
                    onChange={handleSetupChange}
                    placeholder="Opcional"
                  />
                </div>
                <div className="login-field">
                  <label>Contraseña</label>
                  <input
                    type="password"
                    name="password"
                    value={setupForm.password}
                    onChange={handleSetupChange}
                    placeholder="Mínimo 8 caracteres"
                    required
                  />
                </div>
                <div className="login-field">
                  <label>Confirmar contraseña</label>
                  <input
                    type="password"
                    name="confirmPassword"
                    value={setupForm.confirmPassword}
                    onChange={handleSetupChange}
                    placeholder="Repite la contraseña"
                    required
                  />
                </div>
              </div>

              <button type="submit" className="login-btn" disabled={configurando}>
                {configurando ? 'Configurando...' : 'Crear empresa y administrador'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h2 className="login-titulo">Bienvenido de vuelta</h2>
            <p className="login-subtitulo">
              Ingrese con su usuario o correo electrónico para acceder al sistema.
            </p>
            <form onSubmit={handleSubmit} className="login-form">
              <div className="login-field">
                <label>Correo o usuario</label>
                <input
                  type="text"
                  value={loginId}
                  onChange={e => setLoginId(e.target.value)}
                  placeholder="usuario@empresa.com o nombre_usuario"
                  required
                  autoFocus
                />
              </div>
              <div className="login-field">
                <label>Contraseña</label>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
              </div>
              <div className="login-row-recordar">
                <label className="login-checkbox">
                  <input
                    type="checkbox"
                    checked={recordar}
                    onChange={e => setRecordar(e.target.checked)}
                  />
                  Recordarme
                </label>
                <button
                  type="button"
                  className="login-link-btn"
                  onClick={() => setMostrarOlvidePassword(!mostrarOlvidePassword)}
                >
                  ¿Olvidó su contraseña?
                </button>
              </div>
              <button type="submit" className="login-btn" disabled={cargando}>
                {cargando ? 'Ingresando...' : 'Iniciar Sesión'}
              </button>
            </form>
            {mostrarOlvidePassword && (
              <div className="login-olvide-box">
                <p style={{ fontWeight: 700, marginBottom: 8 }}>¿Cómo recuperar el acceso?</p>
                <p>
                  <strong>Si es un usuario normal:</strong> solicita al administrador del sistema que resetee tu contraseña desde
                  {' '}<em>Usuarios → Editar → Nueva contraseña</em>.
                </p>
                <p>
                  <strong>Si es el administrador:</strong> ejecuta el siguiente comando en el servidor:
                </p>
                <code className="login-code-block">
                  node scripts/resetPassword.js &lt;tu_usuario&gt; &lt;nueva_contraseña&gt;
                </code>
                <p style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>
                  Ejemplo: <code>node scripts/resetPassword.js admin NuevaClave2026!</code>
                </p>
              </div>
            )}
            <p className="login-contacto">
              ¿No tiene una cuenta?{' '}
              <a href="mailto:info@corpsimtelec.com">Contáctanos</a>
            </p>
          </>
        )}
        <p className="login-footer">
          AELA ERP — Sistema de Facturación y Contabilidad Electrónica
        </p>
        </div>
      </div>
    </div>
  );
}

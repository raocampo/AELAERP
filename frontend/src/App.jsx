// ====================================
// APP — AELA
// Rutas adaptativas según plan (full/lite) y modo (mono/multi)
// ====================================

import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './context/AuthContext';
import { useAuth } from './context/useAuth';

// Auth
import { tienePermiso } from './utils/roles';
import { obtenerModulosHabilitados, planBloqueadoPorRequisito } from './utils/sistema';

import './App.css';

// ── Resolución de tenant al cargar la app ────────────────────────────────────
// 1. Capturar ?tenant=slug del link de bienvenida por email.
// 2. Si se carga desde un dominio personalizado (marca blanca), resolver el slug
//    consultando al backend para que api.js lo envíe como X-Tenant-Slug.
(function resolverTenantInicial() {
  try {
    // 1. ?tenant=slug en la URL (link del email de bienvenida)
    const params = new URLSearchParams(window.location.search);
    const slugParam = params.get('tenant');
    if (slugParam?.trim()) {
      localStorage.setItem('aela_tenant_slug', slugParam.trim());
      params.delete('tenant');
      const qs = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
      return; // ya tenemos slug, no necesitamos detectar dominio
    }

    // 2. Dominio personalizado: si el hostname no es el dominio base de AELA,
    //    consultar al backend qué tenant corresponde a este dominio.
    const hostname    = window.location.hostname;
    const dominioBase = 'aela.corpsimtelec.com';
    const esLocal     = hostname === 'localhost' || hostname === '127.0.0.1';
    const esDominioBase = hostname === dominioBase || hostname.endsWith('.vercel.app');

    if (!esLocal && !esDominioBase) {
      const slugActual = localStorage.getItem('aela_tenant_slug');
      if (!slugActual) {
        const apiUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL)
          || '/api';
        fetch(`${apiUrl}/auth/identificar-dominio?host=${encodeURIComponent(hostname)}`)
          .then(r => r.json())
          .then(json => {
            if (json?.data?.slug) {
              localStorage.setItem('aela_tenant_slug', json.data.slug);
            }
          })
          .catch(() => {});
      }
    }
  } catch {
    // Sin acceso a localStorage: se continúa con los valores por defecto.
  }
})();

const Login = lazy(() => import('./components/Auth/Login'));
const Layout = lazy(() => import('./components/Layout/Layout'));
const Dashboard = lazy(() => import('./components/Dashboard/Dashboard'));
const PanelVendedor = lazy(() => import('./components/Vendedor/PanelVendedor'));
const Estadisticas = lazy(() => import('./components/Estadisticas/Estadisticas'));
const GestionProductos = lazy(() => import('./components/Productos/GestionProductos'));
const ListaCompras = lazy(() => import('./components/Compras/ListaCompras'));
const FormCompra = lazy(() => import('./components/Compras/FormCompra'));
const DetalleCompra = lazy(() => import('./components/Compras/DetalleCompra'));
const ImportarComprasHistoricas = lazy(() => import('./components/Compras/ImportarComprasHistoricas'));
const NotasCreditoRecibidas = lazy(() => import('./components/Compras/NotasCreditoRecibidas'));
const ObsequiosPendientes = lazy(() => import('./components/Compras/ObsequiosPendientes'));
const EtiquetasProductos = lazy(() => import('./components/Productos/EtiquetasProductos'));
const ListasPrecios = lazy(() => import('./components/Productos/ListasPrecios'));
const CajaDiaria = lazy(() => import('./components/Caja/CajaDiaria'));
const PuntoVenta = lazy(() => import('./components/POS/PuntoVenta'));
const MapaMesas = lazy(() => import('./components/Restaurante/MapaMesas'));
const ComandaMesa = lazy(() => import('./components/Restaurante/ComandaMesa'));
const VistaCocina = lazy(() => import('./components/Restaurante/VistaCocina'));
const ReportesRestaurante = lazy(() => import('./components/Restaurante/ReportesRestaurante'));
const MenuPublico = lazy(() => import('./components/Restaurante/MenuPublico'));
const MenuDigital = lazy(() => import('./components/Restaurante/MenuDigital'));
const ListaEquipos = lazy(() => import('./components/Equipos/ListaEquipos'));
const FichaEquipo = lazy(() => import('./components/Equipos/FichaEquipo'));
const TiposEquipo = lazy(() => import('./components/Equipos/TiposEquipo'));
const TableroServicio = lazy(() => import('./components/Equipos/TableroServicio'));
const NuevaOrdenServicio = lazy(() => import('./components/Equipos/NuevaOrdenServicio'));
const DetalleOrdenServicio = lazy(() => import('./components/Equipos/DetalleOrdenServicio'));
const ListaTradeIn = lazy(() => import('./components/Equipos/ListaTradeIn'));
const NuevoTradeIn = lazy(() => import('./components/Equipos/NuevoTradeIn'));
const DetalleTradeIn = lazy(() => import('./components/Equipos/DetalleTradeIn'));
const ComprobantePublico = lazy(() => import('./components/Facturacion/ComprobantePublico'));
const LectorCelular = lazy(() => import('./components/Lector/LectorCelular'));
const FotosTallerCelular = lazy(() => import('./components/Equipos/FotosTallerCelular'));
const EstadoOrdenPublica = lazy(() => import('./components/Equipos/EstadoOrdenPublica'));
const MantenimientosPreventivos = lazy(() => import('./components/Equipos/MantenimientosPreventivos'));
const RepuestosPendientes = lazy(() => import('./components/Equipos/RepuestosPendientes'));
const ReportesEquipos = lazy(() => import('./components/Equipos/ReportesEquipos'));
const ConfiguracionSistema = lazy(() => import('./components/Sistema/ConfiguracionSistema'));
const TablaUtilidades      = lazy(() => import('./components/Configuracion/TablaUtilidades'));
const AsistenteIA          = lazy(() => import('./components/AsistenteIA/AsistenteIA'));
const Sucursales           = lazy(() => import('./components/Configuracion/Sucursales'));
const ListaFacturas = lazy(() => import('./components/Facturacion/ListaFacturas'));
const FacturasSinCorreo = lazy(() => import('./components/Facturacion/FacturasSinCorreo'));
const ControlTributario = lazy(() => import('./components/Contabilidad/ControlTributario'));
const FormFactura = lazy(() => import('./components/Facturacion/FormFactura'));
const DetalleFactura = lazy(() => import('./components/Facturacion/DetalleFactura'));
const ImportarFacturasHistoricas = lazy(() => import('./components/Facturacion/ImportarFacturasHistoricas'));
const ListaRetenciones = lazy(() => import('./components/Facturacion/ListaRetenciones'));
const ListaRetencionesRecibidas = lazy(() => import('./components/Facturacion/ListaRetencionesRecibidas'));
const FormRetencion = lazy(() => import('./components/Facturacion/FormRetencion'));
const ListaLiquidaciones = lazy(() => import('./components/Facturacion/ListaLiquidaciones'));
const FormLiquidacion = lazy(() => import('./components/Facturacion/FormLiquidacion'));
const FinanzasHub = lazy(() => import('./components/Facturacion/FinanzasHub'));
const ConfiguracionSRI = lazy(() => import('./components/Facturacion/ConfiguracionSRI'));
const ATS = lazy(() => import('./components/Facturacion/ATS'));
const ReportesTributarios = lazy(() => import('./components/Facturacion/ReportesTributarios'));
const ContabilidadHub = lazy(() => import('./components/Contabilidad/ContabilidadHub'));
const ActivosFijosHub = lazy(() => import('./components/ActivosFijos/ActivosFijosHub'));
const BajasInventario = lazy(() => import('./components/Inventario/BajasInventario'));
const StockMinimo = lazy(() => import('./components/Inventario/StockMinimo'));
const TomaFisica = lazy(() => import('./components/Inventario/TomaFisica'));
const OrdenesCompra = lazy(() => import('./components/Compras/OrdenesCompra'));
const Conciliacion = lazy(() => import('./components/Bancos/Conciliacion'));
const KardexValorizado = lazy(() => import('./components/Inventario/KardexValorizado'));
const ListaNotasDebito = lazy(() => import('./components/Facturacion/ListaNotasDebito'));
const FormNotaDebito = lazy(() => import('./components/Facturacion/FormNotaDebito'));
const Declaraciones = lazy(() => import('./components/Declaraciones/Declaraciones'));
const BuzonSRI = lazy(() => import('./components/Buzon/BuzonSRI'));
const ListaGuiasRemision = lazy(() => import('./components/GuiasRemision/ListaGuiasRemision'));
const FormGuiaRemision = lazy(() => import('./components/GuiasRemision/FormGuiaRemision'));
const BancosHub = lazy(() => import('./components/Bancos/BancosHub'));
const CuentasPorCobrarHub = lazy(() => import('./components/CuentasPorCobrar/CuentasPorCobrarHub'));
const CuentasPorPagarHub = lazy(() => import('./components/CuentasPorPagar/CuentasPorPagarHub'));
const CajaChicaHub = lazy(() => import('./components/CajaChica/CajaChicaHub'));
const ListaNotasVenta = lazy(() => import('./components/NotasVenta/ListaNotasVenta'));
const FormNotaVenta = lazy(() => import('./components/NotasVenta/FormNotaVenta'));
const DetalleNotaVenta = lazy(() => import('./components/NotasVenta/DetalleNotaVenta'));
const GestionClientes = lazy(() => import('./components/Clientes/GestionClientes'));
const GestionProveedores = lazy(() => import('./components/Proveedores/GestionProveedores'));
const GestionEmpresas = lazy(() => import('./components/Empresas/GestionEmpresas'));
const GestionUsuarios = lazy(() => import('./components/Usuarios/GestionUsuarios'));
const Auditoria = lazy(() => import('./components/Auditoria/Auditoria'));
const UpgradePage = lazy(() => import('./components/Upgrade/UpgradePage'));
const TalentoHumanoHub   = lazy(() => import('./components/TalentoHumano/TalentoHumanoHub'));
const ListaEmpleados     = lazy(() => import('./components/TalentoHumano/ListaEmpleados'));
const FormEmpleado       = lazy(() => import('./components/TalentoHumano/FormEmpleado'));
const Departamentos      = lazy(() => import('./components/TalentoHumano/Departamentos'));
const Cargos             = lazy(() => import('./components/TalentoHumano/Cargos'));
const Nomina             = lazy(() => import('./components/TalentoHumano/Nomina'));
const Ausencias          = lazy(() => import('./components/TalentoHumano/Ausencias'));
const PagosEspeciales    = lazy(() => import('./components/TalentoHumano/PagosEspeciales'));
const AyudaSistema       = lazy(() => import('./components/Ayuda/AyudaSistema'));
const ListaProformas     = lazy(() => import('./components/Proformas/ListaProformas'));
const FormProforma       = lazy(() => import('./components/Proformas/FormProforma'));
const DetalleProforma    = lazy(() => import('./components/Proformas/DetalleProforma'));
const AccesoTenant       = lazy(() => import('./components/Tenant/AccesoTenant'));
const PanelSuperAdmin    = lazy(() => import('./components/SuperAdmin/PanelSuperAdmin'));
const PagarSuscripcion   = lazy(() => import('./components/Suscripcion/PagarSuscripcion'));

function RouteLoading() {
  return <div style={{ padding: 40 }}>Cargando módulo...</div>;
}

// ─── ProtectedRoute ───────────────────────────────────────────────────────────
function ProtectedRoute({ children }) {
  const { usuario, cargando } = useAuth();
  if (cargando) return <div style={{ padding: 40 }}>Cargando...</div>;
  if (!usuario) return <Navigate to="/login" replace />;
  return children;
}

// ─── Ruta disponible desde Medium — muestra UpgradePage si es Lite ───────────
function MediumRoute({ children }) {
  const { esLite, esMedium } = useAuth();
  if (planBloqueadoPorRequisito('medium', { esLite, esMedium })) {
    return <UpgradePage planRequerido="medium" />;
  }
  return children;
}

// ─── Ruta exclusiva de Pro — muestra UpgradePage si es Lite o Medium ─────────
function ProRoute({ children }) {
  const { esLite, esMedium } = useAuth();
  if (planBloqueadoPorRequisito('pro', { esLite, esMedium })) {
    return <UpgradePage planRequerido="pro" />;
  }
  return children;
}


// ─── Ruta de admin multi ──────────────────────────────────────────────────────
function PermissionRoute({ permission, children }) {
  const { usuario } = useAuth();
  if (!tienePermiso(usuario?.rol, permission, usuario?.permisosExtra)) return <Navigate to="/dashboard" replace />;
  return children;
}

function ModuleRoute({ moduleKey, children }) {
  const { sistema } = useAuth();
  if (!sistema) return <div style={{ padding: 40 }}>Cargando...</div>;
  const enabled = obtenerModulosHabilitados(sistema);

  if (!enabled[moduleKey]) return <Navigate to="/dashboard" replace />;
  return children;
}

// Ruta de gestión de empresas — accesible para el admin en cualquier modo
// (mono con subsidiarias = Macro Empresa, multi = SaaS)
function AdminEmpresasRoute({ children }) {
  const { usuario } = useAuth();
  if (!tienePermiso(usuario?.rol, 'empresas.gestionar')) return <Navigate to="/dashboard" replace />;
  return children;
}

function AdminRoute({ children }) {
  const { usuario } = useAuth();
  if (!tienePermiso(usuario?.rol, 'usuarios.gestionar')) return <Navigate to="/dashboard" replace />;
  return children;
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster position="top-right" toastOptions={{ duration: 3500 }} />
        <Suspense fallback={<RouteLoading />}>
          <Routes>
              {/* Pública */}
              <Route path="/login" element={<Login />} />
              {/* :slug solo aplica a instancias SaaS multi-tenant reales — en
                  monoinstancia (Railway dedicado por cliente) no hay slug, por
                  eso el segmento es opcional en vez de exigirlo en la ruta. */}
              <Route path="/menu/:empresaId" element={<MenuPublico />} />
              <Route path="/menu/:slug/:empresaId" element={<MenuPublico />} />
              {/* Descarga pública de facturas para el cliente final — no
                  necesita empresaId (busca por identificación + N° factura
                  dentro del tenant), solo el slug opcional (monoinstancia). */}
              <Route path="/comprobante" element={<ComprobantePublico />} />
              <Route path="/comprobante/:slug" element={<ComprobantePublico />} />
              {/* Celular como lector de códigos: el token del enlace (QR) es la credencial. */}
              <Route path="/lector/:token" element={<LectorCelular />} />
              <Route path="/fotos-taller/:token" element={<FotosTallerCelular />} />
              {/* Estado de la orden de servicio para el cliente (QR de la orden impresa). */}
              <Route path="/estado-orden" element={<EstadoOrdenPublica />} />
              <Route path="/estado-orden/:codigo" element={<EstadoOrdenPublica />} />
              <Route path="/estado-orden/:slug/:codigo" element={<EstadoOrdenPublica />} />

              {/* Protegidas dentro del Layout */}
              <Route path="/" element={
                <ProtectedRoute><Layout /></ProtectedRoute>
              }>
                <Route index element={<Navigate to="/dashboard" replace />} />
                <Route path="dashboard" element={<Dashboard />} />
                <Route path="panel-vendedor" element={<PermissionRoute permission="vendedor.ver"><PanelVendedor /></PermissionRoute>} />

                {/* Proformas — todos los planes */}
                <Route path="proformas"          element={<PermissionRoute permission="proformas.gestionar"><ListaProformas /></PermissionRoute>} />
                <Route path="proformas/nueva"    element={<PermissionRoute permission="proformas.gestionar"><FormProforma /></PermissionRoute>} />
                <Route path="proformas/:id"      element={<PermissionRoute permission="proformas.gestionar"><DetalleProforma /></PermissionRoute>} />
                <Route path="proformas/:id/editar" element={<PermissionRoute permission="proformas.gestionar"><FormProforma /></PermissionRoute>} />

                {/* Facturas — requieren Medium o superior */}
                <Route path="facturas"                   element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.ver"><ListaFacturas /></PermissionRoute></ModuleRoute>} />
                <Route path="control-tributario"         element={<ModuleRoute moduleKey="tributario"><PermissionRoute permission="tributario.reportes"><ControlTributario /></PermissionRoute></ModuleRoute>} />
                <Route path="facturas/sin-correo"         element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.ver"><FacturasSinCorreo /></PermissionRoute></ModuleRoute>} />
                <Route path="facturas/nueva"             element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.emitir"><FormFactura /></PermissionRoute></ModuleRoute>} />
                <Route path="facturas/importar-historicas" element={<MediumRoute><ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.importar"><ImportarFacturasHistoricas /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="facturas/:id"               element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.ver"><DetalleFactura /></PermissionRoute></ModuleRoute>} />

                {/* Clientes */}
                <Route path="clientes" element={<PermissionRoute permission="clientes.gestionar"><GestionClientes /></PermissionRoute>} />

                {/* Proveedores — disponible desde Lite (ingreso manual) */}
                <Route path="proveedores" element={<ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><GestionProveedores /></PermissionRoute></ModuleRoute>} />

                {/* Productos / Inventario */}
                <Route path="productos" element={<PermissionRoute permission="productos.ver"><GestionProductos initialTab="catalogo" /></PermissionRoute>} />
                <Route path="productos/etiquetas" element={<PermissionRoute permission="productos.ver"><EtiquetasProductos /></PermissionRoute>} />
                <Route path="productos/listas-precios" element={<PermissionRoute permission="productos.gestionar"><ListasPrecios /></PermissionRoute>} />

                {/* Compras — disponible desde Lite (ingreso manual); importación masiva sigue Medium/Pro */}
                <Route path="compras" element={<ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><ListaCompras /></PermissionRoute></ModuleRoute>} />
                <Route path="compras/ordenes" element={<MediumRoute><ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><OrdenesCompra /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="compras/nueva" element={<ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><FormCompra /></PermissionRoute></ModuleRoute>} />
                <Route path="compras/importar-historicas" element={<MediumRoute><ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><ImportarComprasHistoricas /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="compras/notas-credito" element={<ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><NotasCreditoRecibidas /></PermissionRoute></ModuleRoute>} />
                <Route path="compras/obsequios-pendientes" element={<ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><ObsequiosPendientes /></PermissionRoute></ModuleRoute>} />
                <Route path="compras/:id" element={<ModuleRoute moduleKey="compras"><PermissionRoute permission="compras.gestionar"><DetalleCompra /></PermissionRoute></ModuleRoute>} />

                {/* Caja diaria — disponible desde Lite */}
                <Route path="caja" element={<ModuleRoute moduleKey="caja"><PermissionRoute permission="caja.ver"><CajaDiaria /></PermissionRoute></ModuleRoute>} />

                {/* Estadísticas — ventas mensuales, disponible desde Lite */}
                <Route path="estadisticas" element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="estadisticas.ver"><Estadisticas /></PermissionRoute></ModuleRoute>} />

                {/* POS — disponible desde Lite */}
                <Route path="pos" element={<ModuleRoute moduleKey="pos"><PermissionRoute permission="pos.usar"><PuntoVenta /></PermissionRoute></ModuleRoute>} />
                <Route path="restaurante/mesas" element={<ModuleRoute moduleKey="restaurante"><PermissionRoute permission={['mesas.gestionar', 'mesas.tomarPedido', 'mesas.cobrar']}><MapaMesas /></PermissionRoute></ModuleRoute>} />
                <Route path="restaurante/mesas/:mesaId/comanda" element={<ModuleRoute moduleKey="restaurante"><PermissionRoute permission={['mesas.gestionar', 'mesas.tomarPedido', 'mesas.cobrar']}><ComandaMesa /></PermissionRoute></ModuleRoute>} />
                <Route path="restaurante/menu" element={<ModuleRoute moduleKey="restaurante"><PermissionRoute permission={['mesas.administrar', 'productos.gestionar']}><MenuDigital /></PermissionRoute></ModuleRoute>} />
                <Route path="restaurante/cocina" element={<ModuleRoute moduleKey="restaurante"><PermissionRoute permission={['mesas.gestionar', 'mesas.cocina']}><VistaCocina /></PermissionRoute></ModuleRoute>} />
                <Route path="restaurante/reportes" element={<ModuleRoute moduleKey="restaurante"><PermissionRoute permission={['mesas.gestionar', 'mesas.cobrar']}><ReportesRestaurante /></PermissionRoute></ModuleRoute>} />
                <Route path="equipos" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['equipos.ver', 'equipos.gestionar']}><ListaEquipos /></PermissionRoute></ModuleRoute>} />
                <Route path="equipos/tipos" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission="equipos.administrar"><TiposEquipo /></PermissionRoute></ModuleRoute>} />
                <Route path="equipos/trade-in" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['tradein.aprobar', 'equipos.ver', 'equipos.gestionar']}><ListaTradeIn /></PermissionRoute></ModuleRoute>} />
                <Route path="equipos/trade-in/nuevo" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission="tradein.aprobar"><NuevoTradeIn /></PermissionRoute></ModuleRoute>} />
                <Route path="equipos/trade-in/:id" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['tradein.aprobar', 'equipos.ver', 'equipos.gestionar']}><DetalleTradeIn /></PermissionRoute></ModuleRoute>} />
                <Route path="equipos/:id" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['equipos.ver', 'equipos.gestionar', 'servicio.recepcion', 'servicio.tecnico', 'servicio.entregar']}><FichaEquipo /></PermissionRoute></ModuleRoute>} />
                <Route path="servicio-tecnico" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['servicio.recepcion', 'servicio.tecnico', 'servicio.entregar']}><TableroServicio /></PermissionRoute></ModuleRoute>} />
                <Route path="servicio-tecnico/repuestos" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['servicio.recepcion', 'servicio.tecnico', 'servicio.entregar', 'equipos.gestionar', 'inventario.gestionar']}><RepuestosPendientes /></PermissionRoute></ModuleRoute>} />
                <Route path="servicio-tecnico/mantenimientos" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['servicio.recepcion', 'servicio.tecnico', 'servicio.entregar', 'equipos.gestionar']}><MantenimientosPreventivos /></PermissionRoute></ModuleRoute>} />
                <Route path="equipos/reportes" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['equipos.ver', 'equipos.gestionar', 'equipos.administrar', 'servicio.entregar']}><ReportesEquipos /></PermissionRoute></ModuleRoute>} />
                <Route path="servicio-tecnico/nueva" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission="servicio.recepcion"><NuevaOrdenServicio /></PermissionRoute></ModuleRoute>} />
                <Route path="servicio-tecnico/:id" element={<ModuleRoute moduleKey="equipos"><PermissionRoute permission={['servicio.recepcion', 'servicio.tecnico', 'servicio.entregar']}><DetalleOrdenServicio /></PermissionRoute></ModuleRoute>} />

                {/* Inventario — disponible desde Lite (máx 200 productos) */}
                <Route path="inventario" element={<ModuleRoute moduleKey="inventario"><PermissionRoute permission="inventario.ver"><GestionProductos initialTab="inventario" /></PermissionRoute></ModuleRoute>} />
                <Route path="inventario/kardex" element={<ModuleRoute moduleKey="inventario"><PermissionRoute permission="inventario.ver"><KardexValorizado /></PermissionRoute></ModuleRoute>} />
                <Route path="inventario/kardex/:id" element={<ModuleRoute moduleKey="inventario"><PermissionRoute permission="inventario.ver"><KardexValorizado /></PermissionRoute></ModuleRoute>} />
                <Route path="inventario/stock-minimo" element={<ModuleRoute moduleKey="inventario"><PermissionRoute permission="inventario.ver"><StockMinimo /></PermissionRoute></ModuleRoute>} />
                <Route path="inventario/toma-fisica" element={<ModuleRoute moduleKey="inventario"><PermissionRoute permission="inventario.ver"><TomaFisica /></PermissionRoute></ModuleRoute>} />
                <Route path="inventario/bajas" element={<ModuleRoute moduleKey="inventario"><PermissionRoute permission="inventario.ver"><BajasInventario /></PermissionRoute></ModuleRoute>} />

                {/* Notas de Venta — todos los planes */}
                <Route path="notas-venta"         element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="notasVenta.gestionar"><ListaNotasVenta /></PermissionRoute></ModuleRoute>} />
                <Route path="notas-venta/nueva"   element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="notasVenta.gestionar"><FormNotaVenta /></PermissionRoute></ModuleRoute>} />
                <Route path="notas-venta/:id"     element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="notasVenta.gestionar"><DetalleNotaVenta /></PermissionRoute></ModuleRoute>} />
                <Route path="notas-venta/:id/editar" element={<ModuleRoute moduleKey="facturacion"><PermissionRoute permission="notasVenta.gestionar"><FormNotaVenta /></PermissionRoute></ModuleRoute>} />

                {/* Retenciones — solo Pro */}
                <Route path="retenciones"       element={<ProRoute><ModuleRoute moduleKey="retenciones"><PermissionRoute permission="retenciones.gestionar"><ListaRetenciones /></PermissionRoute></ModuleRoute></ProRoute>} />
                <Route path="retenciones/nueva" element={<ProRoute><ModuleRoute moduleKey="retenciones"><PermissionRoute permission="retenciones.gestionar"><FormRetencion /></PermissionRoute></ModuleRoute></ProRoute>} />

                {/* Retenciones Recibidas — Medium y Pro */}
                <Route path="retenciones-recibidas" element={<MediumRoute><ModuleRoute moduleKey="tributario"><PermissionRoute permission="compras.gestionar"><ListaRetencionesRecibidas /></PermissionRoute></ModuleRoute></MediumRoute>} />

                {/* Liquidaciones — solo Pro */}
                <Route path="liquidaciones"       element={<ProRoute><ModuleRoute moduleKey="liquidaciones"><PermissionRoute permission="liquidaciones.gestionar"><ListaLiquidaciones /></PermissionRoute></ModuleRoute></ProRoute>} />
                <Route path="liquidaciones/nueva" element={<ProRoute><ModuleRoute moduleKey="liquidaciones"><PermissionRoute permission="liquidaciones.gestionar"><FormLiquidacion /></PermissionRoute></ModuleRoute></ProRoute>} />

                {/* Notas de Débito — solo Pro */}
                <Route path="notas-debito"       element={<ProRoute><ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.emitir"><ListaNotasDebito /></PermissionRoute></ModuleRoute></ProRoute>} />
                <Route path="notas-debito/nueva" element={<ProRoute><ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.emitir"><FormNotaDebito /></PermissionRoute></ModuleRoute></ProRoute>} />

                {/* Buzón SRI — Medium y Pro */}
                <Route path="buzon" element={<MediumRoute><ModuleRoute moduleKey="buzonSri"><PermissionRoute permission="compras.gestionar"><BuzonSRI /></PermissionRoute></ModuleRoute></MediumRoute>} />

                {/* Guías de Remisión — Medium y Pro */}
                <Route path="guias-remision"         element={<MediumRoute><ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.ver"><ListaGuiasRemision /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="guias-remision/nueva"   element={<MediumRoute><ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.emitir"><FormGuiaRemision /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="guias-remision/:id/editar" element={<MediumRoute><ModuleRoute moduleKey="facturacion"><PermissionRoute permission="facturacion.emitir"><FormGuiaRemision /></PermissionRoute></ModuleRoute></MediumRoute>} />

                {/* Declaraciones tributarias — solo Pro */}
                <Route path="declaraciones" element={<ProRoute><ModuleRoute moduleKey="tributario"><PermissionRoute permission="tributario.reportes"><Declaraciones /></PermissionRoute></ModuleRoute></ProRoute>} />

                {/* Tributario — solo Pro */}
                <Route path="ats"                  element={<ProRoute><ModuleRoute moduleKey="ats"><PermissionRoute permission="tributario.reportes"><ATS /></PermissionRoute></ModuleRoute></ProRoute>} />
                <Route path="reportes-tributarios" element={<ProRoute><ModuleRoute moduleKey="tributario"><PermissionRoute permission="tributario.reportes"><ReportesTributarios /></PermissionRoute></ModuleRoute></ProRoute>} />

                {/* Contabilidad — solo Pro */}
                <Route path="contabilidad" element={<ProRoute><ModuleRoute moduleKey="contabilidad"><PermissionRoute permission="contabilidad.ver"><ContabilidadHub /></PermissionRoute></ModuleRoute></ProRoute>} />
                <Route path="activos-fijos" element={<ProRoute><ModuleRoute moduleKey="contabilidad"><PermissionRoute permission="contabilidad.ver"><ActivosFijosHub /></PermissionRoute></ModuleRoute></ProRoute>} />
                {/* Sin MediumRoute/ModuleRoute: el CRUD básico de cuentas
                    bancarias está disponible en cualquier plan (lo necesita
                    cualquier tenant que cobre en POS con transferencia/
                    tarjeta/app); BancosHub.jsx muestra la versión reducida
                    cuando el tenant no tiene el módulo contable completo. */}
                <Route path="bancos/conciliacion" element={<PermissionRoute permission="bancos.ver"><Conciliacion /></PermissionRoute>} />
                <Route path="bancos" element={<PermissionRoute permission="bancos.ver"><BancosHub /></PermissionRoute>} />
                <Route path="cuentas-por-cobrar" element={<MediumRoute><ModuleRoute moduleKey="contabilidad"><PermissionRoute permission="cxc.ver"><CuentasPorCobrarHub /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="cuentas-por-pagar" element={<MediumRoute><ModuleRoute moduleKey="contabilidad"><PermissionRoute permission="cxp.ver"><CuentasPorPagarHub /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="caja-chica" element={<MediumRoute><ModuleRoute moduleKey="contabilidad"><PermissionRoute permission="cajaChica.ver"><CajaChicaHub /></PermissionRoute></ModuleRoute></MediumRoute>} />

                {/* Configuración SRI — todos los planes */}
                <Route path="configuracion-sri" element={<PermissionRoute permission="sri.configurar"><ConfiguracionSRI /></PermissionRoute>} />
                <Route path="configuracion-sistema" element={<PermissionRoute permission="sistema.configurar"><ConfiguracionSistema /></PermissionRoute>} />
                <Route path="configuracion/utilidades" element={<PermissionRoute permission="sistema.configurar"><TablaUtilidades /></PermissionRoute>} />
                <Route path="configuracion/sucursales" element={<PermissionRoute permission="sucursales.gestionar"><Sucursales /></PermissionRoute>} />
                <Route path="asistente-ia" element={<AsistenteIA />} />
                <Route path="suscripcion" element={<PagarSuscripcion />} />

                {/* Hub financiero — Medium y Pro */}
                <Route path="finanzas" element={<MediumRoute><PermissionRoute permission="facturacion.ver"><FinanzasHub /></PermissionRoute></MediumRoute>} />

                {/* Talento Humano — Medium y Pro */}
                <Route path="talento-humano"               element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.ver"><TalentoHumanoHub /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/empleados"     element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.ver"><ListaEmpleados /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/empleados/nuevo" element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.gestionar"><FormEmpleado /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/empleados/:id" element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.ver"><FormEmpleado /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/departamentos" element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.gestionar"><Departamentos /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/cargos"        element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.gestionar"><Cargos /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/nomina"        element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.nomina"><Nomina /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/ausencias"     element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.ver"><Ausencias /></PermissionRoute></ModuleRoute></MediumRoute>} />
                <Route path="talento-humano/pagos-especiales" element={<MediumRoute><ModuleRoute moduleKey="talentoHumano"><PermissionRoute permission="rrhh.nomina"><PagosEspeciales /></PermissionRoute></ModuleRoute></MediumRoute>} />

                {/* Usuarios — solo admin */}
                <Route path="usuarios" element={<AdminRoute><GestionUsuarios /></AdminRoute>} />
                <Route path="auditoria" element={<PermissionRoute permission="auditoria.ver"><Auditoria /></PermissionRoute>} />

                {/* Gestión de Empresas — admin + multiempresa */}
                <Route path="empresas" element={<AdminEmpresasRoute><GestionEmpresas /></AdminEmpresasRoute>} />

                {/* Centro de Ayuda — accesible para todos */}
                <Route path="ayuda" element={<AyudaSistema />} />
              </Route>

              {/* Panel super-admin SaaS — standalone, sin Layout ni AuthContext */}
              <Route path="/super-admin" element={<PanelSuperAdmin />} />

              {/* Acceso tenant: /:slug — guarda slug en localStorage y redirige a /login */}
              <Route path="/:slug" element={<AccesoTenant />} />

              <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;

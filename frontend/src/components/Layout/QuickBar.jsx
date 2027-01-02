import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// QuickBar — Barra de accesos rápidos contextual
// Muestra hasta 5 acciones relevantes según la ruta activa.
// El usuario puede navegar directamente desde aquí sin usar el sidebar.

import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import { ocultoEnPlanBasico, ocultoPorNegocioPopular } from '../../utils/sistema';
import './QuickBar.css';

// Cada entrada: { label, icon, to, permiso?, planMin?, modulo? }
// modulo: clave de configuracion_sistema que debe estar activa (p. ej. posHabilitado).
const QUICK_LINKS = {
  // Panel principal: única barra de accesos (antes había otra al pie del
  // dashboard con enlaces repetidos).
  '/dashboard': [
    { label: 'POS',            icon: '🛍️', to: '/pos',              permiso: 'pos.usar',           modulo: 'posHabilitado' },
    { label: 'Caja',           icon: '💵', to: '/caja',             permiso: 'caja.ver',           modulo: 'cajaDiariaHabilitada' },
    { escritura: true, label: 'Nueva Factura',  icon: '🧾', to: '/facturas/nueva',   permiso: 'facturacion.emitir', modulo: 'facturacionHabilitada' },
    { escritura: true, label: 'Nota de Venta',  icon: '🗒️', to: '/notas-venta/nueva', permiso: 'notasVenta.gestionar' },
    { escritura: true, label: 'Nueva Compra',   icon: '🛒', to: '/compras/nueva',    permiso: 'compras.gestionar',  modulo: 'comprasHabilitadas' },
    { label: 'Clientes',       icon: '👤', to: '/clientes',          permiso: 'clientes.gestionar' },
    { label: 'Estadísticas',   icon: '📈', to: '/estadisticas',     permiso: 'estadisticas.ver' },
    { label: 'Buzón SRI',      icon: '📥', to: '/buzon',            permiso: 'compras.gestionar',  planMin: 'medium' },
  ],
  '/facturas': [
    { escritura: true, label: 'Nueva Factura',    icon: '➕', to: '/facturas/nueva',    permiso: 'facturacion.emitir' },
    { label: 'Guía Remisión',    icon: '🚚', to: '/guias-remision',    permiso: 'facturacion.ver' },
    { label: 'Notas de Débito',  icon: '🔴', to: '/notas-debito',      permiso: 'facturacion.emitir', planMin: 'pro' },
    { label: 'Retenciones',      icon: '📋', to: '/retenciones',       permiso: 'retenciones.gestionar', planMin: 'pro' },
    { label: 'ATS',              icon: '📁', to: '/ats',               permiso: 'tributario.reportes',   planMin: 'pro' },
  ],
  '/compras': [
    { escritura: true, label: 'Nueva Compra',     icon: '➕', to: '/compras/nueva',     permiso: 'compras.gestionar' },
    { label: 'Proveedores',      icon: '🏬', to: '/proveedores',       permiso: 'compras.gestionar' },
    { label: 'Buzón SRI',        icon: '📥', to: '/buzon',             permiso: 'compras.gestionar' },
    { label: 'Liquidaciones',    icon: '📄', to: '/liquidaciones',     permiso: 'liquidaciones.gestionar', planMin: 'pro' },
    { label: 'Retenciones',      icon: '📋', to: '/retenciones',       permiso: 'retenciones.gestionar',   planMin: 'pro' },
  ],
  '/notas-venta': [
    { escritura: true, label: 'Nueva Nota',       icon: '➕', to: '/notas-venta/nueva', permiso: 'notasVenta.gestionar' },
    { label: 'Clientes',         icon: '👤', to: '/clientes',          permiso: 'clientes.gestionar' },
    { label: 'POS',              icon: '🛍️', to: '/pos',               permiso: 'pos.usar' },
    { label: 'Productos',        icon: '📦', to: '/productos',         permiso: 'productos.ver' },
  ],
  '/clientes': [
    { escritura: true, label: 'Nuevo Cliente',    icon: '➕', to: '/clientes',          permiso: 'clientes.gestionar' },
    { escritura: true, label: 'Nueva Factura',    icon: '🧾', to: '/facturas/nueva',    permiso: 'facturacion.emitir' },
    { escritura: true, label: 'Nota de Venta',    icon: '🗒️', to: '/notas-venta/nueva', permiso: 'notasVenta.gestionar' },
    { label: 'Hub Financiero',   icon: '📊', to: '/finanzas',          permiso: 'facturacion.ver',    planMin: 'medium' },
  ],
  '/proveedores': [
    { escritura: true, label: 'Nueva Compra',     icon: '➕', to: '/compras/nueva',     permiso: 'compras.gestionar' },
    { label: 'Compras',          icon: '🛒', to: '/compras',           permiso: 'compras.gestionar' },
    { label: 'Buzón SRI',        icon: '📥', to: '/buzon',             permiso: 'compras.gestionar' },
  ],
  '/productos': [
    { escritura: true, label: 'Nuevo Producto',   icon: '➕', to: '/productos',         permiso: 'productos.gestionar' },
    { label: 'Inventario',       icon: '📚', to: '/inventario',        permiso: 'inventario.ver' },
    { label: 'POS',              icon: '🛍️', to: '/pos',               permiso: 'pos.usar' },
  ],
  '/inventario': [
    { label: 'Productos',        icon: '📦', to: '/productos',         permiso: 'productos.ver' },
    { label: 'POS',              icon: '🛍️', to: '/pos',               permiso: 'pos.usar' },
    { escritura: true, label: 'Nuevo Producto',   icon: '➕', to: '/productos',         permiso: 'productos.gestionar' },
    { label: 'Bajas',            icon: '🗑️', to: '/inventario/bajas',  permiso: 'inventario.ver' },
  ],
  '/retenciones': [
    { escritura: true, label: 'Nueva Retención',  icon: '➕', to: '/retenciones/nueva', permiso: 'retenciones.gestionar' },
    { label: 'Facturas',         icon: '🧾', to: '/facturas',          permiso: 'facturacion.ver' },
    { label: 'ATS',              icon: '📁', to: '/ats',               permiso: 'tributario.reportes' },
    { label: 'Declaraciones',    icon: '🏛️', to: '/declaraciones',     permiso: 'tributario.reportes' },
  ],
  '/contabilidad': [
    { escritura: true, label: 'Nuevo Asiento',    icon: '➕', to: '/contabilidad',      permiso: 'contabilidad.gestionar' },
    { label: 'Bancos',           icon: '🏦', to: '/bancos',             permiso: 'bancos.ver', planMin: 'medium' },
    { label: 'Reportes',         icon: '📈', to: '/reportes-tributarios', permiso: 'tributario.reportes' },
    { label: 'Declaraciones',    icon: '🏛️', to: '/declaraciones',      permiso: 'tributario.reportes' },
  ],
  '/bancos': [
    { label: 'Contabilidad',     icon: '💼', to: '/contabilidad',       permiso: 'contabilidad.ver', planMin: 'pro' },
    { label: 'Compras',          icon: '🛒', to: '/compras',            permiso: 'compras.gestionar' },
    { label: 'Proveedores',      icon: '🏬', to: '/proveedores',        permiso: 'compras.gestionar' },
  ],
  '/buzon': [
    { label: 'Compras',          icon: '🛒', to: '/compras',           permiso: 'compras.gestionar' },
    { label: 'Retenciones',      icon: '📋', to: '/retenciones',       permiso: 'retenciones.gestionar', planMin: 'pro' },
    { label: 'Proveedores',      icon: '🏬', to: '/proveedores',       permiso: 'compras.gestionar' },
  ],
};

// Mapa de nivel mínimo de plan a peso numérico
const PLAN_PESO = { lite: 0, medium: 1, pro: 2 };

export default function QuickBar() {
  const { pathname } = useLocation();
  const navigate    = useNavigate();
  const { usuario, esLite, esMedium, sistema } = useAuth();

  // Buscar el prefijo más largo que coincida
  const baseKey = Object.keys(QUICK_LINKS)
    .filter((k) => pathname === k || pathname.startsWith(k + '/') || pathname.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];

  if (!baseKey) return null;

  const planPeso = esLite ? 0 : esMedium ? 1 : 2;

  const links = (QUICK_LINKS[baseKey] || []).filter((l) => {
    if (l.permiso && !tienePermiso(usuario?.rol, l.permiso, usuario?.permisosExtra)) return false;
    if (l.planMin && PLAN_PESO[l.planMin] > planPeso) return false;
    if (l.modulo && !sistema?.[l.modulo]) return false;
    if (ocultoPorNegocioPopular(l.to, sistema)) return false;
    if (ocultoEnPlanBasico(l.to, sistema)) return false;
    return true;
  });

  if (links.length === 0) return null;

  return (
    <nav className="quickbar" aria-label="Acciones rápidas">
      <span className="quickbar-label">Accesos rápidos</span>
      {/* En el celular, una lista en lugar de botones que se deslizan. */}
      <select className="quickbar-lista" aria-label="Accesos rápidos" value=""
        onChange={(e) => { const l = links[Number(e.target.value)]; if (l) navigate(l.to); }}>
        <option value="" disabled>Ir a…</option>
        {links.map((l, i) => <option key={`${l.to}-${l.label}`} value={i}>{l.icon} {l.label}</option>)}
      </select>
      {links.map((l) => (
        <AccionEscritura escritura={l.escritura === true}
          key={`${l.to}-${l.label}`}
          className="quickbar-btn"
          onClick={() => navigate(l.to)}
          title={l.label}
        >
          <span className="quickbar-icon">{l.icon}</span>
          {l.label}
        </AccionEscritura>
      ))}
    </nav>
  );
}

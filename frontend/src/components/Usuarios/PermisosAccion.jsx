import './PermisosAccion.css';

const MODULOS = [
  ['facturas', 'Facturas'], ['notas-venta', 'Notas de venta'], ['proformas', 'Proformas'], ['productos', 'Productos'],
  ['inventario', 'Inventario'], ['clientes', 'Clientes'], ['proveedores', 'Proveedores'], ['compras', 'Compras'],
  ['ordenes-compra', 'Órdenes de compra'], ['bancos', 'Bancos'], ['cxc', 'Cuentas por cobrar'], ['cxp', 'Cuentas por pagar'],
  ['caja', 'Caja'], ['contabilidad', 'Contabilidad'],
];
const ACCIONES = [['ver', 'Ver'], ['crear', 'Crear'], ['editar', 'Editar'], ['anular', 'Anular'], ['aprobar', 'Aprobar'], ['exportar', 'Exportar']];

// Un módulo sin limitar no se guarda: el usuario conserva lo que permite su rol.
export default function PermisosAccion({ valor = {}, onChange }) {
  const limitar = (modulo, si) => {
    const copia = { ...valor };
    if (si) copia[modulo] = ACCIONES.map(([a]) => a); else delete copia[modulo];
    onChange(copia);
  };
  const marcar = (modulo, accion, si) => onChange({
    ...valor,
    [modulo]: si ? [...valor[modulo], accion] : valor[modulo].filter((a) => a !== accion),
  });
  const limitados = Object.keys(valor).length;

  return (
    <details className="usu-field full permisos-accion">
      <summary>Permisos por acción (modo de prueba){limitados > 0 ? ` · ${limitados} módulo(s) limitado(s)` : ''}</summary>
      <p>Todavía no bloquea nada: lo que se habría denegado queda anotado en Auditoría, con la acción «SE_HABRIA_DENEGADO».</p>
      {MODULOS.map(([modulo, nombre]) => (
        <div key={modulo} className="permisos-accion-fila">
          <label className="permisos-accion-modulo">
            <input type="checkbox" checked={Boolean(valor[modulo])} onChange={(e) => limitar(modulo, e.target.checked)} /> Limitar {nombre}
          </label>
          {valor[modulo] && (
            <div className="permisos-accion-lista">
              {ACCIONES.map(([accion, etiqueta]) => (
                <label key={accion}>
                  <input type="checkbox" checked={valor[modulo].includes(accion)} onChange={(e) => marcar(modulo, accion, e.target.checked)} /> {etiqueta}
                </label>
              ))}
            </div>
          )}
        </div>
      ))}
    </details>
  );
}

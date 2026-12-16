// Aviso "No se encontró el producto" con un botón para crearlo con ese código.
// Abre Productos en otra pestaña para no perder la venta o compra en curso.
import toast from 'react-hot-toast';
import { urlCrearProducto } from './lectorProducto';

export function avisarProductoNoEncontrado(codigo) {
  toast.error((t) => (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span>No se encontró un producto con el código <strong>{codigo}</strong>.</span>
      <button
        type="button"
        style={{
          alignSelf: 'flex-start', border: '1px solid #7c3aed', background: '#7c3aed', color: '#fff',
          borderRadius: 8, padding: '4px 10px', fontWeight: 600, cursor: 'pointer',
        }}
        onClick={() => {
          // noopener: la pestaña nueva no copia la vinculación del celular de esta.
          window.open(urlCrearProducto(codigo), '_blank', 'noopener');
          toast.dismiss(t.id);
        }}
      >
        + Crear producto con este código
      </button>
    </span>
  ), { duration: 9000 });
}

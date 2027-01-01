import { useState } from 'react';
import { filasVisibles } from '../../utils/arbolCuentas';

// Cuentas desplegables: se tocan para ver sus subcuentas.
export function useArbolCuentas() {
  const [estado, setEstado] = useState({ todo: false, cambiadas: new Set() });
  const estaAbierta = (codigo) => estado.todo !== estado.cambiadas.has(codigo);
  return {
    todo: estado.todo,
    filas: (lista, mostrarTodo = false) => filasVisibles(lista, mostrarTodo ? () => true : estaAbierta),
    alternar: (codigo) => setEstado((previo) => {
      const cambiadas = new Set(previo.cambiadas);
      if (!cambiadas.delete(codigo)) cambiadas.add(codigo);
      return { ...previo, cambiadas };
    }),
    alternarTodo: () => setEstado((previo) => ({ todo: !previo.todo, cambiadas: new Set() })),
  };
}

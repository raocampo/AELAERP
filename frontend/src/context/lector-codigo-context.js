import { createContext } from 'react';

// Valor por defecto (fuera del Layout): el lector con celular no está disponible
// y registrar un manejador no hace nada.
const LectorCodigoContext = createContext({
  registrar: () => () => {},
  sesion: null,
  celularConectado: false,
  vinculando: false,
  vincular: async () => {},
  desvincular: async () => {},
  hayPantallaLectora: false,
});

export default LectorCodigoContext;

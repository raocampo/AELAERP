import { useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import './EstadoCuentaAcciones.css';

/**
 * PDF, Excel y, para clientes, envío por correo del estado de cuenta.
 * `modulo`: 'cxc' o 'cxp'. Montar con `key={id}` para reiniciar al cambiar de tercero.
 */
export default function EstadoCuentaAcciones({ modulo, id, nombre, correo = '' }) {
  const { usuario, sistema } = useAuth();
  const [soloConSaldo, setSoloConSaldo] = useState(false);
  const [escrito, setEscrito] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  if (sistema?.planBasico !== false) return null;

  const campo = modulo === 'cxc' ? 'clienteId' : 'proveedorId';
  const puedeEnviar = modulo === 'cxc' && tienePermiso(usuario?.rol, 'cxc.gestionar', usuario?.permisosExtra);
  const destinatario = escrito ?? correo;

  const descargar = async (formato) => {
    setOcupado(true);
    try {
      const { data } = await api.get(`/${modulo}/reporte/estado-cuenta/exportar`, {
        params: { [campo]: id, formato, ...(soloConSaldo ? { soloConSaldo: '1' } : {}) },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(data);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `estado-cuenta-${nombre}.${formato}`.replace(/[\\/:*?"<>|]+/g, '-');
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error('No se pudo generar el estado de cuenta.');
    } finally {
      setOcupado(false);
    }
  };

  const enviar = async (e) => {
    e.preventDefault();
    const email = destinatario.trim();
    if (!window.confirm(`Se enviará el estado de cuenta de ${nombre} a:\n${email}\n¿Confirma el envío?`)) return;
    setOcupado(true);
    try {
      const { data } = await api.post('/cxc/reporte/estado-cuenta/enviar', { clienteId: id, email, soloConSaldo, confirmado: true });
      toast.success(data.mensaje);
      setEnviando(false);
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo enviar el estado de cuenta.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="ec-acciones">
      <div className="ec-acciones-fila">
        <select aria-label="Documentos a incluir" value={soloConSaldo ? 'saldo' : 'todo'} onChange={(e) => setSoloConSaldo(e.target.value === 'saldo')}>
          <option value="todo">Todos los documentos</option>
          <option value="saldo">Solo con saldo</option>
        </select>
        <button type="button" className="btn-secondary" disabled={ocupado} onClick={() => descargar('pdf')}>PDF</button>
        <button type="button" className="btn-secondary" disabled={ocupado} onClick={() => descargar('xlsx')}>Excel</button>
        {puedeEnviar && (
          <AccionEscritura type="button" className="btn-secondary" disabled={ocupado} onClick={() => setEnviando((v) => !v)}>
            {enviando ? 'Cancelar envío' : 'Enviar por correo'}
          </AccionEscritura>
        )}
      </div>
      {enviando && (
        <form className="ec-acciones-fila" onSubmit={enviar}>
          <input type="email" required aria-label="Correo del destinatario" placeholder="correo@cliente.com" value={destinatario} onChange={(e) => setEscrito(e.target.value)} />
          <AccionEscritura type="submit" className="btn-primary" disabled={ocupado}>Enviar</AccionEscritura>
        </form>
      )}
    </div>
  );
}

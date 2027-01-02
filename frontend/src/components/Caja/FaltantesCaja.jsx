import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { tienePermiso } from '../../utils/roles';
import { formatFechaCorta } from '../../utils/fecha';
import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
import './Arqueo.css';

const dinero = (v) => `$${Number(v).toFixed(2)}`;
const FORMAS = { EFECTIVO: 'Efectivo', ROL: 'Descuento en rol' };

/**
 * Faltantes por cobrar al responsable de cada caja y sobrantes registrados.
 * Un faltante solo desaparece al registrar su pago. `soloAviso` muestra el
 * resumen con un enlace a Caja Diaria.
 */
export default function FaltantesCaja({ soloAviso = false, version = 0, onCambio }) {
  const { usuario } = useAuth();
  const puedeCobrar = tienePermiso(usuario?.rol, 'contabilidad.gestionar', usuario?.permisosExtra);
  const [datos, setDatos] = useState({ faltantes: [], sobrantes: [] });
  const [abierto, setAbierto] = useState(null);
  const [pago, setPago] = useState({ forma: 'EFECTIVO', monto: '', respaldo: '' });
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get('/caja/faltantes');
      setDatos(data.data);
    } catch { /* El aviso es complementario: la pantalla sigue funcionando. */ }
  }, []);
  useEffect(() => { cargar(); }, [cargar, version]);

  const elegir = (f) => {
    setAbierto(abierto === f.id ? null : f.id);
    setPago({ forma: 'EFECTIVO', monto: f.saldo.toFixed(2), respaldo: '' });
  };

  const registrar = async (e, f) => {
    e.preventDefault();
    setGuardando(true);
    try {
      const { data } = await api.post(`/caja/faltantes/${f.id}/pagos`, pago);
      toast.success(data.data.saldo ? `Pago registrado. Quedan ${dinero(data.data.saldo)}.` : 'Faltante pagado.');
      setAbierto(null);
      await cargar();
      onCambio?.();
    } catch (error) {
      toast.error(error.response?.data?.mensaje || 'No se pudo registrar el pago.');
    } finally {
      setGuardando(false);
    }
  };

  const { faltantes, sobrantes } = datos;
  const total = faltantes.reduce((s, f) => s + f.saldo, 0);
  if (soloAviso) {
    if (!faltantes.length) return null;
    return (
      <div className="arqueo-aviso" role="alert">
        <strong>Faltantes de caja por cobrar: {dinero(total)}</strong>
        <span>{faltantes.slice(0, 3).map((f) => `${formatFechaCorta(f.fechaOperacion)} · ${f.responsable}: ${dinero(f.saldo)}`).join(' — ')}</span>
        <Link to="/caja">Ver en Caja Diaria</Link>
      </div>
    );
  }

  return (
    <>
      {faltantes.length > 0 && (
        <section className="arqueo-aviso" role="alert">
          <strong>Faltantes por cobrar: {dinero(total)}</strong>
          {faltantes.map((f) => (
            <div key={f.id} className="arqueo-pendiente">
              <div className="arqueo-pendiente-fila">
                <span>
                  {formatFechaCorta(f.fechaOperacion)} · {f.nombreCaja} · {f.responsable} · debe {dinero(f.saldo)}
                  {f.saldo < f.monto ? ` de ${dinero(f.monto)}` : ''}
                </span>
                {puedeCobrar && (
                  <button type="button" className="btn-secondary" onClick={() => elegir(f)}>
                    {abierto === f.id ? 'Cancelar' : 'Registrar pago'}
                  </button>
                )}
              </div>
              {abierto === f.id && (
                <form onSubmit={(e) => registrar(e, f)}>
                  <label className="arqueo-campo">
                    <span>Forma de pago</span>
                    <select value={pago.forma} onChange={(e) => setPago((p) => ({ ...p, forma: e.target.value }))}>
                      {Object.entries(FORMAS).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
                    </select>
                  </label>
                  <label className="arqueo-campo">
                    <span>Monto</span>
                    <input type="number" min="0.01" max={f.saldo} step="0.01" required value={pago.monto} onChange={(e) => setPago((p) => ({ ...p, monto: e.target.value }))} />
                  </label>
                  <label className="arqueo-campo">
                    <span>{pago.forma === 'ROL' ? 'Respaldo (rol y autorización escrita)' : 'Respaldo (recibo)'}</span>
                    <input required maxLength="500" value={pago.respaldo} onChange={(e) => setPago((p) => ({ ...p, respaldo: e.target.value }))} />
                  </label>
                  <AccionEscritura type="submit" className="btn-primary" disabled={guardando}>Guardar pago</AccionEscritura>
                </form>
              )}
            </div>
          ))}
        </section>
      )}
      {sobrantes.length > 0 && (
        <details className="arqueo-sobrantes">
          <summary>Sobrantes registrados ({sobrantes.length})</summary>
          <ul>
            {sobrantes.map((s) => <li key={s.id}>{formatFechaCorta(s.fechaOperacion)} · {s.nombreCaja} · {dinero(s.monto)}</li>)}
          </ul>
        </details>
      )}
    </>
  );
}

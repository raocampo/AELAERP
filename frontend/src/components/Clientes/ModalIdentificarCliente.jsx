// Se abre cuando una venta a consumidor final supera el tope: pide la cédula o
// el RUC, busca al cliente y lo deja cargado para seguir con la venta.
import { useState } from 'react';
import api from '../../services/api';
import { tipoPorIdentificacion } from '../../utils/consumidorFinal';

const campo = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 15, marginTop: 4 };
const etiqueta = { display: 'block', fontSize: 13, color: '#475569', marginBottom: 10, textAlign: 'left' };
const boton = { padding: '10px 16px', border: 0, borderRadius: 8, fontSize: 15, fontWeight: 600, cursor: 'pointer' };
const VACIO = { razonSocial: '', direccion: '', email: '', telefono: '', clienteId: null };

export default function ModalIdentificarCliente({ mensaje, onListo, onCerrar }) {
  const [identificacion, setIdentificacion] = useState('');
  const [datos, setDatos] = useState(null); // null: todavía no se ha buscado
  const [nota, setNota] = useState('');
  const [buscando, setBuscando] = useState(false);
  const tipoId = tipoPorIdentificacion(identificacion);

  const buscar = async () => {
    if (!tipoId) return setNota('Ingrese 10 dígitos (cédula) o 13 dígitos (RUC).');
    setBuscando(true);
    setNota('');
    try {
      const { data } = await api.get(`/clientes/sri/${identificacion.trim()}`);
      const c = (data.success && data.data) || {};
      setDatos({
        razonSocial: c.razonSocial || '',
        direccion: c.direccion || '',
        email: c.email || '',
        telefono: c.telefono || '',
        clienteId: c.id || null,
      });
      if (!c.razonSocial) setNota('No se encontraron sus datos. Escriba el nombre para continuar.');
    } catch (err) {
      // Sin conexión o sin respuesta del SRI: se puede seguir escribiendo los datos.
      setDatos({ ...VACIO });
      setNota(err.response?.data?.mensaje || 'No se pudo consultar. Escriba los datos para continuar.');
    } finally {
      setBuscando(false);
    }
  };

  const usar = () => {
    if (!datos?.razonSocial.trim()) return setNota('Escriba el nombre o razón social.');
    onListo({ ...datos, razonSocial: datos.razonSocial.trim(), tipoId, identificacion: identificacion.trim() });
  };

  const alPulsar = (accion) => (e) => {
    if (e.key === 'Enter') { e.preventDefault(); accion(); }
    if (e.key === 'Escape') onCerrar();
  };

  const entrada = (nombre, texto, tipo = 'text') => (
    <label style={etiqueta}>
      {texto}
      <input style={campo} type={tipo} value={datos[nombre]}
        onChange={(e) => setDatos({ ...datos, [nombre]: e.target.value })}
        onKeyDown={alPulsar(usar)} />
    </label>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label="Identificar al cliente"
      style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 14, padding: 22, width: '100%', maxWidth: 440, maxHeight: '92vh', overflowY: 'auto' }}>
        <h2 style={{ margin: '0 0 6px', fontSize: 19, color: '#192C4A' }}>Identifique al cliente</h2>
        <p style={{ margin: '0 0 14px', fontSize: 14, color: '#b45309' }}>{mensaje}</p>

        <label style={etiqueta}>
          Cédula o RUC
          <div style={{ display: 'flex', gap: 8 }}>
            <input style={campo} inputMode="numeric" maxLength={13} autoFocus value={identificacion}
              onChange={(e) => { setIdentificacion(e.target.value.replace(/\D/g, '')); setDatos(null); setNota(''); }}
              onKeyDown={alPulsar(buscar)} />
            <button type="button" onClick={buscar} disabled={buscando}
              style={{ ...boton, marginTop: 4, background: '#192C4A', color: '#fff' }}>
              {buscando ? '…' : 'Buscar'}
            </button>
          </div>
        </label>

        {nota && <p role="status" style={{ margin: '0 0 10px', fontSize: 13, color: '#b45309' }}>{nota}</p>}

        {datos && (
          <>
            {entrada('razonSocial', 'Nombre o razón social *')}
            {entrada('email', 'Correo (para enviar el comprobante)', 'email')}
            {entrada('telefono', 'Teléfono')}
            {entrada('direccion', 'Dirección')}
          </>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          <button type="button" onClick={onCerrar} style={{ ...boton, flex: 1, background: '#f1f5f9', color: '#475569' }}>Cancelar</button>
          <button type="button" onClick={usar} disabled={!datos}
            style={{ ...boton, flex: 2, background: datos ? '#15803d' : '#cbd5e1', color: '#fff' }}>
            Usar este cliente
          </button>
        </div>
      </div>
    </div>
  );
}

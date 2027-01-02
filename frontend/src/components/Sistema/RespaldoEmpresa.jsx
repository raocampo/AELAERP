import { useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { hoyLocal } from '../../utils/fecha';

export default function RespaldoEmpresa() {
  const [ocupado, setOcupado] = useState(false);
  const descargar = async () => {
    setOcupado(true);
    try {
      const r = await api.get('/respaldo', { responseType: 'blob', timeout: 120000 });
      const url = URL.createObjectURL(r.data);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `respaldo-${hoyLocal()}.zip`;
      enlace.click();
      URL.revokeObjectURL(url);
      toast.success('Respaldo descargado.');
    } catch {
      toast.error('No se pudo generar el respaldo.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 16, margin: '12px 0', maxWidth: 640 }}>
      <h3 style={{ margin: '0 0 6px' }}>Respaldo de la empresa</h3>
      <p style={{ margin: '0 0 10px', color: '#64748b', fontSize: '0.88rem' }}>
        Descarga un ZIP con los datos de esta empresa. No incluye contraseñas ni la firma electrónica. Guárdelo en un lugar seguro: contiene información de sus clientes.
      </p>
      <button type="button" className="btn-secondary" onClick={descargar} disabled={ocupado}>
        {ocupado ? 'Preparando…' : 'Descargar respaldo'}
      </button>
    </div>
  );
}

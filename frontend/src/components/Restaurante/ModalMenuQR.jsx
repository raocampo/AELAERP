// Ventana con el código QR del menú digital (general o de una mesa).
// Se usa en Mesas y en Menú digital.
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { useAuth } from '../../context/useAuth';
import './Restaurante.css';

// locales: sucursales del restaurante (si no se pasan, se consultan). Con más
// de uno, el QR general puede ser el de un local (?local=<id>): muestra solo
// sus platos. El QR de una mesa ya lleva su local (lo resuelve el servidor).
export default function ModalMenuQR({ mesa, onClose, locales: localesProp, localInicial = '' }) {
  const { empresa } = useAuth();
  const [qrUrl, setQrUrl] = useState(null);
  const [urlPublica, setUrlPublica] = useState('');
  const [locales, setLocales] = useState(localesProp || []);
  const [local, setLocal] = useState(localInicial ? String(localInicial) : '');

  useEffect(() => {
    if (localesProp || mesa) return;
    api.get('/mesas/locales').then((r) => setLocales(r.data?.data || [])).catch(() => {});
  }, [localesProp, mesa]);

  useEffect(() => {
    // Sin slug (monoinstancia — Railway dedicado por cliente, sin SaaS
    // multi-tenant) la ruta es /menu/:empresaId a secas; con slug real
    // (SaaS) es /menu/:slug/:empresaId. Ver App.jsx — un slug vacío en el
    // path produce /menu//1, que no matchea ninguna ruta.
    // Con `mesa` (QR impreso para UNA mesa en particular) se agrega
    // ?mesa=<id> — MenuPublico.jsx lo usa para mostrar el botón "Llamar al
    // mesero" ya sabiendo de qué mesa viene, sin que el cliente tenga que
    // escribir el número a mano.
    const slug = localStorage.getItem('aela_tenant_slug') || '';
    const base = `${window.location.origin}/menu/${slug ? `${slug}/` : ''}${empresa?.id}`;
    const publica = mesa ? `${base}?mesa=${mesa.id}` : local ? `${base}?local=${local}` : base;
    setUrlPublica(publica);

    let objectUrl = null;
    api.get('/mesas/menu/qr', { params: { url: publica }, responseType: 'blob' })
      .then((res) => {
        objectUrl = URL.createObjectURL(res.data);
        setQrUrl(objectUrl);
      })
      .catch(() => toast.error('No se pudo generar el código QR'));

    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [empresa?.id, mesa, local]);

  const copiarUrl = () => {
    navigator.clipboard?.writeText(urlPublica);
    toast.success('Enlace copiado');
  };

  return (
    <div className="rest-modal-overlay">
      <div className="rest-modal" onClick={(e) => e.stopPropagation()}>
        <h2>📋 Menú Digital{mesa ? ` — ${mesa.nombre}` : ''}{mesa?.sucursal?.nombre ? ` (${mesa.sucursal.nombre})` : ''}</h2>
        <p style={{ color: '#64748b', fontSize: '.85rem', marginTop: -8 }}>
          {mesa
            ? `Imprima este código y péguelo en ${mesa.nombre} — el cliente ve el menú y puede llamar al mesero desde ahí, sin instalar nada.`
            : 'Imprima este código y péguelo en las mesas — sus clientes lo escanean con la cámara de su celular y ven el menú al instante, sin instalar nada.'}
        </p>
        {!mesa && locales.length > 1 && (
          <label className="rest-qr-local">
            <span>Menú de</span>
            <select value={local} onChange={(e) => setLocal(e.target.value)}>
              <option value="">Todos los locales (menú general)</option>
              {locales.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}
            </select>
          </label>
        )}
        {qrUrl ? (
          <img src={qrUrl} alt="QR del menú digital" style={{ display: 'block', margin: '0 auto', width: 220, height: 220 }} />
        ) : (
          <div className="rest-empty">Generando código QR...</div>
        )}
        <label style={{ marginTop: 12 }}>
          <span style={{ fontSize: '.8rem', color: '#64748b', fontWeight: 600 }}>Enlace del menú</span>
          <input value={urlPublica} readOnly onClick={(e) => e.target.select()} style={{ width: '100%', marginTop: 4 }} />
        </label>
        <div className="rest-form-actions">
          <button type="button" className="btn-secondary" onClick={copiarUrl}>Copiar enlace</button>
          {urlPublica && (
            <a href={urlPublica} target="_blank" rel="noreferrer" className="btn-secondary" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
              Ver menú
            </a>
          )}
          {qrUrl && (
            <a href={qrUrl} download="menu-qr.png" className="btn-primary" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
              Descargar QR
            </a>
          )}
          <button type="button" className="btn-secondary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

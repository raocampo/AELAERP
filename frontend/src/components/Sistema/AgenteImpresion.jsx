// ====================================
// AgenteImpresion — instalar y vigilar el Agente de impresión
// ====================================
// El servidor de AELA está en internet y no puede llegar a una impresora con
// IP del local (192.168.x.x). El agente es un programa pequeño que corre en
// un computador del local, recoge los tickets y los envía a la impresora.
// Con el agente conectado, cualquier equipo (PC, tablet o celular, web o app)
// imprime en la impresora de red. Ver backend/utils/agenteImpresion.js.
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';

const SERVIDOR_POR_DEFECTO = 'https://aelaerp-production.up.railway.app/api';
const ARCHIVO_AGENTE = '/agente-impresion/aela-agente-impresion.cjs';
const ARCHIVO_BAT = '/agente-impresion/iniciar-agente-windows.bat';

function haceCuanto(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  return new Date(iso).toLocaleString();
}

export default function AgenteImpresion({ ip, puerto, puedeConfigurar }) {
  const [estado, setEstado] = useState(null);
  const [claveNueva, setClaveNueva] = useState(null); // { clave, servidor }
  const [trabajando, setTrabajando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get('/agente-impresion/estado');
      setEstado(data.data);
    } catch {
      setEstado((e) => e || { configurado: false, conectado: false });
    }
  }, []);

  useEffect(() => {
    cargar();
    const id = setInterval(cargar, 10000);
    return () => clearInterval(id);
  }, [cargar]);

  const generar = async () => {
    if (estado?.configurado && !window.confirm('Se generará una clave nueva y el agente instalado con la clave anterior dejará de funcionar. ¿Continuar?')) return;
    setTrabajando(true);
    try {
      const { data } = await api.post('/agente-impresion/clave');
      setClaveNueva(data.data);
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo generar la clave');
    } finally {
      setTrabajando(false);
    }
  };

  const revocar = async () => {
    if (!window.confirm('El agente dejará de imprimir hasta que genere una clave nueva. ¿Revocar la clave?')) return;
    setTrabajando(true);
    try {
      await api.delete('/agente-impresion/clave');
      setClaveNueva(null);
      toast.success('Clave revocada');
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo revocar la clave');
    } finally {
      setTrabajando(false);
    }
  };

  const probar = async () => {
    setTrabajando(true);
    try {
      const { data } = await api.post('/agente-impresion/prueba', { ip, puerto });
      toast.success(data.mensaje || 'Ticket de prueba enviado');
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo imprimir la prueba');
    } finally {
      setTrabajando(false);
    }
  };

  const comando = claveNueva
    ? `node aela-agente-impresion.cjs --clave ${claveNueva.clave}${claveNueva.servidor && claveNueva.servidor !== SERVIDOR_POR_DEFECTO ? ` --servidor ${claveNueva.servidor}` : ''}`
    : '';

  const copiar = async (texto) => {
    try { await navigator.clipboard.writeText(texto); toast.success('Copiado'); } catch { toast.error('No se pudo copiar; selecciónelo y cópielo a mano'); }
  };

  return (
    <div className="syscfg-subsection syscfg-agente">
      <h3>Agente de impresión (impresora de red desde cualquier equipo)</h3>
      <p className="syscfg-note">
        AELA funciona en internet y no puede llegar directamente a una impresora con IP del local
        (por ejemplo 192.168.1.100). Instale el agente en <strong>un computador del local que quede encendido</strong>:
        desde ese momento cualquier computador, tablet o celular de AELA —web o app— imprime en la impresora de red.
      </p>

      <div className="syscfg-agente-estado">
        {!estado ? (
          <span className="syscfg-badge">Consultando…</span>
        ) : estado.conectado ? (
          <span className="syscfg-badge on">
            ● Conectado{estado.equipo ? ` en ${estado.equipo}` : ''}{estado.version ? ` · v${estado.version}` : ''}
          </span>
        ) : estado.configurado ? (
          <span className="syscfg-badge off">
            ● No conectado{estado.ultimaSenal ? ` (última señal ${haceCuanto(estado.ultimaSenal)})` : ' (nunca se ha conectado)'}
          </span>
        ) : (
          <span className="syscfg-badge off">Sin instalar</span>
        )}
      </div>

      <ol className="syscfg-agente-pasos">
        <li>
          En el computador del local instale <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a> (versión LTS).
        </li>
        <li>
          Descargue el agente en una misma carpeta:{' '}
          <a href={ARCHIVO_AGENTE} download>aela-agente-impresion.cjs</a>
          {' '}y, para Windows,{' '}
          <a href={ARCHIVO_BAT} download>iniciar-agente-windows.bat</a>.
        </li>
        <li>Genere la clave y ejecute el comando que aparece, en una ventana de comandos abierta en esa carpeta.</li>
        <li>
          Las siguientes veces basta con abrir <code>iniciar-agente-windows.bat</code>. Para que arranque solo,
          ponga un acceso directo en la carpeta de inicio de Windows (<code>shell:startup</code>).
        </li>
      </ol>

      {claveNueva && (
        <div className="syscfg-agente-clave">
          <strong>Clave nueva — cópiela ahora, no se volverá a mostrar:</strong>
          <code>{comando}</code>
          <button type="button" className="btn-secondary" onClick={() => copiar(comando)}>📋 Copiar comando</button>
        </div>
      )}

      <div className="syscfg-inline-actions">
        {puedeConfigurar && (
          <button type="button" className="btn-secondary" onClick={generar} disabled={trabajando}>
            🔑 {estado?.configurado ? 'Generar clave nueva' : 'Generar clave del agente'}
          </button>
        )}
        {estado?.conectado && (
          <button type="button" className="btn-secondary" onClick={probar} disabled={trabajando || !ip}>
            🖨️ Imprimir prueba por el agente
          </button>
        )}
        {puedeConfigurar && estado?.configurado && (
          <button type="button" className="btn-secondary" onClick={revocar} disabled={trabajando}>
            Revocar clave
          </button>
        )}
      </div>
    </div>
  );
}

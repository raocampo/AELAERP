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
// El .exe (Windows, con Node adentro) lo arma y publica el flujo de GitHub
// .github/workflows/agente-impresion.yml en cada cambio del agente.
export const DESCARGA_EXE = 'https://github.com/raocampo/AELAERP/releases/download/agente-impresion/aela-agente-impresion.exe';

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

  const servidorExtra = claveNueva?.servidor && claveNueva.servidor !== SERVIDOR_POR_DEFECTO ? ` --servidor ${claveNueva.servidor}` : '';
  const comando = claveNueva ? `node aela-agente-impresion.cjs --clave ${claveNueva.clave}${servidorExtra}` : '';
  const comandoExe = claveNueva && servidorExtra ? `aela-agente-impresion.exe --clave ${claveNueva.clave}${servidorExtra}` : '';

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
          En el computador del local (Windows) descargue{' '}
          <a href={DESCARGA_EXE} target="_blank" rel="noreferrer"><strong>aela-agente-impresion.exe</strong></a>
          {' '}y guárdelo en una carpeta fija (por ejemplo <code>Documentos\AELA</code>). No hace falta instalar nada más.
        </li>
        <li>Genere la clave aquí abajo y cópiela.</li>
        <li>
          Abra el programa con doble clic y pegue la clave. Responda «S» para que arranque solo cada vez que se encienda
          el computador. Deje la ventana abierta (puede minimizarla).
        </li>
        <li className="syscfg-note">
          Si Windows muestra «Windows protegió su PC», elija <em>Más información → Ejecutar de todas formas</em>
          (el programa aún no tiene firma digital). En Mac o Linux use{' '}
          <a href={ARCHIVO_AGENTE} download>aela-agente-impresion.cjs</a> con{' '}
          <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a> y el comando que aparece con la clave.
        </li>
      </ol>

      {claveNueva && (
        <div className="syscfg-agente-clave">
          <strong>Clave nueva — cópiela ahora, no se volverá a mostrar:</strong>
          <code>{claveNueva.clave}</code>
          <button type="button" className="btn-secondary" onClick={() => copiar(claveNueva.clave)}>📋 Copiar clave</button>
          {comandoExe && (
            <>
              <span className="syscfg-note">Este servidor no es el de producción: abra el .exe desde una ventana de comandos con:</span>
              <code>{comandoExe}</code>
            </>
          )}
          <span className="syscfg-note">Mac o Linux (con Node.js):</span>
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

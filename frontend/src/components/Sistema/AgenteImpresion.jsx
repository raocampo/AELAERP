import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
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
// Mac y Linux usan el .cjs con Node.js 18+ (página oficial de descargas).
const DESCARGA_NODE = 'https://nodejs.org/es/download';

const SISTEMAS = [
  { id: 'windows', icono: '🪟', label: 'Windows' },
  { id: 'mac', icono: '🍎', label: 'macOS' },
  { id: 'linux', icono: '🐧', label: 'Linux' },
];

function detectarSistema() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (/Mac OS X|Macintosh/i.test(ua) && !/iPhone|iPad/i.test(ua)) return 'mac';
  if (/Linux/i.test(ua) && !/Android/i.test(ua)) return 'linux';
  return 'windows';
}

function haceCuanto(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  return new Date(iso).toLocaleString();
}

const copiar = async (texto) => {
  try { await navigator.clipboard.writeText(texto); toast.success('Copiado'); } catch { toast.error('No se pudo copiar; selecciónelo y cópielo a mano'); }
};

function Comando({ texto }) {
  return (
    <div className="syscfg-comando">
      <pre>{texto}</pre>
      <button type="button" className="btn-secondary" onClick={() => copiar(texto)}>📋 Copiar</button>
    </div>
  );
}

export default function AgenteImpresion({ ip, puerto, puedeConfigurar, onEstado }) {
  const [estado, setEstado] = useState(null);
  const [claveNueva, setClaveNueva] = useState(null); // { clave, servidor }
  const [trabajando, setTrabajando] = useState(false);
  const soDetectado = detectarSistema();
  const [so, setSo] = useState(soDetectado);

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get('/agente-impresion/estado');
      setEstado(data.data);
    } catch {
      setEstado((e) => e || { configurado: false, conectado: false });
    }
  }, []);

  // Avisa el estado a quien lo muestre (menú de Utilitarios).
  useEffect(() => { onEstado?.(estado); }, [estado, onEstado]);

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
  const clave = claveNueva?.clave || 'aimp.SU-CLAVE';
  const comandoNode = `node aela-agente-impresion.cjs --clave ${clave}${servidorExtra}`;
  const comandoExe = claveNueva && servidorExtra ? `aela-agente-impresion.exe --clave ${claveNueva.clave}${servidorExtra}` : '';
  const comandosMac = `mkdir -p ~/Documents/AELA && cd ~/Documents/AELA\n${comandoNode}`;
  const comandosLinux = `mkdir -p ~/AELA && cd ~/AELA\n${comandoNode}`;
  const inicioMac = "printf '#!/bin/bash\\ncd ~/Documents/AELA && node aela-agente-impresion.cjs\\n' > ~/Documents/AELA/iniciar-agente.command && chmod +x ~/Documents/AELA/iniciar-agente.command";
  // Arranque automático con un servicio de usuario de systemd (2026-12-22):
  // viene en Fedora, Ubuntu, Debian y Mint. Antes era crontab, que Fedora no
  // trae instalado (se quedaba instalando «cronie»). Se reinicia solo si se cae.
  const inicioLinux = [
    'mkdir -p ~/.config/systemd/user',
    "printf '%s\\n' '[Unit]' 'Description=AELA Agente de impresion' 'After=network-online.target' '' '[Service]' 'WorkingDirectory=%h/AELA' \"ExecStart=$(command -v node) %h/AELA/aela-agente-impresion.cjs\" 'Restart=always' 'RestartSec=10' '' '[Install]' 'WantedBy=default.target' > ~/.config/systemd/user/aela-agente.service",
    'systemctl --user daemon-reload && systemctl --user enable --now aela-agente',
    'loginctl enable-linger $USER',
  ].join('\n');
  const estadoLinux = 'systemctl --user status aela-agente';

  const pasoClave = (
    <li>
      <strong>Genere la clave</strong> con el botón «🔑 Generar clave del agente» (más abajo) y cópiela.
      {claveNueva ? ' Ya está incluida en los comandos de esta guía.' : ''}
    </li>
  );

  return (
    <div className="syscfg-agente">
      <div className="syscfg-agente-estado">
        <span className="syscfg-agente-estado-titulo">Estado del agente:</span>
        {!estado ? (
          <span className="syscfg-estado off">Consultando…</span>
        ) : estado.conectado ? (
          <span className="syscfg-estado on">
            ● Conectado{estado.equipo ? ` en ${estado.equipo}` : ''}{estado.version ? ` · v${estado.version}` : ''}
          </span>
        ) : estado.configurado ? (
          <span className="syscfg-estado off">
            ● No conectado{estado.ultimaSenal ? ` (última señal ${haceCuanto(estado.ultimaSenal)})` : ' (nunca se ha conectado)'}
          </span>
        ) : (
          <span className="syscfg-estado off">Sin instalar</span>
        )}
      </div>

      <div className="syscfg-subtabs" role="tablist" aria-label="Sistema operativo del computador del local">
        {SISTEMAS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={so === s.id}
            className={`syscfg-subtab ${so === s.id ? 'activa' : ''}`}
            onClick={() => setSo(s.id)}
          >
            <span aria-hidden="true">{s.icono}</span> {s.label}
            {s.id === soDetectado && <span className="syscfg-subtab-extra">Este equipo</span>}
          </button>
        ))}
      </div>

      {so === 'windows' && (
        <div className="syscfg-so-panel" role="tabpanel">
          <div className="syscfg-util-descargas">
            <a className="btn-primary" href={DESCARGA_EXE} target="_blank" rel="noreferrer">⬇ Descargar aela-agente-impresion.exe</a>
          </div>
          <p className="syscfg-note">Windows 10 u 11 (64 bits). Incluye todo lo necesario: no hay que instalar nada más.</p>
          <ol className="syscfg-pasos-grandes">
            <li><strong>Guarde el archivo</strong> en una carpeta fija, por ejemplo <code>Documentos\AELA</code> (no lo deje en Descargas).</li>
            {pasoClave}
            <li><strong>Ábralo con doble clic</strong> y pegue la clave. Responda «S» para que arranque solo cada vez que se encienda el computador. Deje la ventana abierta (puede minimizarla).</li>
          </ol>
          <p className="syscfg-note">
            Si Windows muestra «Windows protegió su PC», elija <em>Más información → Ejecutar de todas formas</em>{' '}
            (el programa aún no tiene firma digital).
          </p>
          {comandoExe && (
            <>
              <p className="syscfg-note">Este servidor no es el de producción: abra el .exe desde una ventana de comandos con:</p>
              <Comando texto={comandoExe} />
            </>
          )}
        </div>
      )}

      {so === 'mac' && (
        <div className="syscfg-so-panel" role="tabpanel">
          <div className="syscfg-util-descargas">
            <a className="btn-primary" href={DESCARGA_NODE} target="_blank" rel="noreferrer">⬇ 1. Node.js para macOS (LTS)</a>
            <a className="btn-primary" href={ARCHIVO_AGENTE} download>⬇ 2. aela-agente-impresion.cjs</a>
          </div>
          <p className="syscfg-note">
            En Mac el agente funciona con <strong>Node.js 18 o superior</strong>, un programa gratuito. En la página de Node.js
            elija la versión <strong>LTS</strong> y el instalador para macOS (.pkg).
          </p>
          <ol className="syscfg-pasos-grandes">
            <li><strong>Instale Node.js</strong> con el instalador descargado (siguiente, siguiente…).</li>
            <li><strong>Cree la carpeta</strong> <code>Documentos/AELA</code> y mueva allí el archivo <code>aela-agente-impresion.cjs</code>.</li>
            {pasoClave}
            <li><strong>Abra Terminal</strong> (Aplicaciones → Utilidades → Terminal) y ejecute:
              <Comando texto={comandosMac} />
              Deje la ventana abierta. Las siguientes veces basta con <code>cd ~/Documents/AELA && node aela-agente-impresion.cjs</code> (la clave queda guardada).
            </li>
            <li><strong>Opcional: arranque automático.</strong> Cree un acceso que lo inicie:
              <Comando texto={inicioMac} />
              y agréguelo en <em>Configuración del Sistema → General → Ítems de inicio</em> (botón «+», elija <code>iniciar-agente.command</code>).
            </li>
          </ol>
        </div>
      )}

      {so === 'linux' && (
        <div className="syscfg-so-panel" role="tabpanel">
          <div className="syscfg-util-descargas">
            <a className="btn-primary" href={DESCARGA_NODE} target="_blank" rel="noreferrer">⬇ 1. Node.js para Linux (LTS)</a>
            <a className="btn-primary" href={ARCHIVO_AGENTE} download>⬇ 2. aela-agente-impresion.cjs</a>
          </div>
          <p className="syscfg-note">
            En Linux el agente funciona con <strong>Node.js 18 o superior</strong>. Compruebe si ya lo tiene con <code>node -v</code>.
            En Ubuntu o Debian puede instalarlo con <code>sudo apt install nodejs</code>; si la versión es menor a 18,
            use el enlace de Node.js (versión LTS).
          </p>
          <ol className="syscfg-pasos-grandes">
            <li><strong>Instale Node.js</strong> (o compruebe que <code>node -v</code> muestre 18 o más).</li>
            <li><strong>Cree la carpeta</strong> <code>~/AELA</code> y mueva allí el archivo <code>aela-agente-impresion.cjs</code>.</li>
            {pasoClave}
            <li><strong>En una terminal</strong>, ejecute:
              <Comando texto={comandosLinux} />
              Deje la terminal abierta. Las siguientes veces basta con <code>cd ~/AELA && node aela-agente-impresion.cjs</code>.
            </li>
            <li><strong>Opcional: arranque automático</strong> al encender el equipo. Primero cierre el agente
              que dejó abierto en la terminal (Ctrl+C) y luego ejecute:
              <Comando texto={inicioLinux} />
              El agente queda funcionando en segundo plano y se reinicia solo si se cae. Para ver su estado:
              <Comando texto={estadoLinux} />
              Para quitarlo: <code>systemctl --user disable --now aela-agente</code>.
            </li>
          </ol>
        </div>
      )}

      {claveNueva && (
        <div className="syscfg-agente-clave">
          <strong>Clave nueva — cópiela ahora, no se volverá a mostrar:</strong>
          <code>{claveNueva.clave}</code>
          <button type="button" className="btn-secondary" onClick={() => copiar(claveNueva.clave)}>📋 Copiar clave</button>
        </div>
      )}

      <div className="syscfg-inline-actions">
        {puedeConfigurar && (
          <AccionEscritura type="button" className="btn-primary" onClick={generar} disabled={trabajando}>
            🔑 {estado?.configurado ? 'Generar clave nueva' : 'Generar clave del agente'}
          </AccionEscritura>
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

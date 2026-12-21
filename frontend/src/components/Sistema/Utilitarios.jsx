// ====================================
// Utilitarios — programas complementarios para que AELA funcione completo
// ====================================
// Pestaña de Configuración del sistema (2026-12-21). Reúne en un solo lugar
// lo que se descarga e instala aparte, con el mismo diseño de Módulos e
// Impresión: menú lateral con el estado de cada utilitario y un panel a todo
// lo ancho (?seccion=utilitarios&util=agente|android).
//   - Agente de impresión con guía por sistema (Windows .exe; Mac/Linux .cjs + Node.js),
//     con su clave y su estado de conexión.
//   - App AELA para Android (APK de pruebas compilado en GitHub Actions), con QR
//     para descargarla apuntando con el celular.
// Los enlaces apuntan a las versiones fijas del repositorio, que los flujos
// de GitHub Actions reemplazan en cada compilación.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import AgenteImpresion from './AgenteImpresion';

export const DESCARGA_APK = 'https://github.com/raocampo/AELAERP/releases/download/app-android/aela-app.apk';

const MENU = [
  { id: 'agente',  icono: '🖨️', label: 'Agente de impresión', desc: 'Windows, macOS y Linux' },
  { id: 'android', icono: '📱', label: 'App AELA para Android', desc: 'Celular y terminales POS' },
];

function estadoAgente(e) {
  if (!e) return { on: false, texto: '…' };
  if (e.conectado) return { on: true, texto: 'Conectado' };
  if (e.configurado) return { on: false, texto: 'Desconectado' };
  return { on: false, texto: 'Sin instalar' };
}

export default function Utilitarios({ impCfg = {} }) {
  const [params, setParams] = useSearchParams();
  const util = MENU.some((m) => m.id === params.get('util')) ? params.get('util') : MENU[0].id;
  const irA = (id) => setParams({ seccion: 'utilitarios', util: id }, { replace: true });
  const [agente, setAgente] = useState(null);
  const [qr, setQr] = useState(null);

  // La prueba del agente usa la impresora de red del POS o, si no hay, la de cocina.
  const red = impCfg.impresoraModo === 'red';
  const ip = red ? impCfg.impresoraIp : impCfg.impresoraCocinaIp;
  const puerto = red ? impCfg.impresoraPuerto : impCfg.impresoraCocinaPuerto;

  useEffect(() => {
    if (util !== 'android' || qr !== null) return undefined;
    let ignore = false;
    api.get('/configuracion-sistema/qr-app-android')
      .then((r) => { if (!ignore) setQr(r.data?.data?.qr || null); })
      .catch(() => { if (!ignore) setQr(''); });
    return () => { ignore = true; };
  }, [util, qr]);

  const estados = { agente: estadoAgente(agente), android: { on: true, texto: 'APK' } };

  return (
    <div className="syscfg-grid syscfg-grid-utilitarios">
      <nav className="syscfg-modnav" aria-label="Utilitarios">
        {MENU.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`syscfg-modnav-item ${util === m.id ? 'activa' : ''}`}
            aria-current={util === m.id ? 'page' : undefined}
            onClick={() => irA(m.id)}
          >
            <span className="syscfg-modnav-icono" aria-hidden="true">{m.icono}</span>
            <span className="syscfg-modnav-texto">
              <strong>{m.label}</strong>
              <small>{m.desc}</small>
            </span>
            <span className={`syscfg-estado ${estados[m.id].on ? 'on' : 'off'}`}>{estados[m.id].texto}</span>
          </button>
        ))}
        <p className="syscfg-modnav-nota">
          Programas que se instalan aparte para que AELA funcione completo en su local. Las descargas son siempre la
          última versión.
        </p>
      </nav>

      {/* El agente sigue montado (oculto) para que su estado se actualice en el menú. */}
      <section className="syscfg-card syscfg-modulo-panel" hidden={util !== 'agente'}>
        <h2>Agente de impresión</h2>
        <p className="syscfg-note">
          Para imprimir en las impresoras de red del local (térmica y de cocina) desde cualquier computador, tablet o
          celular. Se instala en <strong>un solo computador del local que quede encendido</strong>. Elija abajo el
          sistema de ese computador.
        </p>
        {!ip && (
          <div className="syscfg-aviso">
            <span aria-hidden="true">💡</span>
            <span>
              Primero configure la IP de la impresora en <strong>Impresión</strong> («Impresora térmica» en modo Red, o
              «Impresora de cocina»); así podrá imprimir la prueba por el agente.
            </span>
            <button type="button" className="btn-secondary" onClick={() => setParams({ seccion: 'impresion' }, { replace: true })}>
              🖨️ Ir a Impresión
            </button>
          </div>
        )}
        <AgenteImpresion ip={ip} puerto={puerto} puedeConfigurar onEstado={setAgente} />
      </section>

      {util === 'android' && (
        <section className="syscfg-card syscfg-modulo-panel">
          <h2>App AELA para Android</h2>
          <p className="syscfg-note">
            POS, inventario, facturas, mesas, taller y vendedor desde el celular o la terminal (Sunmi, Zebra). Imprime en
            impresoras Bluetooth, de red o la interna de la terminal, y lee códigos con la cámara o el lector.
          </p>
          <div className="syscfg-apk">
            <div className="syscfg-apk-qr">
              {qr ? <img src={qr} alt="Código QR para descargar la app AELA para Android" width="200" height="200" /> : <span className="syscfg-note">{qr === null ? 'Generando QR…' : 'No se pudo generar el QR: use el botón «Descargar APK» desde el celular.'}</span>}
              <small>Apunte la cámara del celular aquí</small>
            </div>
            <div>
              <div className="syscfg-util-descargas">
                <a className="btn-primary" href={DESCARGA_APK} target="_blank" rel="noreferrer">⬇ Descargar APK</a>
              </div>
              <ol className="syscfg-pasos-grandes">
                <li><strong>Escanee el QR</strong> con la cámara del celular, o abra este enlace desde el celular.</li>
                <li><strong>Abra el archivo descargado</strong> y acepte «Instalar apps de origen desconocido» si Android lo pide.</li>
                <li><strong>Inicie sesión</strong> con su usuario de AELA.</li>
              </ol>
            </div>
          </div>
          <div className="syscfg-aviso">
            <span aria-hidden="true">⚠️</span>
            <span>
              Es la versión de pruebas. Si tiene instalada otra versión de AELA (de la tienda), desinstálela antes:
              Android no deja reemplazar una app con una firma diferente.
            </span>
          </div>
        </section>
      )}
    </div>
  );
}

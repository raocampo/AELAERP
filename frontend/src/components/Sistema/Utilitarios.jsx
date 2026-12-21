// ====================================
// Utilitarios — programas complementarios para que AELA funcione completo
// ====================================
// Pestaña de Configuración del sistema (2026-12-21). Reúne en un solo lugar
// lo que se descarga e instala aparte:
//   - Agente de impresión (Windows .exe; .cjs para Mac/Linux con Node.js),
//     con su clave y su estado de conexión.
//   - App AELA para Android (APK de pruebas compilado en GitHub Actions).
// Los enlaces apuntan a las versiones fijas del repositorio, que los flujos
// de GitHub Actions reemplazan en cada compilación.
import AgenteImpresion, { DESCARGA_EXE } from './AgenteImpresion';

export const DESCARGA_APK = 'https://github.com/raocampo/AELAERP/releases/download/app-android/aela-app.apk';
const DESCARGA_CJS = '/agente-impresion/aela-agente-impresion.cjs';

function Utilitario({ icono, titulo, para, children, descargas }) {
  return (
    <section className="syscfg-card syscfg-card-wide syscfg-util">
      <div className="syscfg-util-cabecera">
        <span className="syscfg-util-icono" aria-hidden="true">{icono}</span>
        <div>
          <h2>{titulo}</h2>
          <p className="syscfg-util-para">{para}</p>
        </div>
      </div>
      {descargas?.length > 0 && (
        <div className="syscfg-util-descargas">
          {descargas.map((d) => (
            <a key={d.href} className={d.principal ? 'btn-primary' : 'btn-secondary'} href={d.href} target="_blank" rel="noreferrer" download={d.download}>
              ⬇ {d.label}
            </a>
          ))}
        </div>
      )}
      {children}
    </section>
  );
}

export default function Utilitarios({ impCfg = {} }) {
  // La prueba del agente usa la impresora de red del POS o, si no hay, la de cocina.
  const red = impCfg.impresoraModo === 'red';
  const ip = red ? impCfg.impresoraIp : impCfg.impresoraCocinaIp;
  const puerto = red ? impCfg.impresoraPuerto : impCfg.impresoraCocinaPuerto;

  return (
    <div className="syscfg-grid">
      <section className="syscfg-card syscfg-card-wide">
        <h2>Utilitarios</h2>
        <p className="syscfg-note">
          Programas que se instalan aparte para que AELA funcione completo en su local. Descárguelos solo en los equipos
          que los necesiten. Las descargas son siempre la última versión.
        </p>
      </section>

      <Utilitario
        icono="🖨️"
        titulo="Agente de impresión"
        para="Para imprimir en una impresora térmica de red (IP fija) desde cualquier computador, tablet o celular. Se instala en un solo computador del local que quede encendido."
        descargas={[
          { label: 'Windows (.exe)', href: DESCARGA_EXE, principal: true },
          { label: 'Mac o Linux (.cjs, requiere Node.js)', href: DESCARGA_CJS, download: true },
        ]}
      >
        {!ip && (
          <p className="syscfg-note">
            Primero configure la IP de la impresora en la pestaña <strong>Impresión</strong> (modo «Red (IP fija)» o la impresora de cocina);
            así podrá imprimir la prueba por el agente.
          </p>
        )}
        <AgenteImpresion ip={ip} puerto={puerto} puedeConfigurar />
      </Utilitario>

      <Utilitario
        icono="📱"
        titulo="App AELA para Android"
        para="POS, inventario, facturas, mesas, taller y vendedor desde el celular o la terminal (Sunmi, Zebra). Imprime en impresoras Bluetooth, de red o la interna de la terminal, y lee códigos con la cámara o el lector."
        descargas={[{ label: 'Descargar APK', href: DESCARGA_APK, principal: true }]}
      >
        <ol className="syscfg-agente-pasos">
          <li>Abra este enlace desde el celular, o copie el archivo al celular.</li>
          <li>Ábralo y acepte «Instalar apps de origen desconocido» si Android lo pide.</li>
          <li>Inicie sesión con su usuario de AELA.</li>
        </ol>
        <p className="syscfg-note">
          Es la versión de pruebas. Si tiene instalada otra versión de AELA (de la tienda), desinstálela antes:
          Android no deja reemplazar una app con una firma diferente.
        </p>
      </Utilitario>
    </div>
  );
}

import AccionEscritura from '../AccesoSuscripcion/AccionEscritura';
// ====================================
// VincularCelular — botón "📱 Lector celular" de la barra superior
// ====================================
// Muestra un QR: el celular lo escanea, abre la página del lector y cada
// código que lee aparece en la pantalla abierta del computador.
import { useState } from 'react';
import { useLectorRemoto } from '../../context/useLectorCodigo';
import './VincularCelular.css';

export default function VincularCelular() {
  const { sesion, celularConectado, vinculando, vincular, desvincular, hayPantallaLectora } = useLectorRemoto();
  const [abierto, setAbierto] = useState(false);

  const abrir = async () => {
    setAbierto(true);
    if (!sesion) await vincular();
  };

  const estadoTexto = !sesion ? '' : celularConectado ? 'conectado' : 'esperando';

  return (
    <>
      <button
        type="button"
        className={`vc-boton ${sesion ? `vc-${estadoTexto}` : ''}`}
        onClick={abrir}
        title="Usar su celular como lector de código de barras"
      >
        📱 <span className="vc-boton-txt">Lector celular</span>
        {sesion && <span className="vc-punto" aria-label={estadoTexto} />}
      </button>

      {abierto && (
        <div className="vc-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget) setAbierto(false); }}>
          <div className="vc-modal" role="dialog" aria-label="Usar el celular como lector">
            <div className="vc-cab">
              <strong>📱 Usar el celular como lector de códigos</strong>
              <button type="button" className="vc-cerrar" onClick={() => setAbierto(false)} aria-label="Cerrar">✕</button>
            </div>

            {vinculando && <p className="vc-texto">Preparando el código QR…</p>}

            {sesion && (
              <div className="vc-cuerpo">
                <div className="vc-qr">
                  <img src={sesion.qr} alt="Código QR para vincular el celular" width="220" height="220" />
                  <div className={`vc-estado vc-estado-${estadoTexto}`}>
                    {celularConectado ? '✔ Celular conectado' : '⏳ Esperando al celular…'}
                  </div>
                </div>
                <ol className="vc-pasos">
                  <li>Abra la <strong>cámara</strong> de su celular y apunte a este código QR.</li>
                  <li>Toque el enlace que aparece. Se abre el lector de AELA; no necesita iniciar sesión ni instalar nada.</li>
                  <li>Permita el uso de la cámara y lea los códigos de barras de los productos.</li>
                  <li>
                    Cada código aparece en la pantalla abierta aquí: <strong>POS, Nueva factura, Nota de venta,
                    Compras, Etiquetas o Toma física de activos</strong>.
                  </li>
                </ol>
              </div>
            )}

            {sesion && !hayPantallaLectora && (
              <p className="vc-aviso">
                Abra ahora el POS, una factura o una compra: los códigos se agregan a la pantalla que esté abierta.
              </p>
            )}

            <p className="vc-nota">
              El enlace funciona solo para su usuario y caduca en 12 horas. Puede tener la ventana cerrada mientras escanea.
              Si alguien más vio el QR, use <em>Desvincular</em> y genere uno nuevo.
            </p>

            <div className="vc-pie">
              {sesion && (
                <>
                  <button type="button" className="btn-secondary" onClick={async () => { await desvincular(); setAbierto(false); }}>
                    Desvincular
                  </button>
                  <AccionEscritura type="button" className="btn-secondary" onClick={async () => { await desvincular(); await vincular(); }}>
                    Nuevo QR
                  </AccionEscritura>
                </>
              )}
              <button type="button" className="btn-primary" onClick={() => setAbierto(false)}>Listo</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

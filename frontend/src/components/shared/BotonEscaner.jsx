// Botón 📷 que abre la cámara del equipo para leer códigos de barras.
// Funciona en celular, tablet y en computadores con cámara web.
import { useState } from 'react';
import EscanerCamara from './EscanerCamara';
import './EscanerCamara.css';

export default function BotonEscaner({
  onCodigo, continuo = true, titulo, texto = 'Cámara', disabled = false, className = '',
}) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`btn-escaner-camara ${className}`}
        onClick={() => setAbierto(true)}
        disabled={disabled}
        title="Leer el código de barras con la cámara de este equipo"
      >
        📷{texto ? <span>{texto}</span> : null}
      </button>
      {abierto && (
        <EscanerCamara
          titulo={titulo}
          continuo={continuo}
          onCodigo={onCodigo}
          onCerrar={() => setAbierto(false)}
        />
      )}
    </>
  );
}

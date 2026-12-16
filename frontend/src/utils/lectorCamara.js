// ====================================
// utils/lectorCamara.js — Leer códigos de barras con la cámara
// ====================================
// Usa el lector nativo del navegador (BarcodeDetector: Chrome en Android,
// macOS, ChromeOS) y, donde no existe (Chrome/Edge en Windows, Safari en
// iPhone, Firefox), la librería ZXing, que se descarga solo al abrir la cámara.

// Formatos habituales en productos y etiquetas del sistema.
export const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code'];

/** ¿El navegador puede usar la cámara? (requiere HTTPS o localhost) */
export function camaraDisponible() {
  return typeof navigator !== 'undefined'
    && Boolean(navigator.mediaDevices?.getUserMedia)
    && (typeof window === 'undefined' || window.isSecureContext !== false);
}

/** Mensaje claro para los errores de getUserMedia. */
export function mensajeErrorCamara(err) {
  const nombre = err?.name || '';
  if (nombre === 'NotAllowedError' || nombre === 'SecurityError') {
    return 'No se dio permiso para usar la cámara. Actívelo en el candado de la barra de direcciones del navegador y vuelva a intentar.';
  }
  if (nombre === 'NotFoundError' || nombre === 'OverconstrainedError') {
    return 'No se encontró una cámara en este equipo. Puede usar su celular como lector (botón 📱 Lector celular).';
  }
  if (nombre === 'NotReadableError') {
    return 'La cámara está siendo usada por otra aplicación. Ciérrela y vuelva a intentar.';
  }
  return 'No se pudo abrir la cámara.';
}

async function detectorNativo() {
  const BD = globalThis.BarcodeDetector;
  if (!BD) return null;
  try {
    const soportados = typeof BD.getSupportedFormats === 'function' ? await BD.getSupportedFormats() : [];
    const formatos = FORMATOS.filter((f) => soportados.includes(f));
    // Sin EAN-13 o Code 128 no sirve para productos: mejor usar ZXing.
    if (!formatos.includes('ean_13') || !formatos.includes('code_128')) return null;
    const det = new BD({ formats: formatos });
    return {
      tipo: 'nativo',
      async leer(video) {
        const r = await det.detect(video);
        return r?.[0]?.rawValue || null;
      },
    };
  } catch {
    return null;
  }
}

async function detectorZxing() {
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.CODE_93, BarcodeFormat.ITF,
    BarcodeFormat.CODABAR, BarcodeFormat.QR_CODE,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new BrowserMultiFormatReader(hints);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return {
    tipo: 'zxing',
    async leer(video) {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!w || !h) return null;
      // Reducir la imagen acelera la lectura en celulares modestos.
      const escala = Math.min(1, 960 / Math.max(w, h));
      canvas.width = Math.round(w * escala);
      canvas.height = Math.round(h * escala);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      try {
        return reader.decodeFromCanvas(canvas)?.getText() || null;
      } catch {
        return null; // no hay código en este cuadro
      }
    },
  };
}

/** Devuelve { tipo, leer(video) → texto|null }. */
export async function crearDetector() {
  return (await detectorNativo()) || detectorZxing();
}

/** Abre la cámara trasera (o la que haya) en buena resolución. */
export function abrirCamara(deviceId) {
  const video = deviceId
    ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
    : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
  return navigator.mediaDevices.getUserMedia({ audio: false, video });
}

/** ¿Es el QR de vinculación del propio AELA (…/lector/<token>)? No es un producto. */
export function esEnlaceVinculacion(codigo) {
  return /\/lector\/[\w-]{20,}/.test(String(codigo || ''));
}

let audioCtx = null;
/** Pitido corto y vibración al leer un código. */
export function avisarLectura() {
  try { navigator.vibrate?.(60); } catch { /* sin vibración */ }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.value = 1800;
    gain.gain.value = 0.06;
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.08);
  } catch { /* sin sonido */ }
}

/**
 * Evita leer el mismo código varias veces mientras sigue frente a la cámara.
 * Devuelve una función (codigo) → true si debe aceptarse.
 */
export function crearFiltroRepetidos(esperaMs = 1500, reloj = () => Date.now()) {
  let ultimo = '';
  let cuando = 0;
  return (codigo) => {
    const t = reloj();
    if (codigo === ultimo && t - cuando < esperaMs) {
      cuando = t;
      return false;
    }
    ultimo = codigo;
    cuando = t;
    return true;
  };
}

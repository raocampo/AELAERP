// Fotos del menú digital: se reducen en el navegador antes de subirlas para
// que el menú cargue rápido en el celular del cliente (una foto de celular de
// 4 MB queda en unos 60–120 KB). El servidor rechaza fotos de más de 1 MB
// (backend/utils/menuDigital.js).

export const LADO_MAXIMO = 800;
export const CALIDAD_JPEG = 0.78;

/** Medidas finales respetando la proporción; nunca agranda. */
export function medidasAjustadas(ancho, alto, max = LADO_MAXIMO) {
  const w = Number(ancho) || 0;
  const h = Number(alto) || 0;
  if (w <= 0 || h <= 0) return { ancho: 0, alto: 0 };
  const escala = Math.min(1, max / Math.max(w, h));
  return { ancho: Math.max(1, Math.round(w * escala)), alto: Math.max(1, Math.round(h * escala)) };
}

/** Tamaño aproximado en KB de una data URL base64. */
export function pesoKb(dataUrl) {
  const base64 = String(dataUrl || '').split(',')[1] || '';
  return Math.round((base64.length * 3) / 4 / 1024);
}

function cargarImagen(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen. Use una foto JPG o PNG.')); };
    img.src = url;
  });
}

/** Archivo de imagen → data URL JPEG reducida (fondo blanco para PNG con transparencia). */
export async function comprimirImagenMenu(file, { max = LADO_MAXIMO, calidad = CALIDAD_JPEG } = {}) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('Seleccione un archivo de imagen (JPG, PNG o WebP).');
  }
  const img = await cargarImagen(file);
  const { ancho, alto } = medidasAjustadas(img.naturalWidth || img.width, img.naturalHeight || img.height, max);
  if (!ancho || !alto) throw new Error('La imagen está vacía.');
  const canvas = document.createElement('canvas');
  canvas.width = ancho;
  canvas.height = alto;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, ancho, alto);
  ctx.drawImage(img, 0, 0, ancho, alto);
  return canvas.toDataURL('image/jpeg', calidad);
}

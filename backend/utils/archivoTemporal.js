const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function conPdfTemporal(usar) {
  const carpeta = await fs.mkdtemp(path.join(os.tmpdir(), 'aela-documento-'));
  const archivo = path.join(carpeta, 'documento.pdf');
  try {
    return await usar(archivo);
  } finally {
    await fs.rm(archivo, { force: true });
    await fs.rmdir(carpeta);
  }
}

async function descargarPdfTemporal(res, nombre, generar) {
  return conPdfTemporal(async (archivo) => {
    await generar(archivo);
    await new Promise((resolve, reject) => {
      res.download(archivo, nombre, (error) => error ? reject(error) : resolve());
    });
  });
}

async function enviarArchivoPdf(res, archivo) {
  res.type('application/pdf');
  await new Promise((resolve, reject) => {
    res.sendFile(archivo, (error) => error ? reject(error) : resolve());
  });
}

module.exports = { conPdfTemporal, descargarPdfTemporal, enviarArchivoPdf };

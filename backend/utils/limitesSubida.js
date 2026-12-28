const multer = require('multer');
const LIMITES_IMPORTACION = Object.freeze({ fileSize: 10 * 1024 * 1024, files: 1, fields: 30, fieldSize: 1024 * 1024 });

function erroresSubida(err, req, res, next) {
  if (err instanceof multer.MulterError || err.type === 'entity.too.large') {
    const grande = err.code === 'LIMIT_FILE_SIZE' || err.type === 'entity.too.large';
    return res.status(grande ? 413 : 400).json({ success: false, mensaje: grande ? 'El archivo supera el tamaño máximo permitido (10 MB para importaciones).' : 'La carga de archivos no es válida.' });
  }
  next(err);
}

module.exports = { LIMITES_IMPORTACION, erroresSubida };

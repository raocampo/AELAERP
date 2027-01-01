const ORIGEN = 'https://srienlinea.sri.gob.ec';
const RUTA = /^\/api\/buzon\/sri\/sync\/[^/]+\/recibir\/?$/;

const esEnvioPortalSri = (req) => req.method === 'POST' && req.headers.origin === ORIGEN && RUTA.test(req.path);

module.exports = { esEnvioPortalSri };

// Cabeceras de seguridad de la API. La web y la app viven en otro origen:
// CORP "cross-origin" permite que muestren los logos de /uploads, y
// COOP "same-origin-allow-popups" no corta las ventanas que abren pagos.
// La CSP por omisión de helmet alcanza para las pocas páginas HTML que sirve
// la API (estilos en línea y formulario al mismo origen).
const helmet = require('helmet');

const cabeceras = () => helmet({
  contentSecurityPolicy: { reportOnly: true },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  // Sin includeSubDomains: no se obliga a subdominios que AELA no administra.
  strictTransportSecurity: { maxAge: 31536000, includeSubDomains: false },
});

module.exports = { cabeceras };

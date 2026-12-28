const { AsyncResource } = require('node:async_hooks');

// Captura el contexto antes de que el parser multipart invoque su continuación.
module.exports = (middleware) => (req, res, next) => middleware(req, res, AsyncResource.bind(next));

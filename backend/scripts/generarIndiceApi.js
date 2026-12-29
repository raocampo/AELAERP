const fs = require('node:fs');
const path = require('node:path');

const raiz = path.resolve(__dirname, '../..');
const fuente = fs.readFileSync(path.join(raiz, 'backend/app.js'), 'utf8');
const variables = new Map([...fuente.matchAll(/const\s+(\w+)\s*=\s*require\('([^']+)'\)/g)].map(m => [m[1], m[2]]));
const prefijos = [...fuente.matchAll(/app\.use\(\s*'(\/api\/[^']+)'([^;]+)\);/g)].map(m => {
  const directo = m[2].match(/require\('([^']+)'\)/);
  const variable = m[2].match(/,\s*(\w+)\s*$/);
  const modulo = directo?.[1] || variables.get(variable?.[1]);
  if (!modulo?.startsWith('./routes/')) throw new Error(`No se pudo resolver ${m[1]}`);
  return { prefijo: m[1], modulo: `backend/${modulo.slice(2)}.js` };
}).sort((a,b) => a.prefijo.localeCompare(b.prefijo));
const lineas = ['# Índice de prefijos de la API', '', 'Generado desde backend/app.js con `node backend/scripts/generarIndiceApi.js`. Los permisos y el carácter público o autenticado de cada operación se definen en su router.', '', '| Prefijo | Router |', '| --- | --- |', ...prefijos.map(p => `| \`${p.prefijo}\` | [${p.modulo}](../${p.modulo}) |`), '', 'Además se registran directamente GET /api/health y GET /api/cola-sri/estado (este último requiere sesión).', ''];
fs.writeFileSync(path.join(raiz, 'docs/api-prefijos.md'), lineas.join('\r\n'));
console.log(`${prefijos.length} prefijos documentados.`);

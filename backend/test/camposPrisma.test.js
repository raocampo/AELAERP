// Regresión: consultas con `createdAt` sobre modelos que NO tienen ese campo.
// Las pruebas unitarias simulan Prisma, así que un nombre de campo equivocado
// solo explotaba en producción (2026-12-20: la página pública de la orden de
// servicio y el reporte de margen de Equipos usaban equipos_eventos.createdAt,
// cuando el campo se llama `fecha`). Este test lee el esquema y el código.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const esquema = fs.readFileSync(path.join(raiz, 'prisma/schema.prisma'), 'utf8');

function modelosSinCampo(campo) {
  const sin = [];
  const re = /^model (\w+) \{([\s\S]*?)^\}/gm;
  let m;
  while ((m = re.exec(esquema))) {
    if (!new RegExp(`^\\s+${campo}\\s`, 'm').test(m[2])) sin.push(m[1]);
  }
  return sin;
}

function archivosJs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return archivosJs(p);
    return d.name.endsWith('.js') ? [p] : [];
  });
}

// Argumentos de la llamada: desde el "(" hasta su ")" de cierre.
function argumentos(src, desde) {
  let nivel = 0;
  for (let i = desde; i < src.length; i += 1) {
    if (src[i] === '(') nivel += 1;
    else if (src[i] === ')') { nivel -= 1; if (nivel === 0) return src.slice(desde, i + 1); }
  }
  return src.slice(desde);
}

test('ninguna consulta usa createdAt en modelos que no lo tienen', () => {
  const sinCreatedAt = modelosSinCampo('createdAt');
  assert.ok(sinCreatedAt.includes('equipos_eventos'));
  const errores = [];
  for (const archivo of [...archivosJs(path.join(raiz, 'routes')), ...archivosJs(path.join(raiz, 'utils'))]) {
    const src = fs.readFileSync(archivo, 'utf8');
    for (const modelo of sinCreatedAt) {
      const re = new RegExp(`\\.${modelo}\\.(findMany|findFirst|findUnique|count|aggregate|groupBy|updateMany|deleteMany)\\(`, 'g');
      let m;
      while ((m = re.exec(src))) {
        // Si alguna vez una relación anidada con createdAt da un falso
        // positivo, ajustar aquí; hoy no hay ninguno.
        const args = argumentos(src, m.index + m[0].length - 1);
        if (/\bcreatedAt\b/.test(args)) {
          errores.push(`${path.relative(raiz, archivo)}:${src.slice(0, m.index).split('\n').length} ${modelo}.${m[1]}`);
        }
      }
    }
  }
  assert.deepEqual(errores, []);
});

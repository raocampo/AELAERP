// Arma aela-agente-impresion.exe (Windows) desde
// frontend/public/agente-impresion/aela-agente-impresion.cjs, con la función
// "single executable application" de Node: el .exe lleva Node adentro y el
// cliente no tiene que instalar nada.
//
// Uso (en Windows, desde la raíz del proyecto):
//   node scripts/agente-impresion/construir-exe.js [carpeta-salida]
// Por defecto deja el .exe en dist-agente/. Lo usa el flujo de GitHub
// .github/workflows/agente-impresion.yml, que lo publica como descarga.
// Necesita internet la primera vez (npx postject).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, execSync } = require('child_process');

const RAIZ = path.join(__dirname, '../..');
const SCRIPT = path.join(RAIZ, 'frontend/public/agente-impresion/aela-agente-impresion.cjs');
const SALIDA = path.resolve(process.argv[2] || path.join(RAIZ, 'dist-agente'));
const EXE = path.join(SALIDA, 'aela-agente-impresion.exe');
const BLOB = path.join(SALIDA, 'sea-prep.blob');
const CONFIG = path.join(SALIDA, 'sea-config.json');
const FUSIBLE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

if (process.platform !== 'win32') {
  console.error('Este script arma el .exe de Windows: ejecútelo en Windows.');
  process.exit(1);
}

fs.mkdirSync(SALIDA, { recursive: true });
fs.writeFileSync(CONFIG, JSON.stringify({
  main: SCRIPT,
  output: BLOB,
  disableExperimentalSEAWarning: true,
}, null, 2));

console.log('1/3 Preparando el programa…');
execFileSync(process.execPath, ['--experimental-sea-config', CONFIG], { stdio: 'inherit' });

console.log('2/3 Copiando Node…');
fs.copyFileSync(process.execPath, EXE);

console.log('3/3 Insertando el agente en el .exe…');
execSync(`npx --yes postject@1.0.0-alpha.6 "${EXE}" NODE_SEA_BLOB "${BLOB}" --sentinel-fuse ${FUSIBLE}`, { stdio: 'inherit' });

fs.unlinkSync(BLOB);
fs.unlinkSync(CONFIG);
const version = execFileSync(EXE, ['--version']).toString().trim();
const mb = (fs.statSync(EXE).size / 1024 / 1024).toFixed(1);
console.log(`Listo: ${EXE} (v${version}, ${mb} MB)`);

// Genera landing/og-aela.png (1200×630) a partir de og-aela.html.
// Uso (desde la raíz del proyecto): node scripts/og-imagen/generar.js
// Requiere puppeteer, que ya está en backend/node_modules.
const path = require('path');
const puppeteer = require(path.join(__dirname, '../../backend/node_modules/puppeteer'));

(async () => {
  const origen = path.join(__dirname, 'og-aela.html');
  const destino = path.join(__dirname, '../../landing/og-aela.png');
  const browser = await puppeteer.launch({ headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
  await page.goto('file:///' + origen.replace(/\\/g, '/'), { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: destino, type: 'png' });
  await browser.close();
  console.log('Imagen generada:', destino);
})();

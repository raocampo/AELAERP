// Genera las imágenes para vista previa de enlaces (og:image, 1200×630):
//   og-aela.html            → landing/og-aela.png y frontend/public/og-aela.png
//                             (web y sistema)
//   og-orden-servicio.html  → frontend/public/og-orden-servicio.png
//                             (enlace de consulta de la orden del taller que
//                             se envía por WhatsApp)
// Uso (desde la raíz del proyecto): node scripts/og-imagen/generar.js [nombre]
// Requiere puppeteer, que ya está en backend/node_modules.
const fs = require('fs');
const path = require('path');
const puppeteer = require(path.join(__dirname, '../../backend/node_modules/puppeteer'));

const RAIZ = path.join(__dirname, '../..');
const IMAGENES = {
  'og-aela': ['landing/og-aela.png', 'frontend/public/og-aela.png'],
  'og-orden-servicio': ['frontend/public/og-orden-servicio.png'],
};

(async () => {
  const solo = process.argv[2];
  const browser = await puppeteer.launch({ headless: 'new' });
  try {
    for (const [nombre, destinos] of Object.entries(IMAGENES)) {
      if (solo && solo !== nombre) continue;
      const origen = path.join(__dirname, `${nombre}.html`);
      const page = await browser.newPage();
      await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
      await page.goto('file:///' + origen.replace(/\\/g, '/'), { waitUntil: 'networkidle0', timeout: 30000 });
      await page.evaluate(() => document.fonts.ready);
      const primero = path.join(RAIZ, destinos[0]);
      await page.screenshot({ path: primero, type: 'png' });
      await page.close();
      for (const otro of destinos.slice(1)) fs.copyFileSync(primero, path.join(RAIZ, otro));
      console.log('Imagen generada:', destinos.join(', '));
    }
  } finally {
    await browser.close();
  }
})();

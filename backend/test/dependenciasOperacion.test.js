const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const nodemailer = require('nodemailer');
const ExcelJS = require('exceljs');
const puppeteer = require('puppeteer');

test('el correo compone el mensaje y adjunto sin conexión SMTP', async () => {
  const transporte=nodemailer.createTransport({streamTransport:true,buffer:true,newline:'windows'});
  const r=await transporte.sendMail({from:'AELA <emisor@ci.local>',to:'Cliente <cliente@ci.local>',subject:'Documento CI',text:'Texto de prueba',attachments:[{filename:'documento.pdf',content:Buffer.from('%PDF-1.4 PRUEBA')}]});
  assert.equal(r.envelope.from,'emisor@ci.local');assert.deepEqual(r.envelope.to,['cliente@ci.local']);
  assert.match(r.message.toString(),/application\/pdf/);assert.match(r.message.toString(),/documento\.pdf/);
});

test('ExcelJS genera y vuelve a leer el archivo con las dependencias actualizadas', async () => {
  const libro=new ExcelJS.Workbook();const hoja=libro.addWorksheet('Prueba');hoja.addRow(['Código','Importe']);hoja.addRow(['00123',12.35]);
  const salida=await libro.xlsx.writeBuffer();const leido=new ExcelJS.Workbook();await leido.xlsx.load(salida);
  assert.equal(leido.worksheets[0].getCell('A2').value,'00123');assert.equal(leido.worksheets[0].getCell('B2').value,12.35);
});

const navegador=['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(p=>fs.existsSync(p));
test('Puppeteer abre una página local y lee el formulario', {skip:!navegador,timeout:30000}, async () => {
  const browser=await puppeteer.launch({executablePath:navegador,headless:true,args:['--no-sandbox','--disable-setuid-sandbox']});
  try {
    const pagina=await browser.newPage();await pagina.setRequestInterception(true);
    pagina.on('request',req=>req.abort());
    await pagina.setContent('<html><body><form><input id="dato" value="CI"/><button>Consultar</button></form></body></html>');
    assert.equal(await pagina.$eval('#dato',e=>e.value),'CI');
    await pagina.focus('#dato');await pagina.keyboard.press('End');await pagina.type('#dato',' local');assert.equal(await pagina.$eval('#dato',e=>e.value),'CI local');
  } finally {await browser.close();}
});

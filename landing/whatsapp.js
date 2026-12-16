// ============================================================
//  AELA ERP Landing — whatsapp.js
//  Botón flotante de WhatsApp (todas las páginas) con un aviso
//  "¿Necesitas ayuda?" que se puede cerrar.
// ============================================================
(function () {
  'use strict';

  // Ecuador: +593 y el celular sin el 0 inicial (0978893520 → 593978893520).
  const NUMERO = '593978893520';
  const MENSAJE = 'Hola, quiero información sobre AELA ERP.';
  const CLAVE_CERRADO = 'aela_wa_aviso_cerrado';

  const url = `https://wa.me/${NUMERO}?text=${encodeURIComponent(MENSAJE)}`;
  const icono = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path fill="#fff" d="M16.004 3C8.82 3 3 8.82 3 16c0 2.29.6 4.53 1.74 6.5L3 29l6.68-1.7A12.94 12.94 0 0 0 16 29c7.18 0 13-5.82 13-13S23.18 3 16.004 3Zm0 23.62c-1.98 0-3.92-.53-5.62-1.54l-.4-.24-3.97 1.01 1.06-3.86-.26-.4A10.6 10.6 0 0 1 5.38 16c0-5.86 4.77-10.62 10.63-10.62 5.85 0 10.61 4.76 10.61 10.62 0 5.86-4.76 10.62-10.62 10.62Zm5.83-7.95c-.32-.16-1.89-.93-2.18-1.04-.29-.1-.5-.16-.72.16-.21.32-.82 1.04-1.01 1.25-.18.21-.37.24-.69.08-.32-.16-1.35-.5-2.57-1.59-.95-.85-1.59-1.9-1.78-2.22-.18-.32-.02-.49.14-.65.15-.14.32-.37.48-.56.16-.18.21-.32.32-.53.1-.21.05-.4-.03-.56-.08-.16-.72-1.73-.98-2.37-.26-.62-.52-.54-.72-.55h-.61c-.21 0-.56.08-.85.4-.29.32-1.12 1.09-1.12 2.66s1.15 3.09 1.31 3.3c.16.21 2.26 3.45 5.47 4.84.76.33 1.36.53 1.83.68.77.24 1.47.21 2.02.13.62-.09 1.89-.77 2.16-1.52.27-.74.27-1.38.19-1.51-.08-.13-.29-.21-.61-.37Z"/></svg>';

  let cerrado = false;
  try { cerrado = sessionStorage.getItem(CLAVE_CERRADO) === '1'; } catch { /* sin almacenamiento */ }

  const caja = document.createElement('div');
  caja.className = 'wa-flotante';
  caja.innerHTML = `
    ${cerrado ? '' : `<div class="wa-aviso" role="status">
      <a href="${url}" target="_blank" rel="noopener"><strong>¿Necesitas ayuda?</strong><span>Escríbenos por WhatsApp</span></a>
      <button type="button" class="wa-aviso-cerrar" aria-label="Cerrar aviso">×</button>
    </div>`}
    <a class="wa-boton" href="${url}" target="_blank" rel="noopener" aria-label="Escríbenos por WhatsApp" title="Escríbenos por WhatsApp">${icono}</a>`;
  document.body.appendChild(caja);

  const cerrar = caja.querySelector('.wa-aviso-cerrar');
  if (cerrar) {
    cerrar.addEventListener('click', () => {
      caja.querySelector('.wa-aviso')?.remove();
      try { sessionStorage.setItem(CLAVE_CERRADO, '1'); } catch { /* sin almacenamiento */ }
    });
  }
})();

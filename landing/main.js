// ============================================================
//  AELA ERP Landing — main.js
//  Scroll spy, nav sticky, hamburger, fade-in, scroll-top
// ============================================================

(function () {
  'use strict';

  // ── URL del sistema ──────────────────────────────────────
  const APP_URL = window.location.hostname === 'localhost'
    ? 'http://localhost:5174'
    : 'https://aela.corpsimtelec.com';

  // Enlazar todos los botones "Acceder"
  ['btn-acceder', 'btn-acceder-mobile', 'btn-acceder-hero'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.href = APP_URL;
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    }
  });

  // Botón plan Lite → página de registro (el href ya está en el HTML con ?plan=lite)

  const nav       = document.getElementById('nav');
  const hamburger = document.getElementById('hamburger');
  const navMobile = document.getElementById('nav-mobile');

  // ── Sticky nav ──────────────────────────────────────────
  window.addEventListener('scroll', () => {
    if (window.scrollY > 40) {
      nav.classList.add('scrolled');
    } else {
      nav.classList.remove('scrolled');
    }
    toggleScrollTop();
  }, { passive: true });

  // ── Hamburger ───────────────────────────────────────────
  hamburger.addEventListener('click', () => {
    const open = navMobile.classList.toggle('open');
    hamburger.textContent = open ? '✕' : '☰';
    hamburger.setAttribute('aria-expanded', String(open));
  });

  navMobile.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', () => {
      navMobile.classList.remove('open');
      hamburger.textContent = '☰';
    });
  });

  // ── Scroll to top ────────────────────────────────────────
  const scrollTopBtn = document.createElement('button');
  scrollTopBtn.id = 'scroll-top';
  scrollTopBtn.title = 'Volver arriba';
  scrollTopBtn.innerHTML = '↑';
  document.body.appendChild(scrollTopBtn);

  function toggleScrollTop() {
    if (window.scrollY > 400) {
      scrollTopBtn.classList.add('visible');
    } else {
      scrollTopBtn.classList.remove('visible');
    }
  }
  scrollTopBtn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // ── Fade-in en scroll ────────────────────────────────────
  const fadeEls = document.querySelectorAll(
    '.feature-card, .module-item, .plan-card, .tech-item, .contact-form, .contact-info, ' +
    '.ex-solucion, .ex-caract, .ex-modulo, .ex-paso, .ex-seg, .ex-herr, .ex-prueba'
  );
  fadeEls.forEach((el) => el.classList.add('fade-in'));

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.1, rootMargin: '0px 0px -40px 0px' }
  );
  fadeEls.forEach((el) => observer.observe(el));

  // ── Active nav link ──────────────────────────────────────
  const sections   = document.querySelectorAll('section[id]');
  const navAnchors = document.querySelectorAll('.nav-links a[href^="#"]');

  const sectionObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const id = entry.target.getAttribute('id');
          navAnchors.forEach((a) => {
            a.style.color = a.getAttribute('href') === `#${id}` ? 'var(--blue)' : '';
          });
          document.querySelectorAll('.nav-dropdown').forEach((dd) => {
            const btn = dd.querySelector('.nav-dropdown-btn');
            if (btn && dd.querySelector('a[href^="#"]')) btn.classList.toggle('active', !!dd.querySelector(`a[href="#${id}"]`));
          });
        }
      });
    },
    { threshold: 0.35 }
  );
  sections.forEach((s) => sectionObserver.observe(s));

  // ── Formulario de contacto: envía la solicitud por correo (POST /api/contacto)
  //    Si el servidor no responde, ofrece enviarla por WhatsApp ya redactada.
  const form = document.getElementById('contact-form');
  if (form) {
    const local = ['localhost', '127.0.0.1'].includes(window.location.hostname) || window.location.protocol === 'file:';
    const API_CONTACTO = (local ? 'http://localhost:5600' : 'https://aelaerp-production.up.railway.app') + '/api/contacto';
    const WHATSAPP = '593978893520';
    const errorEl = document.getElementById('contact-error');
    const okEl = document.getElementById('contact-ok');
    const boton = document.getElementById('contact-enviar');
    const textoBoton = boton.querySelector('span');
    const valor = (id) => ((document.getElementById(id) || {}).value || '').trim();

    const urlWhatsApp = () => {
      const lineas = ['Hola, quiero solicitar una demo de AELA ERP.'];
      if (valor('nombre')) lineas.push('', 'Nombre: ' + valor('nombre'));
      if (valor('empresa')) lineas.push('Empresa / RUC: ' + valor('empresa'));
      if (valor('email')) lineas.push('Correo: ' + valor('email'));
      if (valor('telefono')) lineas.push('Teléfono: ' + valor('telefono'));
      if (valor('plan')) lineas.push('Plan de interés: ' + valor('plan'));
      if (valor('mensaje')) lineas.push('', 'Mensaje: ' + valor('mensaje'));
      return 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(lineas.join('\n'));
    };
    const mostrarError = (mensaje, conWhatsApp) => {
      errorEl.textContent = mensaje;
      if (conWhatsApp) {
        const a = document.createElement('a');
        a.href = urlWhatsApp(); a.target = '_blank'; a.rel = 'noopener';
        a.textContent = 'Enviar por WhatsApp';
        errorEl.append(' ', a);
      }
      errorEl.hidden = false;
    };

    const enlaceWa = document.getElementById('contact-wa');
    if (enlaceWa) enlaceWa.addEventListener('click', (e) => { e.preventDefault(); window.open(urlWhatsApp(), '_blank', 'noopener'); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorEl.hidden = true;
      const nombre = valor('nombre');
      const email = valor('email');
      if (nombre.length < 2) return mostrarError('Escribe tu nombre.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return mostrarError('Escribe un correo electrónico válido.');

      boton.disabled = true;
      textoBoton.textContent = 'Enviando…';
      try {
        const r = await fetch(API_CONTACTO, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nombre, email,
            empresa: valor('empresa'), telefono: valor('telefono'),
            plan: valor('plan'), mensaje: valor('mensaje'),
            sitio_web: valor('sitio_web'),
          }),
        });
        const datos = await r.json().catch(() => ({}));
        if (r.ok && datos.ok) {
          form.reset();
          form.hidden = true;
          okEl.hidden = false;
          okEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          mostrarError(datos.error || 'No pudimos enviar tu solicitud.', r.status !== 400);
        }
      } catch (err) {
        mostrarError('No pudimos conectar con el servidor.', true);
      } finally {
        boton.disabled = false;
        textoBoton.textContent = 'Enviar solicitud';
      }
    });

    document.getElementById('contact-otra').addEventListener('click', () => {
      okEl.hidden = true;
      form.hidden = false;
    });
  }

  // ── Año dinámico en footer ───────────────────────────────
  const yearEls = document.querySelectorAll('.footer-bottom p');
  yearEls.forEach((el) => {
    el.innerHTML = el.innerHTML.replace('2025', new Date().getFullYear());
  });

})();

// ── Menú "Recursos" desplegable: clic para abrir/cerrar (y teclado); en
//    escritorio también se abre al pasar el mouse (CSS). ──
(function () {
  'use strict';
  document.querySelectorAll('.nav-dropdown').forEach((dd) => {
    const btn = dd.querySelector('.nav-dropdown-btn');
    if (!btn) return;
    const fijar = (abierto) => { dd.classList.toggle('abierto', abierto); btn.setAttribute('aria-expanded', String(abierto)); };
    btn.addEventListener('click', (e) => { e.stopPropagation(); fijar(!dd.classList.contains('abierto')); });
    document.addEventListener('click', (e) => { if (!dd.contains(e.target)) fijar(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fijar(false); });
    dd.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => fijar(false)));
  });
})();

// Enlaces con data-plan (p. ej. «Solicitar firma electrónica»): al ir al
// formulario de contacto, dejan elegida esa opción en «Plan de interés».
document.querySelectorAll('a[data-plan]').forEach((a) => {
  a.addEventListener('click', () => {
    const select = document.getElementById('plan');
    if (select && [...select.options].some((o) => o.value === a.dataset.plan)) select.value = a.dataset.plan;
  });
});

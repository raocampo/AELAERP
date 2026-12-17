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
        }
      });
    },
    { threshold: 0.35 }
  );
  sections.forEach((s) => sectionObserver.observe(s));

  // ── Formulario de contacto: arma la solicitud y la abre en WhatsApp ──
  //    (la web no tiene servidor de correo; así la solicitud sí llega)
  const form = document.getElementById('contact-form');
  if (form) {
    const WHATSAPP = '593978893520';
    const errorEl = document.getElementById('contact-error');
    const valor = (id) => ((document.getElementById(id) || {}).value || '').trim();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const nombre = valor('nombre');
      const email = valor('email');
      let error = '';
      if (!nombre) error = 'Escribe tu nombre.';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) error = 'Escribe un correo electrónico válido.';
      if (errorEl) { errorEl.textContent = error; errorEl.hidden = !error; }
      if (error) return;
      const lineas = ['Hola, quiero solicitar una demo de AELA ERP.', '', 'Nombre: ' + nombre];
      if (valor('empresa')) lineas.push('Empresa / RUC: ' + valor('empresa'));
      lineas.push('Correo: ' + email);
      if (valor('telefono')) lineas.push('Teléfono: ' + valor('telefono'));
      if (valor('plan')) lineas.push('Plan de interés: ' + valor('plan'));
      if (valor('mensaje')) lineas.push('', 'Mensaje: ' + valor('mensaje'));
      window.open('https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(lineas.join('\n')), '_blank', 'noopener');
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

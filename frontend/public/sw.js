// ============================================================
//  AELA ERP — Service Worker (PWA offline)
//  public/sw.js
//
//  Estrategias:
//    - App shell (HTML/CSS/JS): Cache First
//    - API GET (productos/clientes): Network First con fallback a caché
//    - API POST/PUT/DELETE: Network First; si falla por conexión →
//      guarda en cola IndexedDB (Background Sync)
// ============================================================

const CACHE_APP    = 'aela-app-v7';
const CACHE_API    = 'aela-api-v3';
const SYNC_TAG     = 'aela-sync-queue';

// Archivos del app shell que se cachean en la instalación
const APP_SHELL = [
  '/',
  '/index.html',
];

// Rutas de API que se cachean para uso offline (lectura)
const API_CACHEABLE = [
  '/api/productos',
  '/api/clientes',
];

// ─── Instalación ────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_APP)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// ─── Activación ─────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_APP && k !== CACHE_API)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ─── Helpers ────────────────────────────────────────────────
function esRutaAppShell(url) {
  const { pathname } = new URL(url);
  return !pathname.startsWith('/api/') && !pathname.startsWith('/uploads/');
}

function esAPILectura(url, method) {
  if (method !== 'GET') return false;
  const { pathname } = new URL(url);
  return API_CACHEABLE.some((ruta) => pathname.startsWith(ruta));
}

function esErrorConectividad(err) {
  return err instanceof TypeError && (
    err.message.includes('Failed to fetch') ||
    err.message.includes('NetworkError') ||
    err.message.includes('Load failed')
  );
}

const esHtmlRecibido = (resp) => (resp.headers.get('content-type') || '').includes('text/html');

async function responderAsset(request) {
  const guardado = await caches.match(request);
  if (guardado && !esHtmlRecibido(guardado)) return guardado;
  try {
    const resp = await fetch(request);
    if (esHtmlRecibido(resp)) return new Response('', { status: 404 });
    if (resp.ok) {
      const copia = resp.clone();
      caches.open(CACHE_APP).then((c) => c.put(request, copia));
    }
    return resp;
  } catch {
    return new Response('', { status: 503 });
  }
}

// ─── Intercepción de peticiones ─────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { method, url } = request;

  // 1. index.html → Network First (siempre la versión más reciente para evitar
  //    que el SW sirva el HTML viejo con referencias a bundles JS obsoletos)
  if (esRutaAppShell(url) && method === 'GET') {
    const isHtml = url.endsWith('/') || url.endsWith('/index.html') || !url.split('/').pop().includes('.');
    if (isHtml) {
      event.respondWith(
        fetch(request)
          .then((resp) => {
            if (resp.ok) {
              const cloned = resp.clone();
              caches.open(CACHE_APP).then((c) => c.put(request, cloned));
            }
            return resp;
          })
          .catch(() =>
            caches.match(request).then(
              (cached) => cached || new Response('Offline', { status: 503 })
            )
          )
      );
      return;
    }

    // Programa (/assets): nunca guardar ni entregar la página HTML en su lugar.
    // Pasa tras publicar, cuando se pide un archivo que ya no existe.
    if (new URL(url).pathname.startsWith('/assets/')) {
      event.respondWith(responderAsset(request));
      return;
    }

    // Demás archivos estáticos → Cache First (actualiza en background)
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((resp) => {
            if (resp.ok) {
              const cloned = resp.clone();
              caches.open(CACHE_APP).then((c) => c.put(request, cloned));
            }
            return resp;
          })
          .catch(() => cached || new Response('Offline', { status: 503 }));

        return cached || networkFetch;
      })
    );
    return;
  }

  // 2. API lectura cacheables → Network First con fallback
  if (esAPILectura(url, method)) {
    event.respondWith(
      fetch(request.clone())
        .then((resp) => {
          if (resp.ok) {
            const cloned = resp.clone();
            caches.open(CACHE_API).then((c) => c.put(request, cloned));
          }
          return resp;
        })
        .catch(() =>
          caches.match(request).then(
            (cached) => cached || new Response(
              JSON.stringify({ ok: false, offline: true, data: [] }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
          )
        )
    );
    return;
  }

  // 3. Todo lo demás de /api/ → siempre red directa, nunca caché
  if (new URL(url).pathname.startsWith('/api/')) {
    event.respondWith(fetch(request));
    return;
  }

  // 4. Resto (no /api/) → Network First con fallback a caché del app shell
});

// ─── Background Sync ─────────────────────────────────────────
self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(procesarColaSync());
  }
});

async function procesarColaSync() {
  // Notificar a las pestañas abiertas para que procesen su cola IndexedDB
  const clients = await self.clients.matchAll({ type: 'window' });
  clients.forEach((client) => {
    client.postMessage({ type: 'AELA_SYNC_NOW' });
  });
}

// ─── Mensajes desde la app ───────────────────────────────────
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data?.type === 'CACHE_INVALIDATE') {
    const { key } = event.data;
    if (key) {
      caches.open(CACHE_API).then((c) => c.delete(key));
    }
  }
});

// ─── Avisos del taller al cliente (Web Push, 2026-12-20) ────
// El backend (utils/avisosCliente.js) envía { titulo, texto, url, etiqueta }.
self.addEventListener('push', (event) => {
  let datos = {};
  try { datos = event.data ? event.data.json() : {}; } catch { datos = { texto: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(datos.titulo || 'Su orden de servicio', {
    body: datos.texto || 'Hay novedades en su orden.',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: datos.etiqueta || 'aela-orden',
    renotify: true,
    data: { url: datos.url || '/estado-orden' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = new URL(event.notification.data?.url || '/estado-orden', self.location.origin).href;
  event.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const v of ventanas) {
      if (v.url === destino && 'focus' in v) return v.focus();
    }
    return self.clients.openWindow ? self.clients.openWindow(destino) : undefined;
  })());
});

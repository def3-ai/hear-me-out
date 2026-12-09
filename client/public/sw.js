const CACHE_NAME = 'hearmeout-v2';
const STATIC_ASSETS = [
  '/',
  '/manifest.json',
  '/favicon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  
  const url = new URL(event.request.url);
  
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request).catch(() => {
        return new Response(JSON.stringify({ error: 'Offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        fetch(event.request).then((response) => {
          if (response.ok) {
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, response.clone());
            });
          }
        }).catch(() => {});
        return cachedResponse;
      }

      return fetch(event.request).then((response) => {
        if (response.ok && !url.pathname.startsWith('/api/')) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      }).catch(() => {
        if (event.request.destination === 'document') {
          return caches.match('/');
        }
        return new Response('Offline', { status: 503 });
      });
    })
  );
});

self.addEventListener('push', (event) => {
  const data = event.data?.json() || {};
  const title = data.title || 'hear me out!';
  // Persist the destination URL on the notification so the click handler
  // can route the user to the right page (e.g. /record?prompt=...).
  // Stored as a structured object — and we keep `url` at the top level too
  // so older client SWs that read a string still get the right destination.
  const url = data.url || '/';
  const options = {
    body: data.body || 'You have a new notification',
    icon: '/favicon.png',
    badge: '/favicon.png',
    data: { url },
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  // Backwards-compat: older notifications stored data as a plain string.
  const raw = event.notification.data;
  const targetUrl =
    (raw && typeof raw === 'object' && raw.url) ||
    (typeof raw === 'string' && raw) ||
    '/';

  event.waitUntil((async () => {
    const allClients = await clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });

    // Resolve to the same origin so we can compare against client URLs.
    let absoluteUrl;
    try {
      absoluteUrl = new URL(targetUrl, self.location.origin).href;
    } catch {
      absoluteUrl = self.location.origin + '/';
    }

    // If a tab is already open at the exact target URL, focus it.
    for (const client of allClients) {
      if (client.url === absoluteUrl && 'focus' in client) {
        return client.focus();
      }
    }

    // Otherwise, navigate an existing tab on this origin (preferred over
    // opening a brand-new window the user has to find), or open a new one.
    for (const client of allClients) {
      if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
        try {
          await client.navigate(absoluteUrl);
          return client.focus();
        } catch {
          // navigate can throw on cross-origin or detached clients; fall through.
        }
      }
    }

    return clients.openWindow(absoluteUrl);
  })());
});

// Service Worker mínimo requerido para habilitar instalación PWA (Android Chrome / Edge / Desktop)
const CACHE_NAME = 'cj-systems-pwa-v2'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

// Estrategia network-first: siempre contenido fresco en vivo
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  )
})

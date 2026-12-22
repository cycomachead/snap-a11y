/*
    python-coi-sw.js — cross-origin isolation for python.html on static hosts

    input(), sensing and Stop-as-KeyboardInterrupt need SharedArrayBuffer,
    which needs the page to be served with
        Cross-Origin-Opener-Policy: same-origin
        Cross-Origin-Embedder-Policy: credentialless
    Hosts that can't send headers (e.g. GitHub Pages) get them from this
    service worker instead: it re-serves same-origin responses with the
    headers added. python.html registers it for python.html and python/
    (not the whole folder, so Snap!'s own sw.js keeps serving snap.html)
    and reloads once.
    Servers that do send the headers (tests/serve.py) never register it.
*/

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event =>
    event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
    const request = event.request;
    if (new URL(request.url).origin !== self.location.origin) {
        return; // cross-origin: untouched (credentialless COEP allows it)
    }
    if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') {
        return;
    }
    event.respondWith(fetch(request).then(response => {
        if (response.status === 0 || response.type === 'opaqueredirect') {
            return response;
        }
        const headers = new Headers(response.headers);
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers
        });
    }));
});

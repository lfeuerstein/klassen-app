/* Klassen-App in Moodle: hält die Programmdateien auf dem Gerät, damit die App ohne Internet startet (seit Stand .35).
   Nur Programmdateien, keine Daten (die speichert app.js). Läuft nur auf Geräten, auf denen „ohne Internet nutzen“ eingeschaltet ist, und nur für den
   Ordner der App. moodle-paket.mjs legt diese Datei als „sw.js“ ins Paket und setzt den Stand ein. */
const STAND = '__STAND__';
const ORDNER = new URL('./', self.location.href).pathname;
const VORSATZ = 'klassen-app-moodle|' + ORDNER + '|';
const CACHE = VORSATZ + STAND;
const DATEIEN = ['index.html', 'app.css', 'app.js', 'abgleich.js', 'pico.js', 'facefinder.bin', 'icons/icon-180.png', 'icons/icon-192.png'];

// Ganz oder gar nicht: Kommt eine Datei nicht, kommt stattdessen die Anmeldeseite oder passt sie nicht zu diesem Stand, bleibt die bisherige Fassung.
async function laden() {
  const geladen = [];
  for (const d of DATEIEN) {
    const r = await fetch(new Request(ORDNER + d + '?sw=' + STAND, { credentials: 'same-origin', cache: 'reload', redirect: 'error' }));
    if (!r.ok) throw new Error(d + ': ' + r.status);
    // Ganz einlesen statt r.clone(): Liest man nur eine Hälfte eines Klons, kann der Browser bei größeren Dateien (app.js) hängen bleiben
    const daten = await r.arrayBuffer(), text = /\.(html|js)$/.test(d) ? new TextDecoder().decode(daten) : '';
    if (d === 'index.html' && !text.includes('app.js?v=' + STAND)) throw new Error('index.html gehört zu einem anderen Stand');
    if (d === 'app.js' && !text.includes("const STAND = '" + STAND + "'")) throw new Error('app.js gehört zu einem anderen Stand');
    geladen.push([d, new Response(daten, { headers: { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream' } })]);
  }
  const c = await caches.open(CACHE);
  for (const [d, r] of geladen) await c.put(ORDNER + d, r);
}
self.addEventListener('install', (e) => e.waitUntil(laden().then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => {
  // Nur eigene ältere Fassungen dieses Ordners löschen – unter derselben Moodle-Adresse liegen auch andere Lernpakete
  e.waitUntil(caches.keys().then((namen) => Promise.all(namen.filter((n) => n.startsWith(VORSATZ) && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || !u.pathname.startsWith(ORDNER)) return; // Moodle selbst (Daten, Fotos, Anmeldung) nie anfassen
  if (u.searchParams.has('anmelden')) return; // „Jetzt anmelden“ muss zu Moodle
  const v = u.searchParams.get('v'); if (v && v !== STAND) return; // nie eine neue Seite mit altem Programm mischen (Fehler vom 27.11.2026)
  const datei = u.pathname.slice(ORDNER.length) || 'index.html';
  if (!DATEIEN.includes(datei)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(ORDNER + datei)).then((r) => r || fetch(e.request)));
});

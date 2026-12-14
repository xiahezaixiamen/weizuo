// Cache the published UI only. No chat requests, user data or third-party hosts.
const prefix = 'weizuo-shell-' + self.registration.scope + '-';
const current = prefix + '20261214-connect2';
const assets = [
  './', 'index.html', 'style.css', 'messenger.css', 'messenger.js', 'table.css', 'circle.js', 'people.js', 'dates.js', 'limits.js', 'play.js', 'circle.css', 'table.js', 'studio.css', 'app.js', 'chat-log.js', 'conversation.js',
  'personal-info.js', 'voice.js', 'library.js', 'backups.js', 'studio.js', 'manifest.webmanifest',
  'billing.js', 'usage.js', 'usage.css', 'portraits.js', 'relations.js',
  'life.js', 'life.css', 'cast.js', 'initiative.js',
  'rhythm.js', 'rhythm.css', 'storage.js', 'database.js',
  'chat-import.css', 'chat-import.js', 'role-archive.js', 'transcript.js',
  'icons.svg', 'room.svg', 'mark.svg', 'app-192.png', 'app-512.png', 'roles.json',
  ...['_group', '阿棠', '一禾', '林序', '周野', '小雨', '江见'].map(name => 'roles/' + name + '.md')
].map(path => new URL(path, self.registration.scope).href);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(current).then(cache => cache.addAll(assets.map(url => new Request(url, {cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(key => key.startsWith(prefix) && key !== current).map(key => caches.delete(key)))
  ).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.search = '';
  if (!assets.includes(url.href)) return;
  event.respondWith(fetch(event.request, {cache:"no-cache"}).catch(async () => {
    const cache = await caches.open(current);
    return await cache.match(url.href) ?? Response.error();
  }));
});

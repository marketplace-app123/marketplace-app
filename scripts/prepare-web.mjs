import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const directory = new URL('../dist/', import.meta.url);
const html = new URL('index.html', directory);
const index = (await readFile(html, 'utf8'))
  .replace('<html lang="en">', '<html lang="it">')
  .replace('</head>', [
    '<link rel="manifest" href="/manifest.webmanifest">',
    '<meta name="theme-color" content="#b91d32">',
    '<link rel="apple-touch-icon" href="/market-icon-192.png">',
    '<script src="/install.js" defer></script>',
    '</head>',
  ].join('\n'));
await writeFile(html, index);
for (const size of [192, 512]) {
  const logo = new URL('../assets/market-brand.png', import.meta.url);
  await sharp(await readFile(logo)).resize(size, size).png().toFile(new URL('market-icon-' + size + '.png', directory).pathname);
}
const files = ['/', '/manifest.webmanifest', '/install.js', '/market-icon-192.png', '/market-icon-512.png'];
for (const folder of ['_expo', 'assets']) {
  let entries;
  try {
    entries = await readdir(new URL(folder + '/', directory), { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' && folder === 'assets') continue;
    throw error;
  }
  files.push(...entries.filter(entry => entry.isFile())
    .map(entry => '/' + (entry.parentPath + '/' + entry.name).slice(directory.pathname.length)));
}
const hash = createHash('sha256').update(index).update(files.join('|')).digest('hex').slice(0, 16);
await writeFile(new URL('sw.js', directory), `
const cacheName = ${JSON.stringify('ef-market-' + hash)};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(${JSON.stringify(files)})));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('ef-market-') && key !== cacheName)
    .map(key => caches.delete(key)))));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === '/' && !url.search) {
    event.respondWith(fetch(event.request).catch(() => caches.open(cacheName).then(cache => cache.match('/'))));
  } else if ((url.pathname.startsWith('/_expo/') || url.pathname.startsWith('/assets/')) && !url.search) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(event.request)) || fetch(event.request)));
  }
});
`);

/* Hands the locked film to the player. film.bin lies locked on the server (AES-256-CTR); the player asks for film.mp4, which does not exist:
   this worker fetches the same stretch of film.bin, opens it with the key the page gave it, and answers. So the film starts at once and can jump. */
const PART = 1 << 20;
let K = null;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
async function take(f) { return K = { key: await crypto.subtle.importKey('raw', f.key, 'AES-CTR', false, ['decrypt']), iv: f.iv, size: f.size } }
self.addEventListener('message', e => { if (e.data && e.data.film) e.waitUntil(take(e.data.film).then(() => e.ports[0] && e.ports[0].postMessage('ok'))) });
/* the browser puts a quiet worker to sleep and it forgets the key: it asks the page again */
async function ask(id) {
  const pages = await self.clients.matchAll({ type: 'window' }), c = pages.find(p => p.id === id) || pages[0]; if (!c) return null;
  return new Promise(done => { const m = new MessageChannel(); m.port1.onmessage = e => take(e.data.film).then(done, () => done(null)); c.postMessage('film key?', [m.port2]); setTimeout(() => done(null), 4000) });
}
async function piece(k, a, b) {          // the open bytes a to b
  const a0 = a - a % 16, r = await fetch('film.bin', { headers: { Range: `bytes=${a0}-${b}` } }); if (!r.ok) throw new Error('film ' + r.status);
  let x = new Uint8Array(await r.arrayBuffer()); if (r.status === 200) x = x.subarray(a0, b + 1);
  const n = new Uint8Array(k.iv); new DataView(n.buffer).setBigUint64(8, BigInt(a0 / 16));
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', counter: n, length: 64 }, k.key, x)).subarray(a - a0);
}
async function film(e) {
  const k = K || await ask(e.clientId); if (!k) return new Response(null, { status: 503 });
  const m = /bytes=(\d*)-(\d*)/.exec(e.request.headers.get('range') || ''), head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (!m) { let p = 0; return new Response(new ReadableStream({ async pull(c) { if (p >= k.size) return c.close(); const q = Math.min(p + PART, k.size) - 1; c.enqueue(await piece(k, p, q)); p = q + 1 } }), { headers: { ...head, 'Content-Length': k.size } }) }
  let a = m[1] ? +m[1] : Math.max(0, k.size - +m[2]), b = m[1] && m[2] ? +m[2] : k.size - 1;
  if (a >= k.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${k.size}` } });
  b = Math.min(b, k.size - 1, a + PART - 1); const x = await piece(k, a, b);
  return new Response(x, { status: 206, headers: { ...head, 'Content-Range': `bytes ${a}-${b}/${k.size}`, 'Content-Length': x.length } });
}
self.addEventListener('fetch', e => { if (new URL(e.request.url).pathname.endsWith('/film.mp4')) e.respondWith(film(e).catch(() => new Response(null, { status: 502 }))) });

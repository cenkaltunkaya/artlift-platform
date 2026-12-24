// test-07: uygulamanın web çıktısını (expo export) sunar, /api isteklerini gerçek API'ye aktarır (aynı köken; CORS gerekmez).
// Kullanım: node e2e/sunucu.mjs <çıktı klasörü> <port> <API adresi>
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const [dir = 'dist', port = '8081', api = 'http://localhost:4000'] = process.argv.slice(2);
const target = new URL(api);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.ico': 'image/x-icon' };

http
  .createServer((req, res) => {
    if (req.url.startsWith('/api/')) {
      const up = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...req.headers, host: target.host } }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', () => res.writeHead(502).end());
      return req.pipe(up);
    }
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const file = join(dir, path);
    const ok = (file + sep).startsWith(normalize(dir + sep)) && existsSync(file) && statSync(file).isFile();
    const send = ok ? file : join(dir, 'index.html'); // tek sayfa: bilinmeyen yol uygulamaya düşer
    res.writeHead(200, { 'content-type': TYPES[extname(send)] ?? 'application/octet-stream' });
    createReadStream(send).pipe(res);
  })
  .listen(Number(port), '127.0.0.1', () => console.log(`uygulama: http://localhost:${port} → API ${api}`));

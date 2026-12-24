// Serves the unpacked course from 127.0.0.1 and answers AICC (HACP) calls.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { safeJoin } from '../package/load.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.xml': 'application/xml', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.vtt': 'text/vtt', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
};

const HACP_START = [
  'error=0', 'error_text=Successful', 'version=4.0', 'aicc_data=[core]', 'student_id=learner',
  'student_name=Learner, Test', 'lesson_location=', 'lesson_status=not attempted', 'score=', 'time=00:00:00', '',
].join('\r\n');

export async function serveCourse(dir) {
  const aicc = [];
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/__aicc') {
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 1e6) break; }
        const form = new URLSearchParams(body);
        const command = (form.get('command') ?? '').toLowerCase();
        aicc.push({ command, data: form.get('aicc_data') ?? '' });
        res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
        res.end(command === 'getparam' ? HACP_START : 'error=0\r\nerror_text=Successful\r\n');
        return;
      }
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = safeJoin(dir, relative);
      const info = await stat(file);
      if (!info.isFile()) throw new Error('not a file');
      const headers = {
        'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      };
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
        if (start > end) { res.writeHead(416); res.end(); return; }
        res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${info.size}`, 'content-length': end - start + 1 });
        createReadStream(file, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { ...headers, 'content-length': info.size });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    aicc,
    urlFor(launch, type) {
      if (/^https?:/i.test(launch.href)) return launch.href + (launch.query ?? '');
      const [file, ownQuery = ''] = launch.href.split('?');
      const url = new URL(file.split('/').map(encodeURIComponent).join('/'), `${origin}/`);
      const query = [ownQuery, (launch.query ?? '').replace(/^\?/, '')].filter(Boolean);
      if (type === 'aicc') query.push(`aicc_sid=courseproof&aicc_url=${encodeURIComponent(`${origin}/__aicc`)}`);
      if (query.length) url.search = query.join('&');
      return url.href;
    },
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

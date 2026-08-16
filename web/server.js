#!/usr/bin/env node
// MyObsidian Web — serves the same renderer the Mac app uses, over HTTP, from
// the machine that actually holds the vault (typically a Mac mini).
//
// Intended for personal use over a tailnet: plain HTTP guarded by a bearer
// token (the tailnet link itself is encrypted by Tailscale/WireGuard). Do not
// put this on the open internet as-is.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const vaultLib = require(path.join(ROOT, 'lib', 'vault'));
const { renderNoteHtml, exportVault } = require(path.join(ROOT, 'lib', 'exporter'));
const { buildNoteIndex } = require(path.join(ROOT, 'lib', 'note-index'));
const { createRenderer } = require(path.join(ROOT, 'lib', 'markdown'));
const { syncToVault } = require(path.join(ROOT, 'lib', 'claude-sync'));

const PORT = parseInt(process.env.MYOB_WEB_PORT || '8898', 10);
const HOST = process.env.MYOB_WEB_BIND || '0.0.0.0';
const NO_AUTH = process.env.MYOB_WEB_NO_AUTH === '1';
const VAULT = path.resolve(process.env.MYOB_VAULT || path.join(os.homedir(), 'Obsidian'));

if (!fs.existsSync(VAULT) || !fs.statSync(VAULT).isDirectory()) {
  console.error(`Vault 不存在：${VAULT}\n請用 MYOB_VAULT=/path/to/vault 指定。`);
  process.exit(1);
}

/* ---------------- auth ---------------- */

// One stable token per install, kept 0600 next to the app's own support files.
function loadToken() {
  const dir = path.join(os.homedir(), 'Library', 'Application Support', 'MyObsidian');
  const file = path.join(dir, 'web_token');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing) return existing;
  } catch { /* first run */ }
  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
}

const TOKEN = NO_AUTH ? null : loadToken();
const COOKIE = 'myob_token';

function tokenFrom(req) {
  const url = new URL(req.url, 'http://localhost');
  const fromQuery = url.searchParams.get('token');
  if (fromQuery) return fromQuery;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookie = (req.headers.cookie || '').split(';').map((c) => c.trim());
  const hit = cookie.find((c) => c.startsWith(`${COOKIE}=`));
  return hit ? decodeURIComponent(hit.slice(COOKIE.length + 1)) : '';
}

function authed(req) {
  if (NO_AUTH) return true;
  const given = Buffer.from(tokenFrom(req) || '');
  const want = Buffer.from(TOKEN);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

/* ---------------- helpers ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8'
};

const sendJson = (res, code, body) => {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
};

const sendText = (res, code, text) => {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      // A note is text; anything this large is a bug or an attack.
      if (size > 32 * 1024 * 1024) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

// Serve a file from an allow-listed base directory, never above it.
function sendFile(res, baseDir, relPath, transform) {
  const abs = path.resolve(baseDir, relPath);
  if (abs !== baseDir && !abs.startsWith(baseDir + path.sep)) return sendText(res, 403, 'forbidden');
  let data;
  try {
    data = fs.readFileSync(abs);
  } catch {
    return sendText(res, 404, 'not found');
  }
  const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  if (transform) data = Buffer.from(transform(data.toString('utf8')), 'utf8');
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length });
  res.end(data);
}

// index.html is written for Electron (node_modules siblings, `require` in the
// page). Rewire it for the browser: vendor paths, plus the one shared lib the
// browser genuinely needs on `window`.
//
// Markdown itself is rendered here rather than in the browser: highlight.js
// ships no single-file browser bundle, and pulling in a bundler to make one
// would buy little — the note is already a round trip away, and rendering
// server-side keeps a single source of truth for preview and export output.
const WEB_DEPS = '<script src="/lib/note-index.js"></script>';

const transformIndex = (html) => html
  .replace(/\.\.\/node_modules\//g, '/vendor/')
  .replace('<!-- MYOB_WEB_DEPS -->', WEB_DEPS);

/* ---------------- vault change events (SSE) ---------------- */

const clients = new Set();
let notifyTimer = null;

// The note list backs both the sidebar and wikilink resolution, and preview
// renders ask for it on every keystroke — walking the vault each time would
// be wasteful, so cache it and let the watcher below invalidate.
let noteCache = null;
const cachedNotes = () => (noteCache ||= vaultLib.listNotes(VAULT));

try {
  fs.watch(VAULT, { recursive: true }, () => {
    noteCache = null;
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      for (const res of clients) res.write('data: change\n\n');
    }, 300);
  });
} catch {
  console.warn('watch 不可用,前端將不會自動反映外部檔案變動。');
}

// Live preview of the buffer being typed — which may differ from what is on
// disk, so the text comes from the client rather than being read back.
function renderPreview(rel, text) {
  const resolveNote = buildNoteIndex(cachedNotes().map((n) => n.rel));
  const dirRel = path.posix.dirname(rel || '');
  const renderer = createRenderer({
    resolveWikilink: (target) => ({ href: '#', exists: !!resolveNote(target) }),
    resolveAsset: (href) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return href;
      const clean = decodeURIComponent(href.split('#')[0].split('?')[0]);
      const assetRel = path.posix.normalize(path.posix.join(dirRel === '.' ? '' : dirRel, clean));
      if (assetRel.startsWith('..')) return href;
      return `/api/asset?rel=${encodeURIComponent(assetRel)}`;
    },
    rewriteLink: (href) => href
  });
  return renderer.renderBody(text);
}

/* ---------------- API ---------------- */

// Endpoints that change the note set; fs.watch will also fire, but not before
// the client asks for the tree it expects to have changed.
const MUTATING = new Set(['/api/file', '/api/note', '/api/folder', '/api/rename', '/api/delete', '/api/claude-sync']);

async function handleApi(req, res, url) {
  const { pathname, searchParams } = url;
  const rel = searchParams.get('rel') || '';
  if (req.method === 'POST' && MUTATING.has(pathname)) noteCache = null;

  if (pathname === '/api/info') {
    return sendJson(res, 200, { name: path.basename(VAULT), vault: VAULT, host: os.hostname().replace(/\.local$/i, '') });
  }

  if (pathname === '/api/tree') {
    return sendJson(res, 200, { notes: cachedNotes() });
  }

  if (pathname === '/api/preview' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, { html: renderPreview(body.rel || '', body.content ?? '') });
  }

  if (pathname === '/api/exists') {
    let exists = false;
    try {
      exists = fs.existsSync(vaultLib.resolveInside(VAULT, rel));
    } catch { /* outside the vault counts as absent */ }
    return sendJson(res, 200, { exists });
  }

  if (pathname === '/api/file' && req.method === 'GET') {
    return sendJson(res, 200, { content: vaultLib.readNote(VAULT, rel) });
  }

  if (pathname === '/api/file' && req.method === 'POST') {
    const body = await readBody(req);
    vaultLib.writeNote(VAULT, body.rel, body.content ?? '');
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/note' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, { rel: vaultLib.createNote(VAULT, body.folderRel || '', body.name) });
  }

  if (pathname === '/api/folder' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, { rel: vaultLib.createFolder(VAULT, body.folderRel || '', body.name) });
  }

  if (pathname === '/api/rename' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, { rel: vaultLib.renameEntry(VAULT, body.rel, body.newName, body.type) });
  }

  if (pathname === '/api/delete' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, { rel: vaultLib.trashEntry(VAULT, body.rel) });
  }

  if (pathname === '/api/asset') {
    return sendFile(res, VAULT, vaultLib.resolveInside(VAULT, rel));
  }

  if (pathname === '/api/render') {
    const abs = vaultLib.resolveInside(VAULT, rel);
    return sendJson(res, 200, { html: renderNoteHtml(abs, { dark: searchParams.get('dark') !== '0' }) });
  }

  if (pathname === '/api/claude-sync' && req.method === 'POST') {
    const body = await readBody(req);
    if (body.auto && !fs.existsSync(path.join(VAULT, 'Claude 記憶'))) return sendJson(res, 200, null);
    const result = syncToVault(VAULT);
    // mainNote is an absolute path on *this* machine; the browser can only
    // address notes vault-relatively.
    return sendJson(res, 200, {
      ...result,
      mainNoteRel: vaultLib.toRel(VAULT, result.mainNote),
      host: os.hostname().replace(/\.local$/i, '')
    });
  }

  if (pathname === '/api/export-vault') {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myob-export-'));
    const siteDir = path.join(tmp, 'vault-site');
    const zipPath = path.join(tmp, 'vault-site.zip');
    try {
      fs.mkdirSync(siteDir, { recursive: true });
      const result = exportVault(VAULT, siteDir);
      execFileSync('/usr/bin/zip', ['-r', '-q', zipPath, 'vault-site'], { cwd: tmp });
      const data = fs.readFileSync(zipPath);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': data.length,
        'Content-Disposition': 'attachment; filename="vault-site.zip"',
        'X-Note-Count': String(result.notes),
        'X-Asset-Count': String(result.assets)
      });
      return res.end(data);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  if (pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write('retry: 3000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return undefined;
  }

  return sendText(res, 404, 'not found');
}

/* ---------------- server ---------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (!authed(req)) {
    return sendText(res, 401, 'unauthorized — 請用伺服器啟動時列出的帶 token 網址開啟。');
  }

  // First authenticated hit carries the token in the query string; park it in
  // a cookie so stylesheets, scripts and images load without it.
  if (!NO_AUTH && url.searchParams.get('token')) {
    res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(TOKEN)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  }

  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return sendFile(res, path.join(ROOT, 'src'), 'index.html', transformIndex);
    }
    if (url.pathname.startsWith('/vendor/')) {
      return sendFile(res, path.join(ROOT, 'node_modules'), url.pathname.slice('/vendor/'.length));
    }
    if (url.pathname.startsWith('/lib/')) {
      return sendFile(res, path.join(ROOT, 'lib'), url.pathname.slice('/lib/'.length));
    }
    return sendFile(res, path.join(ROOT, 'src'), url.pathname.replace(/^\/+/, ''));
  } catch (err) {
    console.error(`${req.method} ${url.pathname} →`, err.message);
    return sendText(res, 400, String(err.message || err));
  }
});

// Every address this machine answers on, so the startup banner can show the
// tailnet URL you actually want to bookmark.
function addresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family !== 'IPv4' || ni.internal) continue;
      out.push({ ip: ni.address, tailnet: ni.address.startsWith('100.') });
    }
  }
  return out.sort((a, b) => Number(b.tailnet) - Number(a.tailnet));
}

server.listen(PORT, HOST, () => {
  const suffix = TOKEN ? `/?token=${TOKEN}` : '/';
  console.log(`MyObsidian Web listening on port ${PORT}${TOKEN ? '' : ' (no auth)'}`);
  console.log(`  vault:  ${VAULT}`);
  console.log(`  local:  http://127.0.0.1:${PORT}${suffix}`);
  for (const { ip, tailnet } of addresses()) {
    console.log(`  ${tailnet ? 'tailnet' : 'lan'}: http://${ip}:${PORT}${suffix}`);
  }
  if (!TOKEN) {
    console.warn('\n⚠️  MYOB_WEB_NO_AUTH=1 — 任何連得到這個 port 的人都能讀寫你的筆記。');
  }
});

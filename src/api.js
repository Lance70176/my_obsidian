// The one seam between renderer.js and the outside world.
//
// Two implementations behind an identical async interface:
//   electron — talks to the local filesystem and the main process over IPC
//   web      — talks to web/server.js over HTTP, running on the Mac that
//              actually holds the vault
//
// The renderer keeps addressing notes by absolute path in both modes. Under
// Electron those are real paths; on the web they are rooted at the virtual
// VAULT_ROOT below, which this module strips before hitting the API. That is
// what lets one renderer.js serve both shells.
(function (global) {
  const IS_ELECTRON = (() => {
    if (typeof require !== 'function') return false;
    try {
      require('electron');
      return true;
    } catch {
      return false;
    }
  })();

  const VAULT_ROOT = '/vault';
  const MD_EXT = /\.(md|markdown)$/i;

  /* ---------------- electron ---------------- */

  function electronApi() {
    const fs = require('fs');
    const os = require('os');
    const nodePath = require('path');
    const { pathToFileURL } = require('url');
    const { ipcRenderer, webUtils } = require('electron');
    const { listNotes } = require('../lib/vault');
    const { renderNoteHtml, exportVault } = require('../lib/exporter');
    const { syncToVault } = require('../lib/claude-sync');

    let vault = null;
    let watcher = null;

    // Preview images resolve against the note's folder. pathToFileURL handles
    // the per-platform differences (Windows drive letters and backslashes)
    // and percent-encoding.
    const assetUrl = (mdDir, href) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return href;
      const abs = nodePath.resolve(mdDir, decodeURIComponent(href.split('#')[0].split('?')[0]));
      return pathToFileURL(abs).href;
    };

    return {
      mode: 'electron',
      path: nodePath,
      isMac: process.platform === 'darwin',
      // Everything the desktop shell can do that the browser cannot.
      features: { staging: true, reveal: true, chooseVault: true, nativePdf: true, vaultExport: true },
      trashLabel: '將移至垃圾桶。',

      async init() {
        return { vault: localStorage.getItem('lastVault') || null };
      },

      setVault(dir) { vault = dir; },

      chooseVault: () => ipcRenderer.invoke('choose-vault'),

      async list() {
        return listNotes(vault);
      },

      async read(abs) {
        return fs.readFileSync(abs, 'utf8');
      },

      async write(abs, content) {
        fs.writeFileSync(abs, content);
      },

      // beforeunload cannot await; this write has to land synchronously.
      writeOnUnload(abs, content) {
        try {
          fs.writeFileSync(abs, content);
        } catch { /* nothing useful to do while the window is going away */ }
      },

      async exists(abs) {
        return fs.existsSync(abs);
      },

      async isMarkdownFile(abs) {
        try {
          return MD_EXT.test(abs) && fs.statSync(abs).isFile();
        } catch {
          return false;
        }
      },

      async createNote(folderRel, name) {
        const { createNote } = require('../lib/vault');
        return nodePath.join(vault, ...createNote(vault, folderRel, name).split('/'));
      },

      async createFolder(folderRel, name) {
        const { createFolder } = require('../lib/vault');
        return createFolder(vault, folderRel, name);
      },

      async rename(rel, newName, type) {
        const { renameEntry } = require('../lib/vault');
        return nodePath.join(vault, ...renameEntry(vault, rel, newName, type).split('/'));
      },

      // The desktop app has a real trash; prefer it over the vault-local
      // .trash/ folder the web server has to fall back on.
      async remove(rel) {
        await ipcRenderer.invoke('trash-item', nodePath.join(vault, ...rel.split('/')));
      },

      async copyIntoVault(srcAbs) {
        const { uniquePath } = require('../lib/vault');
        const dest = uniquePath(vault, nodePath.basename(srcAbs).replace(MD_EXT, ''), '.md');
        fs.copyFileSync(srcAbs, dest);
        return dest;
      },

      reveal: (abs) => ipcRenderer.invoke('reveal-in-finder', abs),
      openExternal: (url) => ipcRenderer.invoke('open-external', url),

      // Dock drops, Finder "Open With" and command-line paths.
      onOpenFiles(cb) {
        ipcRenderer.on('open-files', (_event, paths) => cb(paths));
      },

      // Files delivered before the renderer was listening — drained once the
      // vault has been restored, so they are not overwritten by the last note.
      takePendingFiles: () => ipcRenderer.invoke('take-pending-files'),

      filePathOf(file) {
        try {
          return webUtils.getPathForFile(file);
        } catch {
          return file.path || '';
        }
      },

      // resolveNote comes from the renderer's live note index; the web
      // implementation resolves wikilinks server-side instead.
      async renderMarkdown(abs, text, resolveNote) {
        const { createRenderer } = require('../lib/markdown');
        const mdDir = nodePath.dirname(abs);
        return createRenderer({
          resolveWikilink: (target) => ({ href: '#', exists: !!resolveNote(target) }),
          resolveAsset: (href) => assetUrl(mdDir, href),
          rewriteLink: (href) => href
        }).renderBody(text);
      },

      async renderNoteHtml(abs, opts) {
        return renderNoteHtml(abs, opts);
      },

      async readNoteRaw(abs) {
        return fs.readFileSync(abs, 'utf8');
      },

      // Save a produced artefact wherever the user points the dialog.
      async saveAs({ title, defaultName, filters, content }) {
        const outPath = await ipcRenderer.invoke('choose-save-file', { title, defaultName, filters });
        if (!outPath) return null;
        fs.writeFileSync(outPath, content);
        return outPath;
      },

      // Rendered in a hidden main-process window and printed to PDF.
      async saveAsPdf({ defaultName, html }) {
        const outPath = await ipcRenderer.invoke('choose-save-file', {
          title: '匯出為 PDF',
          defaultName,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        });
        if (!outPath) return null;
        const tmpHtml = nodePath.join(os.tmpdir(), `myob-pdf-${Date.now()}.html`);
        fs.writeFileSync(tmpHtml, html);
        try {
          await ipcRenderer.invoke('export-pdf', { htmlPath: tmpHtml, outPath });
        } finally {
          fs.rmSync(tmpHtml, { force: true });
        }
        return outPath;
      },

      // Whole-vault static site. embedMermaid is supplied by the renderer
      // because turning a mermaid placeholder into an image needs a DOM.
      async exportVaultInteractive({ embedMermaid }) {
        const outDir = await ipcRenderer.invoke('choose-export-dir');
        if (!outDir) return null;
        if (nodePath.resolve(outDir) === nodePath.resolve(vault)) {
          throw new Error('匯出目的地不能是 Vault 本身,請選擇其他資料夾。');
        }
        const result = exportVault(vault, outDir);
        const htmlFiles = [];
        (function walk(dir) {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = nodePath.join(dir, entry.name);
            if (entry.isDirectory()) walk(abs);
            else if (/\.html$/i.test(entry.name)) htmlFiles.push(abs);
          }
        })(outDir);
        for (const file of htmlFiles) {
          const html = fs.readFileSync(file, 'utf8');
          if (!html.includes('mermaid-block')) continue;
          fs.writeFileSync(file, await embedMermaid(html));
        }
        const indexFile = fs.existsSync(nodePath.join(outDir, 'index.html')) ? 'index.html' : '_toc.html';
        return {
          notes: result.notes,
          assets: result.assets,
          location: outDir,
          indexPath: nodePath.join(outDir, indexFile)
        };
      },

      async claudeSync(auto) {
        if (auto && !fs.existsSync(nodePath.join(vault, 'Claude 記憶'))) return null;
        const result = syncToVault(vault);
        return { ...result, host: os.hostname().replace(/\.local$/i, '') };
      },

      // Recursive watch fires a burst of events; renderer.js debounces.
      watch(dir, onChange) {
        if (watcher) {
          watcher.close();
          watcher = null;
        }
        try {
          watcher = fs.watch(dir, { recursive: true }, onChange);
        } catch { /* unsupported or unreadable — skip live refresh */ }
      }
    };
  }

  /* ---------------- web ---------------- */

  function webApi() {
    const path = global.PathLite;
    let vault = VAULT_ROOT;
    let events = null;

    // The token travels in the URL when you first open the link; keep it in
    // the query string of every API call so a cookie-less browser still works.
    const token = new URLSearchParams(location.search).get('token') || '';
    const withToken = (url) => {
      if (!token) return url;
      return url + (url.includes('?') ? '&' : '?') + `token=${encodeURIComponent(token)}`;
    };

    const toRel = (abs) => {
      const norm = path.resolve(abs);
      if (norm === VAULT_ROOT) return '';
      return norm.startsWith(`${VAULT_ROOT}/`) ? norm.slice(VAULT_ROOT.length + 1) : norm.replace(/^\/+/, '');
    };
    const toAbs = (rel) => (rel ? `${VAULT_ROOT}/${rel}` : VAULT_ROOT);

    async function call(url, options = {}) {
      const res = await fetch(withToken(url), {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(detail || `${res.status} ${res.statusText}`);
      }
      const type = res.headers.get('content-type') || '';
      return type.includes('application/json') ? res.json() : res.text();
    }

    const post = (url, body) => call(url, { method: 'POST', body: JSON.stringify(body) });

    // Hand the browser a file without a server round-trip.
    function download(filename, content, mime) {
      const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return filename;
    }

    return {
      mode: 'web',
      path,
      isMac: /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent),
      // No local filesystem: no drag-in staging area, no Finder, no vault
      // picker (the server owns the vault), no headless PDF printer.
      features: { staging: false, reveal: false, chooseVault: false, nativePdf: false, vaultExport: true },
      // No system trash reachable from here — lib/vault.js moves entries into
      // a .trash/ folder inside the vault instead.
      trashLabel: '將移到 Vault 的 .trash 資料夾。',

      async init() {
        const info = await call('/api/info');
        return { vault: VAULT_ROOT, name: info.name };
      },

      setVault() { /* fixed by the server */ },

      async chooseVault() { return null; },

      async list() {
        const { notes } = await call('/api/tree');
        return notes;
      },

      async read(abs) {
        const { content } = await call(`/api/file?rel=${encodeURIComponent(toRel(abs))}`);
        return content;
      },

      async write(abs, content) {
        await post('/api/file', { rel: toRel(abs), content });
      },

      // A closing tab will not wait for fetch(); sendBeacon is queued by the
      // browser and delivered even after the page is gone.
      writeOnUnload(abs, content) {
        const body = new Blob([JSON.stringify({ rel: toRel(abs), content })], { type: 'application/json' });
        navigator.sendBeacon(withToken('/api/file'), body);
      },

      async exists(abs) {
        const { exists } = await call(`/api/exists?rel=${encodeURIComponent(toRel(abs))}`);
        return exists;
      },

      async isMarkdownFile(abs) {
        return MD_EXT.test(abs) && this.exists(abs);
      },

      async createNote(folderRel, name) {
        const { rel } = await post('/api/note', { folderRel, name });
        return toAbs(rel);
      },

      async createFolder(folderRel, name) {
        const { rel } = await post('/api/folder', { folderRel, name });
        return rel;
      },

      async rename(rel, newName, type) {
        const res = await post('/api/rename', { rel, newName, type });
        return toAbs(res.rel);
      },

      async remove(rel) {
        await post('/api/delete', { rel });
      },

      async copyIntoVault() { return null; },

      reveal() { /* no Finder on the far side */ },
      openExternal: (url) => global.open(url, '_blank', 'noopener'),

      // No Dock, and a dropped File has no server-side path to speak of.
      onOpenFiles() { /* nothing delivers files here */ },
      async takePendingFiles() { return []; },
      filePathOf() { return ''; },

      // Asset URLs are produced server-side, inside the rendered HTML.
      async renderMarkdown(abs, text) {
        const { html } = await post('/api/preview', { rel: toRel(abs), content: text });
        return html;
      },

      async renderNoteHtml(abs, opts = {}) {
        const query = `rel=${encodeURIComponent(toRel(abs))}&dark=${opts.dark === false ? '0' : '1'}`;
        const { html } = await call(`/api/render?${query}`);
        return html;
      },

      async readNoteRaw(abs) {
        return this.read(abs);
      },

      async saveAs({ defaultName, content, mime = 'text/plain;charset=utf-8' }) {
        return download(defaultName, content, mime);
      },

      // No headless printer here — hand the finished HTML to a new tab and let
      // the browser's own "Save as PDF" do the job.
      async saveAsPdf({ html }) {
        const win = global.open('', '_blank');
        if (!win) throw new Error('瀏覽器擋掉了新分頁,請允許彈出視窗後再試。');
        win.document.write(html);
        win.document.close();
        win.addEventListener('load', () => win.print(), { once: true });
        setTimeout(() => { try { win.print(); } catch { /* already printed */ } }, 800);
        return null;
      },

      // The server builds the static site and zips it; the browser downloads
      // the archive. Mermaid placeholders stay as their code-block fallback —
      // rendering them to images would mean shipping every page through this
      // browser and back. The Mac app's export still embeds them.
      async exportVaultInteractive() {
        const res = await fetch(withToken('/api/export-vault'));
        if (!res.ok) throw new Error(await res.text().catch(() => '匯出失敗'));
        const notes = Number(res.headers.get('X-Note-Count') || 0);
        const assets = Number(res.headers.get('X-Asset-Count') || 0);
        download('vault-site.zip', await res.blob(), 'application/zip');
        return {
          notes,
          assets,
          location: 'vault-site.zip(瀏覽器下載)',
          indexPath: null,
          note: 'mermaid 圖表在網頁版匯出中保留為程式碼區塊;要內嵌成圖請用 Mac App 匯出。'
        };
      },

      async claudeSync(auto) {
        const result = await post('/api/claude-sync', { auto: !!auto });
        return result && { ...result, mainNote: toAbs(result.mainNoteRel) };
      },

      // Server-Sent Events stand in for fs.watch.
      watch(_dir, onChange) {
        if (events) events.close();
        events = new EventSource(withToken('/api/events'));
        events.onmessage = () => onChange();
        events.onerror = () => { /* EventSource reconnects on its own */ };
      }
    };
  }

  global.VaultAPI = IS_ELECTRON ? electronApi() : webApi();
  global.VAULT_ROOT = VAULT_ROOT;
})(window);

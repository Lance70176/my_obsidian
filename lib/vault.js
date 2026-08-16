// Vault file operations, shared by the Electron renderer and the web server
// (web/server.js). Everything is expressed in vault-relative POSIX paths so
// the two front-ends speak the same language regardless of platform.
const fs = require('fs');
const path = require('path');
const { walkVault } = require('./exporter');

const MD_EXT = /\.(md|markdown)$/i;

// Resolve a vault-relative POSIX path to an absolute one, refusing anything
// that escapes the vault (`..`, absolute inputs, symlink-free string check).
function resolveInside(vaultRoot, rel) {
  const root = path.resolve(vaultRoot);
  const abs = path.resolve(root, ...String(rel || '').split('/').filter((s) => s && s !== '.'));
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error(`路徑超出 Vault 範圍：${rel}`);
  }
  return abs;
}

const toRel = (vaultRoot, abs) => path.relative(vaultRoot, abs).split(path.sep).join('/');

// The note list the sidebar renders, with the timestamps it sorts by. One
// call replaces the renderer's old walk + per-file statSync loop.
function listNotes(vaultRoot) {
  const { notes } = walkVault(vaultRoot, null);
  return notes.map((rel) => {
    try {
      const st = fs.statSync(path.join(vaultRoot, ...rel.split('/')));
      return { rel, mtime: st.mtimeMs, ctime: st.birthtimeMs || st.ctimeMs };
    } catch {
      return { rel, mtime: 0, ctime: 0 };
    }
  });
}

function readNote(vaultRoot, rel) {
  return fs.readFileSync(resolveInside(vaultRoot, rel), 'utf8');
}

function writeNote(vaultRoot, rel, content) {
  const abs = resolveInside(vaultRoot, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return toRel(vaultRoot, abs);
}

// `<base><ext>`, or `<base> 2<ext>`, `<base> 3<ext>`… if taken.
function uniquePath(dir, base, ext) {
  let candidate = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(candidate); i++) candidate = path.join(dir, `${base} ${i}${ext}`);
  return candidate;
}

// `name` may itself contain "/" to create the note in a subfolder; the
// resolveInside guard keeps the result inside the vault either way.
function createNote(vaultRoot, folderRel, name) {
  const dir = resolveInside(vaultRoot, folderRel);
  const file = uniquePath(dir, String(name).replace(/\.md$/i, ''), '.md');
  resolveInside(vaultRoot, toRel(vaultRoot, file));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `# ${path.basename(file, '.md')}\n\n`);
  return toRel(vaultRoot, file);
}

function createFolder(vaultRoot, folderRel, name) {
  const dir = resolveInside(vaultRoot, [folderRel, name].filter(Boolean).join('/'));
  fs.mkdirSync(dir, { recursive: true });
  return toRel(vaultRoot, dir);
}

// Files get a .md extension added back when the new name dropped it, so
// renaming "筆記" stays a note rather than becoming an extension-less file.
function renameEntry(vaultRoot, rel, newName, type = 'file') {
  const oldAbs = resolveInside(vaultRoot, rel);
  const leaf = type === 'file' && !MD_EXT.test(newName) ? `${newName}.md` : newName;
  const newAbs = path.join(path.dirname(oldAbs), leaf);
  resolveInside(vaultRoot, toRel(vaultRoot, newAbs));
  if (fs.existsSync(newAbs)) throw new Error('同名檔案已存在。');
  fs.renameSync(oldAbs, newAbs);
  return toRel(vaultRoot, newAbs);
}

// The web server has no Finder trash to call, so deletes move the entry into
// a `.trash/` folder inside the vault (hidden from walkVault, which skips
// dot-entries). Recoverable, and never a silent unlink.
function trashEntry(vaultRoot, rel) {
  const abs = resolveInside(vaultRoot, rel);
  const trashDir = path.join(path.resolve(vaultRoot), '.trash');
  fs.mkdirSync(trashDir, { recursive: true });
  const base = path.basename(abs);
  const ext = MD_EXT.test(base) ? path.extname(base) : '';
  const dest = uniquePath(trashDir, base.slice(0, base.length - ext.length), ext);
  fs.renameSync(abs, dest);
  return toRel(vaultRoot, dest);
}

module.exports = {
  resolveInside,
  listNotes,
  readNote,
  writeNote,
  createNote,
  createFolder,
  renameEntry,
  trashEntry,
  uniquePath,
  toRel
};

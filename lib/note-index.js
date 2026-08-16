// Wikilink resolution, shared by the exporter (Node) and the live preview
// (Node under Electron, plain script in the browser) — hence the UMD tail.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteIndex = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  // Match by full vault-relative path (sans extension) first, then by bare
  // note name.
  function buildNoteIndex(noteRelPaths) {
    const byPath = new Map();
    const byName = new Map();
    for (const rel of noteRelPaths) {
      const noExt = rel.replace(/\.(md|markdown)$/i, '');
      byPath.set(noExt.toLowerCase(), rel);
      const name = noExt.split('/').pop().toLowerCase();
      if (!byName.has(name)) byName.set(name, rel);
    }
    return (target) => {
      const key = target.replace(/\.(md|markdown)$/i, '').toLowerCase();
      return byPath.get(key) || byName.get(key.split('/').pop()) || null;
    };
  }

  return { buildNoteIndex };
});

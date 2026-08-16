// A POSIX-only stand-in for Node's `path`, for the browser build where
// `require` does not exist.
//
// In web mode the renderer keeps working with "absolute" paths exactly as it
// does under Electron — they are just rooted at the virtual `/vault` prefix
// that api.js strips before talking to the server. That keeps every
// path.join / path.relative / startsWith(vault + sep) call in renderer.js
// unchanged between the two modes.
(function (global) {
  const normalize = (p) => {
    const absolute = p.startsWith('/');
    const out = [];
    for (const part of p.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (out.length && out[out.length - 1] !== '..') out.pop();
        else if (!absolute) out.push('..');
      } else {
        out.push(part);
      }
    }
    const joined = out.join('/');
    return absolute ? `/${joined}` : joined || '.';
  };

  const PathLite = {
    sep: '/',

    join(...parts) {
      const joined = parts.filter((p) => p !== undefined && p !== null && p !== '').join('/');
      return joined ? normalize(joined) : '.';
    },

    // `resolve` only ever sees vault-rooted inputs here, so right-to-left
    // scanning until an absolute segment is enough.
    resolve(...parts) {
      let resolved = '';
      for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i];
        if (!part) continue;
        resolved = resolved ? `${part}/${resolved}` : part;
        if (part.startsWith('/')) break;
      }
      return normalize(resolved.startsWith('/') ? resolved : `/${resolved}`);
    },

    dirname(p) {
      const norm = normalize(p);
      const at = norm.lastIndexOf('/');
      if (at === -1) return '.';
      if (at === 0) return '/';
      return norm.slice(0, at);
    },

    basename(p, ext) {
      const base = normalize(p).split('/').pop() || '';
      if (ext && base !== ext && base.endsWith(ext)) return base.slice(0, -ext.length);
      return base;
    },

    extname(p) {
      const base = PathLite.basename(p);
      const at = base.lastIndexOf('.');
      return at > 0 ? base.slice(at) : '';
    },

    relative(from, to) {
      const a = normalize(PathLite.resolve(from)).split('/').filter(Boolean);
      const b = normalize(PathLite.resolve(to)).split('/').filter(Boolean);
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i++;
      return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
    }
  };

  global.PathLite = PathLite;
})(window);

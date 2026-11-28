// Library: scan configured folders for Spine skeletons and keep a searchable index.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, saveConfig } from './config.js';
import { readHeader } from './convert/binary.js';

const INDEX = path.join(config.dataDir, 'library.json');
const USER = path.join(config.dataDir, 'user.json');

export const idOf = (file) => crypto.createHash('sha1').update(path.resolve(file).toLowerCase()).digest('hex').slice(0, 12);
export const runtimeFor = (version) => (parseInt(version) >= 4 ? '4.1' : '3.8');

let index = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, 'utf8').replace(/^\uFEFF/, '')) : { scanned: 0, entries: [] };
let byId = new Map(index.entries.map((e) => [e.id, e]));
export const user = fs.existsSync(USER) ? JSON.parse(fs.readFileSync(USER, 'utf8').replace(/^\uFEFF/, '')) : { favorites: [], recent: [], tags: {} };
export function saveUser() { fs.writeFileSync(USER, JSON.stringify(user, null, 2)); }

export function detectVersion(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(2048);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const head = buf.subarray(0, n);
    if (file.toLowerCase().endsWith('.json')) {
      const t = head.toString('utf8');
      const m = t.match(/"spine"\s*:\s*"([^"]+)"/);
      if (m) return m[1];
      return /"bones"\s*:/.test(t) || /"skeleton"\s*:/.test(t) ? '3.8' : null;
    }
    return readHeader(head)?.version || null;
  } finally { fs.closeSync(fd); }
}

let scanning = null;
export function scanStatus() { return { scanning: !!scanning, progress: scanning?.progress || 0, scanned: index.scanned, total: index.entries.length, roots: config.libraryRoots }; }

export function scan() {
  if (scanning) return scanning.promise;
  const state = { progress: 0 };
  state.promise = (async () => {
    const found = [];
    for (const root of config.libraryRoots) {
      if (!fs.existsSync(root)) continue;
      const stack = [root];
      while (stack.length) {
        const dir = stack.pop();
        let ents;
        try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        const skels = ents.filter((e) => e.isFile() && /\.(json|skel)$/i.test(e.name));
        const atlases = ents.filter((e) => e.isFile() && /\.atlas(\.txt)?$/i.test(e.name)).map((e) => e.name);
        const byBase = new Map();
        for (const e of skels) {
          const file = path.join(dir, e.name);
          let version;
          try { version = detectVersion(file); } catch { version = null; }
          if (!version) continue;
          const base = e.name.replace(/\.(json|skel)$/i, '');
          const fmt = e.name.toLowerCase().endsWith('.json') ? 'json' : 'skel';
          const prev = byBase.get(base);
          // same name as json + skel: keep the json (editable), remember the alternative
          if (prev) { if (fmt === 'json') { byBase.set(base, { file, fmt, version, alt: prev.file }); } else prev.alt = file; continue; }
          byBase.set(base, { file, fmt, version });
        }
        for (const [base, s] of byBase) {
          const st = fs.statSync(s.file);
          const rel = path.relative(root, s.file);
          const parts = rel.split(path.sep);
          found.push({
            id: idOf(s.file), name: base, file: s.file, alt: s.alt, dir, root, rel,
            collection: parts.length > 1 ? parts[0] : path.basename(root),
            folder: parts.slice(0, -1).join('/'),
            format: s.fmt, version: s.version, runtime: runtimeFor(s.version), size: st.size, mtime: st.mtimeMs,
            atlases: atlases.length,
          });
          state.progress = found.length;
        }
        for (const e of ents) if (e.isDirectory()) stack.push(path.join(dir, e.name));
        if (found.length % 200 === 0) await new Promise((r) => setImmediate(r));
      }
    }
    found.sort((a, b) => a.rel.localeCompare(b.rel, 'zh-CN'));
    index = { scanned: Date.now(), entries: found };
    byId = new Map(found.map((e) => [e.id, e]));
    fs.writeFileSync(INDEX, JSON.stringify(index));
    return index;
  })().finally(() => { scanning = null; });
  scanning = state;
  return state.promise;
}

export function getEntry(id) { return byId.get(id); }

export function query({ q = '', collection, version, format, fav, offset = 0, limit = 60, thumbDir }) {
  const terms = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  const favs = new Set(user.favorites);
  let list = index.entries.filter((e) => {
    if (collection && e.collection !== collection) return false;
    if (version && !e.version.startsWith(version)) return false;
    if (format && e.format !== format) return false;
    if (fav === 'true' && !favs.has(e.id)) return false;
    if (terms.length) {
      const hay = `${e.rel} ${(user.tags[e.id] || []).join(' ')}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  const total = list.length;
  list = list.slice(Number(offset), Number(offset) + Number(limit)).map((e) => ({
    ...e, favorite: favs.has(e.id), tags: user.tags[e.id] || [],
    thumb: thumbDir && fs.existsSync(path.join(thumbDir, `${e.id}.png`)) ? fs.statSync(path.join(thumbDir, `${e.id}.png`)).mtimeMs : 0,
  }));
  return { total, items: list };
}

export function facets() {
  const col = {}, ver = {}, fmt = {};
  for (const e of index.entries) {
    col[e.collection] = (col[e.collection] || 0) + 1;
    const v = e.version.split('.').slice(0, 2).join('.');
    ver[v] = (ver[v] || 0) + 1;
    fmt[e.format] = (fmt[e.format] || 0) + 1;
  }
  return { collections: col, versions: ver, formats: fmt };
}

export function touchRecent(id) {
  user.recent = [id, ...user.recent.filter((x) => x !== id)].slice(0, 30);
  saveUser();
}
export function recentEntries() { return user.recent.map((id) => byId.get(id)).filter(Boolean); }

export function setRoots(roots) { config.libraryRoots = roots; saveConfig(); }

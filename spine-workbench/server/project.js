// A Spine project = one skeleton file from the library + its textures + a per-project workspace overlay.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config } from './config.js';
import { getEntry } from './library.js';
import { binaryToJson38 } from './convert/binary.js';
import { upgradeJsonTo38 } from './convert/upgrade.js';
import { parseAtlas, regionKey, extractRegion } from './atlas.js';
import { remeshAttachment } from './remesh.js';

export const PROJECTS_DIR = path.join(config.dataDir, 'projects');
export const THUMB_DIR = path.join(config.dataDir, 'thumbs');
fs.mkdirSync(THUMB_DIR, { recursive: true });

export const imagePathOf = (attKey, a) => a.path || a.name || attKey;
export function* eachAttachment(skin) {
  for (const [slot, atts] of Object.entries(skin.attachments || {}))
    for (const [key, a] of Object.entries(atts)) {
      if (['boundingbox', 'path', 'point', 'clipping'].includes(a.type)) continue;
      yield { slot, key, a, image: imagePathOf(key, a) };
    }
}
const safe = (s) => s.replace(/[\\:*?"<>|]/g, '_');
export const variantImage = (variant, image) => `AI/${safe(variant).replace(/\//g, '_')}/${image}`;
export const sourceImageOf = (image) => (image.startsWith('AI/') ? image.split('/').slice(2).join('/') : image);

const CONVERTER_VERSION = 3;
const cache = new Map();
export function getProject(id) {
  if (cache.has(id)) return cache.get(id);
  const entry = getEntry(id);
  if (!entry) throw new Error(`项目不存在: ${id}`);
  const p = new Project(entry);
  cache.set(id, p);
  return p;
}

class Project {
  constructor(entry) {
    this.entry = entry;
    this.id = entry.id;
    this.dir = path.join(PROJECTS_DIR, entry.id);
    this.overrideDir = path.join(this.dir, 'images');
    this.regionDir = path.join(this.dir, 'cache', 'regions');
    fs.mkdirSync(this.overrideDir, { recursive: true });
    const wsFile = path.join(this.dir, 'workspace.json');
    this.wsFile = wsFile;
    this.ws = fs.existsSync(wsFile) ? JSON.parse(fs.readFileSync(wsFile, 'utf8').replace(/^\uFEFF/, '')) : {};
    this.ws.variants ||= {}; this.ws.bones ||= {}; this.ws.versions ||= {}; this.ws.animations ||= {}; this.ws.settings ||= {};
    this.prepared = null;
  }
  saveWs() { fs.writeFileSync(this.wsFile, JSON.stringify(this.ws, null, 2)); }
  get runtime() { return this.entry.runtime; }
  get editable() { return this.runtime === '3.8'; }

  // ---------------------------------------------------------------- skeleton data
  originalJson() {
    if (!this.editable) return null;
    if (this._orig) return this._orig;
    const cacheFile = path.join(this.dir, 'cache', `skeleton38.v${CONVERTER_VERSION}.json`);
    const st = fs.statSync(this.entry.file);
    if (fs.existsSync(cacheFile) && fs.statSync(cacheFile).mtimeMs > st.mtimeMs) {
      this._orig = JSON.parse(fs.readFileSync(cacheFile, 'utf8').replace(/^\uFEFF/, ''));
      return this._orig;
    }
    let j;
    if (this.entry.format === 'skel') j = binaryToJson38(fs.readFileSync(this.entry.file));
    else j = upgradeJsonTo38(JSON.parse(fs.readFileSync(this.entry.file, 'utf8').replace(/^\uFEFF/, '')));
    if (j.skeleton?.spine === '3.8.75') j.skeleton.spine = '3.8.99';
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(j));
    this._orig = j;
    return j;
  }
  // 4.x JSON can still be listed for parts; binaries cannot
  rawJson4() {
    if (this.editable || this.entry.format !== 'json') return null;
    return (this._raw4 ||= JSON.parse(fs.readFileSync(this.entry.file, 'utf8').replace(/^\uFEFF/, '')));
  }

  effectiveJson() {
    const j = structuredClone(this.originalJson());
    for (const b of j.bones) Object.assign(b, this.ws.bones[b.name] || {});
    for (const [name, anim] of Object.entries(this.ws.animations)) j.animations[name] = anim;
    for (const v of Object.values(this.ws.variants)) {
      const src = j.skins.find((s) => s.name === v.source);
      if (!src) continue;
      const skin = structuredClone(src);
      skin.name = v.name;
      for (const { a, image } of eachAttachment(skin)) {
        if (v.images.includes(image)) a.path = variantImage(v.name, image);
        if (a.type === 'linkedmesh' && a.skin === v.source) a.skin = v.name;
      }
      j.skins.push(skin);
    }
    // enlarged region images (equipment with a bigger silhouette): scale the attachment so pixel density stays the same
    // rebuilt meshes for replacement images whose shape no longer fits the original hull
    const meshes = this.ws.meshes || {};
    if (Object.keys(meshes).length) for (const s of j.skins) for (const { slot, key, a, image } of eachAttachment(s)) {
      const m = meshes[image];
      if (!m || a.type !== 'mesh') continue;
      Object.assign(a, { uvs: m.uvs, triangles: m.triangles, vertices: m.vertices, hull: m.hull, width: m.width, height: m.height });
      delete a.edges;
      for (const an of Object.values(j.animations || {})) if (an.deform?.[s.name]?.[slot]?.[key]) delete an.deform[s.name][slot][key];
    }
    const sizes = this.ws.sizes || {};
    if (Object.keys(sizes).length) for (const s of j.skins) for (const { a, image } of eachAttachment(s)) {
      const z = sizes[image];
      if (!z || (a.type && a.type !== 'region')) continue;
      a.width = Math.round(a.width * (z.w / z.ow) * 100) / 100;
      a.height = Math.round(a.height * (z.h / z.oh) * 100) / 100;
    }
    return j;
  }

  findMesh(image) {
    const j = this.originalJson();
    for (const s of j.skins) for (const { slot, key, a, image: img } of eachAttachment(s)) if (img === image && a.type === 'mesh') return { skin: s.name, slot, key };
    return null;
  }

  // true when every attachment using this image is a plain region (so the canvas may be resized)
  isRegionImage(image) {
    const j = this.originalJson();
    if (!j) return false;
    let found = false;
    for (const s of j.skins) for (const { a, image: img } of eachAttachment(s)) {
      if (img !== image) continue;
      found = true;
      if (a.type && a.type !== 'region') return false;
    }
    return found;
  }

  neededImages() {
    const j = this.originalJson() || this.rawJson4();
    if (!j) return null;
    const set = new Set();
    for (const s of Array.isArray(j.skins) ? j.skins : Object.entries(j.skins || {}).map(([name, attachments]) => ({ name, attachments })))
      for (const { image, a } of eachAttachment(s)) {
        if (a.sequence) for (let i = 0; i < (a.sequence.count || 1); i++) set.add(image + String((a.sequence.start ?? 1) + i).padStart(a.sequence.digits || 0, '0'));
        else set.add(image);
      }
    return set;
  }

  // ---------------------------------------------------------------- textures
  async prepare() {
    if (this.prepared) return this.prepared;
    this.prepared = (async () => {
      const dir = this.entry.dir;
      const files = fs.readdirSync(dir);
      const atlasFiles = files.filter((f) => /\.atlas(\.txt)?$/i.test(f)).map((f) => path.join(dir, f));
      const needed = this.neededImages();
      const parsed = atlasFiles.map((f) => {
        try { return { file: f, pages: parseAtlas(fs.readFileSync(f, 'utf8')) }; } catch { return { file: f, pages: [] }; }
      });
      const norm = (s) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
      let chosen;
      if (this.ws.settings.atlases?.length) chosen = parsed.filter((p) => this.ws.settings.atlases.includes(path.basename(p.file)));
      else if (needed) {
        // greedy cover of the attachment names
        chosen = [];
        const missing = new Set(needed);
        while (missing.size) {
          let best = null, bestN = 0;
          for (const p of parsed) {
            if (chosen.includes(p)) continue;
            let n = 0;
            for (const pg of p.pages) for (const r of pg.regions) if (missing.has(regionKey(r))) n++;
            if (n > bestN) { best = p; bestN = n; }
          }
          if (!best) break;
          chosen.push(best);
          for (const pg of best.pages) for (const r of pg.regions) missing.delete(regionKey(r));
        }
      } else {
        const base = norm(this.entry.name);
        chosen = parsed.filter((p) => norm(path.basename(p.file).replace(/\.atlas(\.txt)?$/i, '')) === base);
        if (!chosen.length) chosen = parsed.filter((p) => base.startsWith(norm(path.basename(p.file).replace(/\.atlas.*$/i, '')).slice(0, 4)));
        if (!chosen.length) chosen = parsed;
      }
      const regions = new Map();
      for (const p of chosen) for (const pg of p.pages) for (const r of pg.regions) {
        const k = regionKey(r);
        if (!regions.has(k)) regions.set(k, { kind: 'atlas', atlas: p.file, region: r, page: pg });
      }
      // loose image fallback (2.x projects, "images" folders)
      const j = this.originalJson();
      const imgDirs = [dir, path.join(dir, 'images'), path.join(dir, 'Images')];
      if (j?.skeleton?.images) { const d = j.skeleton.images; imgDirs.unshift(path.isAbsolute(d) ? d : path.join(dir, d)); }
      const missing = [...(needed || [])].filter((n) => !regions.has(n));
      for (const n of missing) {
        for (const d of imgDirs) {
          const hit = ['.png', '.jpg', '.jpeg', '.webp'].map((e) => path.join(d, n + e)).find((f) => fs.existsSync(f));
          if (hit) { regions.set(n, { kind: 'file', file: hit }); break; }
        }
      }
      this.regions = regions;
      this.atlasInfo = { available: atlasFiles.map((f) => path.basename(f)), chosen: chosen.map((p) => path.basename(p.file)),
        missing: [...(needed || [])].filter((n) => !regions.has(n)) };
      // extract atlas regions once (cached on disk)
      const jobs = [...regions.entries()].filter(([, s]) => s.kind === 'atlas');
      let i = 0;
      const worker = async () => {
        while (i < jobs.length) {
          const [name, s] = jobs[i++];
          const out = path.join(this.regionDir, `${name}.png`);
          s.file = out;
          if (fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(s.atlas).mtimeMs) continue;
          try { await extractRegion(s.atlas, s.region, s.page, out); } catch (e) { s.error = String(e.message); }
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      return this;
    })();
    this.prepared.catch(() => { this.prepared = null; });
    return this.prepared;
  }
  resetTextures() { this.prepared = null; fs.rmSync(this.regionDir, { recursive: true, force: true }); }

  overrideFile(image) { return path.join(this.overrideDir, `${image}.png`); }
  originalFile(image) {
    const s = this.regions?.get(sourceImageOf(image));
    return s && !s.error && fs.existsSync(s.file) ? s.file : null;
  }
  resolveImage(image) {
    const o = this.overrideFile(image);
    if (fs.existsSync(o)) return o;
    if (image.startsWith('AI/')) return this.resolveImage(sourceImageOf(image));
    return this.originalFile(image);
  }
  allImages() {
    const set = new Set(this.regions?.keys() || []);
    for (const v of Object.values(this.ws.variants)) for (const img of v.images) set.add(variantImage(v.name, img));
    return [...set];
  }

  async atlasText() {
    const lines = [];
    for (const image of this.allImages()) {
      const file = this.resolveImage(image);
      if (!file) continue;
      const m = await imageSize(file);
      lines.push('', `${encodeURI(image)}.png?v=${this.ws.versions[image] || 0}`, `size: ${m.w},${m.h}`, 'format: RGBA8888', 'filter: Linear,Linear', 'repeat: none',
        image, '  rotate: false', '  xy: 0, 0', `  size: ${m.w}, ${m.h}`, `  orig: ${m.w}, ${m.h}`, '  offset: 0, 0', '  index: -1');
    }
    // transparent placeholder for textures missing from the source files, so the skeleton still loads
    lines.push('', '__missing.png?v=0', 'size: 1,1', 'format: RGBA8888', 'filter: Linear,Linear', 'repeat: none',
      '__missing__', '  rotate: false', '  xy: 0, 0', '  size: 1, 1', '  orig: 1, 1', '  offset: 0, 0', '  index: -1');
    return lines.join('\n') + '\n';
  }

  async writeImage(image, buf) {
    const f = this.overrideFile(image);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (fs.existsSync(f)) {
      const hist = path.join(this.dir, 'history', `${image}.${Date.now()}.png`);
      fs.mkdirSync(path.dirname(hist), { recursive: true });
      fs.copyFileSync(f, hist);
    }
    await sharp(buf).png().toFile(f);
    this.ws.versions[image] = (this.ws.versions[image] || 0) + 1;
    this.saveWs();
  }
  revertImage(image) {
    const f = this.overrideFile(image);
    if (fs.existsSync(f)) fs.rmSync(f);
    if (this.ws.sizes) delete this.ws.sizes[image];
    if (this.ws.meshes) delete this.ws.meshes[image];
    this.ws.versions[image] = (this.ws.versions[image] || 0) + 1;
    this.saveWs();
  }

  // ---------------------------------------------------------------- summary
  partInfo(image, extra = {}) {
    return { image, ...extra, edited: fs.existsSync(this.overrideFile(image)), version: this.ws.versions[image] || 0, missing: !this.resolveImage(image) };
  }
  summary() {
    const j = this.editable ? this.effectiveJson() : this.rawJson4();
    const skins = [];
    if (j) {
      const list = Array.isArray(j.skins) ? j.skins : Object.entries(j.skins || {}).map(([name, attachments]) => ({ name, attachments }));
      for (const s of list) {
        const parts = new Map();
        for (const { slot, key, a, image } of eachAttachment(s)) {
          if (!parts.has(image)) parts.set(image, this.partInfo(image, { slot, attachment: key, type: a.type || 'region', width: a.width, height: a.height,
            uvs: a.type === 'mesh' && this.editable ? a.uvs : undefined, triangles: a.type === 'mesh' && this.editable ? a.triangles : undefined, hull: a.hull }));
        }
        const variant = this.ws.variants[s.name];
        skins.push({ name: s.name, variant: variant ? { source: variant.source, style: variant.style } : null, parts: [...parts.values()] });
      }
    }
    const allParts = [...(this.regions?.keys() || [])].map((image) => this.partInfo(image, { slot: '', attachment: image, type: 'region' }));
    return {
      id: this.id, entry: this.entry, runtime: this.runtime, editable: this.editable,
      sourceVersion: this.entry.version, atlas: this.atlasInfo,
      bones: j?.bones?.map((b) => ({ name: b.name, parent: b.parent, x: b.x || 0, y: b.y || 0, rotation: b.rotation || 0, scaleX: b.scaleX ?? 1, scaleY: b.scaleY ?? 1, edited: !!this.ws.bones[b.name] })) || [],
      animations: j ? Object.keys(j.animations || {}) : [],
      skins, allParts, settings: this.ws.settings,
    };
  }

  // ---------------------------------------------------------------- variants
  createVariant(source, name, style) {
    if (!this.editable) throw new Error('4.x 骨骼暂不支持派生新皮肤（可直接风格化贴图）');
    const j = this.originalJson();
    const src = j.skins.find((s) => s.name === source);
    if (!src) throw new Error(`皮肤不存在: ${source}`);
    if (j.skins.some((s) => s.name === name) || this.ws.variants[name]) throw new Error(`皮肤已存在: ${name}`);
    const images = [...new Set([...eachAttachment(src)].map((x) => x.image))];
    this.ws.variants[name] = { name, source, style, images, created: Date.now() };
    this.saveWs();
    return this.ws.variants[name];
  }
  // picks: { sourceImage: absolutePngFile }. Creates/extends a skin that swaps only those images.
  async recordSize(target, file) {
    const src = sourceImageOf(target);
    const orig = this.originalFile(src);
    const [a, b] = await Promise.all([sharp(file).metadata(), sharp(orig).metadata()]);
    this.ws.sizes ||= {};
    this.ws.meshes ||= {};
    delete this.ws.sizes[target];
    delete this.ws.meshes[target];
    if (!this.editable) {
      if (a.width !== b.width || a.height !== b.height) throw new Error(`4.x 骨骼的候选图尺寸必须与原图一致`);
      return;
    }
    if (this.isRegionImage(src)) {
      if (a.width !== b.width || a.height !== b.height) this.ws.sizes[target] = { w: a.width, h: a.height, ow: b.width, oh: b.height };
      return;
    }
    // mesh: rebuild so the whole new image is drawn (the old hull follows the old silhouette)
    const where = this.findMesh(src);
    if (!where) return;
    this.ws.meshes[target] = await remeshAttachment(this, this.effectiveJson(), where, { origW: b.width, origH: b.height, newW: a.width, newH: a.height });
  }
  async saveEquipment({ source, name, picks, overwrite }) {
    if (overwrite || !this.editable) {
      for (const [image, file] of Object.entries(picks)) { await this.recordSize(image, file); await this.writeImage(image, fs.readFileSync(file)); }
      return { mode: 'overwrite' };
    }
    if (!this.ws.variants[name]) this.createVariant(source, name, '装备扩展');
    const v = this.ws.variants[name];
    for (const [image, file] of Object.entries(picks)) {
      if (!v.images.includes(image)) throw new Error(`${image} 不属于皮肤 ${v.source}`);
      await this.recordSize(variantImage(name, image), file);
      await this.writeImage(variantImage(name, image), fs.readFileSync(file));
    }
    v.changed = [...new Set([...(v.changed || []), ...Object.keys(picks)])];
    this.saveWs();
    return { mode: 'skin', name };
  }
  deleteVariant(name) {
    const v = this.ws.variants[name];
    if (!v) return;
    for (const img of v.images) {
      const key = variantImage(name, img);
      const f = this.overrideFile(key);
      if (fs.existsSync(f)) fs.rmSync(f);
      if (this.ws.sizes) delete this.ws.sizes[key];
      if (this.ws.meshes) delete this.ws.meshes[key];
    }
    delete this.ws.variants[name];
    this.saveWs();
  }
}

const sizeCache = new Map();
export async function imageSize(file) {
  const st = fs.statSync(file).mtimeMs;
  const c = sizeCache.get(file);
  if (c && c.st === st) return c;
  const m = await sharp(file).metadata();
  const v = { st, w: m.width, h: m.height };
  sizeCache.set(file, v);
  return v;
}

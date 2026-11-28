// Parse libGDX/Spine atlases (2.x-3.x legacy and 4.x formats) and extract regions as standalone PNGs.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export function parseAtlas(text) {
  const pages = [];
  let page = null, region = null;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { page = null; region = null; continue; }
    const colon = line.indexOf(':');
    const isKV = colon > 0 && !/\.(png|jpg|jpeg|webp)$/i.test(line);
    if (!page) {
      if (isKV) continue;
      page = { name: line, regions: [], pma: null };
      pages.push(page);
      region = null;
      continue;
    }
    if (isKV) {
      const key = line.slice(0, colon).trim();
      const vals = line.slice(colon + 1).split(',').map((s) => s.trim());
      const nums = vals.map(Number);
      const target = region || page;
      if (!region) {
        if (key === 'size') { page.width = nums[0]; page.height = nums[1]; }
        else if (key === 'pma') page.pma = vals[0] === 'true';
        else page[key] = vals.join(',');
        continue;
      }
      switch (key) {
        case 'xy': region.x = nums[0]; region.y = nums[1]; break;
        case 'size': region.w = nums[0]; region.h = nums[1]; break;
        case 'bounds': [region.x, region.y, region.w, region.h] = nums; break;
        case 'orig': region.ow = nums[0]; region.oh = nums[1]; break;
        case 'offset': region.ox = nums[0]; region.oy = nums[1]; break;
        case 'offsets': [region.ox, region.oy, region.ow, region.oh] = nums; break;
        case 'rotate': region.degrees = vals[0] === 'true' ? 90 : vals[0] === 'false' ? 0 : Number(vals[0]) || 0; break;
        case 'index': region.index = nums[0]; break;
        default: target[key] = vals.join(',');
      }
    } else {
      region = { name: line, x: 0, y: 0, w: 0, h: 0, ox: 0, oy: 0, degrees: 0, index: -1, page: page.name };
      page.regions.push(region);
    }
  }
  for (const p of pages) for (const r of p.regions) { r.ow ||= r.w; r.oh ||= r.h; }
  return pages;
}

// Regions keyed by the name attachments use (indexed sequence frames get a numeric suffix).
export function regionKey(r) { return r.index >= 0 ? `${r.name}${r.index}` : r.name; }

const pmaCache = new Map();
async function pageIsPremultiplied(file, declared) {
  if (declared !== null && declared !== undefined) return declared;
  if (pmaCache.has(file)) return pmaCache.get(file);
  // heuristic for legacy atlases (no pma flag): straight-alpha images have colour channels above alpha somewhere
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let pma = true, partial = 0;
  for (let i = 0; i < data.length; i += info.channels * 7) {
    const a = data[i + 3];
    if (a === 255 || a === 0) { if (a === 0 && (data[i] || data[i + 1] || data[i + 2])) { pma = false; break; } continue; }
    partial++;
    if (data[i] > a + 2 || data[i + 1] > a + 2 || data[i + 2] > a + 2) { pma = false; break; }
  }
  if (partial < 10) pma = false;
  pmaCache.set(file, pma);
  return pma;
}

export async function extractRegion(atlasFile, region, pageInfo, outFile) {
  const pageFile = path.join(path.dirname(atlasFile), region.page);
  if (!fs.existsSync(pageFile)) throw new Error(`图集页缺失: ${region.page}`);
  const rotated = region.degrees === 90 || region.degrees === 270;
  const pw = rotated ? region.h : region.w, ph = rotated ? region.w : region.h;
  let img = sharp(pageFile).ensureAlpha().extract({ left: region.x, top: region.y, width: Math.max(1, pw), height: Math.max(1, ph) });
  if (region.degrees === 90) img = sharp(await img.png().toBuffer()).rotate(90);
  else if (region.degrees === 270) img = sharp(await img.png().toBuffer()).rotate(-90);
  else if (region.degrees === 180) img = sharp(await img.png().toBuffer()).rotate(180);
  let { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  if (await pageIsPremultiplied(pageFile, pageInfo?.pma)) {
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 0 && a < 255) for (let k = 0; k < 3; k++) data[i + k] = Math.min(255, Math.round((data[i + k] * 255) / a));
    }
  }
  const left = Math.round(region.ox), top = Math.round(region.oh - region.oy - region.h);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await sharp({ create: { width: Math.max(1, region.ow), height: Math.max(1, region.oh), channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: data, raw: { width: info.width, height: info.height, channels: 4 }, left: Math.max(0, left), top: Math.max(0, top) }])
    .png().toFile(outFile);
}

// Simple shelf packer: writes one or more pages and a legacy-format atlas (readable by every runtime 2.x-4.x).
export async function packAtlas(images, outDir, name, { maxSize = 2048, padding = 2 } = {}) {
  const items = [];
  for (const [regionName, file] of images) {
    const m = await sharp(file).metadata();
    items.push({ name: regionName, file, w: m.width, h: m.height });
  }
  items.sort((a, b) => b.h - a.h || b.w - a.w);
  const pages = [];
  let cur = null;
  for (const it of items) {
    const w = Math.min(it.w, maxSize), h = Math.min(it.h, maxSize);
    if (!cur || cur.x + w > maxSize) {
      if (cur && cur.y + cur.rowH + padding + h <= maxSize) { cur.y += cur.rowH + padding; cur.x = 0; cur.rowH = 0; }
      else { cur = { items: [], x: 0, y: 0, rowH: 0, W: 0, H: 0 }; pages.push(cur); }
    }
    cur.items.push({ ...it, x: cur.x, y: cur.y });
    cur.x += w + padding;
    cur.rowH = Math.max(cur.rowH, h);
    cur.W = Math.max(cur.W, cur.x); cur.H = Math.max(cur.H, cur.y + h);
  }
  fs.mkdirSync(outDir, { recursive: true });
  const lines = [];
  for (const [pi, p] of pages.entries()) {
    const pageName = pi === 0 ? `${name}.png` : `${name}_${pi + 1}.png`;
    const pot = (v) => 2 ** Math.ceil(Math.log2(Math.max(1, v)));
    const W = pot(p.W), H = pot(p.H);
    await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite(p.items.map((it) => ({ input: it.file, left: it.x, top: it.y }))).png().toFile(path.join(outDir, pageName));
    lines.push('', pageName, `size: ${W},${H}`, 'format: RGBA8888', 'filter: Linear,Linear', 'repeat: none');
    for (const it of p.items) lines.push(it.name, '  rotate: false', `  xy: ${it.x}, ${it.y}`, `  size: ${it.w}, ${it.h}`, `  orig: ${it.w}, ${it.h}`, '  offset: 0, 0', '  index: -1');
  }
  fs.writeFileSync(path.join(outDir, `${name}.atlas`), lines.join('\n') + '\n');
  return { pages: pages.length };
}

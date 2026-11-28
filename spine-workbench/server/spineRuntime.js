// Loads the browser spine-ts 3.8 bundle into a Node VM so the server can evaluate poses (IK, constraints, curves).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import sharp from 'sharp';
import { ROOT } from './config.js';
import { eachAttachment } from './project.js';

let spineNs = null;
export function spine() {
  if (!spineNs) {
    const ctx = { console };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', 'public', 'runtimes', 'spine-3.8.js'), 'utf8') + ';this.spine = spine;', ctx);
    spineNs = ctx.spine;
  }
  return spineNs;
}

// Build SkeletonData from JSON using a fake atlas whose regions cover each whole image file.
export async function loadSkeleton(json, project) {
  const S = spine();
  const sizes = new Map();
  for (const skin of json.skins) for (const { image } of eachAttachment(skin)) {
    if (sizes.has(image)) continue;
    const f = project.resolveImage(image);
    const m = f ? await sharp(f).metadata() : { width: 1, height: 1 };
    sizes.set(image, { w: m.width, h: m.height, file: f });
  }
  const atlas = {
    findRegion(name) {
      const s = sizes.get(name) || { w: 1, h: 1 };
      const r = new S.TextureAtlasRegion();
      Object.assign(r, { name, u: 0, v: 0, u2: 1, v2: 1, width: s.w, height: s.h, originalWidth: s.w, originalHeight: s.h,
        offsetX: 0, offsetY: 0, rotate: false, degrees: 0, x: 0, y: 0, index: -1 });
      r.renderObject = r;
      r.texture = { getImage: () => ({ width: s.w, height: s.h }) };
      return r;
    },
  };
  const j = structuredClone(json);
  if (j.skeleton?.spine === '3.8.75') j.skeleton.spine = '3.8.99';
  const data = new S.SkeletonJson(new S.AtlasAttachmentLoader(atlas)).readSkeletonData(j);
  return { S, data, sizes };
}

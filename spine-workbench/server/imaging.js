import sharp from 'sharp';

export async function alphaBBox(input, threshold = 10) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels: c } = info;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * c + 3] > threshold) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return { x: 0, y: 0, w, h, W: w, H: h, empty: true };
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, W: w, H: h };
}

// Original part -> large image on white background, for img2img.
export async function prepareForEdit(file, target = 1024) {
  const m = await sharp(file).metadata();
  const pad = Math.round(Math.max(m.width, m.height) * 0.12);
  const scale = Math.max(1, (target - 0) / (Math.max(m.width, m.height) + pad * 2));
  const w = Math.round(m.width * scale), h = Math.round(m.height * scale), p = Math.round(pad * scale);
  return sharp(file).resize(w, h, { kernel: 'lanczos3' })
    .extend({ top: p, bottom: p, left: p, right: p, background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .flatten({ background: '#ffffff' }).png().toBuffer();
}

// Place a background-removed result exactly where the original part's pixels were, at the original canvas size.
// mode 'fill' = stretch to the original silhouette bounds (restyle), 'contain' = keep aspect (new art from text).
// align: where the new shape sits inside the original bounds (keeps grip points / feet / scalp line in place).
// scale: size relative to the original bounds (clamped to the canvas, which must not change for meshes).
// mode: 'fill' stretch to the original bounds, 'contain' fit inside them, 'length' match the long axis (weapons, limbs).
// expand: allow the canvas to grow symmetrically (only valid for region attachments, which get their size rescaled).
export async function fitToOriginal(resultBuf, origFile, mode = 'fill', { align = 'center', scale = 1, expand = false } = {}) {
  const ob = await alphaBBox(origFile);
  const rb = await alphaBBox(resultBuf);
  if (rb.empty) throw new Error('去背景结果为空');
  const cropped = await sharp(resultBuf).extract({ left: rb.x, top: rb.y, width: rb.w, height: rb.h }).toBuffer();
  const bw = ob.w * scale, bh = ob.h * scale;
  let tw = Math.round(bw), th = Math.round(bh);
  if (mode === 'contain' || mode === 'length') {
    const s = mode === 'length' ? (ob.h >= ob.w ? bh / rb.h : bw / rb.w) : Math.min(bw / rb.w, bh / rb.h);
    tw = Math.round(rb.w * s); th = Math.round(rb.h * s);
  }
  let W = ob.W, H = ob.H, dx = 0, dy = 0;
  if (expand) {
    // grow evenly around the original canvas centre so the attachment's centre (x, y) stays put
    const nW = Math.max(W, tw + 2 * Math.max(0, Math.ceil(Math.abs(ob.x + ob.w / 2 - W / 2)))), nH = Math.max(H, th + 2 * Math.max(0, Math.ceil(Math.abs(ob.y + ob.h / 2 - H / 2))));
    dx = Math.ceil((nW - W) / 2); dy = Math.ceil((nH - H) / 2);
    W += dx * 2; H += dy * 2;
  } else {
    const k = Math.min(1, W / Math.max(1, tw), H / Math.max(1, th));
    tw = Math.round(tw * k); th = Math.round(th * k);
  }
  tw = Math.max(1, tw); th = Math.max(1, th);
  const bx = ob.x + dx, by = ob.y + dy;
  let ox = Math.round(bx + ob.w / 2 - tw / 2), oy = Math.round(by + ob.h / 2 - th / 2);
  if (align.includes('top')) oy = by;
  if (align.includes('bottom')) oy = by + ob.h - th;
  if (align.includes('left')) ox = bx;
  if (align.includes('right')) ox = bx + ob.w - tw;
  ox = Math.max(0, Math.min(W - tw, ox)); oy = Math.max(0, Math.min(H - th, oy));
  const part = await sharp(cropped).resize(tw, th, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer();
  return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: part, left: ox, top: oy }]).png().toBuffer();
}

export async function flattenWhite(buf) {
  return sharp(buf).flatten({ background: '#ffffff' }).png().toBuffer();
}

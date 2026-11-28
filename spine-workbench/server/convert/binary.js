// Spine binary (.skel) 2.1.x / 3.5-3.7 -> Spine 3.8 JSON. Ported from spine-libgdx SkeletonBinary (2.1.25 / 3.6).
const TRANSFORM = ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection'];
const BLEND = ['normal', 'additive', 'multiply', 'screen'];
const POSITION = ['fixed', 'percent'];
const SPACING = ['length', 'fixed', 'percent'];
const ROTATE = ['tangent', 'chain', 'chainScale'];
const ATT3 = ['region', 'boundingbox', 'mesh', 'linkedmesh', 'path', 'point', 'clipping'];
const ATT2 = ['region', 'boundingbox', 'mesh', 'skinnedmesh'];

const r = (v) => Math.round(v * 1e5) / 1e5;
const hex8 = (c) => (c >>> 0).toString(16).padStart(8, '0');
const hex6 = (c) => ((c >>> 0) & 0xffffff).toString(16).padStart(6, '0');

class Input {
  constructor(buf, charStrings) { this.b = buf; this.i = 0; this.charStrings = charStrings; }
  byte() { if (this.i >= this.b.length) throw new Error('意外的文件结尾'); return this.b.readInt8(this.i++); }
  ubyte() { if (this.i >= this.b.length) throw new Error('意外的文件结尾'); return this.b[this.i++]; }
  bool() { return this.ubyte() !== 0; }
  short() { const v = this.b.readInt16BE(this.i); this.i += 2; return v; }
  int32() { const v = this.b.readInt32BE(this.i); this.i += 4; return v; }
  float() { const v = this.b.readFloatBE(this.i); this.i += 4; return v; }
  varint(positive = true) {
    let result = 0, shift = 0, b;
    do { b = this.ubyte(); result |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80 && shift < 35);
    // Java semantics: the value is a signed 32-bit int even when encoded as 'positive' (draw order offsets can be negative)
    return positive ? (result | 0) : ((result >>> 1) ^ -(result & 1));
  }
  string() {
    const n = this.varint(true);
    if (n === 0) return null;
    if (n === 1) return '';
    const count = n - 1;
    if (count > this.b.length - this.i) throw new Error('字符串长度越界');
    if (!this.charStrings) { const s = this.b.toString('utf8', this.i, this.i + count); this.i += count; return s; }
    // 2.x: count is characters, each UTF-8 encoded
    let s = '';
    for (let c = 0; c < count; c++) {
      const b = this.ubyte();
      if (b < 0x80) s += String.fromCharCode(b);
      else if ((b >> 5) === 6) s += String.fromCharCode(((b & 0x1f) << 6) | (this.ubyte() & 0x3f));
      else s += String.fromCharCode(((b & 0x0f) << 12) | ((this.ubyte() & 0x3f) << 6) | (this.ubyte() & 0x3f));
    }
    return s;
  }
}

export function readHeader(buf) {
  for (const charStrings of [false, true]) {
    try {
      const inp = new Input(buf, charStrings);
      const hash = inp.string();
      const version = inp.string();
      if (version && /^\d\.\d+(\.\d+)?(-[\w.]+)?$/.test(version)) return { hash, version, input: inp };
    } catch { /* try next */ }
  }
  // 4.x: 8-byte hash, then version string
  try {
    const inp = new Input(buf, false);
    inp.i = 8;
    const version = inp.string();
    if (version && /^\d\.\d+(\.\d+)?(-[\w.]+)?$/.test(version)) return { hash: null, version };
  } catch { /* ignore */ }
  return null;
}

function curve(inp, frame) {
  const t = inp.byte();
  if (t === 1) frame.curve = 'stepped';
  else if (t === 2) { frame.curve = r(inp.float()); frame.c2 = r(inp.float()); frame.c3 = r(inp.float()); frame.c4 = r(inp.float()); }
}

const color = (c, def = 'ffffffff') => { const h = hex8(c); return h === def ? undefined : h; };
const clean = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; };

// ----------------------------------------------------------------------------- 3.x
function readVertices3(inp, vertexCount) {
  if (!inp.bool()) return { vertices: Array.from({ length: vertexCount * 2 }, () => r(inp.float())), weighted: false };
  const out = [];
  for (let i = 0; i < vertexCount; i++) {
    const n = inp.varint();
    out.push(n);
    for (let k = 0; k < n; k++) out.push(inp.varint(), r(inp.float()), r(inp.float()), r(inp.float()));
  }
  return { vertices: out, weighted: true };
}

function convert3(buf, header) {
  const inp = header.input;
  const json = { skeleton: { hash: header.hash || undefined, spine: '3.8.99', width: r(inp.float()), height: r(inp.float()) } };
  const nonessential = inp.bool();
  if (nonessential) { json.skeleton.fps = inp.float(); const img = inp.string(); if (img) json.skeleton.images = img; }
  const minor = parseFloat(header.version);
  json.skeleton.x = 0; json.skeleton.y = 0;

  const bones = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const b = { name: inp.string() };
    if (i > 0) b.parent = bones[inp.varint()].name;
    b.rotation = r(inp.float()); b.x = r(inp.float()); b.y = r(inp.float());
    b.scaleX = r(inp.float()); b.scaleY = r(inp.float()); b.shearX = r(inp.float()); b.shearY = r(inp.float());
    b.length = r(inp.float());
    const tm = TRANSFORM[inp.varint()];
    if (tm !== 'normal') b.transform = tm;
    if (nonessential) inp.int32();
    for (const k of ['rotation', 'x', 'y', 'shearX', 'shearY', 'length']) if (b[k] === 0) delete b[k];
    for (const k of ['scaleX', 'scaleY']) if (b[k] === 1) delete b[k];
    bones.push(b);
  }
  json.bones = bones;

  const slots = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const s = { name: inp.string(), bone: bones[inp.varint()].name };
    s.color = color(inp.int32());
    const dark = inp.int32();
    if (dark !== -1) s.dark = hex6(dark);
    const att = inp.string();
    if (att) s.attachment = att;
    const blend = BLEND[inp.varint()];
    if (blend !== 'normal') s.blend = blend;
    slots.push(clean(s));
  }
  json.slots = slots;

  json.ik = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const c = { name: inp.string(), order: inp.varint() };
    c.bones = Array.from({ length: inp.varint() }, () => bones[inp.varint()].name);
    c.target = bones[inp.varint()].name;
    c.mix = r(inp.float());
    c.bendPositive = inp.byte() > 0;
    if (minor >= 3.7) { c.softness = inp.float(); c.compress = inp.bool(); c.stretch = inp.bool(); c.uniform = inp.bool(); }
    json.ik.push(c);
  }
  json.transform = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const c = { name: inp.string(), order: inp.varint() };
    c.bones = Array.from({ length: inp.varint() }, () => bones[inp.varint()].name);
    c.target = bones[inp.varint()].name;
    c.local = inp.bool(); c.relative = inp.bool();
    c.rotation = r(inp.float()); c.x = r(inp.float()); c.y = r(inp.float());
    c.scaleX = r(inp.float()); c.scaleY = r(inp.float()); c.shearY = r(inp.float());
    c.rotateMix = r(inp.float()); c.translateMix = r(inp.float()); c.scaleMix = r(inp.float()); c.shearMix = r(inp.float());
    json.transform.push(c);
  }
  json.path = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const c = { name: inp.string(), order: inp.varint() };
    c.bones = Array.from({ length: inp.varint() }, () => bones[inp.varint()].name);
    c.target = slots[inp.varint()].name;
    c.positionMode = POSITION[inp.varint()]; c.spacingMode = SPACING[inp.varint()]; c.rotateMode = ROTATE[inp.varint()];
    c.rotation = r(inp.float()); c.position = r(inp.float()); c.spacing = r(inp.float());
    c.rotateMix = r(inp.float()); c.translateMix = r(inp.float());
    json.path.push(c);
  }

  const skins = [];
  const vertexInfo = new Map(); // `${skin}|${slot}|${att}` -> { weighted, length }
  const readSkin = (name) => {
    const slotCount = inp.varint();
    if (slotCount === 0) return null;
    const skin = { name, attachments: {} };
    for (let i = 0; i < slotCount; i++) {
      const slot = slots[inp.varint()].name;
      const atts = (skin.attachments[slot] = {});
      for (let k = 0, nn = inp.varint(); k < nn; k++) {
        const key = inp.string();
        const a = readAttachment3(inp, key, nonessential, slots, minor);
        atts[key] = a.json;
        if (a.vertex) vertexInfo.set(`${name}|${slot}|${key}`, a.vertex);
      }
    }
    return skin;
  };
  const def = readSkin('default');
  if (def) skins.push(def);
  for (let i = 0, n = inp.varint(); i < n; i++) { const name = inp.string(); const s = readSkin(name); skins.push(s || { name, attachments: {} }); }
  // linked meshes inherit vertex info from the parent
  for (const s of skins) for (const [slot, atts] of Object.entries(s.attachments)) for (const [key, a] of Object.entries(atts)) {
    if (a.type === 'linkedmesh') {
      const p = vertexInfo.get(`${a.skin || 'default'}|${slot}|${a.parent}`);
      if (p) vertexInfo.set(`${s.name}|${slot}|${key}`, p);
    }
  }
  json.skins = skins;

  const events = {};
  const eventNames = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const name = inp.string();
    const e = { int: inp.varint(false), float: inp.float(), string: inp.string() || undefined };
    if (minor >= 3.7) { const audio = inp.string(); if (audio) { e.audio = audio; e.volume = inp.float(); e.balance = inp.float(); } }
    events[name] = clean(e);
    eventNames.push(name);
  }
  json.events = events;

  json.animations = {};
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const name = inp.string();
    json.animations[name] = readAnimation3(inp, { bones, slots, json, skins, vertexInfo, eventNames, minor });
  }
  for (const k of ['ik', 'transform', 'path']) if (!json[k].length) delete json[k];
  if (!Object.keys(json.events).length) delete json.events;
  return json;
}

function readAttachment3(inp, key, nonessential, slots, minor) {
  let name = inp.string();
  if (name == null) name = key;
  const type = ATT3[inp.byte()];
  const a = {};
  if (name !== key) a.name = name;
  const setPath = (p) => { if (p != null && p !== name) a.path = p; };
  switch (type) {
    case 'region': {
      setPath(inp.string());
      a.rotation = r(inp.float()); a.x = r(inp.float()); a.y = r(inp.float());
      a.scaleX = r(inp.float()); a.scaleY = r(inp.float()); a.width = r(inp.float()); a.height = r(inp.float());
      a.color = color(inp.int32());
      return { json: clean(a) };
    }
    case 'boundingbox': {
      const vc = inp.varint();
      const v = readVertices3(inp, vc);
      if (nonessential) inp.int32();
      return { json: { ...a, type, vertexCount: vc, vertices: v.vertices }, vertex: { weighted: v.weighted, length: vc * 2 } };
    }
    case 'mesh': {
      setPath(inp.string());
      a.type = 'mesh';
      a.color = color(inp.int32());
      const vc = inp.varint();
      a.uvs = Array.from({ length: vc * 2 }, () => Math.round(inp.float() * 1e6) / 1e6);
      a.triangles = Array.from({ length: inp.varint() }, () => inp.short());
      const v = readVertices3(inp, vc);
      a.vertices = v.vertices;
      a.hull = inp.varint();
      if (nonessential) {
        Array.from({ length: inp.varint() }, () => inp.short());
        a.width = r(inp.float()); a.height = r(inp.float());
      }
      return { json: clean(a), vertex: { weighted: v.weighted, length: vc * 2, setup: v.weighted ? null : v.vertices } };
    }
    case 'linkedmesh': {
      setPath(inp.string());
      a.type = 'linkedmesh';
      a.color = color(inp.int32());
      const skin = inp.string();
      if (skin) a.skin = skin;
      a.parent = inp.string();
      a.deform = inp.bool();
      if (nonessential) { a.width = r(inp.float()); a.height = r(inp.float()); }
      return { json: clean(a) };
    }
    case 'path': {
      a.type = 'path';
      a.closed = inp.bool(); a.constantSpeed = inp.bool();
      const vc = inp.varint();
      const v = readVertices3(inp, vc);
      a.vertexCount = vc; a.vertices = v.vertices;
      a.lengths = Array.from({ length: Math.floor(vc / 3) }, () => r(inp.float()));
      if (nonessential) inp.int32();
      return { json: a, vertex: { weighted: v.weighted, length: vc * 2 } };
    }
    case 'point': {
      a.type = 'point';
      a.rotation = r(inp.float()); a.x = r(inp.float()); a.y = r(inp.float());
      if (nonessential) inp.int32();
      return { json: a };
    }
    case 'clipping': {
      a.type = 'clipping';
      a.end = slots[inp.varint()].name;
      const vc = inp.varint();
      const v = readVertices3(inp, vc);
      a.vertexCount = vc; a.vertices = v.vertices;
      if (nonessential) inp.int32();
      return { json: a, vertex: { weighted: v.weighted, length: vc * 2 } };
    }
    default: throw new Error(`未知附件类型 ${type}`);
  }
}

function readAnimation3(inp, ctx) {
  const { bones, slots, skins, vertexInfo, eventNames, json } = ctx;
  const anim = {};
  const n0 = inp.varint();
  if (n0) anim.slots = {};
  for (let i = 0; i < n0; i++) {
    const slot = slots[inp.varint()].name;
    const tl = (anim.slots[slot] = {});
    for (let k = 0, nn = inp.varint(); k < nn; k++) {
      const type = inp.byte(), count = inp.varint();
      if (type === 0) tl.attachment = Array.from({ length: count }, () => ({ time: r(inp.float()), name: inp.string() }));
      else if (type === 1) tl.color = frames(count, (f) => { f.color = hex8(inp.int32()); });
      else if (type === 2) tl.twoColor = frames(count, (f) => { f.light = hex8(inp.int32()); f.dark = hex6(inp.int32()); });
    }
  }
  function frames(count, readValues) {
    const out = [];
    for (let f = 0; f < count; f++) {
      const fr = { time: r(inp.float()) };
      readValues(fr);
      if (f < count - 1) curve(inp, fr);
      out.push(fr);
    }
    return out;
  }
  const n1 = inp.varint();
  if (n1) anim.bones = {};
  for (let i = 0; i < n1; i++) {
    const bone = bones[inp.varint()].name;
    const tl = (anim.bones[bone] = {});
    for (let k = 0, nn = inp.varint(); k < nn; k++) {
      const type = inp.byte(), count = inp.varint();
      if (type === 0) tl.rotate = frames(count, (f) => { f.angle = r(inp.float()); });
      else tl[['', 'translate', 'scale', 'shear'][type]] = frames(count, (f) => { f.x = r(inp.float()); f.y = r(inp.float()); });
    }
  }
  const n2 = inp.varint();
  if (n2) anim.ik = {};
  for (let i = 0; i < n2; i++) {
    const c = json.ik[inp.varint()].name;
    anim.ik[c] = frames(inp.varint(), (f) => {
      f.mix = r(inp.float());
      if (ctx.minor >= 3.7) f.softness = r(inp.float());
      f.bendPositive = inp.byte() > 0;
      if (ctx.minor >= 3.7) { f.compress = inp.bool(); f.stretch = inp.bool(); }
    });
  }
  const n3 = inp.varint();
  if (n3) anim.transform = {};
  for (let i = 0; i < n3; i++) {
    const c = json.transform[inp.varint()].name;
    anim.transform[c] = frames(inp.varint(), (f) => {
      f.rotateMix = r(inp.float()); f.translateMix = r(inp.float()); f.scaleMix = r(inp.float()); f.shearMix = r(inp.float());
    });
  }
  const n4 = inp.varint();
  if (n4) anim.paths = {};
  for (let i = 0; i < n4; i++) {
    const c = json.path[inp.varint()].name;
    const tl = (anim.paths[c] = {});
    for (let k = 0, nn = inp.varint(); k < nn; k++) {
      const type = inp.byte(), count = inp.varint();
      if (type === 0) tl.position = frames(count, (f) => { f.position = r(inp.float()); });
      else if (type === 1) tl.spacing = frames(count, (f) => { f.spacing = r(inp.float()); });
      else tl.mix = frames(count, (f) => { f.rotateMix = r(inp.float()); f.translateMix = r(inp.float()); });
    }
  }
  const n5 = inp.varint();
  if (n5) anim.deform = {};
  for (let i = 0; i < n5; i++) {
    const skin = skins[inp.varint()].name;
    const ds = (anim.deform[skin] ||= {});
    for (let k = 0, nn = inp.varint(); k < nn; k++) {
      const slot = slots[inp.varint()].name;
      const dsl = (ds[slot] ||= {});
      for (let m = 0, mm = inp.varint(); m < mm; m++) {
        const att = inp.string();
        dsl[att] = frames(inp.varint(), (f) => {
          let end = inp.varint();
          if (end === 0) return;
          const start = inp.varint();
          if (start) f.offset = start;
          f.vertices = Array.from({ length: end }, () => r(inp.float()));
        });
        void vertexInfo;
      }
    }
  }
  const dc = inp.varint();
  if (dc) {
    anim.drawOrder = [];
    for (let i = 0; i < dc; i++) {
      const time = r(inp.float());
      const offsets = Array.from({ length: inp.varint() }, () => ({ slot: slots[inp.varint()].name, offset: inp.varint() }));
      anim.drawOrder.push({ time, offsets });
    }
  }
  const ec = inp.varint();
  if (ec) {
    anim.events = [];
    for (let i = 0; i < ec; i++) {
      const time = r(inp.float());
      const name = eventNames[inp.varint()];
      const e = { time, name, int: inp.varint(false), float: inp.float() };
      if (inp.bool()) e.string = inp.string();
      if (ctx.minor >= 3.7 && json.events?.[name]?.audio) { e.volume = inp.float(); e.balance = inp.float(); }
      anim.events.push(e);
    }
  }
  return anim;
}

// ----------------------------------------------------------------------------- 2.1
function convert2(buf, header) {
  const inp = header.input;
  const json = { skeleton: { hash: header.hash || undefined, spine: '3.8.99', x: 0, y: 0, width: r(inp.float()), height: r(inp.float()) } };
  const nonessential = inp.bool();
  if (nonessential) { const img = inp.string(); if (img) json.skeleton.images = img; }
  const bones = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const b = { name: inp.string() };
    const p = inp.varint() - 1;
    if (p >= 0) b.parent = bones[p].name;
    b.x = r(inp.float()); b.y = r(inp.float()); b.scaleX = r(inp.float()); b.scaleY = r(inp.float());
    b.rotation = r(inp.float()); b.length = r(inp.float());
    const flipX = inp.bool(), flipY = inp.bool(), inheritScale = inp.bool(), inheritRotation = inp.bool();
    if (flipX) b.scaleX = -b.scaleX;
    if (flipY) b.scaleY = -b.scaleY;
    if (!inheritRotation && !inheritScale) b.transform = 'onlyTranslation';
    else if (!inheritRotation) b.transform = 'noRotationOrReflection';
    else if (!inheritScale) b.transform = 'noScale';
    if (nonessential) inp.int32();
    bones.push(b);
  }
  json.bones = bones;
  json.ik = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const c = { name: inp.string(), order: i };
    c.bones = Array.from({ length: inp.varint() }, () => bones[inp.varint()].name);
    c.target = bones[inp.varint()].name;
    c.mix = r(inp.float());
    c.bendPositive = inp.byte() > 0;
    json.ik.push(c);
  }
  const slots = [];
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const s = { name: inp.string(), bone: bones[inp.varint()].name };
    s.color = color(inp.int32());
    const att = inp.string();
    if (att) s.attachment = att;
    if (inp.bool()) s.blend = 'additive';
    slots.push(clean(s));
  }
  json.slots = slots;
  const floats = (scale) => Array.from({ length: inp.varint() }, () => r(inp.float() * scale));
  const skins = [];
  const meshInfo = new Map();
  const readSkin = (name) => {
    const slotCount = inp.varint();
    if (slotCount === 0) return null;
    const skin = { name, attachments: {} };
    for (let i = 0; i < slotCount; i++) {
      const slot = slots[inp.varint()].name;
      const atts = (skin.attachments[slot] = {});
      for (let k = 0, nn = inp.varint(); k < nn; k++) {
        const key = inp.string();
        let name = inp.string();
        if (name == null) name = key;
        const type = ATT2[inp.byte()];
        const a = {};
        if (name !== key) a.name = name;
        const p = type === 'boundingbox' ? null : inp.string();
        if (p != null && p !== name) a.path = p;
        if (type === 'region') {
          a.x = r(inp.float()); a.y = r(inp.float()); a.scaleX = r(inp.float()); a.scaleY = r(inp.float());
          a.rotation = r(inp.float()); a.width = r(inp.float()); a.height = r(inp.float());
          a.color = color(inp.int32());
        } else if (type === 'boundingbox') {
          a.type = 'boundingbox';
          a.vertices = floats(1);
          a.vertexCount = a.vertices.length / 2;
        } else {
          a.type = 'mesh';
          a.uvs = floats(1);
          a.triangles = Array.from({ length: inp.varint() }, () => inp.short());
          if (type === 'mesh') {
            a.vertices = floats(1);
            meshInfo.set(`${name}|${slot}|${key}`, { weighted: false, length: a.vertices.length });
          } else {
            const total = inp.varint();
            const v = [];
            let vertexCount = 0;
            for (let f = 0; f < total; f++) {
              const cnt = Math.round(inp.float());
              v.push(cnt);
              for (let nn2 = f + cnt * 4; f < nn2; f += 4) v.push(Math.round(inp.float()), r(inp.float()), r(inp.float()), r(inp.float()));
              vertexCount++;
            }
            a.vertices = v;
            meshInfo.set(`${name}|${slot}|${key}`, { weighted: true, length: vertexCount * 2 });
          }
          a.color = color(inp.int32());
          a.hull = inp.varint();
          if (nonessential) {
            Array.from({ length: inp.varint() }, () => inp.varint());
            a.width = r(inp.float()); a.height = r(inp.float());
          }
        }
        atts[key] = clean(a);
      }
    }
    return skin;
  };
  const def = readSkin('default');
  if (def) skins.push(def);
  for (let i = 0, n = inp.varint(); i < n; i++) { const name = inp.string(); skins.push(readSkin(name) || { name, attachments: {} }); }
  json.skins = skins;
  const eventNames = [];
  json.events = {};
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const name = inp.string();
    json.events[name] = clean({ int: inp.varint(false), float: inp.float(), string: inp.string() || undefined });
    eventNames.push(name);
  }
  json.animations = {};
  for (let i = 0, n = inp.varint(); i < n; i++) {
    const name = inp.string();
    const anim = {};
    const frames = (count, readValues) => {
      const out = [];
      for (let f = 0; f < count; f++) {
        const fr = { time: r(inp.float()) };
        readValues(fr);
        if (f < count - 1) curve(inp, fr);
        out.push(fr);
      }
      return out;
    };
    for (let s = 0, sn = inp.varint(); s < sn; s++) {
      const slot = slots[inp.varint()].name;
      const tl = ((anim.slots ||= {})[slot] ||= {});
      for (let k = 0, nn = inp.varint(); k < nn; k++) {
        const type = inp.byte(), count = inp.varint();
        if (type === 4) tl.color = frames(count, (f) => { f.color = hex8(inp.int32()); });
        else if (type === 3) tl.attachment = Array.from({ length: count }, () => ({ time: r(inp.float()), name: inp.string() }));
      }
    }
    for (let b = 0, bn = inp.varint(); b < bn; b++) {
      const bone = bones[inp.varint()].name;
      const tl = ((anim.bones ||= {})[bone] ||= {});
      for (let k = 0, nn = inp.varint(); k < nn; k++) {
        const type = inp.byte(), count = inp.varint();
        if (type === 1) tl.rotate = frames(count, (f) => { f.angle = r(inp.float()); });
        else if (type === 2 || type === 0) tl[type === 2 ? 'translate' : 'scale'] = frames(count, (f) => { f.x = r(inp.float()); f.y = r(inp.float()); });
        else for (let f = 0; f < count; f++) { inp.float(); inp.bool(); } // flip timelines are not supported in 3.x
      }
    }
    for (let c = 0, cn = inp.varint(); c < cn; c++) {
      const ik = json.ik[inp.varint()].name;
      (anim.ik ||= {})[ik] = frames(inp.varint(), (f) => { f.mix = r(inp.float()); f.bendPositive = inp.byte() > 0; });
    }
    for (let d = 0, dn = inp.varint(); d < dn; d++) {
      const skin = skins[inp.varint()].name;
      for (let k = 0, nn = inp.varint(); k < nn; k++) {
        const slot = slots[inp.varint()].name;
        for (let m = 0, mm = inp.varint(); m < mm; m++) {
          const att = inp.string();
          ((((anim.deform ||= {})[skin] ||= {})[slot] ||= {}))[att] = frames(inp.varint(), (f) => {
            const end = inp.varint();
            if (end === 0) return;
            const start = inp.varint();
            if (start) f.offset = start;
            f.vertices = Array.from({ length: end }, () => r(inp.float()));
          });
        }
      }
    }
    const dc = inp.varint();
    if (dc) {
      anim.drawOrder = [];
      for (let k = 0; k < dc; k++) {
        const offsets = Array.from({ length: inp.varint() }, () => ({ slot: slots[inp.varint()].name, offset: inp.varint() }));
        anim.drawOrder.push({ time: r(inp.float()), offsets });
      }
    }
    const ec = inp.varint();
    if (ec) {
      anim.events = [];
      for (let k = 0; k < ec; k++) {
        const time = r(inp.float());
        const e = { time, name: eventNames[inp.varint()], int: inp.varint(false), float: inp.float() };
        if (inp.bool()) e.string = inp.string();
        anim.events.push(e);
      }
    }
    json.animations[name] = anim;
  }
  if (!json.ik.length) delete json.ik;
  if (!Object.keys(json.events).length) delete json.events;
  return json;
}

export function binaryToJson38(buf) {
  const header = readHeader(buf);
  if (!header) throw new Error('无法识别的 .skel 文件');
  const major = parseInt(header.version);
  if (major >= 4) throw new Error(`4.x 二进制无需转换 (${header.version})`);
  if (major === 3 && !header.version.startsWith('3.6')) throw new Error(`暂不支持 ${header.version} 二进制（支持 2.x / 3.6）`);
  const json = major >= 3 ? convert3(buf, header) : convert2(buf, header);
  json.skeleton.sourceVersion = header.version;
  return json;
}

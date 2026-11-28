// Multi-version Spine runtime loader. 2.x/3.x data is converted to 3.8 JSON on the server; 4.x uses the 4.1 runtime.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { pimg } from './api';

export type RuntimeId = '3.8' | '4.1';
const runtimes = new Map<RuntimeId, Promise<any>>();

export function loadRuntime(id: RuntimeId): Promise<any> {
  if (!runtimes.has(id)) {
    runtimes.set(id, fetch(`/runtimes/spine-${id}.js`).then((r) => r.text()).then((code) => {
      // eslint-disable-next-line no-new-func
      const ns = new Function(`${code}\n;return spine;`)();
      // normalise namespaces: 3.8 keeps WebGL classes under spine.webgl
      const gl = ns.webgl || ns;
      return { ns, gl, id };
    }));
  }
  return runtimes.get(id)!;
}

export interface LoadedSpine {
  rt: { ns: any; gl: any; id: RuntimeId };
  data: any; skeleton: any; state: any; json: any;
  textures: Map<string, any>;
  bounds: { x: number; y: number; width: number; height: number };
  texturesReady: Promise<void>;
  dispose: () => void;
}

const loadImage = (src: string) => new Promise<HTMLImageElement>((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(src)); i.src = src;
});

export function textureUrl(pid: string, image: string, version: number) { return `${pimg(pid, image)}?v=${version}`; }

export async function loadSpine(ctx: any, rt: LoadedSpine['rt'], pid: string): Promise<LoadedSpine> {
  const { ns, gl } = rt;
  const [skelRes, atlasText] = await Promise.all([fetch(`/api/p/${pid}/skeleton`), fetch(`/api/p/${pid}/atlas`).then((r) => r.text())]);
  if (!skelRes.ok) throw new Error((await skelRes.json().catch(() => ({}))).error || '骨骼加载失败');
  const format = skelRes.headers.get('X-Spine-Format') || 'json';
  const textures = new Map<string, any>();
  const pending: Promise<void>[] = [];
  const pageSizes = new Map<string, [number, number]>();
  for (const m of atlasText.matchAll(/^(\S.*\.png\?v=\d+)\r?\nsize: (\d+),(\d+)/gm)) pageSizes.set(m[1], [+m[2], +m[3]]);
  const makeTexture = (page: string) => {
    const [file, q] = page.split('?');
    const image = decodeURI(file).replace(/\.png$/, '');
    const [pw, ph] = pageSizes.get(page) || [1, 1];
    const ph0 = document.createElement('canvas');
    ph0.width = pw; ph0.height = ph;
    const tex = new gl.GLTexture(ctx, ph0);
    textures.set(image, tex);
    pending.push(loadImage(textureUrl(pid, image, Number(new URLSearchParams(q).get('v') || 0)))
      .then((img) => { tex._image = img; tex.update(false); }).catch(() => undefined));
    return tex;
  };
  let atlas: any;
  if (rt.id === '3.8') atlas = new ns.TextureAtlas(atlasText, makeTexture);
  else {
    atlas = new ns.TextureAtlas(atlasText);
    for (const page of atlas.pages) page.setTexture(makeTexture(page.name));
  }
  const missing = new Set<string>();
  const findRegion = atlas.findRegion.bind(atlas);
  atlas.findRegion = (name: string) => {
    const r = findRegion(name);
    if (r) return r;
    missing.add(name);
    return findRegion('__missing__');
  };
  const loader = new ns.AtlasAttachmentLoader(atlas);
  let data: any, json: any = null;
  if (format === 'skel') data = new ns.SkeletonBinary(loader).readSkeletonData(new Uint8Array(await skelRes.arrayBuffer()));
  else {
    const raw = await skelRes.json();
    if (raw.skeleton?.spine === '3.8.75') raw.skeleton.spine = '3.8.99';
    json = new ns.SkeletonJson(loader);
    data = json.readSkeletonData(raw);
  }
  const skeleton = new ns.Skeleton(data);
  const state = new ns.AnimationState(new ns.AnimationStateData(data));
  state.data.defaultMix = 0.15;
  skeleton.setToSetupPose();
  skeleton.updateWorldTransform();
  const off = new ns.Vector2(), size = new ns.Vector2();
  skeleton.getBounds(off, size, []);
  const bounds = Number.isFinite(off.x) && size.x > 0 ? { x: off.x, y: off.y, width: size.x, height: size.y }
    : { x: data.x || -100, y: data.y || 0, width: data.width || 200, height: data.height || 200 };
  return {
    rt, data, skeleton, state, json, textures, bounds,
    texturesReady: Promise.all(pending).then(() => undefined),
    dispose: () => { for (const t of textures.values()) t.dispose?.(); },
  };
}

export function skinGroups(data: any): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  for (const s of data.skins) {
    if (s.name === 'default') continue;
    const g = s.name.includes('/') ? s.name.split('/')[0] : '皮肤';
    (groups[g] ||= []).push(s.name);
  }
  return groups;
}

export function applySkins(sp: LoadedSpine, names: string[]) {
  const { ns } = sp.rt;
  const list = names.map((n) => n && sp.data.findSkin(n)).filter(Boolean);
  if (!list.length) sp.skeleton.setSkin(sp.data.defaultSkin || null);
  else {
    const skin = new ns.Skin('combined');
    if (sp.data.defaultSkin) skin.addSkin(sp.data.defaultSkin);
    for (const s of list) skin.addSkin(s);
    sp.skeleton.setSkin(skin);
  }
  sp.skeleton.setSlotsToSetupPose();
}

export function fitBounds(sp: LoadedSpine) {
  const { ns } = sp.rt;
  const sk = sp.skeleton;
  sk.setToSetupPose();
  sk.updateWorldTransform();
  const off = new ns.Vector2(), size = new ns.Vector2();
  sk.getBounds(off, size, []);
  if (Number.isFinite(off.x) && size.x > 0) sp.bounds = { x: off.x, y: off.y, width: size.x, height: size.y };
}

export const pickIdle = (names: string[]) => names.find((n) => /idle|wait|stand|待机|站立/i.test(n)) || names[0] || '';

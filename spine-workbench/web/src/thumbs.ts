/* eslint-disable @typescript-eslint/no-explicit-any */
import { api, type LibEntry } from './api';
import { applySkins, loadRuntime, loadSpine, pickIdle, skinGroups, type RuntimeId } from './spineLoader';

const SIZE = 256;
const contexts = new Map<RuntimeId, { canvas: HTMLCanvasElement; ctx: any; renderer: any }>();

async function contextFor(id: RuntimeId) {
  if (!contexts.has(id)) {
    const rt = await loadRuntime(id);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const ctx = new rt.gl.ManagedWebGLRenderingContext(canvas, { alpha: true, preserveDrawingBuffer: true, premultipliedAlpha: false });
    contexts.set(id, { canvas, ctx, renderer: new rt.gl.SceneRenderer(canvas, ctx, true) });
  }
  return { ...contexts.get(id)!, rt: await loadRuntime(id) };
}

export async function renderThumb(entry: Pick<LibEntry, 'id' | 'runtime'>): Promise<Blob | null> {
  const { canvas, ctx, renderer, rt } = await contextFor(entry.runtime);
  const sp = await loadSpine(ctx, rt, entry.id);
  try {
    await Promise.race([sp.texturesReady, new Promise((r) => setTimeout(r, 15000))]);
    const groups = skinGroups(sp.data);
    applySkins(sp, Object.values(groups).map((list) => list[0]));
    const sk = sp.skeleton;
    sk.setToSetupPose();
    const idle = pickIdle(sp.data.animations.map((a: any) => a.name));
    const anim = idle && sp.data.findAnimation(idle);
    if (anim) anim.apply(sk, 0, 0, false, null, 1, rt.ns.MixBlend.setup, rt.ns.MixDirection.mixIn);
    sk.updateWorldTransform();
    const off = new rt.ns.Vector2(), size = new rt.ns.Vector2();
    sk.getBounds(off, size, []);
    if (!Number.isFinite(off.x) || size.x <= 0) return null;
    const gl = ctx.gl;
    const cam = renderer.camera;
    cam.setViewport(SIZE, SIZE);
    cam.zoom = (Math.max(size.x, size.y) * 1.08) / SIZE;
    cam.position.x = off.x + size.x / 2; cam.position.y = off.y + size.y / 2;
    cam.update();
    gl.viewport(0, 0, SIZE, SIZE);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    renderer.begin(); renderer.drawSkeleton(sk, false); renderer.end();
    return await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  } finally { sp.dispose(); }
}

export async function generateThumbs(entries: LibEntry[], onProgress: (done: number, total: number, current?: LibEntry, err?: string) => void, signal: { stop: boolean }) {
  let done = 0;
  for (const e of entries) {
    if (signal.stop) break;
    let err: string | undefined;
    try {
      const blob = await renderThumb(e);
      if (blob) await api.saveThumb(e.id, blob); else err = '空骨骼';
    } catch (x) { err = String((x as Error).message || x); }
    onProgress(++done, entries.length, e, err);
  }
}

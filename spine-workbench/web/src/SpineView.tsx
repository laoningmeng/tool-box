/* eslint-disable @typescript-eslint/no-explicit-any */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { applySkins, fitBounds, loadRuntime, loadSpine, textureUrl, type LoadedSpine, type RuntimeId } from './spineLoader';

export interface BoneSetup { x: number; y: number; rotation: number; scaleX: number; scaleY: number }
export interface BakeOptions { animations: string[]; fps: number; scale: number; pad?: number }
export interface BakeResult {
  frameW: number; frameH: number; originX: number; originY: number;
  sheets: { name: string; canvas: HTMLCanvasElement; cols: number; count: number }[];
}
export interface SpineViewHandle {
  refreshImage: (image: string, version: number) => void;
  previewImage: (image: string, url: string | null, version?: number) => void;
  setBoneSetup: (name: string, v: BoneSetup) => void;
  getBoneSetup: (name: string) => BoneSetup | null;
  replaceAnimation: (name: string, data: unknown) => void;
  setTime: (t: number) => void;
  getTime: () => number;
  getBoneLocal: (name: string) => BoneSetup | null;
  bake: (opts: BakeOptions, onProgress?: (done: number, total: number) => void) => Promise<BakeResult>;
  snapshot: (size: number) => Promise<Blob | null>;
  resetView: () => void;
}
export interface LoadedInfo { animations: string[]; skins: string[]; bones: string[]; slots: number }
interface Props {
  pid: string; runtime: RuntimeId; reloadKey: number;
  equip: string[]; animation: string; playing: boolean; speed: number;
  showBones: boolean; selectedBone?: string; boneEdit: boolean; background: string;
  onBonePick?: (name: string) => void;
  onBoneMoved?: (name: string, v: BoneSetup) => void;
  onLoaded?: (info: LoadedInfo) => void;
  onTexturesReady?: () => void;
  onError?: (e: Error) => void;
}

const SpineView = forwardRef<SpineViewHandle, Props>(function SpineView(props, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const st = useRef<any>({ zoom: 1, pan: { x: 0, y: 0 } });
  const sp = () => st.current.sp as LoadedSpine | undefined;

  function applyAnim() {
    const s = st.current, p = propsRef.current, x = sp();
    if (!x) return;
    if (p.boneEdit || !p.animation || !x.data.findAnimation(p.animation)) { x.state.clearTracks(); x.skeleton.setToSetupPose(); s.curAnim = null; return; }
    if (s.curAnim !== p.animation) { x.state.setAnimation(0, p.animation, true); s.curAnim = p.animation; }
  }

  useImperativeHandle(ref, () => ({
    refreshImage(image, version) {
      const x = sp(); const tex = x?.textures.get(image);
      if (!tex) return;
      const img = new Image();
      img.onload = () => { tex._image = img; tex.update(false); };
      img.src = textureUrl(propsRef.current.pid, image, version);
    },
    previewImage(image, url, version = 0) {
      const x = sp();
      if (!x) return;
      // the source image and every variant copy of it (AI/<skin>/<image>)
      for (const [key, tex] of x.textures) {
        if (key !== image && !key.endsWith('/' + image)) continue;
        const img = new Image();
        img.onload = () => { tex._image = img; tex.update(false); };
        img.src = url ?? textureUrl(propsRef.current.pid, key, version);
      }
    },
    setBoneSetup(name, v) {
      const x = sp(); const bd = x?.data.findBone(name);
      if (!bd) return;
      Object.assign(bd, v);
      if (!propsRef.current.playing || propsRef.current.boneEdit) x!.skeleton.setToSetupPose();
    },
    getBoneSetup(name) {
      const bd = sp()?.data.findBone(name);
      return bd ? { x: bd.x, y: bd.y, rotation: bd.rotation, scaleX: bd.scaleX, scaleY: bd.scaleY } : null;
    },
    replaceAnimation(name, data) {
      const x = sp(); const s = st.current;
      if (!x?.json) return;
      x.data.animations = x.data.animations.filter((a: any) => a.name !== name);
      x.json.readAnimation(data, name, x.data);
      if (s.curAnim === name) {
        const t = x.state.getCurrent(0)?.trackTime ?? 0;
        x.state.setAnimation(0, name, true).trackTime = t;
        x.state.apply(x.skeleton);
      }
    },
    setTime(t) {
      const x = sp(); const e = x?.state.getCurrent(0);
      if (!e) return;
      e.trackTime = t; e.mixDuration = 0;
      x!.skeleton.setToSetupPose();
      x!.state.apply(x!.skeleton);
    },
    getTime() { const e = sp()?.state.getCurrent(0); return e ? e.getAnimationTime() : 0; },
    getBoneLocal(name) {
      const b = sp()?.skeleton.findBone(name);
      if (!b) return null;
      const d = b.data;
      return { x: b.x - d.x, y: b.y - d.y, rotation: b.rotation - d.rotation, scaleX: b.scaleX / (d.scaleX || 1), scaleY: b.scaleY / (d.scaleY || 1) };
    },
    resetView() { st.current.zoom = 1; st.current.pan = { x: 0, y: 0 }; },
    async snapshot(size) {
      const x = sp(); const s = st.current;
      if (!x) return null;
      s.baking = true;
      try {
        const canvas = canvasRef.current!;
        const gl = s.ctx.gl;
        const sk = x.skeleton;
        sk.updateWorldTransform();
        const off = new x.rt.ns.Vector2(), sz = new x.rt.ns.Vector2();
        sk.getBounds(off, sz, []);
        const b = Number.isFinite(off.x) && sz.x > 0 ? { x: off.x, y: off.y, width: sz.x, height: sz.y } : x.bounds;
        canvas.width = size; canvas.height = size;
        const cam = s.renderer.camera;
        cam.setViewport(size, size);
        cam.zoom = (Math.max(b.width, b.height) * 1.08) / size;
        cam.position.x = b.x + b.width / 2; cam.position.y = b.y + b.height / 2;
        cam.update();
        gl.viewport(0, 0, size, size);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        s.renderer.begin(); s.renderer.drawSkeleton(sk, false); s.renderer.end();
        return await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      } finally { s.baking = false; }
    },
    async bake({ animations, fps, scale, pad = 4 }, onProgress) {
      const s = st.current, x = sp()!;
      const { ns } = x.rt;
      const sk = x.skeleton;
      const canvas = canvasRef.current!;
      const gl = s.ctx.gl;
      const yieldUi = () => new Promise<void>((res) => { const ch = new MessageChannel(); ch.port1.onmessage = () => res(); ch.port2.postMessage(0); });
      const anims = animations.map((n) => x.data.findAnimation(n)).filter(Boolean);
      const timesOf = (a: { duration: number }) => Array.from({ length: Math.max(1, Math.round(a.duration * fps)) }, (_, i) => i / fps);
      const pose = (a: any, t: number) => {
        sk.setToSetupPose();
        a.apply(sk, 0, t, false, null, 1, ns.MixBlend.setup, ns.MixDirection.mixIn);
        sk.updateWorldTransform();
      };
      s.baking = true;
      try {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const off = new ns.Vector2(), size = new ns.Vector2();
        for (const a of anims) for (const t of timesOf(a)) {
          pose(a, t);
          sk.getBounds(off, size, []);
          if (!Number.isFinite(off.x)) continue;
          x0 = Math.min(x0, off.x); y0 = Math.min(y0, off.y); x1 = Math.max(x1, off.x + size.x); y1 = Math.max(y1, off.y + size.y);
        }
        const W = Math.min(4096, Math.ceil((x1 - x0) * scale) + pad * 2), H = Math.min(4096, Math.ceil((y1 - y0) * scale) + pad * 2);
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        canvas.width = W; canvas.height = H;
        const cam = s.renderer.camera;
        cam.setViewport(W, H); cam.zoom = 1 / scale; cam.position.x = cx; cam.position.y = cy; cam.update();
        gl.viewport(0, 0, W, H);
        const black = new Uint8Array(W * H * 4), white = new Uint8Array(W * H * 4);
        const draw = (bg: number, out: Uint8Array) => {
          gl.clearColor(bg, bg, bg, 1); gl.clear(gl.COLOR_BUFFER_BIT);
          s.renderer.begin(); s.renderer.drawSkeleton(sk, false); s.renderer.end();
          gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, out);
        };
        const total = anims.reduce((n: number, a: any) => n + timesOf(a).length, 0);
        let done = 0;
        const sheets: BakeResult['sheets'] = [];
        for (const a of anims) {
          const times = timesOf(a);
          const cols = Math.ceil(Math.sqrt(times.length));
          const sheet = document.createElement('canvas');
          sheet.width = cols * W; sheet.height = Math.ceil(times.length / cols) * H;
          const sctx = sheet.getContext('2d')!;
          for (let i = 0; i < times.length; i++) {
            pose(a, times[i]);
            draw(0, black); draw(1, white);
            // difference matting: exact alpha from renders over black and white; GL rows are bottom-up
            const img = sctx.createImageData(W, H);
            for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
              const si = ((H - 1 - y) * W + xx) * 4, di = (y * W + xx) * 4;
              const A = Math.max(0, Math.min(255, 255 - ((white[si] - black[si]) + (white[si + 1] - black[si + 1]) + (white[si + 2] - black[si + 2])) / 3));
              img.data[di + 3] = A;
              if (A > 0) for (let k = 0; k < 3; k++) img.data[di + k] = Math.min(255, Math.round((black[si + k] * 255) / A));
            }
            sctx.putImageData(img, (i % cols) * W, Math.floor(i / cols) * H);
            done++;
            onProgress?.(done, total);
            if (done % 4 === 0) await yieldUi();
          }
          sheets.push({ name: a.name, canvas: sheet, cols, count: times.length });
        }
        return { frameW: W, frameH: H, originX: -cx * scale + W / 2, originY: H / 2 + cy * scale, sheets };
      } finally {
        s.baking = false; s.curAnim = null; applyAnim();
      }
    },
  }));

  // GL + frame loop
  useEffect(() => {
    let alive = true;
    const canvas = canvasRef.current!;
    const s = st.current;
    let raf = 0;
    (async () => {
      const rt = await loadRuntime(propsRef.current.runtime);
      if (!alive) return;
      s.rt = rt;
      s.ctx = new rt.gl.ManagedWebGLRenderingContext(canvas, { alpha: true, preserveDrawingBuffer: true });
      s.renderer = new rt.gl.SceneRenderer(canvas, s.ctx, true);
      s.last = performance.now();
      const frame = () => {
        raf = requestAnimationFrame(frame);
        if (s.baking) return;
        const p = propsRef.current, x = sp();
        const now = performance.now();
        const dt = Math.min(0.1, (now - s.last) / 1000);
        s.last = now;
        const gl = s.ctx.gl;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const n = parseInt(p.background.replace('#', ''), 16);
        gl.clearColor(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (!x) return;
        if (!p.boneEdit && s.curAnim) {
          if (p.playing) x.state.update(dt * p.speed); else x.skeleton.setToSetupPose();
          x.state.apply(x.skeleton);
        }
        x.skeleton.updateWorldTransform();
        const cam = s.renderer.camera;
        cam.setViewport(w, h);
        const b = x.bounds;
        cam.zoom = (Math.max(b.width / w, b.height / h) * 1.25) / s.zoom;
        cam.position.x = b.x + b.width / 2 + s.pan.x;
        cam.position.y = b.y + b.height / 2 + s.pan.y;
        cam.update();
        gl.viewport(0, 0, w, h);
        const r = s.renderer;
        r.begin();
        r.drawSkeleton(x.skeleton, false);
        if (p.showBones || p.boneEdit) {
          const d = r.skeletonDebugRenderer;
          d.drawRegionAttachments = false; d.drawMeshHull = false; d.drawMeshTriangles = false; d.drawBoundingBoxes = false; d.drawPaths = false; d.drawClipping = false;
          r.drawSkeletonDebug(x.skeleton, false);
        }
        if (p.selectedBone) {
          const bone = x.skeleton.findBone(p.selectedBone);
          if (bone) r.circle(true, bone.worldX, bone.worldY, 5 * cam.zoom, new x.rt.ns.Color(1, 0.3, 0.2, 1));
        }
        r.end();
      };
      raf = requestAnimationFrame(frame);
    })().catch((e) => propsRef.current.onError?.(e));
    return () => { alive = false; cancelAnimationFrame(raf); sp()?.dispose(); };
  }, []);

  // (re)load skeleton
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = st.current;
      while (!s.ctx) { await new Promise((r) => setTimeout(r, 30)); if (cancelled) return; }
      const x = await loadSpine(s.ctx, s.rt, propsRef.current.pid);
      if (cancelled) { x.dispose(); return; }
      sp()?.dispose();
      s.sp = x;
      s.curAnim = null;
      applySkins(x, propsRef.current.equip);
      fitBounds(x);
      applyAnim();
      propsRef.current.onLoaded?.({
        animations: x.data.animations.map((a: any) => a.name), skins: x.data.skins.map((k: any) => k.name),
        bones: x.data.bones.map((b: any) => b.name), slots: x.data.slots.length,
      });
      x.texturesReady.then(() => { if (!cancelled) propsRef.current.onTexturesReady?.(); });
    })().catch((e) => propsRef.current.onError?.(e));
    return () => { cancelled = true; };
  }, [props.reloadKey]);

  useEffect(() => {
    const x = sp();
    if (!x) return;
    applySkins(x, props.equip);
    const had = st.current.fittedFor;
    if (had !== props.equip.join('|')) { fitBounds(x); st.current.fittedFor = props.equip.join('|'); st.current.curAnim = null; applyAnim(); }
  }, [props.equip]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(applyAnim, [props.animation, props.boneEdit]);

  // mouse: wheel zoom, drag pan, left-drag bones in edit mode, dblclick reset
  useEffect(() => {
    const canvas = canvasRef.current!;
    const s = st.current;
    const toWorld = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const v = new s.rt.ns.Vector3((e.clientX - rect.left) * dpr, (e.clientY - rect.top) * dpr, 0);
      s.renderer.camera.screenToWorld(v, canvas.width, canvas.height);
      return v;
    };
    let drag: null | { mode: 'pan' | 'bone'; x: number; y: number; bone?: string } = null;
    const down = (e: MouseEvent) => {
      const p = propsRef.current, x = sp();
      if (!x) return;
      if (e.button === 0 && p.boneEdit) {
        const w = toWorld(e);
        let best: string | null = null, bd = 12 * s.renderer.camera.zoom;
        for (const b of x.skeleton.bones) {
          const d = Math.hypot(b.worldX - w.x, b.worldY - w.y);
          if (d < bd) { bd = d; best = b.data.name; }
        }
        if (best) { p.onBonePick?.(best); drag = { mode: 'bone', x: e.clientX, y: e.clientY, bone: best }; return; }
      }
      drag = { mode: 'pan', x: e.clientX, y: e.clientY };
    };
    const move = (e: MouseEvent) => {
      const x = sp();
      if (!drag || !x) return;
      if (drag.mode === 'pan') {
        const z = s.renderer.camera.zoom * (window.devicePixelRatio || 1);
        s.pan.x -= (e.clientX - drag.x) * z; s.pan.y += (e.clientY - drag.y) * z;
        drag.x = e.clientX; drag.y = e.clientY;
        return;
      }
      const bone = x.skeleton.findBone(drag.bone);
      const w = toWorld(e);
      const local = new s.rt.ns.Vector2(w.x, w.y);
      if (bone.parent) bone.parent.worldToLocal(local);
      const bd = bone.data;
      bd.x = Math.round(local.x * 100) / 100; bd.y = Math.round(local.y * 100) / 100;
      x.skeleton.setToSetupPose();
      propsRef.current.onBoneMoved?.(bd.name, { x: bd.x, y: bd.y, rotation: bd.rotation, scaleX: bd.scaleX, scaleY: bd.scaleY });
    };
    const up = () => { drag = null; };
    const wheel = (e: WheelEvent) => { e.preventDefault(); s.zoom = Math.min(30, Math.max(0.1, s.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); };
    const dbl = () => { s.zoom = 1; s.pan = { x: 0, y: 0 }; };
    const ctx = (e: MouseEvent) => e.preventDefault();
    canvas.addEventListener('mousedown', down); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    canvas.addEventListener('wheel', wheel, { passive: false }); canvas.addEventListener('dblclick', dbl); canvas.addEventListener('contextmenu', ctx);
    return () => {
      canvas.removeEventListener('mousedown', down); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      canvas.removeEventListener('wheel', wheel); canvas.removeEventListener('dblclick', dbl); canvas.removeEventListener('contextmenu', ctx);
    };
  }, []);

  return <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', cursor: props.boneEdit ? 'crosshair' : 'grab' }} />;
});

export default SpineView;

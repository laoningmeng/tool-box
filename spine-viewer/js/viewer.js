/* 渲染核心：舞台 Viewer、换装合并、缩略图工厂 */
(function (global) {
  "use strict";
  const SV = (global.SV = global.SV || {});
  const spine = global.spine;

  const scratch = new Float32Array(4096);

  function attachmentVerts(slot, att) {
    if (!att) return null;
    if (att instanceof spine.RegionAttachment) {
      att.computeWorldVertices(slot, scratch, 0, 2);
      return scratch.subarray(0, 8);
    }
    if (att instanceof spine.VertexAttachment) {
      const n = att.worldVerticesLength;
      if (!n) return null;
      att.computeWorldVertices(slot, 0, n, scratch, 0, 2);
      return scratch.subarray(0, n);
    }
    return null;
  }

  /** 计算某些槽位上附件的世界坐标包围盒 */
  function boundsOfSlots(skeleton, slotSet) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let found = false;
    for (let i = 0; i < skeleton.slots.length; i++) {
      const slot = skeleton.slots[i];
      if (slotSet && !slotSet.has(slot.data.name)) continue;
      const verts = attachmentVerts(slot, slot.attachment);
      if (!verts) continue;
      for (let v = 0; v < verts.length; v += 2) {
        const x = verts[v];
        const y = verts[v + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        found = true;
      }
    }
    if (!found) return null;
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
  }

  /** 把选中皮肤合并后写入骨架（清空 → 合并 → 逐个槽位挂附件） */
  function applyOutfit(skeleton, data, catalog, outfit) {
    // 1) 清空当前类别涉及的所有槽位，避免上一次的披风/后发残留
    for (const cat of catalog.categories) {
      for (const slotName of cat.clearSlots) {
        const slot = skeleton.findSlot(slotName);
        if (slot && slot.attachment) slot.setAttachment(null);
      }
    }
    // 2) 合并选中的皮肤
    const combo = new spine.Skin("__combo");
    for (const cat of catalog.categories) {
      const name = outfit[cat.key];
      if (!name) continue;
      const skin = data.findSkin(name);
      if (skin) combo.addSkin(skin);
    }
    skeleton.skin = combo;
    // 3) 挂到槽位上（同一槽位只取第一个附件）
    const entries = combo.getAttachments();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const slot = skeleton.slots[e.slotIndex];
      if (slot && !slot.attachment) slot.setAttachment(e.attachment);
    }
    return combo;
  }

  SV.applyOutfit = applyOutfit;
  SV.boundsOfSlots = boundsOfSlots;

  /* ------------------------------------------------------------------ */
  /* 舞台                                                                */
  /* ------------------------------------------------------------------ */
  SV.createContext = function (canvas) {
    return new spine.ManagedWebGLRenderingContext(canvas, {
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    });
  };

  SV.Viewer = class Viewer {
    constructor(canvas, data, atlas, catalog, gl) {
      this.canvas = canvas;
      this.data = data;
      this.atlas = atlas;
      this.catalog = catalog;

      this.gl = gl || SV.createContext(canvas);
      this.renderer = new spine.SceneRenderer(canvas, this.gl);
      this.camera = new spine.OrthoCamera(1, 1);
      this.renderer.camera = this.camera;

      this.skeleton = new spine.Skeleton(data);
      this.skeleton.setToSetupPose();

      this.stateData = new spine.AnimationStateData(data);
      this.stateData.defaultMix = 0;
      this.state = new spine.AnimationState(this.stateData);

      this.outfit = {};
      this.playing = true;
      this.speed = 1;
      this.loop = true;
      this.showBones = false;
      this.bg = { r: 0.055, g: 0.063, b: 0.078, a: 1 };
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this.baseView = { w: 200, h: 200, cx: 0, cy: 60 };
      this.dpr = Math.min(global.devicePixelRatio || 1, 2);
      this.currentAnimation = null;
      this.onTime = null;
    }

    /* ---------- 尺寸 / 相机 ---------- */
    resize(cssWidth, cssHeight) {
      const w = Math.max(1, Math.round(cssWidth * this.dpr));
      const h = Math.max(1, Math.round(cssHeight * this.dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.gl.gl.viewport(0, 0, w, h);
      this.applyCamera();
    }

    /** 把骨架整体装进画布（默认对当前动画做多帧采样，避免摆动手臂时出画） */
    fit(sampleAnimation) {
      const track = this.state.getCurrent(0);
      let b;
      if (sampleAnimation !== false && track && this.duration() > 0.01) {
        const dur = this.duration();
        const savedTime = track.trackTime;
        const wasPlaying = this.playing;
        this.playing = false;
        let union = null;
        const samples = 10;
        for (let i = 0; i < samples; i++) {
          track.trackTime = (dur * i) / samples;
          this.state.update(0);
          this.state.apply(this.skeleton);
          this.skeleton.updateWorldTransform(spine.Physics.update);
          const sb = boundsOfSlots(this.skeleton, null);
          if (!sb) continue;
          union = union
            ? {
                minX: Math.min(union.minX, sb.minX),
                minY: Math.min(union.minY, sb.minY),
                maxX: Math.max(union.maxX, sb.maxX),
                maxY: Math.max(union.maxY, sb.maxY),
              }
            : sb;
        }
        track.trackTime = savedTime;
        this.playing = wasPlaying;
        if (union) {
          b = {
            cx: (union.minX + union.maxX) / 2,
            cy: (union.minY + union.maxY) / 2,
            w: union.maxX - union.minX,
            h: union.maxY - union.minY,
          };
        }
      }
      if (!b) {
        this.skeleton.updateWorldTransform(spine.Physics.pose);
        b = boundsOfSlots(this.skeleton, null);
      }
      if (!b) b = { cx: 0, cy: 60, w: 120, h: 140 };

      const aspect = this.canvas.width / this.canvas.height;
      const pad = 0.84;
      let vw = Math.max(1, b.w) / pad;
      let vh = Math.max(1, b.h) / pad;
      if (vw / vh > aspect) vh = vw / aspect;
      else vw = vh * aspect;
      this.baseView = { w: vw, h: vh, cx: b.cx, cy: b.cy };
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyCamera();
    }

    applyCamera() {
      const cam = this.camera;
      cam.viewportWidth = this.baseView.w / this.zoom;
      cam.viewportHeight = this.baseView.h / this.zoom;
      cam.position.set(this.baseView.cx + this.panX, this.baseView.cy + this.panY, 0);
      cam.update();
    }

    zoomAt(factor, sx, sy) {
      // sx/sy: 画布内归一化坐标 (0..1)，以鼠标位置为中心缩放
      const cam = this.camera;
      const beforeW = cam.viewportWidth;
      const beforeH = cam.viewportHeight;
      const worldX = this.baseView.cx + this.panX + (sx - 0.5) * beforeW;
      const worldY = this.baseView.cy + this.panY + (0.5 - sy) * beforeH;

      this.zoom = Math.min(8, Math.max(0.25, this.zoom * factor));

      const afterW = this.baseView.w / this.zoom;
      const afterH = this.baseView.h / this.zoom;
      this.panX = worldX - (sx - 0.5) * afterW - this.baseView.cx;
      this.panY = worldY - (0.5 - sy) * afterH - this.baseView.cy;
      this.applyCamera();
    }

    pan(dxPx, dyPx) {
      const cam = this.camera;
      this.panX -= (dxPx / this.canvas.width) * cam.viewportWidth;
      this.panY += (dyPx / this.canvas.height) * cam.viewportHeight;
      this.applyCamera();
    }

    /* ---------- 换装 ---------- */
    setOutfit(outfit) {
      this.outfit = Object.assign({}, outfit);
      applyOutfit(this.skeleton, this.data, this.catalog, this.outfit);
    }

    /* ---------- 动画 ---------- */
    animationNames() {
      return this.data.animations.map((a) => a.name);
    }

    play(name, loop) {
      if (name == null) return;
      this.loop = loop === undefined ? this.loop : !!loop;
      this.state.setAnimation(0, name, this.loop);
      this.currentAnimation = name;
      this.playing = true;
      // 立刻求值一次，避免暂停状态下画面不动
      this.state.update(0);
      this.state.apply(this.skeleton);
      this.skeleton.updateWorldTransform(spine.Physics.update);
    }

    setLooping(loop) {
      this.loop = !!loop;
      const track = this.state.getCurrent(0);
      if (track) track.loop = this.loop;
    }

    /** 时间轴拖拽 */
    seek(time) {
      const track = this.state.getCurrent(0);
      if (!track) return;
      track.trackTime = Math.max(0, Math.min(time, track.animationEnd - track.animationStart));
      this.state.update(0);
      this.state.apply(this.skeleton);
      this.skeleton.updateWorldTransform(spine.Physics.update);
      if (this.onTime) this.onTime(this.currentTime(), this.duration());
    }

    currentTime() {
      const track = this.state.getCurrent(0);
      if (!track) return 0;
      const dur = this.duration();
      if (this.loop && dur > 0) {
        const t = track.trackTime % dur;
        return t < 0 ? t + dur : t;
      }
      return Math.min(track.trackTime, dur);
    }

    duration() {
      const track = this.state.getCurrent(0);
      if (!track) return 0;
      return Math.max(0.001, track.animationEnd - track.animationStart);
    }

    update(dt) {
      if (this.playing) this.state.update(dt * this.speed);
      else this.state.update(0);
      this.state.apply(this.skeleton);
      this.skeleton.updateWorldTransform(spine.Physics.update);
      if (this.onTime) this.onTime(this.currentTime(), this.duration());
    }

    /* ---------- 绘制 ---------- */
    draw() {
      const gl = this.gl.gl;
      gl.clearColor(this.bg.r, this.bg.g, this.bg.b, this.bg.a);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.renderer.camera = this.camera;
      this.renderer.begin();
      this.renderer.drawSkeleton(this.skeleton, true);
      if (this.showBones) this.renderer.drawSkeletonDebug(this.skeleton, true);
      this.renderer.end();
    }

    screenshot(transparent) {
      this.draw();
      return this.canvas.toDataURL("image/png");
    }
  };

  /* ------------------------------------------------------------------ */
  /* 缩略图（独立的 WebGL 上下文，使用固定参考搭配，保证图标稳定）        */
  /* ------------------------------------------------------------------ */
  SV.ThumbnailFactory = class ThumbnailFactory {
    constructor(json, atlasText, images, catalog, size) {
      this.size = size || 128;
      this.canvas = document.createElement("canvas");
      this.canvas.width = this.size;
      this.canvas.height = this.size;
      this.gl = new spine.ManagedWebGLRenderingContext(this.canvas, {
        alpha: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: true,
      });
      this.renderer = new spine.SceneRenderer(this.canvas, this.gl);
      this.camera = new spine.OrthoCamera(this.size, this.size);
      this.renderer.camera = this.camera;
      this.atlas = SV.makeAtlas(spine, this.gl, atlasText, images);
      this.data = SV.readSkeletonData(spine, this.atlas, json, 1);
      this.catalog = catalog;
      this.skeleton = new spine.Skeleton(this.data);
      this.skeleton.setToSetupPose();
      this.cache = new Map();

      // 参考搭配：素体 + 固定脸和短发，便于横向比较
      this.reference = {};
      for (const cat of catalog.categories) {
        if (cat.key === "BODY") this.reference.BODY = "BODY/base";
        else if (cat.key === "HAIR") this.reference.HAIR = "HAIR/hairA_a";
        else if (cat.key === "HEAD") this.reference.HEAD = "HEAD/headA";
        else this.reference[cat.key] = null;
      }
    }

    key(catKey, itemName) {
      return catKey + "|" + itemName;
    }

    /** 生成一张缩略图，返回 dataURL */
    capture(catKey, itemName) {
      const k = this.key(catKey, itemName);
      const hit = this.cache.get(k);
      if (hit) return hit;

      const cat = this.catalog.categories.find((c) => c.key === catKey);
      // 武器类只显示武器本身，便于在图标里看清造型
      const onlyItem = cat && cat.thumb === "item";
      const outfit = onlyItem
        ? { [catKey]: itemName }
        : Object.assign({}, this.reference, { [catKey]: itemName });

      const skeleton = this.skeleton;
      applyOutfit(skeleton, this.data, this.catalog, outfit);
      skeleton.setBonesToSetupPose();
      skeleton.updateWorldTransform(spine.Physics.pose);

      let focus = null;
      if (cat && cat.thumb === "item" && itemName) {
        const skin = this.data.findSkin(itemName);
        const slots = new Set();
        if (skin && skin.attachments) {
          for (let i = 0; i < skin.attachments.length; i++) {
            if (skin.attachments[i]) slots.add(this.data.slots[i].name);
          }
        }
        focus = slots.size ? slots : null;
      } else if (cat && cat.thumb === "head") {
        focus = new Set(["head", "hair", "hair_B", "neck", "top"]);
      }

      let b = boundsOfSlots(skeleton, focus) || boundsOfSlots(skeleton, null);
      if (!b) b = { cx: 0, cy: 60, w: 100, h: 120 };
      const pad = cat && cat.thumb === "head" ? 0.78 : 0.86;
      // 方形视口：取较长边，保证不拉伸
      const side = Math.max(6, Math.max(b.w, b.h) / pad);
      this.camera.viewportWidth = side;
      this.camera.viewportHeight = side;
      this.camera.position.set(b.cx, b.cy, 0);
      this.camera.update();

      const gl = this.gl.gl;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.renderer.camera = this.camera;
      this.renderer.begin();
      this.renderer.drawSkeleton(skeleton, true);
      this.renderer.end();

      let url = this.canvas.toDataURL("image/webp", 0.9);
      if (url.indexOf("data:image/webp") !== 0) url = this.canvas.toDataURL("image/png");
      this.cache.set(k, url);
      return url;
    }
  };
})(window);

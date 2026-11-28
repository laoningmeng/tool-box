/* 资源加载 + 3.8 → 4.2 数据兼容处理 */
(function (global) {
  "use strict";
  const SV = (global.SV = global.SV || {});

  const ASSET_DIR = "assets/";

  function pageNamesOf(atlasText) {
    return atlasText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /\.(png|jpe?g|webp)$/i.test(l));
  }

  function readText(url) {
    return fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url} 加载失败 (HTTP ${r.status})`);
      return r.text();
    });
  }

  /**
   * 本项目导出的仍是 Spine 3.8 数据（skeleton.spine = 3.8.75），而 4.2 运行时对
   * JSON 的要求有三处不同，必须补一个迁移层，否则角色会算出 NaN 而「看不见」：
   *
   * 1. 变换约束的混合权重：3.8 的 rotateMix/translateMix/scaleMix/shearMix
   *    在 4.2 改名成 mixRotate/mixX/mixY/mixScaleX/mixScaleY/mixShearY。
   * 2. 旋转关键帧的数值字段：3.8 用 angle，4.2 统一成 value。
   * 3. 贝塞尔曲线：3.8 把一条曲线拆成 curve/c2/c3/c4 四个字段，且各分量共用；
   *    4.2 要求 curve 是数组，并且**每个分量各占 4 个数**（位移/缩放 2 个分量即 8 个，
   *    变换约束 6 个分量即 24 个）。不展开就会读到 undefined → NaN。
   */
  function migrateLegacyFields(json) {
    let patched = 0;

    /* --- 1) 变换约束 setup --- */
    const applyMix = (obj) => {
      if (!obj) return;
      if (obj.mixRotate === undefined && obj.rotateMix !== undefined) {
        obj.mixRotate = obj.rotateMix;
        patched++;
      }
      if (obj.translateMix !== undefined) {
        if (obj.mixX === undefined) obj.mixX = obj.translateMix;
        if (obj.mixY === undefined) obj.mixY = obj.translateMix;
        patched++;
      }
      if (obj.scaleMix !== undefined) {
        if (obj.mixScaleX === undefined) obj.mixScaleX = obj.scaleMix;
        if (obj.mixScaleY === undefined) obj.mixScaleY = obj.scaleMix;
        patched++;
      }
      if (obj.mixShearY === undefined && obj.shearMix !== undefined) {
        obj.mixShearY = obj.shearMix;
        patched++;
      }
    };

    (json.transform || []).forEach(applyMix);

    /* --- 2) 关键帧字段迁移 --- */
    const isStepped = (c) => c === "stepped";

    const fixKey = (key, dim, isRotate) => {
      if (!key || typeof key !== "object") return;
      if (isRotate && key.angle !== undefined && key.value === undefined) {
        key.value = key.angle;
        delete key.angle;
        patched++;
      }
      const c = key.curve;
      if (c === undefined || isStepped(c)) return;
      if (!dim) return;

      let base;
      if (Array.isArray(c)) {
        if (c.length >= dim * 4) return; // 已经是 4.2 布局
        base = c.slice(0, 4);
        while (base.length < 4) base.push([0, 1, 1][base.length - 1] ?? 1);
      } else if (typeof c === "number") {
        // 3.8 缺省：c2=0、c3=1、c4=1
        base = [c, key.c2 === undefined ? 0 : key.c2, key.c3 === undefined ? 1 : key.c3, key.c4 === undefined ? 1 : key.c4];
      } else {
        return;
      }

      const curve = [];
      for (let i = 0; i < dim; i++) curve.push(base[0], base[1], base[2], base[3]);
      key.curve = curve;
      delete key.c2;
      delete key.c3;
      delete key.c4;
      patched++;
    };

    const fixKeys = (keys, dim, isRotate) => {
      if (!Array.isArray(keys)) return;
      keys.forEach((k) => fixKey(k, dim, isRotate));
    };

    // 各通道的分量数（贝塞尔每个分量 4 个数）
    const BONE_DIM = {
      rotate: [1, true],
      translate: [2, false],
      scale: [2, false],
      shear: [2, false],
      translatex: [1, false],
      translatey: [1, false],
      scalex: [1, false],
      scaley: [1, false],
      shearx: [1, false],
      sheary: [1, false],
      inherit: [0, false],
    };
    const SLOT_DIM = { attachment: 0, rgba: 4, rgb: 3, alpha: 1, rgba2: 7, rgb2: 6 };
    const PATH_DIM = { position: 1, spacing: 1, mix: 3 };

    const animations = json.animations || {};
    for (const animName in animations) {
      const anim = animations[animName];

      if (anim.bones) {
        for (const bone in anim.bones) {
          const tl = anim.bones[bone];
          for (const ch in tl) {
            const spec = BONE_DIM[ch] || [1, false];
            fixKeys(tl[ch], spec[0], spec[1]);
          }
        }
      }

      if (anim.slots) {
        for (const slot in anim.slots) {
          const tl = anim.slots[slot];
          for (const ch in tl) {
            const dim = SLOT_DIM[ch] === undefined ? 0 : SLOT_DIM[ch];
            fixKeys(tl[ch], dim, false);
          }
        }
      }

      if (anim.ik) {
        for (const name in anim.ik) fixKeys(anim.ik[name], 2, false);
      }

      if (anim.transform) {
        for (const name in anim.transform) {
          const keys = anim.transform[name];
          if (Array.isArray(keys)) {
            keys.forEach(applyMix);
            fixKeys(keys, 6, false);
          }
        }
      }

      if (anim.path) {
        for (const name in anim.path) {
          const tl = anim.path[name];
          for (const ch in tl) {
            const dim = PATH_DIM[ch] === undefined ? 0 : PATH_DIM[ch];
            fixKeys(tl[ch], dim, false);
          }
        }
      }

      if (anim.deform) {
        for (const skin in anim.deform) {
          for (const slot in anim.deform[skin]) {
            const tl = anim.deform[skin][slot];
            for (const att in tl) fixKeys(tl[att], 1, false);
          }
        }
      }

      // drawOrder 不带曲线，跳过
    }

    /* --- 3) 骨骼继承字段改名（3.8: transform，4.2: inherit） --- */
    (json.bones || []).forEach((bone) => {
      if (bone.inherit === undefined && bone.transform) {
        const map = {
          normal: "Normal",
          onlyTranslation: "OnlyTranslation",
          noRotationOrReflection: "NoRotationOrReflection",
          noScale: "NoScale",
          noScaleOrReflection: "NoScaleOrReflection",
        };
        bone.inherit = map[bone.transform] || "Normal";
        patched++;
      }
    });

    return patched;
  }

  SV.loadProject = async function (onProgress, assetDir) {
    const bundled = global.__BUNDLED_ASSETS || null;
    const report = (p, text) => onProgress && onProgress(p, text);
    // 允许用 ?assets=output/dark_fantasy/ 指向另一套换皮后的图集（单文件版已内联，忽略）
    if (bundled && assetDir) {
      console.warn("[viewer] 单文件版资源已内联，忽略 ?assets=" + assetDir);
      assetDir = null;
    }
    let dir = assetDir ? String(assetDir) : ASSET_DIR;
    if (dir && !dir.endsWith("/")) dir += "/";

    report(0.02, "读取图集…");
    let atlasText;
    let jsonText;
    if (bundled) {
      atlasText = bundled.atlas;
      jsonText = bundled.json;
    } else {
      atlasText = await readText(dir + "Character.atlas");
      report(0.15, "读取骨骼数据…");
      jsonText = await readText(dir + "Character.json");
    }

    const pages = pageNamesOf(atlasText);
    const images = {};
    for (let i = 0; i < pages.length; i++) {
      const name = pages[i];
      report(0.25 + (i / pages.length) * 0.55, `加载贴图 ${name}…`);
      const src = bundled && bundled.images ? bundled.images[name] : dir + name;
      if (!src) throw new Error(`找不到贴图 ${name}`);
      const img = new Image();
      img.decoding = "async";
      img.src = src;
      await img.decode();
      images[name] = img;
    }

    report(0.85, "解析骨骼数据…");
    const json = JSON.parse(jsonText);
    const patched = migrateLegacyFields(json);

    const version = (json.skeleton && json.skeleton.spine) || "unknown";

    return {
      atlasText,
      images,
      json,
      version,
      patched,
      meta: {
        assetDir: bundled ? "(内联资源)" : dir,
        version,
        patched,
        bones: (json.bones || []).length,
        slots: (json.slots || []).length,
        skins: (json.skins || []).length,
        animations: Object.keys(json.animations || {}).length,
        regions: pages,
      },
    };
  };

  /**
   * 每个 WebGL 上下文都要有自己的一份 TextureAtlas（GLTexture 不能跨上下文）。
   * 4.2 的 TextureAtlas 只解析文本，纹理要之后用 page.setTexture 挂上去。
   */
  SV.makeAtlas = function (spine, gl, atlasText, images) {
    const atlas = new spine.TextureAtlas(atlasText);
    for (const page of atlas.pages) {
      const img = images[page.name];
      if (!img) throw new Error("缺少图集页：" + page.name);
      const tex = new spine.GLTexture(gl, img);
      tex.setFilters(spine.TextureFilter.Linear, spine.TextureFilter.Linear);
      page.setTexture(tex);
    }
    return atlas;
  };

  SV.readSkeletonData = function (spine, atlas, json, scale) {
    const loader = new spine.AtlasAttachmentLoader(atlas);
    const skeletonJson = new spine.SkeletonJson(loader);
    if (scale) skeletonJson.scale = scale;
    return skeletonJson.readSkeletonData(json);
  };
})(window);



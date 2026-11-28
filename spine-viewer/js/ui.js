/* 界面逻辑：换装面板、缩略图调度、动画控制、快捷键 */
(function () {
  "use strict";
  const SV = window.SV;
  const spine = window.spine;
  const $ = (sel) => document.querySelector(sel);

  const DEFAULT_OUTFIT = {
    BODY: "BODY/warrior_rare1",
    HAIR: "HAIR/hairA_a",
    HEAD: "HEAD/headA",
    LEFTHAND: "LEFTHAND/Shield_Large_Rare1",
    RIGHTHAND: "RIGHTHAND/Sword_OneHand_Rare1",
  };

  const BG_PRESETS = [
    { key: "default", cls: "", color: "linear-gradient(160deg,#18203a,#0d1118)", solid: "#0d1118" },
    { key: "dark", cls: "bg-dark", color: "linear-gradient(160deg,#1a1e28,#0b0e14)", solid: "#0b0e14" },
    { key: "grid", cls: "bg-grid", color: "#12161f", solid: "#12161f" },
    { key: "light", cls: "bg-light", color: "linear-gradient(160deg,#f4f6fb,#d9dfe9)", solid: "#eef1f7" },
  ];

  const ANIM_CN = {
    Wait1: "待机 1",
    Wait2: "待机 2",
    Wait3: "待机 3",
    Wait4: "待机 4",
    Walk1: "行走 1",
    Walk2: "行走 2",
    Walk3: "行走 3",
    Walk4: "行走 4",
    Run1: "奔跑 1",
    Run2: "奔跑 2",
    Run3: "奔跑 3",
    Run4: "奔跑 4",
    Attack_OneHand1: "单手攻击 1",
    Attack_OneHand2: "单手攻击 2",
    Attack_TwoHand1: "双手攻击 1",
    Attack_TwoHand2: "双手攻击 2",
    Attack_DualHand1: "双持攻击 1",
    Attack_DualHand2: "双持攻击 2",
    Cast1: "吟唱 1",
    Cast2: "吟唱 2",
    Spell1: "施法 1",
    Spell2: "施法 2",
    Shoot1: "射击",
    Damage1: "受击 1",
    Damage2: "受击 2",
    Die: "死亡",
    Guard1: "防御 1",
    Guard2: "防御 2",
    Life_Cooking: "生活 · 烹饪",
    Life_Crafting: "生活 · 制作",
    Life_Gathering: "生活 · 采集",
    Life_Mining: "生活 · 挖矿",
  };

  const ANIM_GROUPS = [
    { label: "待机 Idle", test: (n) => n.startsWith("Wait"), loop: true },
    { label: "行走 Walk", test: (n) => n.startsWith("Walk"), loop: true },
    { label: "奔跑 Run", test: (n) => n.startsWith("Run"), loop: true },
    { label: "攻击 Attack", test: (n) => n.startsWith("Attack"), loop: false },
    { label: "施法 Cast / Spell", test: (n) => n.startsWith("Cast") || n.startsWith("Spell") || n.startsWith("Shoot"), loop: false },
    { label: "防御 Guard", test: (n) => n.startsWith("Guard"), loop: true },
    { label: "受击 Damage", test: (n) => n.startsWith("Damage"), loop: false },
    { label: "死亡 Die", test: (n) => n.startsWith("Die"), loop: false },
    { label: "生活 Life", test: (n) => n.startsWith("Life"), loop: true },
  ];

  const app = {
    catalog: null,
    viewer: null,
    thumbs: null,
    project: null,
    outfit: Object.assign({}, DEFAULT_OUTFIT),
    catKey: null,
    facetSel: {},
    search: "",
    animName: null,
    tileImg: new Map(),
    thumbQueue: [],
    thumbObserver: null,
    thumbPumping: false,
    scrubbing: false,
    toastTimer: 0,
    autoFit: true,
    bgSolid: "#0d1118",
  };

  /* ----------------------------- 小工具 ----------------------------- */
  function toast(msg) {
    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(app.toastTimer);
    app.toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function animCn(name) {
    return ANIM_CN[name] || name;
  }

  function groupOf(name) {
    for (const g of ANIM_GROUPS) if (g.test(name)) return g;
    return { label: "其他", loop: true };
  }

  function encodeOutfit(outfit, animName) {
    const parts = Object.keys(outfit)
      .filter((k) => outfit[k])
      .map((k) => k + ":" + outfit[k]);
    let s = "#o=" + parts.join(";");
    if (animName) s += "&a=" + animName;
    return s;
  }

  function decodeOutfit(hash) {
    const out = {};
    let anim = null;
    if (!hash) return { outfit: out, anim };
    const clean = hash.replace(/^#/, "");
    clean.split("&").forEach((part) => {
      const [k, v] = part.split("=");
      if (k === "o" && v) {
        decodeURIComponent(v)
          .split(";")
          .forEach((pair) => {
            const idx = pair.indexOf(":");
            if (idx > 0) out[pair.slice(0, idx)] = pair.slice(idx + 1);
          });
      } else if (k === "a" && v) {
        anim = decodeURIComponent(v);
      }
    });
    return { outfit: out, anim };
  }

  function writeHash() {
    try {
      history.replaceState(null, "", encodeOutfit(app.outfit, app.animName));
    } catch (e) {
      /* file:// 下部分浏览器不允许，忽略 */
    }
  }

  /* ----------------------------- 初始化 ----------------------------- */
  async function boot() {
    const overlayTitle = $("#overlay-title");
    const overlayText = $("#overlay-text");
    const progress = $("#progress-in");
    const params = new URLSearchParams(location.search);
    const assetDir = params.get("assets") || params.get("asset") || "";
    app.assetDir = assetDir;

    try {
      app.project = await SV.loadProject((p, text) => {
        progress.style.width = Math.round(p * 100) + "%";
        if (text) overlayText.textContent = text;
      }, assetDir || undefined);
    } catch (err) {
      console.error(err);
      $("#spinner").classList.add("error");
      overlayTitle.textContent = "资源加载失败";
      overlayText.innerHTML =
        "请使用 <b>启动.bat</b> 打开（浏览器直接双击 html 会因安全策略读不到本地文件）。<br>错误：" +
        String(err && err.message ? err.message : err);
      return;
    }

    progress.style.width = "100%";
    overlayTitle.textContent = "正在准备渲染…";

    const canvas = $("#canvas");
    // 先建 WebGL 上下文，再建 atlas / skeletonData（GLTexture 依赖上下文）
    const gl = SV.createContext(canvas);
    const atlas = SV.makeAtlas(spine, gl, app.project.atlasText, app.project.images);
    const data = SV.readSkeletonData(spine, atlas, app.project.json, 1);
    const catalog = SV.buildCatalog(data);

    app.catalog = catalog;
    app.viewer = new SV.Viewer(canvas, data, atlas, catalog, gl);
    app.viewer.bg = { r: 0.055, g: 0.063, b: 0.078, a: 0 }; // 透明清屏，背景交给 CSS
    app.catKey = catalog.categories[0].key;

    // 缩略图工厂（独立上下文 + 独立 skeletonData）
    app.thumbs = new SV.ThumbnailFactory(app.project.json, app.project.atlasText, app.project.images, catalog, 112);

    const parsed = decodeOutfit(location.hash);
    const initialOutfit = Object.keys(parsed.outfit).length ? parsed.outfit : Object.assign({}, DEFAULT_OUTFIT);
    for (const cat of catalog.categories) {
      if (!(cat.key in initialOutfit) && DEFAULT_OUTFIT[cat.key]) initialOutfit[cat.key] = DEFAULT_OUTFIT[cat.key];
      const name = initialOutfit[cat.key];
      if (name && !catalog.index.has(name)) delete initialOutfit[cat.key];
    }
    app.outfit = initialOutfit;

    app.viewer.setOutfit(app.outfit);
    app.viewer.resize($("#stage-canvas").clientWidth, $("#stage-canvas").clientHeight);

    buildCategoryChips();
    buildFacets();
    buildGrid();
    buildAnimList();
    buildStats();
    renderCurrentStrip();
    wireEvents();
    setBackground(BG_PRESETS[0].key, true);

    const firstAnim = parsed.anim && app.viewer.data.findAnimation(parsed.anim) ? parsed.anim : "Wait1";
    setAnimation(firstAnim, { autoplay: true, loop: true });
    app.viewer.fit(true);
    updateZoomLabel();

    // 自适应尺寸
    const ro = new ResizeObserver(() => {
      const box = $("#stage-canvas");
      app.viewer.resize(box.clientWidth, box.clientHeight);
      if (app.autoFit) app.viewer.fit(true);
      else app.viewer.applyCamera();
      updateZoomLabel();
    });
    ro.observe($("#stage-canvas"));

    const brandSub = document.querySelector(".brand-text p");
    if (brandSub && assetDir) {
      brandSub.textContent = `资源集：${assetDir}  ·  400+ 件装备随意搭配`;
      brandSub.style.color = "var(--accent)";
    }
    $("#overlay").classList.add("hidden");
    requestAnimationFrame(tick);
    window.__app = app; // 便于调试
  }

  /* ----------------------------- 渲染循环 ----------------------------- */
  let lastTime = 0;
  function tick(now) {
    const dt = Math.min(0.05, lastTime ? (now - lastTime) / 1000 : 0.016);
    lastTime = now;
    app.viewer.update(dt);
    app.viewer.draw();
    requestAnimationFrame(tick);
  }

  /* ----------------------------- 换装面板 ----------------------------- */
  function buildCategoryChips() {
    const box = $("#cat-chips");
    box.innerHTML = "";
    for (const cat of app.catalog.categories) {
      const btn = document.createElement("button");
      btn.className = "chip" + (cat.key === app.catKey ? " active" : "");
      btn.dataset.cat = cat.key;
      btn.innerHTML = `${cat.label}<span class="badge">${cat.items.length}</span>`;
      btn.title = cat.hint;
      btn.addEventListener("click", () => {
        app.catKey = cat.key;
        app.facetSel = {};
        app.search = "";
        $("#search").value = "";
        buildCategoryChips();
        buildFacets();
        buildGrid();
      });
      box.appendChild(btn);
    }
  }

  function currentCategory() {
    return app.catalog.categories.find((c) => c.key === app.catKey);
  }

  function buildFacets() {
    const box = $("#facet-rows");
    box.innerHTML = "";
    const cat = currentCategory();
    if (!cat) return;
    app.facetSel[cat.key] = app.facetSel[cat.key] || {};
    for (const facet of cat.facets) {
      const row = document.createElement("div");
      row.className = "facet-row";
      const label = document.createElement("span");
      label.className = "facet-label";
      label.textContent = facet.label;
      row.appendChild(label);
      const selected = app.facetSel[cat.key][facet.key] || "all";
      for (const opt of facet.options) {
        const btn = document.createElement("button");
        btn.className = "facet" + (opt.value === selected ? " active" : "");
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          app.facetSel[cat.key][facet.key] = opt.value;
          buildFacets();
          buildGrid();
        });
        row.appendChild(btn);
      }
      box.appendChild(row);
    }
  }

  function filteredItems() {
    const cat = currentCategory();
    if (!cat) return [];
    const sel = app.facetSel[cat.key] || {};
    const q = app.search.trim().toLowerCase();
    return cat.items.filter((it) => {
      if (sel.sub && sel.sub !== "all" && it.sub !== sel.sub) return false;
      if (sel.rarity && sel.rarity !== "all" && it.rarity !== sel.rarity) return false;
      if (q) {
        const hay = (it.name + " " + it.display + " " + it.sub + " " + it.rarity).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function buildGrid() {
    const grid = $("#grid");
    const cat = currentCategory();
    grid.innerHTML = "";
    app.tileImg = new Map();
    if (!cat) return;

    const items = filteredItems();
    const pendingTiles = [];
    $("#count").textContent = `${items.length} / ${cat.items.length}`;

    const appendTile = (opts) => {
      const tile = document.createElement("button");
      tile.className = "tile" + (opts.none ? " none" : "") + (opts.active ? " active" : "");
      if (opts.item) tile.dataset.item = opts.item.name;

      const thumb = document.createElement("span");
      thumb.className = "tile-thumb" + (opts.pending ? " pending" : "");
      if (opts.none) {
        thumb.innerHTML = '<span class="glyph">⊘</span>';
      } else if (opts.src) {
        const img = document.createElement("img");
        img.src = opts.src;
        img.alt = opts.label;
        thumb.appendChild(img);
      } else {
        const img = document.createElement("img");
        img.alt = opts.label;
        img.style.visibility = "hidden";
        thumb.appendChild(img);
        app.tileImg.set(opts.item.name, img);
      }

      if (opts.rarity && opts.rarity !== "base") {
        const dot = document.createElement("span");
        dot.className = "tile-dot";
        dot.style.setProperty("--rc", `var(--r-${opts.rarity})`);
        thumb.appendChild(dot);
      }

      const label = document.createElement("span");
      label.className = "tile-label";
      label.textContent = opts.label;

      tile.appendChild(thumb);
      tile.appendChild(label);
      tile.title = opts.title || opts.label;
      tile.addEventListener("click", opts.onClick);
      grid.appendChild(tile);
      return tile;
    };

    // 第一张：不显示
    appendTile({
      none: true,
      label: "不显示",
      active: !app.outfit[cat.key],
      title: `脱掉${cat.cn}`,
      onClick: () => selectItem(cat.key, null),
    });

    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "grid-empty";
      empty.textContent = "没有符合条件的装备，换个筛选试试。";
      grid.appendChild(empty);
      return;
    }

    for (const it of items) {
      const cached = app.thumbs.cache.get(app.thumbs.key(cat.key, it.name));
      const tile = appendTile({
        item: it,
        label: it.display,
        rarity: it.rarity,
        active: app.outfit[cat.key] === it.name,
        src: cached || null,
        pending: !cached,
        title: `${it.display}\n${it.name}`,
        onClick: () => selectItem(cat.key, it.name),
      });
      if (!cached) pendingTiles.push(tile);
    }

    observeThumbs(pendingTiles, cat.key);
  }

  /* 缩略图按「出现在视口里才生成」的策略排队，一张约 20ms，避免一次算 160 张 */
  function observeThumbs(tiles, catKey) {
    if (app.thumbObserver) app.thumbObserver.disconnect();
    app.thumbQueue.length = 0;
    if (!tiles.length) return;

    app.thumbObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const name = entry.target.dataset.item;
          if (name) app.thumbQueue.push({ catKey, name });
          app.thumbObserver.unobserve(entry.target);
        }
        pumpThumbs();
      },
      { root: document.querySelector(".grid-wrap"), rootMargin: "220px 0px" }
    );

    tiles.forEach((t) => app.thumbObserver.observe(t));
  }

  function pumpThumbs() {
    if (app.thumbPumping) return;
    app.thumbPumping = true;
    const step = () => {
      const start = performance.now();
      while (app.thumbQueue.length && performance.now() - start < 16) {
        const job = app.thumbQueue.shift();
        const img = app.tileImg.get(job.name);
        if (!img) continue;
        try {
          const url = app.thumbs.capture(job.catKey, job.name);
          img.src = url;
          img.style.visibility = "visible";
          if (img.parentElement) img.parentElement.classList.remove("pending");
        } catch (e) {
          console.warn("缩略图失败", job.name, e);
        }
      }
      if (app.thumbQueue.length) requestAnimationFrame(step);
      else app.thumbPumping = false;
    };
    requestAnimationFrame(step);
  }

  function selectItem(catKey, itemName) {
    const outfit = Object.assign({}, app.outfit);
    if (itemName) outfit[catKey] = itemName;
    else delete outfit[catKey];
    applyOutfitState(outfit);
    // 只重绘当前网格的选中态
    const grid = $("#grid");
    grid.querySelectorAll(".tile").forEach((tile) => {
      const name = tile.dataset.item;
      tile.classList.toggle("active", itemName ? name === itemName : !name);
    });
  }

  function applyOutfitState(outfit, options) {
    app.outfit = outfit;
    app.viewer.setOutfit(outfit);
    if (!(options && options.noFit)) {
      /* 保持当前视角，避免每换一件都跳一下 */
    }
    renderCurrentStrip();
    updateInfo();
    writeHash();
  }

  function renderCurrentStrip() {
    const box = $("#current");
    box.innerHTML = "";
    for (const cat of app.catalog.categories) {
      const name = app.outfit[cat.key];
      const entry = name ? app.catalog.index.get(name) : null;
      const chip = document.createElement("div");
      chip.className = "current-chip" + (name ? "" : " empty");
      chip.innerHTML = `<b>${cat.label}</b><span>${entry ? entry.item.display : "—"}</span>`;
      chip.title = name ? `${name}\n点击脱掉` : `未装备（点击跳转到该类别）`;
      chip.addEventListener("click", () => {
        if (name) {
          selectItem(cat.key, null);
          if (app.catKey === cat.key) buildGrid();
        } else {
          app.catKey = cat.key;
          buildCategoryChips();
          buildFacets();
          buildGrid();
        }
      });
      box.appendChild(chip);
    }
  }

  /* ----------------------------- 动画 ----------------------------- */
  function buildAnimList() {
    const box = $("#anim-groups");
    const names = app.viewer.animationNames();
    const grouped = new Map();
    for (const g of ANIM_GROUPS) grouped.set(g.label, []);
    for (const n of names) {
      const g = groupOf(n);
      if (!grouped.has(g.label)) grouped.set(g.label, []);
      grouped.get(g.label).push(n);
    }
    box.innerHTML = "";
    for (const [label, list] of grouped) {
      if (!list.length) continue;
      const group = document.createElement("div");
      group.className = "anim-group";
      const h = document.createElement("h3");
      h.textContent = label;
      group.appendChild(h);
      const wrap = document.createElement("div");
      wrap.className = "anim-list";
      for (const n of list) {
        const btn = document.createElement("button");
        const looping = groupOf(n).loop;
        btn.className = "anim-btn";
        btn.dataset.anim = n;
        btn.innerHTML = `<span>${animCn(n)}</span><span class="loop-mark">${looping ? "↻" : "▸"}</span>`;
        btn.title = n + (looping ? "（循环）" : "（单次）");
        btn.addEventListener("click", () => setAnimation(n, { autoplay: true }));
        wrap.appendChild(btn);
      }
      group.appendChild(wrap);
      box.appendChild(group);
    }
  }

  function setAnimation(name, opts) {
    const options = opts || {};
    const meta = groupOf(name);
    const loop = options.loop === undefined ? meta.loop : options.loop;
    app.viewer.play(name, loop);
    app.animName = name;
    $("#anim-title").textContent = animCn(name);
    $("#anim-sub").textContent = `${name} · ${loop ? "循环" : "单次"} · ${app.viewer.duration().toFixed(2)}s`;
    $("#btn-loop").classList.toggle("on", loop);
    $("#btn-play").textContent = app.viewer.playing ? "❚❚" : "▶";
    document.querySelectorAll(".anim-btn").forEach((b) => b.classList.toggle("active", b.dataset.anim === name));
    const track = app.viewer.state.getCurrent(0);
    if (track) track.trackTime = 0;
    if (app.autoFit) {
      app.viewer.fit(true);
      updateZoomLabel();
    }
    writeHash();
  }

  function stepAnimation(delta) {
    const names = app.viewer.animationNames();
    const idx = names.indexOf(app.animName);
    const next = names[(idx + delta + names.length) % names.length];
    setAnimation(next, { autoplay: true });
  }

  /* ----------------------------- 其它面板 ----------------------------- */
  function buildStats() {
    const meta = app.project.meta;
    const box = $("#stats");
    const rows = [
      ["资源目录", app.assetDir ? app.assetDir : "assets/（原版）"],
      ["骨骼 Bone", meta.bones],
      ["槽位 Slot", meta.slots],
      ["皮肤 Skin（装备）", meta.skins],
      ["动画 Animation", meta.animations],
      ["数据版本", meta.version],
      ["兼容字段修正", meta.patched],
    ];
    box.innerHTML = rows
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
      .join("");
    updateInfo();
  }

  function updateInfo() {
    const list = $("#outfit-list");
    if (!list || !app.catalog) return;
    list.innerHTML = app.catalog.categories
      .map((cat) => {
        const name = app.outfit[cat.key];
        const entry = name ? app.catalog.index.get(name) : null;
        return `<div class="outfit-row"><b>${cat.cn}</b><span>${entry ? entry.item.display : "未装备"}</span></div>`;
      })
      .join("");
    $("#preset-code").value = encodeOutfit(app.outfit, null);
  }

  /* ----------------------------- 背景 / 缩放 ----------------------------- */
  function setBackground(key, silent) {
    const stage = $("#stage");
    stage.classList.remove("bg-dark", "bg-light", "bg-grid");
    const preset = BG_PRESETS.find((p) => p.key === key) || BG_PRESETS[0];
    if (preset.cls) stage.classList.add(preset.cls);
    app.bgSolid = preset.solid;
    document.querySelectorAll(".swatch").forEach((s) => s.classList.toggle("active", s.dataset.bg === preset.key));
    if (!silent) toast("背景：" + (preset.key === "light" ? "浅色" : preset.key === "grid" ? "网格" : preset.key === "dark" ? "深色" : "默认"));
  }

  /** 截图：透明背景直接取 WebGL 画布，普通截图铺一层当前背景色 */
  function captureImage(transparent) {
    app.viewer.draw();
    const src = app.viewer.canvas;
    if (transparent) return src.toDataURL("image/png");
    const tmp = document.createElement("canvas");
    tmp.width = src.width;
    tmp.height = src.height;
    const ctx = tmp.getContext("2d");
    ctx.fillStyle = app.bgSolid || "#0d1118";
    ctx.fillRect(0, 0, tmp.width, tmp.height);
    ctx.drawImage(src, 0, 0);
    return tmp.toDataURL("image/png");
  }

  function buildSwatches() {
    const box = $("#bg-swatches");
    box.innerHTML = "";
    for (const preset of BG_PRESETS) {
      const b = document.createElement("button");
      b.className = "swatch";
      b.dataset.bg = preset.key;
      b.style.background = preset.color;
      b.title = "背景：" + preset.key;
      b.addEventListener("click", () => setBackground(preset.key));
      box.appendChild(b);
    }
  }

  function updateZoomLabel() {
    $("#zoom-label").textContent = Math.round(app.viewer.zoom * 100) + "%";
  }

  function download(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ----------------------------- 事件绑定 ----------------------------- */
  function wireEvents() {
    buildSwatches();
    updateZoomLabel();

    $("#btn-random").addEventListener("click", randomize);
    $("#btn-reset").addEventListener("click", () => {
      applyOutfitState(Object.assign({}, DEFAULT_OUTFIT));
      buildGrid();
      toast("已恢复默认搭配");
    });
    $("#btn-shot").addEventListener("click", () => {
      download(captureImage(false), `spine-look-${Date.now()}.png`);
      toast("已保存截图");
    });
    $("#btn-transparent").addEventListener("click", () => {
      download(captureImage(true), `spine-look-transparent-${Date.now()}.png`);
      toast("已保存透明背景截图");
    });

    $("#btn-play").addEventListener("click", () => {
      const track = app.viewer.state.getCurrent(0);
      if (!app.viewer.playing && track && track.trackTime >= app.viewer.duration() - 0.002) {
        // 单次动画播完后再次点击 → 从头重播
        app.viewer.play(app.animName, app.viewer.loop);
      } else {
        app.viewer.playing = !app.viewer.playing;
      }
      $("#btn-play").textContent = app.viewer.playing ? "❚❚" : "▶";
    });
    $("#btn-prev").addEventListener("click", () => stepAnimation(-1));
    $("#btn-next").addEventListener("click", () => stepAnimation(1));

    $("#btn-loop").addEventListener("click", () => {
      app.viewer.setLooping(!app.viewer.loop);
      $("#btn-loop").classList.toggle("on", app.viewer.loop);
      $("#anim-sub").textContent = `${app.animName} · ${app.viewer.loop ? "循环" : "单次"} · ${app.viewer.duration().toFixed(2)}s`;
    });

    $("#speed").addEventListener("input", (e) => {
      app.viewer.speed = parseFloat(e.target.value);
      $("#speed-label").textContent = app.viewer.speed.toFixed(1) + "×";
    });

    const scrub = $("#scrub");
    scrub.addEventListener("pointerdown", () => {
      app.scrubbing = true;
    });
    scrub.addEventListener("input", () => {
      app.viewer.seek(parseFloat(scrub.value) * app.viewer.duration());
    });
    window.addEventListener("pointerup", () => {
      app.scrubbing = false;
    });

    app.viewer.onTime = (t, d) => {
      if (!app.scrubbing) scrub.value = d ? String(t / d) : "0";
      $("#time-label").textContent = `${t.toFixed(2)} / ${d.toFixed(2)}`;
    };

    $("#btn-bones").addEventListener("click", () => {
      app.viewer.showBones = !app.viewer.showBones;
      $("#btn-bones").classList.toggle("on", app.viewer.showBones);
    });
    $("#btn-fit").addEventListener("click", () => {
      app.autoFit = true;
      app.viewer.fit(true);
      updateZoomLabel();
    });
    $("#btn-zoom-in").addEventListener("click", () => {
      app.autoFit = false;
      app.viewer.zoomAt(1.2, 0.5, 0.5);
      updateZoomLabel();
    });
    $("#btn-zoom-out").addEventListener("click", () => {
      app.autoFit = false;
      app.viewer.zoomAt(1 / 1.2, 0.5, 0.5);
      updateZoomLabel();
    });

    // 画布交互
    const canvas = $("#canvas");
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    canvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.classList.add("dragging");
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      app.autoFit = false;
      app.viewer.pan(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
    });
    canvas.addEventListener("pointerup", (e) => {
      dragging = false;
      canvas.classList.remove("dragging");
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (err) {
        /* ignore */
      }
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const sx = (e.clientX - rect.left) / rect.width;
        const sy = (e.clientY - rect.top) / rect.height;
        app.autoFit = false;
        app.viewer.zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, sx, sy);
        updateZoomLabel();
      },
      { passive: false }
    );
    canvas.addEventListener("dblclick", () => {
      app.autoFit = true;
      app.viewer.fit(true);
      updateZoomLabel();
    });

    // 搜索
    $("#search").addEventListener("input", (e) => {
      app.search = e.target.value;
      buildGrid();
    });

    // tab 切换
    document.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
        const key = tab.dataset.tab;
        $("#pane-outfit").classList.toggle("hidden", key !== "outfit");
        $("#pane-anim").classList.toggle("hidden", key !== "anim");
        $("#pane-info").classList.toggle("hidden", key !== "info");
        if (key === "info") updateInfo();
      });
    });

    // 搭配码
    $("#btn-copy").addEventListener("click", async () => {
      const code = encodeOutfit(app.outfit, null);
      try {
        await navigator.clipboard.writeText(code);
        toast("搭配码已复制");
      } catch (e) {
        const input = $("#preset-code");
        input.select();
        document.execCommand("copy");
        toast("搭配码已复制");
      }
    });

    $("#btn-import").addEventListener("click", () => {
      const raw = $("#preset-import").value.trim();
      if (!raw) return toast("先粘贴搭配码");
      const parsed = decodeOutfit(raw.startsWith("#") ? raw : "#" + raw.replace(/^.*#/, ""));
      if (!Object.keys(parsed.outfit).length) return toast("搭配码格式不对");
      const outfit = Object.assign({}, DEFAULT_OUTFIT);
      for (const [k, v] of Object.entries(parsed.outfit)) {
        if (app.catalog.index.has(v)) outfit[k] = v;
      }
      applyOutfitState(outfit);
      buildGrid();
      toast("已应用搭配码");
    });

    // 帮助
    $("#btn-help").addEventListener("click", () => $("#help-modal").classList.remove("hidden"));
    $("#help-close").addEventListener("click", () => $("#help-modal").classList.add("hidden"));
    $("#help-modal").addEventListener("click", (e) => {
      if (e.target.id === "help-modal") $("#help-modal").classList.add("hidden");
    });

    // 快捷键
    window.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      switch (e.key) {
        case " ":
          e.preventDefault();
          app.viewer.playing = !app.viewer.playing;
          $("#btn-play").textContent = app.viewer.playing ? "❚❚" : "▶";
          break;
        case "ArrowLeft":
          stepAnimation(-1);
          break;
        case "ArrowRight":
          stepAnimation(1);
          break;
        case "r":
        case "R":
          randomize();
          break;
        case "f":
        case "F":
          app.autoFit = true;
          app.viewer.fit(true);
          updateZoomLabel();
          break;
        case "b":
        case "B":
          app.viewer.showBones = !app.viewer.showBones;
          $("#btn-bones").classList.toggle("on", app.viewer.showBones);
          break;
        case "Escape":
          $("#help-modal").classList.add("hidden");
          break;
        default:
          if (/^[1-5]$/.test(e.key)) {
            const cat = app.catalog.categories[Number(e.key) - 1];
            if (cat) {
              app.catKey = cat.key;
              app.facetSel = {};
              app.search = "";
              $("#search").value = "";
              buildCategoryChips();
              buildFacets();
              buildGrid();
            }
          }
      }
    });
  }

  function randomize() {
    const outfit = {};
    for (const cat of app.catalog.categories) {
      if (!cat.items.length) continue;
      const pool = cat.items.filter((it) => it.short !== "base");
      const item = pool[Math.floor(Math.random() * pool.length)] || cat.items[0];
      outfit[cat.key] = item.name;
    }
    applyOutfitState(outfit);
    buildGrid();
    toast("🎲 换好了");
  }

  document.addEventListener("DOMContentLoaded", boot);
})();











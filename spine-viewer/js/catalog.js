/* 目录构建：把 skeletonData 里 400+ 个皮肤整理成「身体 / 发型 / 脸 / 左手 / 右手」五类可选项 */
(function (global) {
  "use strict";
  const SV = (global.SV = global.SV || {});

  const CLASS_CN = {
    base: "素体",
    archer: "弓手",
    cleric: "牧师",
    knight: "骑士",
    rogue: "游侠",
    warrior: "战士",
    wizard: "法师",
  };

  const RARITY_CN = {
    common: "普通",
    uncommon: "精良",
    rare: "稀有",
    epic: "史诗",
    legendary: "传说",
    base: "基础",
  };

  const RARITY_ORDER = { base: 0, common: 1, uncommon: 2, rare: 3, epic: 4, legendary: 5 };

  const WEAPON_CN = {
    Dagger: "匕首",
    Sword_OneHand: "单手剑",
    Sword_TwoHand: "双手剑",
    Spear_OneHand: "单手矛",
    Spear_TwoHand: "双手矛",
    Bow: "弓",
    Staff: "法杖",
    Scepter: "权杖",
    Shield_Large: "大盾",
    Shield_Small: "小盾",
  };

  const CATEGORY_META = [
    {
      key: "BODY",
      label: "身体",
      cn: "身体 / 服装",
      hint: "职业与品质决定整套衣服（含披风、内衬、护颈）",
      thumb: "full",
    },
    {
      key: "HAIR",
      label: "发型",
      cn: "发型",
      hint: "A 型为短发系，B 型带后发（会占用 hair_B 槽位）",
      thumb: "head",
    },
    {
      key: "HEAD",
      label: "脸部",
      cn: "脸部",
      hint: "A / B 两种脸型，各 7 个表情变体",
      thumb: "head",
    },
    {
      key: "LEFTHAND",
      label: "左手",
      cn: "左手 / 副手",
      hint: "匕首、单手剑、单手矛、大小盾牌",
      thumb: "item",
    },
    {
      key: "RIGHTHAND",
      label: "右手",
      cn: "右手 / 主手",
      hint: "弓、匕首、权杖、矛、法杖、剑（单手 / 双手）",
      thumb: "item",
    },
  ];

  function titleCase(word) {
    return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word;
  }

  /** 从皮肤名里抽出品质与序号，例如 "Shield_Large_Common1" / "archer_rare2" */
  function parseRarity(name) {
    const m = /_(common|uncommon|rare|epic|legendary)(\d*)$/i.exec(name);
    if (!m) return { rarity: "base", variant: 0, base: name };
    return {
      rarity: m[1].toLowerCase(),
      variant: m[2] ? parseInt(m[2], 10) : 0,
      base: name.slice(0, m.index),
    };
  }

  function parseHair(name) {
    // 自定义发型（比如新加的双马尾）：hairTwin_a / hairTwin_b2
    const t = /^hairTwin_([a-z])(\d*)$/i.exec(name);
    if (t) return { family: "T", style: t[1].toLowerCase(), variant: t[2] ? parseInt(t[2], 10) : 0 };
    // hairA_a5 / hairB_c12
    const m = /^hair([AB])_([a-c])(\d*)$/i.exec(name);
    if (!m) return { family: "?", style: "?", variant: 0 };
    return { family: m[1].toUpperCase(), style: m[2].toLowerCase(), variant: m[3] ? parseInt(m[3], 10) : 0 };
  }

  function parseHead(name) {
    const m = /^head([AB])(\d*)$/i.exec(name);
    if (!m) return { family: "?", variant: 0 };
    return { family: m[1].toUpperCase(), variant: m[2] ? parseInt(m[2], 10) : 0 };
  }

  /** 当前皮肤占用哪些槽位（用于换装时清空残留部件） */
  function slotsOfSkin(data, skin) {
    const out = [];
    const atts = skin.attachments || [];
    for (let i = 0; i < atts.length; i++) {
      if (atts[i] && Object.keys(atts[i]).length) out.push(data.slots[i].name);
    }
    return out;
  }

  SV.buildCatalog = function (data) {
    const byPrefix = {};
    for (const skin of data.skins) {
      const name = skin.name;
      if (name === "none" || name === "default") continue;
      const slash = name.indexOf("/");
      const prefix = slash > 0 ? name.slice(0, slash) : null;
      if (!prefix) continue;
      (byPrefix[prefix] = byPrefix[prefix] || []).push(skin);
    }

    const categories = [];

    for (const meta of CATEGORY_META) {
      const skins = byPrefix[meta.key] || [];
      if (!skins.length) continue;

      const items = [];
      const slotUnion = new Set();
      const facetValues = new Map();

      for (const skin of skins) {
        const name = skin.name;
        const short = name.slice(meta.key.length + 1);
        const slots = slotsOfSkin(data, skin);
        slots.forEach((s) => slotUnion.add(s));

        let item;
        if (meta.key === "BODY") {
          if (short === "base") {
            item = {
              name,
              short,
              display: "素体（未穿装备）",
              sub: "base",
              subLabel: CLASS_CN.base,
              rarity: "base",
              variant: 0,
              sort: [0, 0, 0],
            };
          } else {
            const r = parseRarity(short);
            const cls = r.base.toLowerCase();
            item = {
              name,
              short,
              display: `${CLASS_CN[cls] || cls} · ${RARITY_CN[r.rarity]}${r.variant ? " " + r.variant : ""}`,
              sub: cls,
              subLabel: CLASS_CN[cls] || cls,
              rarity: r.rarity,
              variant: r.variant,
              sort: [RARITY_ORDER[r.rarity] ?? 9, r.variant, short],
            };
          }
          facetValues.set("class", true);
        } else if (meta.key === "HAIR") {
          const h = parseHair(short);
          const isTwin = h.family === "T";
          item = {
            name,
            short,
            display: isTwin
              ? `双马尾 · ${h.style}款${h.variant ? " " + h.variant : ""}`
              : `${h.family} 型 · ${h.style}款${h.variant ? " " + h.variant : ""}`,
            sub: h.family,
            subLabel: isTwin ? "双马尾" : h.family === "A" ? "A 型" : "B 型",
            rarity: "base",
            variant: h.variant,
            sort: [isTwin ? 2 : h.family === "A" ? 0 : 1, h.style, h.variant],
          };
        } else if (meta.key === "HEAD") {
          const h = parseHead(short);
          item = {
            name,
            short,
            display: `${h.family} 脸型${h.variant ? " " + h.variant : " 1"}`,
            sub: h.family,
            subLabel: h.family === "A" ? "A 脸" : "B 脸",
            rarity: "base",
            variant: h.variant,
            sort: [h.family === "A" ? 0 : 1, h.variant],
          };
        } else {
          const r = parseRarity(short);
          const weapon = r.base;
          item = {
            name,
            short,
            display: `${WEAPON_CN[weapon] || weapon} · ${RARITY_CN[r.rarity]}${r.variant ? " " + r.variant : ""}`,
            sub: weapon,
            subLabel: WEAPON_CN[weapon] || weapon,
            rarity: r.rarity,
            variant: r.variant,
            sort: [weapon, RARITY_ORDER[r.rarity] ?? 9, r.variant],
          };
        }
        items.push(item);
      }

      // 子类筛选项（按出现顺序，base 排最前）
      const subOrder = [];
      const subLabels = new Map();
      for (const it of items) {
        if (!subLabels.has(it.sub)) {
          subOrder.push(it.sub);
          subLabels.set(it.sub, it.subLabel);
        }
      }
      subOrder.sort((a, b) => {
        if (a === "base") return -1;
        if (b === "base") return 1;
        const ia = [...subLabels.keys()].indexOf(a);
        const ib = [...subLabels.keys()].indexOf(b);
        return ia - ib;
      });

      items.sort((a, b) => {
        const A = a.sort;
        const B = b.sort;
        for (let i = 0; i < Math.max(A.length, B.length); i++) {
          const x = A[i] ?? 0;
          const y = B[i] ?? 0;
          if (typeof x === "number" && typeof y === "number") {
            if (x !== y) return x - y;
          } else {
            const sx = String(x);
            const sy = String(y);
            if (sx !== sy) return sx < sy ? -1 : 1;
          }
        }
        return 0;
      });

      const rarities = [...new Set(items.map((i) => i.rarity))].filter((r) => r !== "base");

      categories.push({
        key: meta.key,
        label: meta.label,
        cn: meta.cn,
        hint: meta.hint,
        thumb: meta.thumb,
        slots: [...slotUnion],
        // 该类别中删除任一项时需要清空的槽位（含所有皮肤用到的槽位）
        clearSlots: [...slotUnion],
        items,
        facets: [
          {
            key: "sub",
            label: meta.key === "BODY" ? "职业" : "类型",
            options: [
              { value: "all", label: "全部" },
              ...subOrder.map((s) => ({ value: s, label: subLabels.get(s) })),
            ],
          },
          ...(rarities.length
            ? [
                {
                  key: "rarity",
                  label: "品质",
                  options: [
                    { value: "all", label: "全部" },
                    ...["common", "uncommon", "rare", "epic", "legendary"]
                      .filter((r) => rarities.includes(r))
                      .map((r) => ({ value: r, label: RARITY_CN[r] })),
                  ],
                },
              ]
            : []),
        ],
      });
    }

    const index = new Map();
    for (const cat of categories) {
      for (const it of cat.items) index.set(it.name, { cat: cat.key, item: it });
    }

    return {
      categories,
      index,
      rarityColor(rarity) {
        const map = {
          base: "var(--r-base)",
          common: "var(--r-common)",
          uncommon: "var(--r-uncommon)",
          rare: "var(--r-rare)",
          epic: "var(--r-epic)",
          legendary: "var(--r-legendary)",
        };
        return map[rarity] || map.common;
      },
    };
  };

  SV.labels = { CLASS_CN, RARITY_CN, WEAPON_CN, RARITY_ORDER };
})(window);


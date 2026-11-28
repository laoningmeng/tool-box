// Godot 4 project export: Skeleton2D/Polygon2D/AnimationPlayer conversion + baked sprite-frame animations.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { loadSkeleton } from './spineRuntime.js';

export const FRAMES_STAGE = path.join(config.dataDir, 'godot_frames');

const f = (n) => {
  const v = Math.round(n * 10000) / 10000;
  return Object.is(v, -0) ? '0' : String(v);
};
const str = (s) => JSON.stringify(s);
const nodeName = (s) => s.replace(/[.:@/"%]/g, '_');
const LOOP_RE = /^(Walk|Run|Wait|Guard|Life_)/;

function xform(rotDeg, sx, sy, x, y) {
  // Spine (y-up) -> Godot (y-down): position (x,-y), rotation -r, scale unchanged
  const r = (-rotDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return `Transform2D(${f(c * sx)}, ${f(s * sx)}, ${f(-s * sy)}, ${f(c * sy)}, ${f(x)}, ${f(-y)})`;
}

class Scene {
  constructor() { this.ext = []; this.sub = []; this.nodes = []; }
  addExt(type, p) {
    const id = `${this.ext.length + 1}_r`;
    this.ext.push(`[ext_resource type="${type}" path="${p}" id="${id}"]`);
    return id;
  }
  addSub(type, id, body) { this.sub.push(`[sub_resource type="${type}" id="${id}"]\n${body}`); return id; }
  node(header, props = []) { this.nodes.push([header, ...props].join('\n')); }
  toString(kind = 'gd_scene') {
    return [`[${kind} load_steps=${this.ext.length + this.sub.length + 1} format=3]`, ...this.ext, ...this.sub, ...this.nodes].join('\n\n') + '\n';
  }
}

const bonePath = (data, bone) => {
  const parts = [];
  for (let b = bone; b; b = b.parent) parts.unshift(nodeName(b.name));
  return parts.join('/');
};

// ---------------------------------------------------------------------------------------------
export async function exportSkeleton2D(project, outDir, { equip, allSkins, fps = 30 }) {
  const json = project.effectiveJson();
  const { S, data, sizes } = await loadSkeleton(json, project);
  const sk = new S.Skeleton(data);
  sk.setToSetupPose();
  sk.updateWorldTransform();

  const groupOf = (n) => (n.includes('/') ? n.split('/')[0] : '皮肤');
  const categories = [...new Set(data.skins.filter((s) => s.name !== 'default').map((s) => groupOf(s.name)))];
  const wanted = new Set(allSkins ? data.skins.map((s) => s.name) : Object.values(equip || {}).filter(Boolean));
  wanted.add('default');
  const skins = data.skins.filter((s) => wanted.has(s.name));

  const scene = new Scene();
  const script = scene.addExt('Script', 'res://character/character.gd');
  const texIds = new Map();
  const copyImage = (image) => {
    if (texIds.has(image)) return texIds.get(image);
    const src = sizes.get(image)?.file;
    if (!src) return null;
    const rel = `images/${image}.png`;
    fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
    fs.copyFileSync(src, path.join(outDir, rel));
    const id = scene.addExt('Texture2D', `res://${rel}`);
    texIds.set(image, id);
    return id;
  };

  // --- animations (baked from the Spine runtime, so IK / transform constraints / curves are exact)
  const rest = sk.bones.map((b) => ({ x: b.data.x, y: b.data.y, r: b.data.rotation, sx: b.data.scaleX, sy: b.data.scaleY }));
  const attKey = new Map();
  for (const skin of data.skins) for (const e of skin.getAttachments()) attKey.set(e.attachment, e.name);
  const baked = [];
  const varies = sk.bones.map(() => ({ p: false, r: false, s: false }));
  const eps = 1e-3;
  for (const anim of data.animations) {
    const n = Math.max(2, Math.round(anim.duration * fps) + 1);
    const times = Array.from({ length: n }, (_, i) => Math.min(anim.duration, i / fps));
    if (times[n - 1] < anim.duration) times.push(anim.duration);
    const frames = [];
    const orders = [];
    const atts = [];
    for (const t of times) {
      sk.setToSetupPose();
      anim.apply(sk, 0, t, false, null, 1, S.MixBlend.setup, S.MixDirection.mixIn);
      sk.updateWorldTransform();
      frames.push(sk.bones.map((b, i) => {
        b.updateAppliedTransform();
        const v = { x: b.ax, y: b.ay, r: b.arotation, sx: b.ascaleX, sy: b.ascaleY };
        const rr = rest[i];
        if (Math.abs(v.x - rr.x) > eps || Math.abs(v.y - rr.y) > eps) varies[i].p = true;
        if (Math.abs(v.r - rr.r) > eps) varies[i].r = true;
        if (Math.abs(v.sx - rr.sx) > eps || Math.abs(v.sy - rr.sy) > eps) varies[i].s = true;
        return v;
      }));
      orders.push(sk.drawOrder.map((s) => nodeName(s.data.name)).join('\u0001'));
      atts.push(sk.slots.map((s) => (s.attachment ? attKey.get(s.attachment) ?? s.attachment.name : '')));
    }
    baked.push({ anim, times, frames, orders, atts });
  }

  const libEntries = [];
  baked.forEach(({ anim, times, frames, orders, atts }, ai) => {
    const lines = [`resource_name = ${str(anim.name)}`, `length = ${f(anim.duration || 1 / fps)}`,
      `loop_mode = ${LOOP_RE.test(anim.name) ? 1 : 0}`, `step = ${f(1 / fps)}`];
    let ti = 0;
    const timesStr = `PackedFloat32Array(${times.map(f).join(', ')})`;
    const trans = `PackedFloat32Array(${times.map(() => '1').join(', ')})`;
    const track = (p, values) => {
      lines.push(`tracks/${ti}/type = "value"`, `tracks/${ti}/imported = false`, `tracks/${ti}/enabled = true`,
        `tracks/${ti}/path = NodePath(${str(p)})`, `tracks/${ti}/interp = 1`, `tracks/${ti}/loop_wrap = true`,
        `tracks/${ti}/keys = {\n"times": ${timesStr},\n"transitions": ${trans},\n"update": 0,\n"values": [${values.join(', ')}]\n}`);
      ti++;
    };
    sk.bones.forEach((b, i) => {
      const bp = `Skeleton/${bonePath(data, b.data)}`;
      if (varies[i].p) track(`${bp}:position`, frames.map((fr) => `Vector2(${f(fr[i].x)}, ${f(-fr[i].y)})`));
      if (varies[i].r) {
        let prev = null;
        track(`${bp}:rotation`, frames.map((fr) => {
          let r = (-fr[i].r * Math.PI) / 180;
          if (prev !== null) while (r - prev > Math.PI) r -= 2 * Math.PI;
          if (prev !== null) while (r - prev < -Math.PI) r += 2 * Math.PI;
          prev = r;
          return f(r);
        }));
      }
      if (varies[i].s) track(`${bp}:scale`, frames.map((fr) => `Vector2(${f(fr[i].sx)}, ${f(fr[i].sy)})`));
    });
    // draw order changes -> method keys on the root script
    const keysT = [], keysV = [];
    orders.forEach((o, k) => {
      if (k === 0 || o !== orders[k - 1]) { keysT.push(f(times[k])); keysV.push(`{\n"args": [[${o.split('\u0001').map(str).join(', ')}]],\n"method": &"_set_draw_order"\n}`); }
    });
    if (new Set(orders).size > 1) {
      lines.push(`tracks/${ti}/type = "method"`, `tracks/${ti}/imported = false`, `tracks/${ti}/enabled = true`,
        `tracks/${ti}/path = NodePath(".")`, `tracks/${ti}/interp = 1`, `tracks/${ti}/loop_wrap = true`,
        `tracks/${ti}/keys = {\n"times": PackedFloat32Array(${keysT.join(', ')}),\n"transitions": PackedFloat32Array(${keysT.map(() => '1').join(', ')}),\n"values": [${keysV.join(', ')}]\n}`);
      ti++;
    }
    // slot attachment swaps -> method keys with the changed slots only (first key sets the full state)
    const aT = [], aV = [];
    atts.forEach((row, k) => {
      const changes = {};
      row.forEach((name, si) => { if (k === 0 || name !== atts[k - 1][si]) changes[nodeName(data.slots[si].name)] = name; });
      if (k === 0 || Object.keys(changes).length) {
        aT.push(f(times[k]));
        aV.push(`{\n"args": [{${Object.entries(changes).map(([s, n]) => `${str(s)}: ${str(n)}`).join(', ')}}],\n"method": &"_set_attachments"\n}`);
      }
    });
    if (aT.length > 1) {
      lines.push(`tracks/${ti}/type = "method"`, `tracks/${ti}/imported = false`, `tracks/${ti}/enabled = true`,
        `tracks/${ti}/path = NodePath(".")`, `tracks/${ti}/interp = 1`, `tracks/${ti}/loop_wrap = true`,
        `tracks/${ti}/keys = {\n"times": PackedFloat32Array(${aT.join(', ')}),\n"transitions": PackedFloat32Array(${aT.map(() => '1').join(', ')}),\n"values": [${aV.join(', ')}]\n}`);
      ti++;
    }
    const id = scene.addSub('Animation', `Anim_${ai}`, lines.join('\n'));
    libEntries.push(`&${str(anim.name)}: SubResource("${id}")`);
  });
  // RESET animation restores setup pose for every animated property
  {
    const lines = ['resource_name = "RESET"', 'length = 0.001'];
    let ti = 0;
    sk.bones.forEach((b, i) => {
      const bp = `Skeleton/${bonePath(data, b.data)}`;
      const r = rest[i];
      const add = (prop, v) => {
        lines.push(`tracks/${ti}/type = "value"`, `tracks/${ti}/imported = false`, `tracks/${ti}/enabled = true`, `tracks/${ti}/path = NodePath(${str(bp + ':' + prop)})`,
          `tracks/${ti}/interp = 1`, `tracks/${ti}/loop_wrap = true`, `tracks/${ti}/keys = {\n"times": PackedFloat32Array(0),\n"transitions": PackedFloat32Array(1),\n"update": 0,\n"values": [${v}]\n}`);
        ti++;
      };
      if (varies[i].p) add('position', `Vector2(${f(r.x)}, ${f(-r.y)})`);
      if (varies[i].r) add('rotation', f((-r.r * Math.PI) / 180));
      if (varies[i].s) add('scale', `Vector2(${f(r.sx)}, ${f(r.sy)})`);
    });
    const id = scene.addSub('Animation', 'Anim_RESET', lines.join('\n'));
    libEntries.unshift(`&"RESET": SubResource("${id}")`);
  }
  const lib = scene.addSub('AnimationLibrary', 'Lib', `_data = {\n${libEntries.join(',\n')}\n}`);

  // --- nodes
  scene.node(`[node name="Character" type="Node2D"]`, [`script = ExtResource("${script}")`]);
  scene.node(`[node name="Skeleton" type="Skeleton2D" parent="."]`);
  for (const b of sk.bones) {
    const d = b.data;
    const parent = d.parent ? `Skeleton/${bonePath(data, d.parent)}` : 'Skeleton';
    scene.node(`[node name="${nodeName(d.name)}" type="Bone2D" parent="${parent}"]`, [
      `position = Vector2(${f(d.x)}, ${f(-d.y)})`, `rotation = ${f((-d.rotation * Math.PI) / 180)}`, `scale = Vector2(${f(d.scaleX)}, ${f(d.scaleY)})`,
      `rest = ${xform(d.rotation, d.scaleX, d.scaleY, d.x, d.y)}`,
      'auto_calculate_length_and_angle = false', `length = ${f(Math.max(1, d.length || 1))}`, 'bone_angle = 0.0',
    ]);
  }
  scene.node(`[node name="Slots" type="Node2D" parent="."]`);
  const setupAtt = {};
  const tmp = new Float32Array(4096);
  let polyCount = 0;
  for (const slot of sk.drawOrder) {
    const sd = slot.data;
    setupAtt[nodeName(sd.name)] = sd.attachmentName || '';
    scene.node(`[node name="${nodeName(sd.name)}" type="Node2D" parent="Slots"]`);
    const c = sd.color;
    for (const skin of skins) {
      for (const entry of skin.getAttachments()) {
        if (entry.slotIndex !== sd.index) continue;
        const att = entry.attachment;
        const image = att.path || att.name;
        const tex = copyImage(image);
        if (!tex) continue;
        const size = sizes.get(image);
        const boneIdx = sk.bones.indexOf(slot.bone);
        let verts, uvs, tris, weights;
        if (att instanceof S.MeshAttachment) {
          const n = att.worldVerticesLength / 2;
          slot.setAttachment(att);
          att.computeWorldVertices(slot, 0, att.worldVerticesLength, tmp, 0, 2);
          verts = Array.from({ length: n }, (_, i) => [tmp[i * 2], tmp[i * 2 + 1]]);
          uvs = Array.from({ length: n }, (_, i) => [att.regionUVs[i * 2] * size.w, att.regionUVs[i * 2 + 1] * size.h]);
          tris = [];
          for (let i = 0; i < att.triangles.length; i += 3) tris.push(att.triangles.slice(i, i + 3));
          weights = new Map();
          if (att.bones) {
            // weighted mesh: bones = [count, boneIndex...] per vertex; vertices = [x, y, weight] per influence
            let bIdx = 0, wIdx = 0;
            for (let vi = 0; vi < n; vi++) {
              const cnt = att.bones[bIdx++];
              for (let k = 0; k < cnt; k++) {
                const bi = att.bones[bIdx++];
                if (!weights.has(bi)) weights.set(bi, new Array(n).fill(0));
                weights.get(bi)[vi] += att.vertices[wIdx + 2];
                wIdx += 3;
              }
            }
          } else weights.set(boneIdx, new Array(n).fill(1));
        } else if (att instanceof S.RegionAttachment) {
          att.computeWorldVertices(slot.bone, tmp, 0, 2);
          verts = [0, 1, 2, 3].map((i) => [tmp[i * 2], tmp[i * 2 + 1]]);
          uvs = [[0, size.h], [0, 0], [size.w, 0], [size.w, size.h]];
          tris = [[0, 1, 2, 3]];
          weights = new Map([[boneIdx, [1, 1, 1, 1]]]);
        } else continue;
        const bonesProp = [...weights.entries()].map(([bi, w]) => `NodePath(${str(bonePath(data, sk.bones[bi].data))}), PackedFloat32Array(${w.map(f).join(', ')})`);
        scene.node(`[node name="${nodeName(`${skin.name}__${entry.name}`)}" type="Polygon2D" parent="Slots/${nodeName(sd.name)}"]`, [
          'visible = false',
          ...(c.r !== 1 || c.g !== 1 || c.b !== 1 || c.a !== 1 ? [`modulate = Color(${f(c.r)}, ${f(c.g)}, ${f(c.b)}, ${f(c.a)})`] : []),
          `texture = ExtResource("${tex}")`,
          'skeleton = NodePath("../../../Skeleton")',
          `polygon = PackedVector2Array(${verts.map(([x, y]) => `${f(x)}, ${f(-y)}`).join(', ')})`,
          `uv = PackedVector2Array(${uvs.map(([x, y]) => `${f(x)}, ${f(y)}`).join(', ')})`,
          `polygons = [${tris.map((t) => `PackedInt32Array(${Array.from(t).join(', ')})`).join(', ')}]`,
          `bones = [${bonesProp.join(', ')}]`,
          'internal_vertex_count = 0',
          `metadata/skin = ${str(skin.name)}`,
          `metadata/attachment = ${str(entry.name)}`,
        ]);
        polyCount++;
      }
    }
  }
  scene.node(`[node name="AnimationPlayer" type="AnimationPlayer" parent="."]`, [`libraries = {\n&"": SubResource("${lib}")\n}`]);

  const equipped = {};
  for (const cat of categories) {
    const name = equip?.[cat];
    if (name && wanted.has(name)) equipped[cat] = name;
  }
  fs.mkdirSync(path.join(outDir, 'character'), { recursive: true });
  fs.writeFileSync(path.join(outDir, 'character', 'character.tscn'), scene.toString());
  fs.writeFileSync(path.join(outDir, 'character', 'character.gd'), characterScript({
    equipped, setupAtt, drawOrder: data.slots.map((s) => nodeName(s.name)),
    skinsByCat: Object.fromEntries(categories.map((c) => [c, skins.filter((s) => s.name !== 'default' && groupOf(s.name) === c).map((s) => s.name)])),
    defaultAnimation: (data.animations.find((a) => /idle|wait|stand|待机/i.test(a.name)) || data.animations[0])?.name || '',
  }));
  return { bones: sk.bones.length, polygons: polyCount, animations: baked.length, skins: skins.length };
}

function gdValue(v) {
  if (Array.isArray(v)) return `[${v.map(gdValue).join(', ')}]`;
  if (v && typeof v === 'object') return `{\n${Object.entries(v).map(([k, x]) => `\t${str(k)}: ${gdValue(x)}`).join(',\n')}\n}`;
  return str(v);
}

function characterScript({ equipped, setupAtt, drawOrder, skinsByCat, defaultAnimation }) {
  return `extends Node2D
## 由 Spine 美术工作台从 Spine 3.8 转换：Skeleton2D + Polygon2D 蒙皮 + AnimationPlayer。
## IK / 变换约束 / 曲线已按帧烘焙进骨骼动画。运行时换装：equip("BODY", "BODY/knight_epic1")。

@export var default_animation := ${str(defaultAnimation)}
@export var equipped: Dictionary = ${gdValue(equipped)}

const SKINS := ${gdValue(skinsByCat)}
const SETUP_ATTACHMENTS := ${gdValue(setupAtt)}
const SETUP_DRAW_ORDER := ${gdValue(drawOrder)}

@onready var player: AnimationPlayer = $AnimationPlayer
@onready var slots: Node2D = $Slots
var _attachments := {}

func _ready() -> void:
\tplayer.animation_started.connect(func(_n): _reset_slots())
\t_reset_slots()
\tif default_animation != "" and player.has_animation(default_animation):
\t\tplayer.play(default_animation)

func play(anim: String) -> void:
\tplayer.play(anim)

func get_animations() -> PackedStringArray:
\tvar out := PackedStringArray()
\tfor a in player.get_animation_list():
\t\tif a != "RESET":
\t\t\tout.append(a)
\treturn out

## 换装：category 为 BODY/HEAD/HAIR/LEFTHAND/RIGHTHAND，skin 为空字符串表示卸下
func equip(category: String, skin: String) -> void:
\tif skin == "":
\t\tequipped.erase(category)
\telse:
\t\tequipped[category] = skin
\t_refresh()

func _reset_slots() -> void:
\t_attachments = SETUP_ATTACHMENTS.duplicate()
\t_set_draw_order(SETUP_DRAW_ORDER)
\t_refresh()

func _set_attachment(slot: String, attachment: String) -> void:
\t_attachments[slot] = attachment
\t_refresh()

func _set_attachments(changes: Dictionary) -> void:
\tfor k in changes:
\t\t_attachments[k] = changes[k]
\t_refresh()

func _set_draw_order(order: Array) -> void:
\tfor i in order.size():
\t\tvar n := slots.get_node_or_null(NodePath(String(order[i])))
\t\tif n:
\t\t\tslots.move_child(n, i)

func _refresh() -> void:
\tvar active := equipped.values()
\tactive.append("default")
\tfor slot in slots.get_children():
\t\tvar want: String = _attachments.get(String(slot.name), "")
\t\tvar shown: Node2D = null
\t\tfor p in slot.get_children():
\t\t\tp.visible = false
\t\t\tif want != "" and p.get_meta("attachment") == want and active.has(p.get_meta("skin")):
\t\t\t\tshown = p
\t\tif shown:
\t\t\tshown.visible = true
`;
}

// ---------------------------------------------------------------------------------------------
// Baked frames: sheets uploaded from the browser preview (one PNG per animation).
export function exportFrames(outDir, stageName) {
  const stage = path.join(FRAMES_STAGE, stageName);
  if (!fs.existsSync(stage)) return null;
  const meta = JSON.parse(fs.readFileSync(path.join(stage, 'meta.json'), 'utf8'));
  const dir = path.join(outDir, 'frames');
  fs.mkdirSync(dir, { recursive: true });
  const res = new Scene();
  const anims = [];
  meta.animations.forEach((a, ai) => {
    const safeName = a.name.replace(/[\\/:*?"<>|]/g, '_');
    const file = `${String(ai).padStart(2, '0')}_${safeName}.png`;
    fs.copyFileSync(path.join(stage, `${safeName}.png`), path.join(dir, file));
    const tex = res.addExt('Texture2D', `res://frames/${file}`);
    const frames = [];
    for (let i = 0; i < a.count; i++) {
      const x = (i % a.cols) * meta.frameW, y = Math.floor(i / a.cols) * meta.frameH;
      const id = res.addSub('AtlasTexture', `A${ai}_${i}`, `atlas = ExtResource("${tex}")\nregion = Rect2(${x}, ${y}, ${meta.frameW}, ${meta.frameH})`);
      frames.push(`{\n"duration": 1.0,\n"texture": SubResource("${id}")\n}`);
    }
    anims.push(`{\n"frames": [${frames.join(', ')}],\n"loop": ${LOOP_RE.test(a.name)},\n"name": &${str(a.name)},\n"speed": ${f(meta.fps)}\n}`);
  });
  fs.writeFileSync(path.join(dir, 'character_frames.tres'), `${res.toString('gd_resource type="SpriteFrames"')}\n[resource]\nanimations = [${anims.join(', ')}]\n`);
  const first = meta.animations.find((a) => /idle|wait|stand|待机/i.test(a.name))?.name || meta.animations[0]?.name || '';
  fs.writeFileSync(path.join(dir, 'character_sprite.tscn'), `[gd_scene load_steps=2 format=3]

[ext_resource type="SpriteFrames" path="res://frames/character_frames.tres" id="1_f"]

[node name="CharacterSprite" type="AnimatedSprite2D"]
sprite_frames = ExtResource("1_f")
animation = &${str(first)}
autoplay = ${str(first)}
centered = false
offset = Vector2(${f(-meta.originX)}, ${f(-meta.originY)})
metadata/pixels_per_unit = ${f(meta.scale)}
`);
  return { animations: meta.animations.length, frameW: meta.frameW, frameH: meta.frameH, scale: meta.scale, equip: meta.equip };
}

export function writeGodotProject(outDir, { skeleton, frames, name }) {
  const scale = frames?.scale || 1;
  fs.writeFileSync(path.join(outDir, 'project.godot'), `; Generated by Spine 美术工作台
config_version=5

[application]

config/name="${name || 'Spine Character'}"
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.2")

[display]

window/size/viewport_width=1280
window/size/viewport_height=720

[rendering]

renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`);
  const ext = [], nodes = [];
  let id = 0;
  if (skeleton) {
    ext.push(`[ext_resource type="PackedScene" path="res://character/character.tscn" id="${++id}_s"]`);
    nodes.push(`[node name="SkeletonCharacter" parent="." instance=ExtResource("${id}_s")]\nposition = Vector2(${frames ? 420 : 640}, 560)\nscale = Vector2(${f(scale)}, ${f(scale)})`);
    nodes.push(`[node name="Label1" type="Label" parent="."]\noffset_left = ${frames ? 300 : 520}.0\noffset_top = 600.0\ntext = "Skeleton2D 骨骼动画"`);
  }
  if (frames) {
    ext.push(`[ext_resource type="PackedScene" path="res://frames/character_sprite.tscn" id="${++id}_f"]`);
    nodes.push(`[node name="SpriteCharacter" parent="." instance=ExtResource("${id}_f")]\nposition = Vector2(${skeleton ? 860 : 640}, 560)`);
    nodes.push(`[node name="Label2" type="Label" parent="."]\noffset_left = ${skeleton ? 760 : 540}.0\noffset_top = 600.0\ntext = "AnimatedSprite2D 序列帧"`);
  }
  ext.push(`[ext_resource type="Script" path="res://main.gd" id="${++id}_m"]`);
  fs.writeFileSync(path.join(outDir, 'main.tscn'), `[gd_scene load_steps=${ext.length + 1} format=3]

${ext.join('\n')}

[node name="Main" type="Node2D"]
script = ExtResource("${id}_m")

${nodes.join('\n\n')}

[node name="Info" type="Label" parent="."]
offset_left = 20.0
offset_top = 20.0
text = "←/→ 切换动作"
`);
  fs.writeFileSync(path.join(outDir, 'main.gd'), `extends Node2D
## 演示：←/→ 切换动作，两种导出方式同步播放。

var _anims: PackedStringArray = []
var _index := 0

func _ready() -> void:
\tvar skel := get_node_or_null("SkeletonCharacter")
\tvar spr := get_node_or_null("SpriteCharacter") as AnimatedSprite2D
\tif skel:
\t\t_anims = skel.get_animations()
\telif spr:
\t\t_anims = spr.sprite_frames.get_animation_names()
\tfor i in _anims.size():
\t\tvar n := _anims[i].to_lower()
\t\tif n.contains("idle") or n.contains("wait") or n.contains("stand"):
\t\t\t_index = i
\t\t\tbreak
\t_play()

func _unhandled_input(event: InputEvent) -> void:
\tif event.is_action_pressed("ui_right"):
\t\t_index = (_index + 1) % _anims.size()
\t\t_play()
\telif event.is_action_pressed("ui_left"):
\t\t_index = (_index - 1 + _anims.size()) % _anims.size()
\t\t_play()

func _play() -> void:
\tif _anims.is_empty():
\t\treturn
\tvar a := _anims[_index]
\tvar skel := get_node_or_null("SkeletonCharacter")
\tif skel:
\t\tskel.play(a)
\tvar spr := get_node_or_null("SpriteCharacter") as AnimatedSprite2D
\tif spr and spr.sprite_frames.has_animation(a):
\t\tspr.play(a)
\t$Info.text = "←/→ 切换动作： %s (%d/%d)" % [a, _index + 1, _anims.size()]
`);
}

export async function exportGodot(project, baseDir, { skeleton = true, framesStage, equip, allSkins = false, fps = 30 }) {
  const out = path.join(baseDir, 'godot');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const info = {};
  if (skeleton && project.editable) info.skeleton = await exportSkeleton2D(project, out, { equip, allSkins, fps });
  if (framesStage) info.frames = exportFrames(out, framesStage);
  writeGodotProject(out, { skeleton: !!info.skeleton, frames: info.frames, name: project.entry.name });
  return { dir: out, info };
}

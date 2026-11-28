// ComfyUI client + converter from UI-format workflows (with subgraphs / V3 dynamic inputs) to API prompt format.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { config } from './config.js';

const base = () => config.comfyUrl.replace(/\/$/, '');
const CONTROL_VALUES = new Set(['fixed', 'increment', 'decrement', 'randomize']);
const WIDGET_TYPES = new Set(['INT', 'FLOAT', 'STRING', 'BOOLEAN', 'COMBO']);
const SKIP_TYPES = new Set(['MarkdownNote', 'Note', 'ImageCompare', 'PreviewImage', 'PreviewAny']);

let objectInfoCache = null;
export async function objectInfo(refresh = false) {
  if (!objectInfoCache || refresh) {
    const r = await fetch(`${base()}/object_info`);
    if (!r.ok) throw new Error(`ComfyUI object_info 失败: ${r.status}`);
    objectInfoCache = await r.json();
  }
  return objectInfoCache;
}

function isWidgetSpec(spec) {
  const t = spec[0];
  return Array.isArray(t) || WIDGET_TYPES.has(t) || t === 'COMFY_DYNAMICCOMBO_V3';
}

// Map widgets_values array onto named inputs using object_info ordering.
function mapWidgets(def, values) {
  const out = {};
  if (!values || Array.isArray(values) === false) return out;
  const order = [...(def.input_order?.required || Object.keys(def.input?.required || {})),
    ...(def.input_order?.optional || Object.keys(def.input?.optional || {}))];
  const specOf = (n) => def.input?.required?.[n] || def.input?.optional?.[n];
  let i = 0;
  for (const name of order) {
    const spec = specOf(name);
    if (!spec || !isWidgetSpec(spec)) continue;
    if (i >= values.length) break;
    const v = values[i++];
    out[name] = v;
    if (spec[0] === 'COMFY_DYNAMICCOMBO_V3') {
      const opt = spec[1].options.find((o) => o.key === v);
      for (const sub of Object.keys(opt?.inputs?.required || {})) {
        if (i < values.length) out[`${name}.${sub}`] = values[i++];
      }
      continue;
    }
    if ((spec[0] === 'INT') && (spec[1]?.control_after_generate || /seed/i.test(name)) &&
        typeof values[i] === 'string' && CONTROL_VALUES.has(values[i])) i++;
  }
  return out;
}

function normLink(l) {
  if (Array.isArray(l)) return { id: l[0], origin_id: l[1], origin_slot: l[2], target_id: l[3], target_slot: l[4], type: l[5] };
  return l;
}

export async function convertWorkflow(ui) {
  const info = await objectInfo();
  const subgraphs = new Map((ui.definitions?.subgraphs || []).map((s) => [s.id, s]));
  const api = {};

  // scope: { prefix, nodes:Map, links:Map, bindings:[ref|{value}], sg }
  function makeScope(graph, prefix, bindings, sg) {
    return {
      prefix, sg, bindings,
      nodes: new Map(graph.nodes.map((n) => [n.id, n])),
      links: new Map((graph.links || []).map((l) => { const x = normLink(l); return [x.id, x]; })),
      children: new Map(),
    };
  }

  // Resolve output (originId, slot) inside scope -> API ref [id, slot] or {value}
  function resolveOutput(scope, originId, slot) {
    if (originId === -10) return scope.bindings[slot] ?? null;
    const node = scope.nodes.get(originId);
    if (!node) return null;
    if (subgraphs.has(node.type)) {
      const child = getChild(scope, node);
      const out = child.sg.outputs[slot];
      for (const lid of out.linkIds || []) {
        const l = child.links.get(lid);
        if (l) return resolveOutput(child, l.origin_id, l.origin_slot);
      }
      return null;
    }
    if (node.type === 'Reroute') return resolveInputLink(scope, node.inputs?.[0]?.link);
    if (node.type === 'PrimitiveNode') return { value: node.widgets_values?.[0] };
    if (node.mode === 4) { // bypass: pass through first input of matching type
      const t = node.outputs?.[slot]?.type;
      const inp = (node.inputs || []).find((x) => x.type === t && x.link != null);
      return inp ? resolveInputLink(scope, inp.link) : null;
    }
    return [`${scope.prefix}${node.id}`, slot];
  }
  function resolveInputLink(scope, linkId) {
    if (linkId == null) return null;
    const l = scope.links.get(linkId);
    return l ? resolveOutput(scope, l.origin_id, l.origin_slot) : null;
  }
  function getChild(scope, node) {
    if (scope.children.has(node.id)) return scope.children.get(node.id);
    const sg = subgraphs.get(node.type);
    const widgetInputs = sg.inputs.filter((x) => WIDGET_TYPES.has(x.type));
    const bindings = sg.inputs.map((sgIn) => {
      const inst = (node.inputs || []).find((x) => x.name === sgIn.name);
      if (inst?.link != null) {
        const r = resolveInputLink(scope, inst.link);
        if (r) return r;
      }
      const wi = widgetInputs.indexOf(sgIn);
      if (wi >= 0 && Array.isArray(node.widgets_values) && wi < node.widgets_values.length) return { value: node.widgets_values[wi] };
      return null;
    });
    const child = makeScope(sg, `${scope.prefix}${node.id}:`, bindings, sg);
    scope.children.set(node.id, child);
    emit(child);
    return child;
  }
  function emit(scope) {
    for (const node of scope.nodes.values()) {
      if (subgraphs.has(node.type)) { getChild(scope, node); continue; }
      if (SKIP_TYPES.has(node.type) || node.mode === 2 || node.mode === 4) continue;
      if (node.type === 'Reroute' || node.type === 'PrimitiveNode') continue;
      const def = info[node.type];
      if (!def) throw new Error(`ComfyUI 缺少节点类型: ${node.type}`);
      const inputs = mapWidgets(def, node.widgets_values);
      for (const inp of node.inputs || []) {
        if (inp.link == null) continue;
        const r = resolveInputLink(scope, inp.link);
        if (r == null) continue;
        inputs[inp.name] = Array.isArray(r) ? r : r.value;
      }
      api[`${scope.prefix}${node.id}`] = { class_type: node.type, inputs, _meta: { title: node.title || node.type } };
    }
  }
  emit(makeScope(ui, '', [], null));
  // drop inputs pointing at nodes that were skipped
  for (const n of Object.values(api)) {
    for (const [k, v] of Object.entries(n.inputs)) if (Array.isArray(v) && typeof v[0] === 'string' && !api[v[0]]) delete n.inputs[k];
  }
  return api;
}

export function loadWorkflowFile(path) {
  return JSON.parse(fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

export function setInputs(api, classType, values) {
  let hit = 0;
  for (const n of Object.values(api)) {
    if (n.class_type !== classType) continue;
    for (const [k, v] of Object.entries(values)) if (!Array.isArray(n.inputs[k])) { n.inputs[k] = v; hit++; }
  }
  return hit;
}

export async function uploadImage(buffer, name) {
  const fd = new FormData();
  fd.append('image', new Blob([buffer], { type: 'image/png' }), name);
  fd.append('overwrite', 'true');
  const r = await fetch(`${base()}/upload/image`, { method: 'POST', body: fd });
  if (!r.ok) throw new Error(`上传图片失败: ${r.status}`);
  const j = await r.json();
  return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
}

const clientId = crypto.randomUUID();
export async function runPrompt(api, onProgress) {
  const r = await fetch(`${base()}/prompt`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: api, client_id: clientId }),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(`提交失败: ${JSON.stringify(j.error || j).slice(0, 800)} ${JSON.stringify(j.node_errors || {}).slice(0, 800)}`);
  const id = j.prompt_id;
  const t0 = Date.now();
  while (Date.now() - t0 < 30 * 60 * 1000) {
    await new Promise((res) => setTimeout(res, 1000));
    const h = await (await fetch(`${base()}/history/${id}`)).json();
    const item = h[id];
    if (!item) { onProgress?.(`排队/执行中 ${Math.round((Date.now() - t0) / 1000)}s`); continue; }
    if (item.status?.status_str === 'error') {
      const msg = item.status.messages?.find((m) => m[0] === 'execution_error');
      throw new Error(`ComfyUI 执行出错: ${msg ? msg[1].exception_message : '未知错误'}`);
    }
    if (item.status?.completed === false) continue;
    const files = [];
    for (const out of Object.values(item.outputs || {})) {
      for (const key of ['images', 'audio']) for (const f of out[key] || []) if (f.type === 'output') files.push({ ...f, kind: key });
    }
    return files;
  }
  throw new Error('ComfyUI 执行超时');
}

export async function fetchOutput(f) {
  const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder || '', type: f.type || 'output' });
  const r = await fetch(`${base()}/view?${q}`);
  if (!r.ok) throw new Error(`下载结果失败: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

export async function status() {
  try {
    const r = await fetch(`${base()}/system_stats`, { signal: AbortSignal.timeout(3000) });
    return { online: r.ok, ...(await r.json()) };
  } catch { return { online: false }; }
}

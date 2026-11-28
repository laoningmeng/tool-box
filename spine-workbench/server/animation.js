// Animation keyframe helpers (Spine 3.8 JSON) and generic gait repair.
const r2 = (v) => Math.round(v * 100) / 100;
const valueKeys = (type) => (type === 'rotate' ? ['angle'] : ['x', 'y']);
const defaults = (type) => (type === 'rotate' ? { angle: 0 } : type === 'scale' ? { x: 1, y: 1 } : { x: 0, y: 0 });

export function animationDuration(anim) {
  let d = 0;
  const visit = (o) => {
    if (Array.isArray(o)) { for (const k of o) if (k && typeof k === 'object') { if (typeof k.time === 'number') d = Math.max(d, k.time); visit(k); } }
    else if (o && typeof o === 'object') for (const v of Object.values(o)) visit(v);
  };
  visit(anim);
  return d;
}

function sample(keys, type, t) {
  const vk = valueKeys(type), def = defaults(type);
  const val = (k, n) => k[n] ?? def[n];
  if (!keys.length) return { ...def };
  const ks = keys.map((k) => ({ ...k, time: k.time || 0 }));
  if (t <= ks[0].time) return Object.fromEntries(vk.map((n) => [n, val(ks[0], n)]));
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i], b = ks[i + 1];
    if (t >= a.time && t <= b.time) {
      const p = a.curve === 'stepped' ? 0 : (t - a.time) / (b.time - a.time || 1);
      return Object.fromEntries(vk.map((n) => [n, val(a, n) + (val(b, n) - val(a, n)) * p]));
    }
  }
  return Object.fromEntries(vk.map((n) => [n, val(ks[ks.length - 1], n)]));
}

export function phaseShift(keys, type, offset, dur) {
  const vk = valueKeys(type);
  const loop = keys.map((k) => ({ ...k, time: k.time || 0 })).filter((k) => k.time < dur - 1e-6);
  const boundary = sample(keys, type, (((dur - offset) % dur) + dur) % dur);
  const shifted = loop.map((k) => ({ ...k, time: r2((((k.time + offset) % dur) + dur) % dur) })).sort((a, b) => a.time - b.time);
  const edge = (time) => ({ time, ...Object.fromEntries(vk.map((n) => [n, r2(boundary[n])])) });
  if (!shifted.length || shifted[0].time > 1e-6) shifted.unshift(edge(0));
  shifted.push(edge(r2(dur)));
  for (const k of shifted) if (k.time === 0) delete k.time;
  return shifted;
}

const ease = { curve: 0.33, c3: 0.67 };
function walkCycle(dur, stride, lift, phase) {
  const keys = [
    { time: 0, x: stride, y: 0, ...ease },
    { time: dur * 0.5, x: -stride, y: 0, ...ease },
    { time: dur * 0.75, x: 0, y: lift, ...ease },
    { time: dur, x: stride, y: 0 },
  ];
  return phase ? phaseShift(keys, 'translate', phase, dur) : keys.map((k) => (k.time === 0 ? (({ time, ...rest }) => rest)(k) : k));
}

const LOCOMOTION = /walk|run|move|step|jog|跑|走|移动/i;
// pair bones whose names differ only by a left/right marker
export function sidePairs(boneNames) {
  const pats = [[/L(?=\d*$)/, 'R'], [/_l(?=\d*$)/i, (m) => (m === '_l' ? '_r' : '_R')], [/left/i, (m) => (m === 'left' ? 'right' : m === 'Left' ? 'Right' : 'RIGHT')],
    [/L(?=[A-Z0-9_])/, 'R'], [/^l_/i, (m) => (m === 'l_' ? 'r_' : 'R_')], [/左/, '右']];
  const set = new Set(boneNames), pairs = [];
  for (const n of boneNames) {
    for (const [re, rep] of pats) {
      if (!re.test(n)) continue;
      const other = n.replace(re, rep);
      if (other !== n && set.has(other)) { pairs.push([n, other]); break; }
    }
  }
  return pairs;
}

export function fixGait(project, names) {
  const j = project.effectiveJson();
  const pairs = sidePairs(j.bones.map((b) => b.name)).filter(([l]) => /leg|foot|thigh|shin|calf|knee|腿|脚/i.test(l));
  const ikTargets = new Set((j.ik || []).map((c) => c.target));
  const fixed = [];
  for (const name of names || Object.keys(j.animations)) {
    if (!LOCOMOTION.test(name)) continue;
    const anim = structuredClone(j.animations[name]);
    const dur = animationDuration(anim);
    if (!anim || !dur) continue;
    anim.bones ||= {};
    let changed = false;
    for (const [L, R] of pairs) {
      for (const type of ['translate', 'rotate']) {
        const lk = anim.bones[L]?.[type] || [], rk = anim.bones[R]?.[type] || [];
        if (lk.length > 1 && rk.length === 0) { (anim.bones[R] ||= {})[type] = phaseShift(lk, type, dur / 2, dur); changed = true; }
        else if (rk.length > 1 && lk.length === 0) { (anim.bones[L] ||= {})[type] = phaseShift(rk, type, dur / 2, dur); changed = true; }
      }
      // both IK foot targets static in a walk: generate an alternating step cycle
      if (/walk|走/i.test(name) && ikTargets.has(L) && ikTargets.has(R) && !(anim.bones[L]?.translate?.length) && !(anim.bones[R]?.translate?.length)) {
        (anim.bones[L] ||= {}).translate = walkCycle(dur, 9, 7, 0);
        (anim.bones[R] ||= {}).translate = walkCycle(dur, 9, 7, dur / 2);
        changed = true;
      }
    }
    if (!changed) continue;
    saveAnimation(project, name, anim);
    fixed.push(name);
  }
  return fixed;
}

export function saveAnimation(project, name, anim) {
  if (anim === null) delete project.ws.animations[name];
  else project.ws.animations[name] = anim;
  project.saveWs();
}

export function animationInfo(project) {
  const j = project.effectiveJson();
  return Object.keys(j.animations).map((n) => ({ name: n, duration: animationDuration(j.animations[n]), edited: !!project.ws.animations[n] }));
}

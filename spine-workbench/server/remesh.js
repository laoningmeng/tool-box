// Rebuild a mesh attachment so it covers an entire (possibly larger) replacement image.
// Setup-pose positions come from an affine fit of the original UV -> position mapping; bone weights are interpolated
// from the original vertices (barycentric inside the old mesh, inverse-distance outside), so skinning behaves the same.
import { loadSkeleton } from './spineRuntime.js';

const r = (v) => Math.round(v * 1e4) / 1e4;

function solve3(A, b) {
  // 3x3 Gaussian elimination
  const m = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let i = c + 1; i < 3; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
    [m[c], m[p]] = [m[p], m[c]];
    if (Math.abs(m[c][c]) < 1e-12) return null;
    for (let i = 0; i < 3; i++) if (i !== c) { const f = m[i][c] / m[c][c]; for (let k = c; k < 4; k++) m[i][k] -= f * m[c][k]; }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}
// least squares: p = a*u + b*v + c
function affineFit(uv, p) {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (let i = 0; i < uv.length; i++) {
    const row = [uv[i][0], uv[i][1], 1];
    for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) A[a][b] += row[a] * row[b]; bx[a] += row[a] * p[i][0]; by[a] += row[a] * p[i][1]; }
  }
  const cx = solve3(A, bx), cy = solve3(A, by);
  if (!cx || !cy) return null;
  return (u, v) => [cx[0] * u + cx[1] * v + cx[2], cy[0] * u + cy[1] * v + cy[2]];
}

function bary(p, a, b, c) {
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-12) return null;
  const l1 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / d;
  const l2 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / d;
  return [l1, l2, 1 - l1 - l2];
}

/**
 * @param json effective 3.8 skeleton json
 * @param where { skin, slot, key } of the original mesh attachment
 * @param fit { origW, origH, newW, newH } image sizes; the new canvas is centred on the old one
 */
export async function remeshAttachment(project, json, where, fit) {
  const skinJ = json.skins.find((s) => s.name === where.skin);
  const aj = skinJ?.attachments?.[where.slot]?.[where.key];
  if (!aj || aj.type !== 'mesh') throw new Error('不是网格附件');
  const { S, data } = await loadSkeleton(json, project);
  const sk = new S.Skeleton(data);
  sk.setToSetupPose();
  sk.updateWorldTransform();
  const slotIndex = data.slots.findIndex((s) => s.name === where.slot);
  const slot = sk.slots[slotIndex];
  const att = data.findSkin(where.skin).getAttachment(slotIndex, where.key);
  const n = att.worldVerticesLength / 2;
  const uvO = Array.from({ length: n }, (_, i) => [att.regionUVs[i * 2], att.regionUVs[i * 2 + 1]]);
  const weighted = !!att.bones;

  // per original vertex: setup position (bone-local for unweighted, world for weighted) and weights per bone index
  const posO = [], wO = [];
  if (!weighted) {
    for (let i = 0; i < n; i++) { posO.push([att.vertices[i * 2], att.vertices[i * 2 + 1]]); wO.push(new Map([[slot.bone.data.index, 1]])); }
  } else {
    slot.setAttachment(att);
    const world = new Float32Array(n * 2);
    att.computeWorldVertices(slot, 0, n * 2, world, 0, 2);
    let bi = 0, vi = 0;
    for (let i = 0; i < n; i++) {
      posO.push([world[i * 2], world[i * 2 + 1]]);
      const m = new Map();
      const cnt = att.bones[bi++];
      for (let k = 0; k < cnt; k++, bi++, vi += 3) m.set(att.bones[bi], (m.get(att.bones[bi]) || 0) + att.vertices[vi + 2]);
      wO.push(m);
    }
  }
  const map = affineFit(uvO, posO);
  if (!map) throw new Error('无法拟合原网格');

  // new UV space -> old UV space (new canvas is centred on the old one)
  const sx = fit.newW / fit.origW, sy = fit.newH / fit.origH;
  const toOld = (u, v) => [(u - 0.5) * sx + 0.5, (v - 0.5) * sy + 0.5];

  // grid density follows the original mesh complexity
  const N = Math.max(3, Math.min(8, Math.round(Math.sqrt(n))));
  const grid = [];
  for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) grid.push([x / N, y / N]);
  const id = (x, y) => y * (N + 1) + x;
  // Spine wants the hull loop first
  const loop = [];
  for (let x = 0; x < N; x++) loop.push(id(x, 0));
  for (let y = 0; y < N; y++) loop.push(id(N, y));
  for (let x = N; x > 0; x--) loop.push(id(x, N));
  for (let y = N; y > 0; y--) loop.push(id(0, y));
  const inner = [];
  for (let y = 1; y < N; y++) for (let x = 1; x < N; x++) inner.push(id(x, y));
  const order = [...loop, ...inner];
  const remap = new Map(order.map((g, i) => [g, i]));
  const tris = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const a = remap.get(id(x, y)), b = remap.get(id(x + 1, y)), c = remap.get(id(x + 1, y + 1)), d = remap.get(id(x, y + 1));
    tris.push(a, b, c, a, c, d);
  }

  const T = att.triangles;
  const weightsAt = (p) => {
    // inside an original triangle: barycentric blend
    for (let t = 0; t < T.length; t += 3) {
      const l = bary(p, uvO[T[t]], uvO[T[t + 1]], uvO[T[t + 2]]);
      if (l && l[0] >= -1e-6 && l[1] >= -1e-6 && l[2] >= -1e-6) {
        const m = new Map();
        for (let k = 0; k < 3; k++) for (const [b, w] of wO[T[t + k]]) m.set(b, (m.get(b) || 0) + w * l[k]);
        return m;
      }
    }
    // outside: inverse-distance of the 3 nearest original vertices
    const near = uvO.map((q, i) => [Math.hypot(q[0] - p[0], q[1] - p[1]) + 1e-6, i]).sort((a, b) => a[0] - b[0]).slice(0, 3);
    const m = new Map();
    let sum = 0;
    for (const [d] of near) sum += 1 / d;
    for (const [d, i] of near) for (const [b, w] of wO[i]) m.set(b, (m.get(b) || 0) + (w * (1 / d)) / sum);
    return m;
  };

  const uvs = [], vertices = [];
  for (const g of order) {
    const [u, v] = grid[g];
    uvs.push(r(u), r(v));
    const old = toOld(u, v);
    const pos = map(old[0], old[1]);
    if (!weighted) { vertices.push(r(pos[0]), r(pos[1])); continue; }
    let inf = [...weightsAt(old).entries()].filter(([, w]) => w > 0.01).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = inf.reduce((s, [, w]) => s + w, 0) || 1;
    inf = inf.map(([b, w]) => [b, w / tot]);
    vertices.push(inf.length);
    for (const [b, w] of inf) {
      const bone = sk.bones[b];
      const local = new S.Vector2(pos[0], pos[1]);
      bone.worldToLocal(local);
      vertices.push(b, r(local.x), r(local.y), r(w));
    }
  }
  return {
    uvs, triangles: tris, vertices, hull: loop.length,
    width: r((aj.width || fit.origW) * sx), height: r((aj.height || fit.origH) * sy),
  };
}

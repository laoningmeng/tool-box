// Upgrade Spine 3.4-3.7 JSON (and normalise 3.8) so the 3.8 runtime and Spine 3.8 editor can read it.
export function upgradeJsonTo38(json) {
  const j = json;
  const ver = String(j.skeleton?.spine || '3.8');
  j.skeleton ||= {};
  j.skeleton.sourceVersion ||= ver;
  if (/^3\.8/.test(ver) && Array.isArray(j.skins)) return j;
  // skins: { name: { slot: { att } } } -> [{ name, attachments }]
  if (j.skins && !Array.isArray(j.skins)) j.skins = Object.entries(j.skins).map(([name, attachments]) => ({ name, attachments }));
  j.skins ||= [];
  for (const s of j.skins) for (const atts of Object.values(s.attachments || {})) for (const a of Object.values(atts)) {
    if (a.type === 'skinnedmesh' || a.type === 'weightedmesh') a.type = 'mesh';
    if (a.type === 'weightedlinkedmesh') a.type = 'linkedmesh';
    if (a.type === 'linkedmesh' && a.ffd !== undefined && a.deform === undefined) { a.deform = a.ffd; delete a.ffd; }
  }
  for (const b of j.bones || []) {
    if (b.inheritRotation === false || b.inheritScale === false) {
      b.transform = b.inheritRotation === false && b.inheritScale === false ? 'onlyTranslation' : b.inheritRotation === false ? 'noRotationOrReflection' : 'noScale';
    }
    delete b.inheritRotation; delete b.inheritScale;
  }
  // curves: 3.x <= 3.7 store [cx1, cy1, cx2, cy2]; 3.8 uses curve, c2, c3, c4
  const fixCurves = (o) => {
    if (Array.isArray(o)) { for (const x of o) fixCurves(x); return; }
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o.curve)) { const [a, b, c, d] = o.curve; o.curve = a; o.c2 = b; o.c3 = c; o.c4 = d; }
    for (const v of Object.values(o)) if (v && typeof v === 'object') fixCurves(v);
  };
  for (const a of Object.values(j.animations || {})) {
    if (a.ffd && !a.deform) { a.deform = a.ffd; delete a.ffd; }
    if (a.draworder && !a.drawOrder) { a.drawOrder = a.draworder; delete a.draworder; }
    fixCurves(a);
  }
  j.skeleton.spine = '3.8.99';
  return j;
}

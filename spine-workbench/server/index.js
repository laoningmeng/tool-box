import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config, ROOT, updateConfig, EDITABLE_KEYS } from './config.js';
import { status as comfyStatus } from './comfy.js';
import * as lib from './library.js';
import { getProject, variantImage, THUMB_DIR } from './project.js';
import * as jobs from './jobs.js';
import * as anim from './animation.js';
import { exportProject, openFolder } from './export.js';
import { FRAMES_STAGE } from './godot.js';

const app = express();
app.use(express.json({ limit: '200mb' }));
app.use(['/api/p/:id/raw-png', '/api/thumb'], express.raw({ type: 'image/png', limit: '50mb' }));

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: String(e.message || e) }));
const imageParam = (req) => [].concat(req.params.p).join('/').replace(/\.png$/, '');
const P = (req) => getProject(req.params.id);

// ---------------------------------------------------------------- global
app.get('/api/status', wrap(async (_req, res) => {
  res.json({ comfy: await comfyStatus(), spineExe: fs.existsSync(config.spineExe), godotExe: fs.existsSync(config.godotExe || ''), library: lib.scanStatus() });
}));
app.get('/api/config', (_req, res) => res.json(Object.fromEntries(EDITABLE_KEYS.map((k) => [k, config[k]]))));
app.put('/api/config', (req, res) => { updateConfig(req.body || {}); res.json({ ok: true }); });

app.get('/api/library', (req, res) => res.json(lib.query({ ...req.query, thumbDir: THUMB_DIR })));
app.get('/api/library/facets', (_req, res) => res.json(lib.facets()));
app.get('/api/library/status', (_req, res) => res.json(lib.scanStatus()));
app.post('/api/library/scan', wrap(async (_req, res) => { lib.scan(); res.json(lib.scanStatus()); }));
app.get('/api/library/recent', (_req, res) => res.json(lib.recentEntries().map((e) => ({ ...e, thumb: fs.existsSync(path.join(THUMB_DIR, `${e.id}.png`)) ? 1 : 0 }))));
app.post('/api/library/:id/fav', (req, res) => {
  const on = !!req.body.on;
  lib.user.favorites = lib.user.favorites.filter((x) => x !== req.params.id);
  if (on) lib.user.favorites.push(req.params.id);
  lib.saveUser();
  res.json({ ok: true });
});
app.put('/api/library/:id/tags', (req, res) => { lib.user.tags[req.params.id] = req.body.tags || []; lib.saveUser(); res.json({ ok: true }); });
app.post('/api/library/:id/reveal', wrap(async (req, res) => { openFolder(lib.getEntry(req.params.id).dir); res.json({ ok: true }); }));
app.post('/api/reveal', (req, res) => { if (fs.existsSync(req.body.dir)) openFolder(req.body.dir); res.json({ ok: true }); });

app.get('/api/thumb/:id', (req, res) => {
  const f = path.join(THUMB_DIR, `${path.basename(req.params.id)}.png`);
  if (!fs.existsSync(f)) return res.status(404).end();
  res.set('Cache-Control', 'no-cache').sendFile(f);
});
app.post('/api/thumb/:id', (req, res) => { fs.writeFileSync(path.join(THUMB_DIR, `${path.basename(req.params.id)}.png`), req.body); res.json({ ok: true }); });

app.get('/api/jobs', (req, res) => res.json(jobs.listJobs().filter((j) => !req.query.project || j.project === req.query.project || !j.project)));
app.post('/api/jobs/:id/cancel', (req, res) => { jobs.cancelJob(req.params.id); res.json({ ok: true }); });
app.get('/api/gen/:name', (req, res) => res.sendFile(path.join(jobs.GEN_DIR, path.basename(req.params.name))));
app.post('/api/jobs/audio', wrap(async (req, res) => res.json({ job: jobs.audioJob(req.body).id })));
app.get('/api/audio', (_req, res) => {
  const list = fs.readdirSync(jobs.AUDIO_DIR).filter((f) => !f.endsWith('.json')).map((f) => {
    const metaFile = path.join(jobs.AUDIO_DIR, f + '.json');
    return { name: f, url: `/api/audio/${encodeURIComponent(f)}`, ...(fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8').replace(/^\uFEFF/, '')) : {}) };
  }).sort((a, b) => (b.created || 0) - (a.created || 0));
  res.json(list);
});
app.get('/api/audio/:name', (req, res) => res.sendFile(path.join(jobs.AUDIO_DIR, path.basename(req.params.name))));

// ---------------------------------------------------------------- project
app.post('/api/p/:id/open', wrap(async (req, res) => {
  const p = P(req);
  await p.prepare();
  lib.touchRecent(p.id);
  const s = p.summary();
  s.entry = { ...s.entry, favorite: lib.user.favorites.includes(p.id), thumb: fs.existsSync(path.join(THUMB_DIR, `${p.id}.png`)) ? 1 : 0 };
  res.json(s);
}));
app.get('/api/p/:id/project', wrap(async (req, res) => { const p = P(req); await p.prepare(); res.json(p.summary()); }));
app.put('/api/p/:id/settings', wrap(async (req, res) => {
  const p = P(req);
  const prevAtlases = JSON.stringify(p.ws.settings.atlases || []);
  Object.assign(p.ws.settings, req.body || {});
  p.saveWs();
  if (JSON.stringify(p.ws.settings.atlases || []) !== prevAtlases) { p.resetTextures(); await p.prepare(); }
  res.json({ ok: true });
}));
app.get('/api/p/:id/skeleton', wrap(async (req, res) => {
  const p = P(req);
  if (p.editable) return res.json(p.effectiveJson());
  res.set('X-Spine-Format', p.entry.format).sendFile(p.entry.file);
}));
app.get('/api/p/:id/atlas', wrap(async (req, res) => { const p = P(req); await p.prepare(); res.type('text/plain').send(await p.atlasText()); }));
const TRANSPARENT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
app.get('/api/p/:id/img/*p', wrap(async (req, res) => {
  if (imageParam(req) === '__missing') return res.type('png').send(TRANSPARENT_PNG);
  const f = P(req).resolveImage(imageParam(req));
  if (!f) return res.status(404).end();
  res.set('Cache-Control', 'no-cache').sendFile(f);
}));
app.get('/api/p/:id/orig/*p', wrap(async (req, res) => {
  const f = P(req).originalFile(imageParam(req));
  if (!f) return res.status(404).end();
  res.sendFile(f);
}));
app.put('/api/p/:id/raw-png/*p', wrap(async (req, res) => {
  const p = P(req);
  await p.writeImage(imageParam(req), req.body);
  res.json({ ok: true, version: p.ws.versions[imageParam(req)] });
}));
app.post('/api/p/:id/revert', wrap(async (req, res) => { P(req).revertImage(req.body.image); res.json({ ok: true }); }));

app.post('/api/p/:id/bones', wrap(async (req, res) => {
  const p = P(req);
  for (const [name, v] of Object.entries(req.body.bones || {})) { if (v === null) delete p.ws.bones[name]; else p.ws.bones[name] = v; }
  p.saveWs();
  res.json({ ok: true });
}));
app.post('/api/p/:id/bones/reset', wrap(async (req, res) => { const p = P(req); p.ws.bones = {}; p.saveWs(); res.json({ ok: true }); }));

app.get('/api/p/:id/animations', wrap(async (req, res) => res.json(anim.animationInfo(P(req)))));
app.get('/api/p/:id/animations/:name', wrap(async (req, res) => res.json(P(req).effectiveJson().animations[req.params.name] || null)));
app.post('/api/p/:id/animations-fix-gait', wrap(async (req, res) => res.json({ fixed: anim.fixGait(P(req), req.body?.names) })));
app.put('/api/p/:id/animations/:name', wrap(async (req, res) => { anim.saveAnimation(P(req), req.params.name, req.body.data); res.json({ ok: true }); }));
app.delete('/api/p/:id/animations/:name', wrap(async (req, res) => { anim.saveAnimation(P(req), req.params.name, null); res.json({ ok: true }); }));

app.post('/api/p/:id/variants', wrap(async (req, res) => {
  const p = P(req);
  const { source, name, style, extra, seed, generate = true, images } = req.body;
  const v = p.createVariant(source, name, style);
  const list = generate ? v.images.filter((i) => !images || images.includes(i)) : [];
  const created = list.map((img) => jobs.restyleJob(p, { target: variantImage(name, img), style, extra, seed }).id);
  res.json({ variant: v, jobs: created });
}));
app.delete('/api/p/:id/variants/*p', wrap(async (req, res) => { P(req).deleteVariant([].concat(req.params.p).join('/')); res.json({ ok: true }); }));

app.post('/api/p/:id/jobs/restyle', wrap(async (req, res) => {
  const p = P(req);
  res.json({ jobs: (req.body.targets || [req.body.target]).map((t) => jobs.restyleJob(p, { ...req.body, target: t }).id) });
}));
app.post('/api/p/:id/jobs/design', wrap(async (req, res) => {
  const p = P(req);
  const { targets = [], count = 4, seed, ...rest } = req.body;
  const batch = Date.now().toString(36);
  const base = seed ?? Math.floor(Math.random() * 2 ** 40);
  // same seed per candidate index across parts, so a multi-part set stays consistent
  const ids = [];
  for (let i = 0; i < Math.min(8, count); i++) for (const t of targets) ids.push(jobs.designJob(p, { ...rest, target: t, seed: base + i * 7919, batch }).id);
  res.json({ jobs: ids, batch });
}));
app.post('/api/p/:id/design/refit', wrap(async (req, res) => res.json({ url: await jobs.refitCandidate(P(req), req.body) })));
app.post('/api/p/:id/equipment', wrap(async (req, res) => {
  const p = P(req);
  const picks = Object.fromEntries(Object.entries(req.body.picks || {}).map(([img, url]) => [img, path.join(jobs.GEN_DIR, path.basename(String(url).split('?')[0]))]));
  for (const f of Object.values(picks)) if (!fs.existsSync(f)) throw new Error('候选图已不存在，请重新生成');
  res.json(await p.saveEquipment({ ...req.body, picks }));
}));
app.post('/api/p/:id/jobs/removebg', wrap(async (req, res) => res.json({ job: jobs.removeBgJob(P(req), req.body).id })));
app.post('/api/p/:id/jobs/t2i', wrap(async (req, res) => res.json({ job: jobs.text2ImgJob(P(req), req.body).id })));
app.post('/api/p/:id/jobs/apply', wrap(async (req, res) => res.json({ job: jobs.applyGenToPart(P(req), req.body).id })));

app.post('/api/p/:id/godot/frames', (req, res) => {
  const { stage, anim: name, png, meta } = req.body;
  const dir = path.join(FRAMES_STAGE, path.basename(stage));
  if (meta) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta)); }
  if (png) fs.writeFileSync(path.join(dir, `${path.basename(name).replace(/[\\/:*?"<>|]/g, '_')}.png`), Buffer.from(png, 'base64'));
  res.json({ ok: true });
});
app.post('/api/p/:id/export', wrap(async (req, res) => res.json(await exportProject(P(req), req.body || {}))));

// ---------------------------------------------------------------- frontend
const dist = path.join(ROOT, 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(config.port, () => {
  console.log(`Spine 美术工作台: http://localhost:${config.port}`);
  if (!lib.scanStatus().scanned) lib.scan().then((i) => console.log(`素材库扫描完成：${i.entries.length} 个骨骼`));
});

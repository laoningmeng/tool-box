import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { convertWorkflow, loadWorkflowFile, setInputs, uploadImage, runPrompt, fetchOutput } from './comfy.js';
import { prepareForEdit, fitToOriginal, flattenWhite } from './imaging.js';
import { sourceImageOf } from './project.js';

export const GEN_DIR = path.join(config.dataDir, 'gen');
export const AUDIO_DIR = path.join(config.dataDir, 'audio');
fs.mkdirSync(GEN_DIR, { recursive: true });
fs.mkdirSync(AUDIO_DIR, { recursive: true });

const jobs = [];
let running = false;
const randSeed = () => Math.floor(Math.random() * 2 ** 47);

export function listJobs() { return jobs.slice(-200).map(({ run, ...j }) => j); }

export function enqueue(type, title, params, run, project) {
  const job = { id: crypto.randomUUID().slice(0, 8), type, title, params, project: project?.id, projectName: project?.entry.name, status: 'queued', progress: '', outputs: [], created: Date.now(), run };
  jobs.push(job);
  pump();
  return job;
}

export function cancelJob(id) {
  const j = jobs.find((x) => x.id === id);
  if (j && j.status === 'queued') j.status = 'canceled';
}

async function pump() {
  if (running) return;
  const job = jobs.find((j) => j.status === 'queued');
  if (!job) return;
  running = true;
  job.status = 'running';
  try {
    await job.run(job, (p) => { job.progress = p; });
    job.status = 'done';
    job.progress = '完成';
  } catch (e) {
    job.status = 'error';
    job.error = String(e.message || e);
  } finally {
    job.finished = Date.now();
    running = false;
    pump();
  }
}

function saveGen(job, tag, buf) {
  const name = `${job.id}_${tag}.png`;
  fs.writeFileSync(path.join(GEN_DIR, name), buf);
  job.outputs.push({ tag, url: `/api/gen/${name}` });
  return name;
}

async function runImageWorkflow(key, setup, report) {
  const api = await convertWorkflow(loadWorkflowFile(config.workflows[key]));
  await setup(api);
  const files = await runPrompt(api, report);
  const img = files.find((f) => f.kind === 'images');
  if (!img) throw new Error('工作流没有输出图片');
  return fetchOutput(img);
}

// --- workflow steps -------------------------------------------------------
export async function stepImg2Img(input, prompt, seed, report) {
  const name = await uploadImage(input, `wb_i2i_${Date.now()}.png`);
  return runImageWorkflow('i2i', (api) => {
    setInputs(api, 'LoadImage', { image: name });
    setInputs(api, 'TextEncodeQwenImage21', { prompt });
    setInputs(api, 'KSampler', { seed });
  }, (s) => report(`图生图 ${s}`));
}

export async function stepRemoveBg(input, seed, report) {
  const name = await uploadImage(await flattenWhite(input), `wb_rmbg_${Date.now()}.png`);
  return runImageWorkflow('removeBg', (api) => {
    setInputs(api, 'LoadImage', { image: name });
    setInputs(api, 'KSampler', { seed });
  }, (s) => report(`去背景(工作流) ${s}`));
}

export async function stepText2Img(prompt, width, height, seed, report) {
  return runImageWorkflow('t2i', (api) => {
    setInputs(api, 'CLIPTextEncode', { text: prompt });
    setInputs(api, 'EmptySD3LatentImage', { width, height });
    setInputs(api, 'KSampler', { seed });
  }, (s) => report(`文生图 ${s}`));
}

// --- job types ------------------------------------------------------------
export function buildRestylePrompt({ style, extra, part }) {
  return [
    `将图1中的游戏角色部件（${part}）重绘为「${style}」美术风格。`,
    '严格保持与原图完全一致的外轮廓、朝向、比例、构图和在画面中的位置，不要旋转、不要裁切、不要添加任何额外物体或角色身体，',
    '保持纯白色背景。',
    extra || '',
  ].join('');
}

export function restyleJob(project, { target, style, extra, seed }) {
  const src = sourceImageOf(target);
  const s = seed ?? randSeed();
  return enqueue('restyle', `风格化 ${target}`, { target, style, extra, seed: s }, async (job, report) => {
    const origFile = project.originalFile(src);
    if (!origFile) throw new Error(`找不到原始贴图 ${src}`);
    const input = await prepareForEdit(project.resolveImage(src) || origFile);
    saveGen(job, 'input', input);
    const styled = await stepImg2Img(input, buildRestylePrompt({ style, extra, part: src.split('/').pop() }), s, report);
    saveGen(job, 'styled', styled);
    const cut = await stepRemoveBg(styled, s, report);
    saveGen(job, 'nobg', cut);
    report('对齐到骨骼网格');
    const fitted = await fitToOriginal(cut, origFile, 'fill');
    saveGen(job, 'fitted', fitted);
    await project.writeImage(target, fitted);
  }, project);
}

export function removeBgJob(project, { target }) {
  return enqueue('removebg', `去背景 ${target}`, { target }, async (job, report) => {
    const file = project.resolveImage(target);
    const input = await prepareForEdit(file);
    const cut = await stepRemoveBg(input, randSeed(), report);
    saveGen(job, 'nobg', cut);
    const fitted = await fitToOriginal(cut, file, 'fill');
    saveGen(job, 'fitted', fitted);
    await project.writeImage(target, fitted);
  }, project);
}

export function text2ImgJob(project, { prompt, width = 1024, height = 1024, seed, removeBg = true, fitTo }) {
  const s = seed ?? randSeed();
  return enqueue('t2i', `文生图 ${prompt.slice(0, 24)}`, { prompt, width, height, seed: s, removeBg, fitTo }, async (job, report) => {
    let img = await stepText2Img(prompt, width, height, s, report);
    saveGen(job, 'raw', img);
    if (removeBg) { img = await stepRemoveBg(img, s, report); saveGen(job, 'nobg', img); }
    if (fitTo) {
      const fitted = await fitToOriginal(img, project.originalFile(sourceImageOf(fitTo)), 'contain');
      saveGen(job, 'fitted', fitted);
      await project.writeImage(fitTo, fitted);
    }
  }, project);
}

export function applyGenToPart(project, { gen, target, mode = 'contain' }) {
  return enqueue('apply', `应用到 ${target}`, { gen, target }, async () => {
    const buf = fs.readFileSync(path.join(GEN_DIR, path.basename(gen)));
    await project.writeImage(target, await fitToOriginal(buf, project.originalFile(sourceImageOf(target)), mode));
  }, project);
}

export function audioJob({ prompt, seconds = 5, seed }) {
  const s = seed ?? Math.floor(Math.random() * 4294967295);
  return enqueue('audio', `音效 ${prompt.slice(0, 24)}`, { prompt, seconds, seed: s }, async (job, report) => {
    const api = await convertWorkflow(loadWorkflowFile(config.workflows.t2a));
    setInputs(api, 'WooshSample', { prompt, seed: s, latent_frames: Math.round(seconds * 100) + 1 });
    const files = await runPrompt(api, (p) => report(`音效生成 ${p}`));
    const f = files.find((x) => x.kind === 'audio');
    if (!f) throw new Error('工作流没有输出音频');
    const buf = await fetchOutput(f);
    const name = `${Date.now()}_${prompt.replace(/[^\w\u4e00-\u9fa5]+/g, '_').slice(0, 30)}${path.extname(f.filename) || '.mp3'}`;
    fs.writeFileSync(path.join(AUDIO_DIR, name), buf);
    fs.writeFileSync(path.join(AUDIO_DIR, name + '.json'), JSON.stringify({ prompt, seconds, seed: s, created: Date.now() }));
    job.outputs.push({ tag: 'audio', url: `/api/audio/${encodeURIComponent(name)}` });
  });
}

// ---------------------------------------------------------------- equipment design (candidates only, nothing is written to the project)
export function buildDesignPrompt({ part, prompt, style }) {
  return [
    `将图1中的游戏角色部件（${part}）重新设计为：${prompt}。`,
    style ? `美术风格：${style}。` : '与原图保持相同的美术风格、描边和上色方式。',
    '保持与原图相同的朝向、角度、透视、握持/佩戴位置和大致尺寸比例，',
    '画面中只保留这一个部件，完整不裁切，不要角色身体、手或其他物体，纯白色背景。',
  ].join('');
}

export function designJob(project, { target, prompt, style, seed, mode = 'length', align = 'center', scale = 1, batch }) {
  const src = sourceImageOf(target);
  const s = seed ?? randSeed();
  return enqueue('design', `装备设计 ${src.split('/').pop()}：${prompt.slice(0, 20)}`, { target, prompt, style, seed: s, mode, align, scale, batch }, async (job, report) => {
    const origFile = project.originalFile(src);
    if (!origFile) throw new Error(`找不到原始贴图 ${src}`);
    const input = await prepareForEdit(origFile);
    const styled = await stepImg2Img(input, buildDesignPrompt({ part: src.split('/').pop(), prompt, style }), s, report);
    saveGen(job, 'styled', styled);
    const cut = await stepRemoveBg(styled, s, report);
    saveGen(job, 'nobg', cut);
    report('按原尺寸适配');
    const expand = project.editable;
    job.candidate = saveGen(job, 'candidate', await fitToOriginal(cut, origFile, mode, { align, scale, expand }));
  }, project);
}

export async function refitCandidate(project, { job: jobId, mode, align, scale }) {
  const j = jobs.find((x) => x.id === jobId);
  if (!j) throw new Error('任务不存在');
  const nobg = fs.readFileSync(path.join(GEN_DIR, `${j.id}_nobg.png`));
  const src = sourceImageOf(j.params.target);
  const buf = await fitToOriginal(nobg, project.originalFile(src), mode, { align, scale, expand: project.editable });
  const name = `${j.id}_candidate_${Date.now()}.png`;
  fs.writeFileSync(path.join(GEN_DIR, name), buf);
  return `/api/gen/${name}`;
}

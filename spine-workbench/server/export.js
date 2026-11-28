import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { exportGodot } from './godot.js';
import { packAtlas } from './atlas.js';

function runSpine(args, log) {
  return new Promise((resolve) => {
    log(`> Spine ${args.join(' ')}`);
    const p = spawn(config.spineExe, args, { windowsHide: true });
    let skipped = 0;
    const out = (d) => {
      for (const line of String(d).split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (/WindowsPreferences|JavaSoft|Nonessential unchecked|Welcome data|^\s*at |Licensed to|Esoteric|Launcher|Windows 1\d/.test(line)) { skipped++; continue; }
        log(line.trim());
      }
    };
    p.stdout.on('data', out);
    p.stderr.on('data', out);
    p.on('error', (e) => { log(`启动 Spine 失败: ${e.message}`); resolve(-1); });
    p.on('close', (code) => { if (skipped) log(`(省略 ${skipped} 行 Spine 提示信息)`); resolve(code); });
  });
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

// Self-contained runtime package: skeleton + repacked atlas (+ loose images, optional .spine project and Godot project).
export async function exportProject(project, { name, pack = true, images = true, makeSpine = false, godot }) {
  await project.prepare();
  const logs = [];
  const log = (s) => s && logs.push(s);
  const base = project.entry.name;
  const dir = path.join(config.dataDir, 'export', (name || `${base}_${stamp()}`).replace(/[\\/:*?"<>|]/g, '_'));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  const all = project.allImages().map((img) => [img, project.resolveImage(img)]).filter(([, f]) => f);
  if (images) {
    for (const [img, f] of all) {
      const out = path.join(dir, 'images', `${img}.png`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(f, out);
    }
    log(`图片：${all.length} 张 → images/`);
  }
  let skeletonFile;
  if (project.editable) {
    const j = project.effectiveJson();
    j.skeleton.images = './images/';
    j.skeleton.spine = '3.8.99';
    delete j.skeleton.sourceVersion;
    skeletonFile = path.join(dir, `${base}.json`);
    fs.writeFileSync(skeletonFile, JSON.stringify(j));
    log(`骨骼：${base}.json（Spine 3.8 格式，源版本 ${project.entry.version}）`);
  } else {
    skeletonFile = path.join(dir, path.basename(project.entry.file));
    fs.copyFileSync(project.entry.file, skeletonFile);
    log(`骨骼：${path.basename(skeletonFile)}（原始 ${project.entry.version} 文件）`);
  }
  if (pack) {
    const r = await packAtlas(all, dir, base);
    log(`图集：${base}.atlas，${r.pages} 页`);
  }
  if (makeSpine && project.editable && fs.existsSync(config.spineExe)) {
    const code = await runSpine(['-i', skeletonFile, '-o', path.join(dir, `${base}.spine`), '-r', base], log);
    log(code === 0 ? `已生成 ${base}.spine（Spine 3.8 工程）` : `导入 .spine 失败 (code ${code})`);
  }
  if (godot && (godot.skeleton || godot.framesStage)) {
    const g = await exportGodot(project, dir, godot);
    if (g.info.skeleton) log(`Godot Skeleton2D：${g.info.skeleton.bones} 骨骼，${g.info.skeleton.polygons} 个网格，${g.info.skeleton.skins} 套皮肤，${g.info.skeleton.animations} 个动作`);
    else if (godot.skeleton) log('Godot Skeleton2D：4.x 骨骼暂不支持转换，已跳过（序列帧可用）');
    if (g.info.frames) log(`Godot 序列帧：${g.info.frames.animations} 个动作，单帧 ${g.info.frames.frameW}×${g.info.frames.frameH}`);
    log(`Godot 4 工程：${g.dir}`);
  }
  return { dir, logs };
}

export function openFolder(dir) {
  spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
}

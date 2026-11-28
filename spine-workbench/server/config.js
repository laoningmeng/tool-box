import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(ROOT, 'workbench.config.json');

const defaults = {
  port: 5180,
  comfyUrl: 'http://127.0.0.1:8188',
  spineExe: 'D:\\software\\Spine pro 3.8.75\\Spine.com',
  godotExe: 'D:\\software\\Godot\\Godot_v4.7.2-stable_win64.exe',
  libraryRoots: [
    'D:\\BaiduNetdiskDownload\\spine',
    'C:\\Users\\15313\\Downloads\\S020-肉鸽换装-MiniFantasyCharacters',
  ],
  workflows: {
    t2i: 'C:\\Users\\15313\\Desktop\\工作流\\image_z_image_turbo.json',
    i2i: 'C:\\Users\\15313\\Desktop\\工作流\\three_side_image.json',
    removeBg: 'C:\\Users\\15313\\Desktop\\工作流\\remove_background_workflow.json',
    t2a: 'C:\\Users\\15313\\Desktop\\工作流\\text_to_audio.json',
  },
  stylePresets: [],
  dataDir: path.join(ROOT, 'data'),
};

const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : {};
// migrate the single-project config of earlier versions
if (saved.spineProject && !saved.libraryRoots) {
  saved.libraryRoots = [...defaults.libraryRoots];
  if (!saved.libraryRoots.some((r) => saved.spineProject.startsWith(r))) saved.libraryRoots.push(saved.spineProject);
}
delete saved.spineProject;

export const config = { ...defaults, ...saved, workflows: { ...defaults.workflows, ...(saved.workflows || {}) } };
export function saveConfig() {
  const { dataDir, ...rest } = config;
  fs.writeFileSync(file, JSON.stringify({ ...rest, dataDir }, null, 2));
}
saveConfig();
fs.mkdirSync(config.dataDir, { recursive: true });

export const EDITABLE_KEYS = ['comfyUrl', 'spineExe', 'godotExe', 'libraryRoots', 'workflows', 'stylePresets'];
export function updateConfig(patch) {
  for (const k of EDITABLE_KEYS) if (patch[k] !== undefined) config[k] = patch[k];
  saveConfig();
}

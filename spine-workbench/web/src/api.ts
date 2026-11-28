export interface Part {
  image: string; slot: string; attachment: string; type: string;
  width?: number; height?: number; uvs?: number[]; triangles?: number[]; hull?: number;
  edited: boolean; version: number; missing?: boolean;
}
export interface SkinInfo { name: string; variant: { source: string; style: string } | null; parts: Part[] }
export interface BoneInfo { name: string; parent?: string; x: number; y: number; rotation: number; scaleX: number; scaleY: number; edited: boolean }
export interface LibEntry {
  id: string; name: string; file: string; dir: string; rel: string; collection: string; folder: string;
  format: 'json' | 'skel'; version: string; runtime: '3.8' | '4.1'; size: number; favorite?: boolean; tags?: string[]; thumb?: number;
}
export interface Project {
  id: string; entry: LibEntry; runtime: '3.8' | '4.1'; editable: boolean; sourceVersion: string;
  atlas: { available: string[]; chosen: string[]; missing: string[] };
  bones: BoneInfo[]; animations: string[]; skins: SkinInfo[]; allParts: Part[];
  settings: { equip?: Record<string, string>; atlases?: string[]; animation?: string; background?: string };
}
export interface Job {
  id: string; type: string; title: string; status: 'queued' | 'running' | 'done' | 'error' | 'canceled'; project?: string; projectName?: string;
  progress: string; error?: string; candidate?: string; outputs: { tag: string; url: string }[]; params: Record<string, unknown>; created: number; finished?: number;
}
export interface Key { time?: number; angle?: number; x?: number; y?: number; curve?: number | 'stepped'; c2?: number; c3?: number; c4?: number }
export type TimelineType = 'rotate' | 'translate' | 'scale' | 'shear';
export interface AnimJson { bones?: Record<string, Partial<Record<TimelineType, Key[]>>>; [k: string]: unknown }
export interface AppConfig {
  comfyUrl: string; spineExe: string; godotExe: string; libraryRoots: string[];
  workflows: Record<'t2i' | 'i2i' | 'removeBg' | 't2a', string>; stylePresets: { label: string; value: string }[];
}
export interface Status { comfy: { online: boolean }; spineExe: boolean; godotExe: boolean; library: { scanning: boolean; progress: number; total: number; scanned: number } }

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j as T;
}

export const imgPath = (image: string) => image.split('/').map(encodeURIComponent).join('/');
export const pimg = (pid: string, image: string) => `/api/p/${pid}/img/${imgPath(image)}.png`;

export const api = {
  status: () => req<Status>('GET', '/api/status'),
  config: () => req<AppConfig>('GET', '/api/config'),
  saveConfig: (c: Partial<AppConfig>) => req('PUT', '/api/config', c),
  library: (q: Record<string, string | number | undefined>) => req<{ total: number; items: LibEntry[] }>('GET', `/api/library?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]))}`),
  facets: () => req<{ collections: Record<string, number>; versions: Record<string, number>; formats: Record<string, number> }>('GET', '/api/library/facets'),
  scan: () => req('POST', '/api/library/scan'),
  recent: () => req<LibEntry[]>('GET', '/api/library/recent'),
  favorite: (id: string, on: boolean) => req('POST', `/api/library/${id}/fav`, { on }),
  setTags: (id: string, tags: string[]) => req('PUT', `/api/library/${id}/tags`, { tags }),
  reveal: (id: string) => req('POST', `/api/library/${id}/reveal`),
  revealDir: (dir: string) => req('POST', '/api/reveal', { dir }),
  saveThumb: (id: string, blob: Blob) => fetch(`/api/thumb/${id}`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: blob }),
  jobs: (project?: string) => req<Job[]>('GET', `/api/jobs${project ? `?project=${project}` : ''}`),
  cancel: (id: string) => req('POST', `/api/jobs/${id}/cancel`),
  audio: (body: { prompt: string; seconds: number; seed?: number }) => req('POST', '/api/jobs/audio', body),
  audioList: () => req<{ name: string; url: string; prompt?: string; seconds?: number; created?: number }[]>('GET', '/api/audio'),
};

export function projectApi(pid: string) {
  const b = `/api/p/${pid}`;
  return {
    open: () => req<Project>('POST', `${b}/open`),
    project: () => req<Project>('GET', `${b}/project`),
    settings: (s: Partial<Project['settings']>) => req('PUT', `${b}/settings`, s),
    restyle: (body: { targets: string[]; style: string; extra?: string; seed?: number }) => req<{ jobs: string[] }>('POST', `${b}/jobs/restyle`, body),
    design: (body: { targets: string[]; prompt: string; style?: string; count: number; seed?: number; mode: 'length' | 'contain' | 'fill'; align: string; scale: number }) => req<{ jobs: string[]; batch: string }>('POST', `${b}/jobs/design`, body),
    refit: (body: { job: string; mode: string; align: string; scale: number }) => req<{ url: string }>('POST', `${b}/design/refit`, body),
    saveEquipment: (body: { source?: string; name?: string; picks: Record<string, string>; overwrite?: boolean }) => req<{ mode: string; name?: string }>('POST', `${b}/equipment`, body),
    removeBg: (target: string) => req('POST', `${b}/jobs/removebg`, { target }),
    t2i: (body: { prompt: string; width: number; height: number; seed?: number; removeBg: boolean; fitTo?: string }) => req('POST', `${b}/jobs/t2i`, body),
    apply: (gen: string, target: string, mode: 'contain' | 'fill') => req('POST', `${b}/jobs/apply`, { gen, target, mode }),
    createVariant: (body: { source: string; name: string; style: string; extra?: string; seed?: number; generate: boolean }) => req<{ jobs: string[] }>('POST', `${b}/variants`, body),
    deleteVariant: (name: string) => req('DELETE', `${b}/variants/${name.split('/').map(encodeURIComponent).join('/')}`),
    revert: (image: string) => req('POST', `${b}/revert`, { image }),
    saveBones: (bones: Record<string, Partial<BoneInfo> | null>) => req('POST', `${b}/bones`, { bones }),
    resetBones: () => req('POST', `${b}/bones/reset`),
    animations: () => req<{ name: string; duration: number; edited: boolean }[]>('GET', `${b}/animations`),
    animation: (name: string) => req<AnimJson | null>('GET', `${b}/animations/${encodeURIComponent(name)}`),
    saveAnimation: (name: string, data: AnimJson) => req('PUT', `${b}/animations/${encodeURIComponent(name)}`, { data }),
    revertAnimation: (name: string) => req('DELETE', `${b}/animations/${encodeURIComponent(name)}`),
    fixGait: (names?: string[]) => req<{ fixed: string[] }>('POST', `${b}/animations-fix-gait`, { names }),
    export: (body: { name?: string; pack: boolean; images: boolean; makeSpine: boolean; godot?: { skeleton: boolean; allSkins: boolean; equip: Record<string, string>; framesStage?: string } }) =>
      req<{ dir: string; logs: string[] }>('POST', `${b}/export`, body),
    frames: (body: unknown) => req('POST', `${b}/godot/frames`, body),
    img: (image: string, v = 0) => `${pimg(pid, image)}?v=${v}`,
    orig: (image: string) => `${b}/orig/${imgPath(image)}.png`,
    async saveImage(image: string, blob: Blob) {
      const r = await fetch(`${b}/raw-png/${imgPath(image)}.png`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: blob });
      if (!r.ok) throw new Error((await r.json()).error);
    },
  };
}
export type ProjectApi = ReturnType<typeof projectApi>;

export const STYLE_PRESETS = [
  { label: '原画风格保持(高清重绘)', value: '与原图相同的游戏美术风格，更高清、更精致的细节和描边' },
  { label: 'Q版卡通', value: 'Q版卡通手游风格，圆润造型，明亮饱和配色，清晰黑色描边' },
  { label: '像素风', value: '16-bit 复古像素艺术，清晰像素块，有限调色板' },
  { label: '日系赛璐璐', value: '日系动漫赛璐璐上色，干净线稿，两阶阴影' },
  { label: '暗黑哥特', value: '暗黑哥特奇幻，深色金属质感，暗红与黑色调，做旧磨损' },
  { label: '手绘水彩', value: '手绘水彩插画，柔和笔触，纸张纹理' },
  { label: '中国水墨国风', value: '中国国风水墨，工笔描线，朱红与金色点缀' },
  { label: '赛博朋克', value: '赛博朋克霓虹，金属与发光电路纹理，青色与品红配色' },
  { label: '3D 卡通渲染', value: '3D 卡通渲染风格，柔和体积光，类似手游角色' },
];

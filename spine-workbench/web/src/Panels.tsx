import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Button, Card, Checkbox, Empty, Flex, Image, Input, InputNumber, List, Pagination, Popconfirm, Progress, Select, Space, Switch, Tag,
  Tooltip, Typography, message,
} from 'antd';
import {
  EditOutlined, BgColorsOutlined, RollbackOutlined, ThunderboltOutlined, ScissorOutlined, DeleteOutlined, SoundOutlined,
  ExportOutlined, SaveOutlined, FolderOpenOutlined,
} from '@ant-design/icons';
import { api, STYLE_PRESETS, type BoneInfo, type Job, type Part, type Project, type ProjectApi } from './api';
import type { BoneSetup, SpineViewHandle } from './SpineView';

const checker: React.CSSProperties = {
  background: 'repeating-conic-gradient(#3a3a3a 0% 25%, #2a2a2a 0% 50%) 50% / 12px 12px',
  display: 'flex', alignItems: 'center', justifyContent: 'center', height: 96, borderRadius: 4, overflow: 'hidden',
};

export interface StyleState { style: string; extra: string; seed?: number }

export function StylePicker({ value, onChange, custom }: { value: StyleState; onChange: (v: StyleState) => void; custom: { label: string; value: string }[] }) {
  const options = [...custom.map((c) => ({ ...c, label: `★ ${c.label}` })), ...STYLE_PRESETS];
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Select style={{ width: '100%' }} value={options.some((o) => o.value === value.style) ? value.style : undefined} placeholder="选择风格预设"
        onChange={(style) => onChange({ ...value, style })} options={options}
        optionRender={(o) => <div><b>{o.label}</b><div style={{ fontSize: 11, opacity: 0.6, whiteSpace: 'normal' }}>{o.value}</div></div>} />
      <Input.TextArea rows={2} placeholder="风格描述（可直接改写，或在上方选预设）" value={value.style} onChange={(e) => onChange({ ...value, style: e.target.value })} />
      <Input placeholder="补充要求，如：金色描边、蓝色主色调" value={value.extra} onChange={(e) => onChange({ ...value, extra: e.target.value })} />
      <Space>种子 <InputNumber style={{ width: 180 }} placeholder="随机" value={value.seed} onChange={(v) => onChange({ ...value, seed: v ?? undefined })} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>同一皮肤用同一种子风格更统一</Typography.Text></Space>
    </Space>
  );
}

const PAGE = 24;
export function PartsPanel({ papi, project, scope, setScope, scopes, styleState, onEdit, onChanged }: {
  papi: ProjectApi; project: Project; scope: string; setScope: (s: string) => void; scopes: { label: string; value: string }[];
  styleState: StyleState; onEdit: (p: Part) => void; onChanged: () => void;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [onlyEdited, setOnlyEdited] = useState(false);
  const [page, setPage] = useState(1);
  const skin = project.skins.find((s) => s.name === scope);
  const all = scope === '__all' || !skin ? project.allParts : skin.parts;
  const parts = useMemo(() => all.filter((p) => (!filter || p.image.toLowerCase().includes(filter.toLowerCase()) || p.slot.toLowerCase().includes(filter.toLowerCase())) && (!onlyEdited || p.edited)), [all, filter, onlyEdited]);
  useEffect(() => { setSel([]); setPage(1); }, [scope, filter, onlyEdited]);
  const restyle = async (targets: string[]) => {
    if (!styleState.style.trim()) return message.warning('先选择或填写风格');
    await papi.restyle({ targets, ...styleState });
    message.success(`已加入队列：${targets.length} 个部件`);
    onChanged();
  };
  const pageItems = parts.slice((page - 1) * PAGE, page * PAGE);
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Flex gap={8}>
        <Select style={{ flex: 1 }} value={scope} onChange={setScope} options={scopes} showSearch />
        <Input allowClear placeholder="筛选部件" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 140 }} />
      </Flex>
      {skin?.variant && <Alert type="success" showIcon message={`AI 皮肤，来源 ${skin.variant.source}`} description={skin.variant.style} />}
      {!skin?.variant && <Typography.Text type="secondary" style={{ fontSize: 12 }}>改动写入工作区覆盖层，不修改原文件；同一贴图被多个皮肤共用时会一起改变，可先在「新皮肤」派生一套。</Typography.Text>}
      <Flex gap={8} wrap align="center">
        <Checkbox indeterminate={sel.length > 0 && sel.length < parts.length} checked={!!parts.length && sel.length === parts.length}
          onChange={(e) => setSel(e.target.checked ? parts.map((p) => p.image) : [])}>全选 ({parts.length})</Checkbox>
        <Checkbox checked={onlyEdited} onChange={(e) => setOnlyEdited(e.target.checked)}>只看已修改</Checkbox>
        <Button size="small" type="primary" icon={<ThunderboltOutlined />} disabled={!sel.length} onClick={() => restyle(sel)}>批量风格化 ({sel.length})</Button>
      </Flex>
      {!parts.length ? <Empty description="没有贴图" /> : <List grid={{ gutter: 8, column: 2 }} dataSource={pageItems} renderItem={(p) => (
        <List.Item>
          <Card size="small" styles={{ body: { padding: 8 } }}>
            <Checkbox style={{ position: 'absolute', zIndex: 2 }} checked={sel.includes(p.image)}
              onChange={(e) => setSel((s) => (e.target.checked ? [...s, p.image] : s.filter((x) => x !== p.image)))} />
            <Flex gap={4}>
              <Tooltip title="原图"><div style={{ ...checker, flex: 1 }}><img loading="lazy" src={papi.orig(p.image)} style={{ maxWidth: '100%', maxHeight: 90 }} /></div></Tooltip>
              <Tooltip title="当前"><div style={{ ...checker, flex: 1 }}><img loading="lazy" src={papi.img(p.image, p.version)} style={{ maxWidth: '100%', maxHeight: 90 }} /></div></Tooltip>
            </Flex>
            <div style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>
              {p.slot && <b>{p.slot} · </b>}{p.type} {p.edited ? <Tag color="green" style={{ marginLeft: 4 }}>已修改</Tag> : p.missing ? <Tag color="red">缺失</Tag> : <Tag>原始</Tag>}
              <div style={{ opacity: 0.6 }} title={p.image}>{p.image.split('/').slice(-2).join('/')}</div>
            </div>
            <Space size={2} style={{ marginTop: 4 }}>
              <Tooltip title="编辑（擦除/对齐/裁剪）"><Button size="small" icon={<EditOutlined />} onClick={() => onEdit(p)} disabled={p.missing} /></Tooltip>
              <Tooltip title="AI 风格化（图生图 → 工作流去背景 → 对齐原轮廓）"><Button size="small" icon={<ThunderboltOutlined />} onClick={() => restyle([p.image])} disabled={p.missing} /></Tooltip>
              <Tooltip title="用工作流去除背景"><Button size="small" icon={<ScissorOutlined />} onClick={async () => { await papi.removeBg(p.image); onChanged(); }} disabled={p.missing} /></Tooltip>
              <Popconfirm title="还原为原始素材？" onConfirm={async () => { await papi.revert(p.image); onChanged(); }}>
                <Tooltip title="还原"><Button size="small" icon={<RollbackOutlined />} disabled={!p.edited} /></Tooltip>
              </Popconfirm>
            </Space>
          </Card>
        </List.Item>
      )} />}
      <Flex justify="center"><Pagination size="small" current={page} pageSize={PAGE} total={parts.length} onChange={setPage} hideOnSinglePage showSizeChanger={false} /></Flex>
    </Space>
  );
}

export function VariantPanel({ papi, project, source, styleState, onCreated }: {
  papi: ProjectApi; project: Project; source?: string; styleState: StyleState; onCreated: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [generate, setGenerate] = useState(true);
  const [src, setSrc] = useState<string | undefined>(source);
  useEffect(() => { setSrc(source); }, [source]);
  const base = project.skins.find((s) => s.name === src);
  const origin = base?.variant ? base.variant.source : src;
  useEffect(() => { if (origin) setName(`${origin}_ai${project.skins.filter((s) => s.variant?.source === origin).length + 1}`); }, [origin, project.skins]);
  if (!project.editable) return <Alert type="warning" showIcon message="4.x 骨骼暂不支持派生新皮肤" description="可以在「素材」页直接风格化贴图；或在素材库中打开同名的 3.x 版本。" />;
  const originals = project.skins.filter((s) => !s.variant);
  const create = async () => {
    if (!origin) return;
    try {
      const r = await papi.createVariant({ source: origin, name, generate, ...styleState });
      message.success(`已创建皮肤 ${name}，${r.jobs.length} 个部件进入生成队列`);
      onCreated(name);
    } catch (e) { message.error(String(e)); }
  };
  const variants = project.skins.filter((s) => s.variant);
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
        以现有皮肤为模板派生新皮肤：复制全部附件/网格/权重，只替换贴图。每个部件按原尺寸、原轮廓位置回填，保证与骨骼完全适配。
      </Typography.Paragraph>
      <Select style={{ width: '100%' }} showSearch placeholder="模板皮肤" value={origin} onChange={setSrc}
        options={originals.map((s) => ({ label: `${s.name}（${s.parts.length} 张贴图）`, value: s.name }))} />
      <Input addonBefore="新皮肤名" value={name} onChange={(e) => setName(e.target.value)} />
      <Checkbox checked={generate} onChange={(e) => setGenerate(e.target.checked)}>立即用当前风格生成全部部件（{base?.parts.length ?? 0} 个）</Checkbox>
      <Button type="primary" icon={<BgColorsOutlined />} onClick={create} disabled={!name || !origin || (generate && !styleState.style)}>创建 AI 皮肤</Button>
      <Typography.Title level={5}>已有 AI 皮肤</Typography.Title>
      <List size="small" dataSource={variants} locale={{ emptyText: '暂无' }} renderItem={(v) => (
        <List.Item actions={[<Popconfirm key="d" title="删除此皮肤及其生成的贴图？" onConfirm={async () => { await papi.deleteVariant(v.name); onCreated(''); }}><Button size="small" danger icon={<DeleteOutlined />} /></Popconfirm>]}>
          <List.Item.Meta title={v.name} description={<span style={{ fontSize: 12 }}>{v.variant?.style}</span>} />
        </List.Item>
      )} />
    </Space>
  );
}

export function Text2ImgPanel({ papi, jobs, parts, onChanged }: { papi: ProjectApi; jobs: Job[]; parts: Part[]; onChanged: () => void }) {
  const [prompt, setPrompt] = useState('游戏道具，一把发光的蓝色魔法长剑，竖直摆放，完整物体，纯白背景，游戏美术素材');
  const [w, setW] = useState(768);
  const [h, setH] = useState(1024);
  const [rm, setRm] = useState(true);
  const [seed, setSeed] = useState<number>();
  const [target, setTarget] = useState<string>();
  const results = useMemo(() => jobs.filter((j) => j.type === 't2i').reverse(), [jobs]);
  const run = async (fitTo?: string) => {
    await papi.t2i({ prompt, width: w, height: h, seed, removeBg: rm, fitTo });
    message.success('已加入队列');
    onChanged();
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Input.TextArea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <Space wrap>
        宽 <InputNumber step={64} min={256} max={2048} value={w} onChange={(v) => setW(v ?? 1024)} />
        高 <InputNumber step={64} min={256} max={2048} value={h} onChange={(v) => setH(v ?? 1024)} />
        种子 <InputNumber placeholder="随机" value={seed} onChange={(v) => setSeed(v ?? undefined)} />
      </Space>
      <Checkbox checked={rm} onChange={(e) => setRm(e.target.checked)}>生成后用工作流去背景</Checkbox>
      <Select allowClear showSearch style={{ width: '100%' }} placeholder="（可选）直接适配到某个部件" value={target} onChange={setTarget}
        options={parts.map((p) => ({ label: `${p.slot ? p.slot + ' · ' : ''}${p.image}`, value: p.image }))} />
      <Space>
        <Button type="primary" onClick={() => run()}>生成候选</Button>
        <Button disabled={!target} onClick={() => run(target)}>生成并适配到部件</Button>
      </Space>
      <Typography.Title level={5}>结果</Typography.Title>
      <List grid={{ gutter: 8, column: 2 }} dataSource={results} locale={{ emptyText: '暂无' }} renderItem={(j) => {
        const out = j.outputs.find((o) => o.tag === 'nobg') || j.outputs.find((o) => o.tag === 'raw');
        return (
          <List.Item>
            <Card size="small" styles={{ body: { padding: 6 } }}>
              <div style={{ ...checker, height: 140 }}>
                {out ? <Image src={out.url} style={{ maxHeight: 136, maxWidth: '100%' }} /> : <Tag>{j.status} {j.progress}</Tag>}
              </div>
              <div style={{ fontSize: 11, opacity: 0.7, height: 32, overflow: 'hidden' }}>{String(j.params.prompt)}</div>
              {out && <Space size={2}>
                <Button size="small" disabled={!target} onClick={async () => { await papi.apply(out.url, target!, 'contain'); onChanged(); }}>适配(等比)</Button>
                <Button size="small" disabled={!target} onClick={async () => { await papi.apply(out.url, target!, 'fill'); onChanged(); }}>适配(拉伸)</Button>
              </Space>}
            </Card>
          </List.Item>
        );
      }} />
    </Space>
  );
}

export function BonePanel({ bones, selected, onSelect, boneEdit, setBoneEdit, live, onLiveChange, dirty, onSave, onResetAll, editable }: {
  bones: BoneInfo[]; selected?: string; onSelect: (b: string) => void; boneEdit: boolean; setBoneEdit: (v: boolean) => void;
  live: BoneSetup | null; onLiveChange: (v: BoneSetup) => void; dirty: Record<string, BoneSetup>; onSave: () => void; onResetAll: () => void; editable: boolean;
}) {
  if (!editable) return <Alert type="warning" showIcon message="4.x 骨骼暂不支持骨骼编辑" />;
  const field = (k: keyof BoneSetup, label: string, step: number) => (
    <Space key={k} style={{ width: '100%', justifyContent: 'space-between' }}>{label}
      <InputNumber style={{ width: 160 }} step={step} value={live?.[k]} disabled={!live} onChange={(v) => live && onLiveChange({ ...live, [k]: v ?? 0 })} />
    </Space>
  );
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space><Switch checked={boneEdit} onChange={setBoneEdit} /> 骨骼编辑模式（暂停动画，显示 setup pose，可在画布中拖拽骨骼）</Space>
      <Select showSearch style={{ width: '100%' }} placeholder="选择骨骼" value={selected} onChange={onSelect}
        options={bones.map((b) => ({ label: `${b.name}${b.parent ? `  ← ${b.parent}` : ''}${b.edited || dirty[b.name] ? '  ●' : ''}`, value: b.name }))} />
      {field('x', 'X', 0.5)}{field('y', 'Y', 0.5)}{field('rotation', '旋转', 1)}{field('scaleX', '缩放 X', 0.01)}{field('scaleY', '缩放 Y', 0.01)}
      <Space>
        <Button type="primary" icon={<SaveOutlined />} disabled={!Object.keys(dirty).length} onClick={onSave}>保存骨骼调整 ({Object.keys(dirty).length})</Button>
        <Popconfirm title="清除所有骨骼调整？" onConfirm={onResetAll}><Button danger>全部重置</Button></Popconfirm>
      </Space>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>调整的是骨骼 setup pose，所有动画会随之变化；导出时写入骨骼 JSON。</Typography.Paragraph>
    </Space>
  );
}

export function AudioPanel({ jobs }: { jobs: Job[] }) {
  const [prompt, setPrompt] = useState('sword slash whoosh');
  const [sec, setSec] = useState(2);
  const [seed, setSeed] = useState<number>();
  const [list, setList] = useState<Awaited<ReturnType<typeof api.audioList>>>([]);
  const doneCount = jobs.filter((j) => j.type === 'audio' && j.status === 'done').length;
  useEffect(() => { api.audioList().then(setList); }, [doneCount]);
  const pending = jobs.filter((j) => j.type === 'audio' && (j.status === 'queued' || j.status === 'running'));
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Input.TextArea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="英文描述效果更好，如 fireball explosion" />
      <Space>时长(秒) <InputNumber min={0.5} max={20} step={0.5} value={sec} onChange={(v) => setSec(v ?? 2)} />
        种子 <InputNumber placeholder="随机" value={seed} onChange={(v) => setSeed(v ?? undefined)} /></Space>
      <Space wrap>
        {['sword slash whoosh', 'arrow shot', 'fireball cast explosion', 'footsteps on grass', 'character hurt grunt', 'coin pickup', 'magic heal sparkle', 'monster roar'].map((t) =>
          <Tag key={t} style={{ cursor: 'pointer' }} onClick={() => setPrompt(t)}>{t}</Tag>)}
      </Space>
      <Button type="primary" icon={<SoundOutlined />} onClick={() => api.audio({ prompt, seconds: sec, seed }).then(() => message.success('已加入队列'))}>生成音效</Button>
      {pending.map((j) => <Tag key={j.id} color="processing">{j.title} {j.progress}</Tag>)}
      <List size="small" dataSource={list} locale={{ emptyText: '暂无' }} renderItem={(a) => (
        <List.Item>
          <div style={{ width: '100%' }}>
            <Flex justify="space-between"><span style={{ fontSize: 12 }}>{a.prompt ?? a.name} {a.seconds ? `· ${a.seconds}s` : ''}</span>
              <a href={a.url} download={a.name} style={{ fontSize: 12 }}>下载</a></Flex>
            <audio controls src={a.url} style={{ width: '100%', height: 32 }} />
          </div>
        </List.Item>
      )} />
    </Space>
  );
}

export function ExportPanel({ papi, project, spineOk, spineRef, equip, animations }: {
  papi: ProjectApi; project: Project; spineOk: boolean; spineRef: React.RefObject<SpineViewHandle | null>; equip: Record<string, string>; animations: string[];
}) {
  const [name, setName] = useState('');
  const [pack, setPack] = useState(true);
  const [images, setImages] = useState(true);
  const [mk, setMk] = useState(false);
  const [godot, setGodot] = useState(false);
  const [gSkel, setGSkel] = useState(true);
  const [allSkins, setAllSkins] = useState(false);
  const [gFrames, setGFrames] = useState(true);
  const [fps, setFps] = useState(15);
  const [scale, setScale] = useState(1);
  const [anims, setAnims] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>();
  const [res, setRes] = useState<{ dir: string; logs: string[] }>();
  const run = async () => {
    setBusy(true);
    try {
      let framesStage: string | undefined;
      if (godot && gFrames) {
        const list = anims.length ? anims : animations;
        const r = await spineRef.current!.bake({ animations: list, fps, scale }, (d, t) => setProgress(`烘焙序列帧 ${d}/${t}`));
        framesStage = `stage_${Date.now()}`;
        await papi.frames({ stage: framesStage, meta: { fps, scale, equip, frameW: r.frameW, frameH: r.frameH, originX: r.originX, originY: r.originY,
          animations: r.sheets.map((s) => ({ name: s.name, cols: s.cols, count: s.count })) } });
        for (const [i, s] of r.sheets.entries()) {
          setProgress(`上传图集 ${i + 1}/${r.sheets.length}`);
          await papi.frames({ stage: framesStage, anim: s.name, png: s.canvas.toDataURL('image/png').split(',')[1] });
        }
      }
      setProgress('导出工程…');
      setRes(await papi.export({ name: name || undefined, pack, images, makeSpine: mk,
        godot: godot ? { skeleton: gSkel && project.editable, allSkins, equip, framesStage } : undefined }));
    } catch (e) { message.error(String(e)); } finally { setBusy(false); setProgress(undefined); }
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
        导出可直接给运行时使用的包：骨骼（{project.editable ? 'Spine 3.8 JSON，含新皮肤/骨骼/动作修改' : `原始 ${project.sourceVersion} 文件`}）+ 用当前贴图重新打包的图集。
      </Typography.Paragraph>
      <Input addonBefore="导出名" placeholder={`${project.entry.name}_时间戳`} value={name} onChange={(e) => setName(e.target.value)} />
      <Checkbox checked={pack} onChange={(e) => setPack(e.target.checked)}>重新打包图集（.atlas + .png）</Checkbox>
      <Checkbox checked={images} onChange={(e) => setImages(e.target.checked)}>同时导出散图 images/（便于导入 Spine 编辑器）</Checkbox>
      <Checkbox disabled={!project.editable || !spineOk} checked={mk && project.editable} onChange={(e) => setMk(e.target.checked)}>
        生成 .spine 工程（Spine 3.8 CLI 导入{!spineOk ? '，未找到 Spine.com' : ''}）
      </Checkbox>
      <Card size="small" title={<Checkbox checked={godot} onChange={(e) => setGodot(e.target.checked)}>Godot 4 工程（godot/ 子目录）</Checkbox>}>
        <Space direction="vertical" style={{ width: '100%', opacity: godot ? 1 : 0.4 }}>
          <Checkbox disabled={!godot || !project.editable} checked={gSkel && project.editable} onChange={(e) => setGSkel(e.target.checked)}>
            Skeleton2D 骨骼转换（Bone2D + Polygon2D 蒙皮 + AnimationPlayer）{!project.editable && '——4.x 不支持'}
          </Checkbox>
          <Checkbox disabled={!godot || !gSkel || !project.editable} checked={allSkins} onChange={(e) => setAllSkins(e.target.checked)} style={{ marginLeft: 24 }}>
            包含全部皮肤（运行时 equip() 换装）
          </Checkbox>
          <Checkbox disabled={!godot} checked={gFrames} onChange={(e) => setGFrames(e.target.checked)}>烘焙序列帧（当前换装 → SpriteFrames + AnimatedSprite2D）</Checkbox>
          <Space wrap style={{ marginLeft: 24 }}>
            帧率 <InputNumber disabled={!godot || !gFrames} min={5} max={60} value={fps} onChange={(v) => setFps(v ?? 15)} />
            像素/单位 <InputNumber disabled={!godot || !gFrames} min={0.25} max={6} step={0.25} value={scale} onChange={(v) => setScale(v ?? 1)} />
          </Space>
          <Select disabled={!godot || !gFrames} mode="multiple" allowClear style={{ width: '100%' }} placeholder="烘焙的动作（留空 = 全部）"
            value={anims} onChange={setAnims} options={animations.map((a) => ({ label: a, value: a }))} />
        </Space>
      </Card>
      <Button type="primary" icon={<ExportOutlined />} loading={busy} onClick={run}>导出</Button>
      {progress && <Tag color="processing">{progress}</Tag>}
      {res && <Alert type="success" message={<Flex justify="space-between" gap={8}><span style={{ wordBreak: 'break-all' }}>{res.dir}</span>
        <Button size="small" icon={<FolderOpenOutlined />} onClick={() => api.revealDir(res.dir)}>打开</Button></Flex>}
        description={<pre style={{ fontSize: 11, whiteSpace: 'pre-wrap', maxHeight: 300, overflow: 'auto' }}>{res.logs.join('\n')}</pre>} />}
    </Space>
  );
}

export function JobsList({ jobs, onOpenProject }: { jobs: Job[]; onOpenProject?: (id: string) => void }) {
  const color = { queued: 'default', running: 'processing', done: 'success', error: 'error', canceled: 'warning' } as const;
  return (
    <List dataSource={[...jobs].reverse()} locale={{ emptyText: '没有任务' }} renderItem={(j) => (
      <List.Item actions={j.status === 'queued' ? [<Button key="c" size="small" onClick={() => api.cancel(j.id)}>取消</Button>] : []}>
        <div style={{ width: '100%' }}>
          <Space wrap><Tag color={color[j.status]}>{j.status}</Tag>
            {j.projectName && <Tag style={{ cursor: 'pointer' }} onClick={() => j.project && onOpenProject?.(j.project)}>{j.projectName}</Tag>}
            <span style={{ fontSize: 12, wordBreak: 'break-all' }}>{j.title}</span></Space>
          {j.status === 'running' && <><Progress percent={100} status="active" showInfo={false} size="small" /><div style={{ fontSize: 11, opacity: 0.7 }}>{j.progress}</div></>}
          {j.error && <div style={{ color: '#ff4d4f', fontSize: 12 }}>{j.error}</div>}
          {!!j.outputs.length && <Image.PreviewGroup><Flex gap={4} wrap style={{ marginTop: 4 }}>
            {j.outputs.filter((o) => o.tag !== 'audio').map((o) => <div key={o.url} style={{ ...checker, width: 64, height: 64 }}>
              <Image src={o.url} width={60} height={60} style={{ objectFit: 'contain' }} title={o.tag} /></div>)}
          </Flex></Image.PreviewGroup>}
        </div>
      </List.Item>
    )} />
  );
}

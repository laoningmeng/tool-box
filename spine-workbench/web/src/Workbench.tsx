import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Badge, Button, Card, ColorPicker, Descriptions, Drawer, Empty, Flex, Input, Layout, List, Select, Slider, Space, Spin, Switch, Tabs, Tag, Tooltip, Typography, message,
} from 'antd';
import {
  UnorderedListOutlined, ToolOutlined, MenuFoldOutlined, MenuUnfoldOutlined, PauseOutlined, CaretRightOutlined, ReloadOutlined, ArrowLeftOutlined, FolderOpenOutlined, CameraOutlined, AimOutlined, StarFilled, StarOutlined,
} from '@ant-design/icons';
import { api, projectApi, STYLE_PRESETS, type Job, type Part, type Project, type Status } from './api';
import SpineView, { type BoneSetup, type LoadedInfo, type SpineViewHandle } from './SpineView';
import ImageEditor from './ImageEditor';
import AnimationPanel from './AnimationPanel';
import EquipmentPanel from './EquipmentPanel';
import { AudioPanel, BonePanel, ExportPanel, JobsList, PartsPanel, StylePicker, Text2ImgPanel, VariantPanel, type StyleState } from './Panels';
import { pickIdle } from './spineLoader';

const groupOf = (n: string) => (n.includes('/') ? n.split('/')[0] : '皮肤');

function useWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => { const f = () => setW(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  return w;
}

// tools column on wide screens, drawer on narrow ones (kept mounted so panel state survives)
function ToolsPanel({ narrow, open, onClose, children }: { narrow: boolean; open: boolean; onClose: () => void; children: React.ReactNode }) {
  if (!narrow) return <Layout.Sider width={460} theme="light" style={{ overflow: 'auto', padding: '0 12px 12px' }}>{children}</Layout.Sider>;
  return <Drawer open={open} onClose={onClose} width={Math.min(480, window.innerWidth - 40)} forceRender styles={{ body: { paddingTop: 0 } }} mask={false}>{children}</Drawer>;
}

export default function Workbench({ pid, onBack, status, customStyles, onOpenProject }: {
  pid: string; onBack: () => void; status?: Status; customStyles: { label: string; value: string }[]; onOpenProject: (id: string) => void;
}) {
  const papi = useMemo(() => projectApi(pid), [pid]);
  const [project, setProject] = useState<Project>();
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<LoadedInfo>();
  const [reloadKey, setReloadKey] = useState(0);
  const [equip, setEquip] = useState<Record<string, string>>({});
  const [animation, setAnimation] = useState('');
  const [animFilter, setAnimFilter] = useState('');
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [showBones, setShowBones] = useState(false);
  const [bg, setBg] = useState(() => localStorage.getItem('wb.bg') || '#3b4252');
  const [boneEdit, setBoneEdit] = useState(false);
  const [selectedBone, setSelectedBone] = useState<string>();
  const [liveBone, setLiveBone] = useState<BoneSetup | null>(null);
  const [boneDirty, setBoneDirty] = useState<Record<string, BoneSetup>>({});
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [editing, setEditing] = useState<Part | null>(null);
  const [scope, setScope] = useState('');
  const [fav, setFav] = useState(false);
  const [styleState, setStyleState] = useState<StyleState>(() => JSON.parse(localStorage.getItem('wb.style') || 'null') || { style: STYLE_PRESETS[0].value, extra: '' });
  const spineRef = useRef<SpineViewHandle>(null);
  const versions = useRef<Map<string, number>>(new Map());
  const skinCount = useRef(-1);
  const thumbDone = useRef(false);
  const width = useWidth();
  const narrow = width < 1000;
  const [toolsOpen, setToolsOpen] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(window.innerWidth < 1300);

  const loadProject = useCallback(async (initial = false) => {
    try {
      const p = initial ? await papi.open() : await papi.project();
      for (const part of [...p.allParts, ...p.skins.flatMap((s) => s.parts)]) {
        const old = versions.current.get(part.image);
        if (old !== undefined && old !== part.version) spineRef.current?.refreshImage(part.image, part.version);
        versions.current.set(part.image, part.version);
      }
      if (skinCount.current >= 0 && skinCount.current !== p.skins.length) setReloadKey((k) => k + 1);
      skinCount.current = p.skins.length;
      setProject(p);
      if (initial) {
        setEquip(p.settings.equip || {});
        setFav(!!p.entry.favorite);
      }
    } catch (e) { setError(String((e as Error).message || e)); }
  }, [papi]);

  useEffect(() => { loadProject(true); }, [loadProject]);
  useEffect(() => { localStorage.setItem('wb.style', JSON.stringify(styleState)); }, [styleState]);
  useEffect(() => { localStorage.setItem('wb.bg', bg); }, [bg]);
  useEffect(() => {
    if (!project) return;
    const t = setTimeout(() => papi.settings({ equip, animation }), 500);
    return () => clearTimeout(t);
  }, [equip, animation, project, papi]);

  useEffect(() => {
    let lastDone = -1;
    const t = setInterval(async () => {
      const j = await api.jobs(pid).catch(() => null);
      if (!j) return;
      setJobs(j);
      const done = j.filter((x) => x.status === 'done' && x.project === pid).length;
      if (lastDone >= 0 && done !== lastDone) loadProject();
      lastDone = done;
    }, 1500);
    return () => clearInterval(t);
  }, [pid, loadProject]);

  const groups = useMemo(() => {
    const g: Record<string, string[]> = {};
    for (const s of info?.skins || []) if (s !== 'default') (g[groupOf(s)] ||= []).push(s);
    return g;
  }, [info]);
  const equipList = useMemo(() => Object.values(equip).filter((s) => s && info?.skins.includes(s)), [equip, info]);

  const onLoaded = (i: LoadedInfo) => {
    setInfo(i);
    setAnimation((a) => (a && i.animations.includes(a) ? a : (project?.settings.animation && i.animations.includes(project.settings.animation) ? project.settings.animation : pickIdle(i.animations))));
    setEquip((e) => {
      const g: Record<string, string[]> = {};
      for (const s of i.skins) if (s !== 'default') (g[groupOf(s)] ||= []).push(s);
      const next: Record<string, string> = {};
      for (const [k, list] of Object.entries(g)) next[k] = e[k] !== undefined && (e[k] === '' || list.includes(e[k])) ? e[k] : list[0];
      return next;
    });
    for (const [n, v] of Object.entries(boneDirty)) spineRef.current?.setBoneSetup(n, v);
  };
  const saveThumb = async (force = false) => {
    if (thumbDone.current && !force) return;
    thumbDone.current = true;
    const blob = await spineRef.current?.snapshot(256);
    if (blob) { await api.saveThumb(pid, blob); if (force) message.success('缩略图已更新'); }
  };

  useEffect(() => {
    if (selectedBone) setLiveBone(boneDirty[selectedBone] || spineRef.current?.getBoneSetup(selectedBone) || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBone, reloadKey]);
  const onBoneChange = (name: string, v: BoneSetup) => {
    spineRef.current?.setBoneSetup(name, v);
    setBoneDirty((d) => ({ ...d, [name]: v }));
    if (name === selectedBone) setLiveBone(v);
  };

  const scopes = useMemo(() => {
    if (!project) return [];
    const opts = [{ label: `全部贴图（${project.allParts.length}）`, value: '__all' }];
    const eq = new Set(equipList);
    const sorted = [...project.skins].filter((s) => s.parts.length).sort((a, b) => Number(eq.has(b.name)) - Number(eq.has(a.name)));
    for (const s of sorted) opts.push({ label: `${eq.has(s.name) ? '● ' : ''}${s.name}（${s.parts.length}）`, value: s.name });
    return opts;
  }, [project, equipList]);
  useEffect(() => {
    if (!project || (scope && scopes.some((s) => s.value === scope))) return;
    const first = equipList.find((s) => project.skins.find((k) => k.name === s)?.parts.length);
    setScope(first || (project.skins.find((s) => s.name === 'default' && s.parts.length) ? 'default' : '__all'));
  }, [project, scopes, scope, equipList]);
  const scopeParts = project ? (project.skins.find((s) => s.name === scope)?.parts || project.allParts) : [];
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
  const anims = (info?.animations || []).filter((a) => !animFilter || a.toLowerCase().includes(animFilter.toLowerCase()));

  if (error) return <Flex vertical align="center" justify="center" style={{ height: '100vh' }} gap={12}>
    <Alert type="error" showIcon message="项目打开失败" description={error} style={{ maxWidth: 600 }} />
    <Button onClick={onBack} icon={<ArrowLeftOutlined />}>返回素材库</Button>
  </Flex>;
  if (!project) return <Flex align="center" justify="center" style={{ height: '100vh' }}><Spin tip="正在准备贴图…" size="large"><div style={{ width: 200, height: 80 }} /></Spin></Flex>;

  return (
    <Layout style={{ height: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px', height: 52 }}>
        <Button icon={<ArrowLeftOutlined />} onClick={onBack}>素材库</Button>
        <Tooltip title={leftCollapsed ? '展开左侧栏' : '收起左侧栏'}><Button icon={leftCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={() => setLeftCollapsed((v) => !v)} /></Tooltip>
        <span style={{ cursor: 'pointer', fontSize: 18 }} onClick={async () => { await api.favorite(pid, !fav); setFav(!fav); }}>
          {fav ? <StarFilled style={{ color: '#fadb14' }} /> : <StarOutlined style={{ color: '#888' }} />}
        </span>
        <Typography.Title level={4} style={{ margin: 0, color: '#fff', whiteSpace: 'nowrap' }}>{project.entry.name}</Typography.Title>
        <Tag color={project.editable ? 'green' : 'purple'}>Spine {project.sourceVersion}{project.editable && !project.sourceVersion.startsWith('3.8') ? ' → 3.8' : ''}</Tag>
        <Tag>{project.entry.format}</Tag>
        <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: project.entry.file }}>{project.entry.rel}</Typography.Text>
        <Tooltip title="打开所在文件夹"><Button size="small" icon={<FolderOpenOutlined />} onClick={() => api.reveal(pid)} /></Tooltip>
        <div style={{ flex: 1 }} />
        <Tag color={status?.comfy.online ? 'green' : 'red'}>ComfyUI {status?.comfy.online ? '在线' : '离线'}</Tag>
        <Badge count={active}><Button icon={<UnorderedListOutlined />} onClick={() => setJobsOpen(true)}>任务</Button></Badge>
        {narrow && <Button type="primary" icon={<ToolOutlined />} onClick={() => setToolsOpen(true)}>工具面板</Button>}
      </Layout.Header>
      <Layout>
        <Layout.Sider width={250} collapsed={leftCollapsed} collapsedWidth={0} trigger={null} theme="light" style={{ overflow: 'auto', padding: leftCollapsed ? 0 : 12 }}>
          {Object.keys(groups).length > 0 && <>
            <Typography.Title level={5} style={{ marginTop: 0 }}>皮肤 / 换装</Typography.Title>
            <Space direction="vertical" style={{ width: '100%' }}>
              {Object.entries(groups).map(([g, list]) => (
                <div key={g}>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{g}（{list.length}）</Typography.Text>
                  <Select showSearch allowClear style={{ width: '100%' }} value={equip[g] || undefined} placeholder="无"
                    onChange={(v) => setEquip((e) => ({ ...e, [g]: v || '' }))}
                    options={[
                      { label: 'AI 皮肤', options: list.filter((s) => project.skins.find((k) => k.name === s)?.variant).map((s) => ({ label: g === '皮肤' ? s : s.slice(g.length + 1), value: s })) },
                      { label: '原始', options: list.filter((s) => !project.skins.find((k) => k.name === s)?.variant).map((s) => ({ label: g === '皮肤' ? s : s.slice(g.length + 1), value: s })) },
                    ].filter((x) => x.options.length)} />
                </div>
              ))}
            </Space>
          </>}
          <Flex justify="space-between" align="center" style={{ marginTop: 16 }}>
            <Typography.Title level={5} style={{ margin: 0 }}>动作（{info?.animations.length ?? 0}）</Typography.Title>
          </Flex>
          {(info?.animations.length ?? 0) > 8 && <Input size="small" allowClear placeholder="筛选动作" value={animFilter} onChange={(e) => setAnimFilter(e.target.value)} style={{ margin: '6px 0' }} />}
          {!info?.animations.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有动作" /> :
            <List size="small" dataSource={anims} style={{ maxHeight: 360, overflow: 'auto' }} renderItem={(a) => (
              <List.Item onClick={() => { setAnimation(a); setPlaying(true); }} style={{ cursor: 'pointer', padding: '3px 8px', borderRadius: 4,
                background: a === animation ? 'rgba(124,92,255,0.25)' : undefined }}>
                <Typography.Text ellipsis style={{ fontSize: 12 }}>{a}</Typography.Text>
              </List.Item>
            )} />}
          <Card size="small" title="项目信息" style={{ marginTop: 16 }}>
            <Descriptions size="small" column={1} items={[
              { label: '骨骼', children: info?.bones.length ?? '-' },
              { label: '插槽', children: info?.slots ?? '-' },
              { label: '皮肤', children: info?.skins.length ?? '-' },
              { label: '贴图', children: project.allParts.length },
            ]} />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>使用的图集</Typography.Text>
            <Select mode="multiple" size="small" style={{ width: '100%' }} value={project.atlas.chosen} placeholder={project.atlas.available.length ? '自动' : '无图集（散图）'}
              disabled={!project.atlas.available.length}
              options={project.atlas.available.map((a) => ({ label: a, value: a }))}
              onChange={async (v) => { await papi.settings({ atlases: v }); await loadProject(); setReloadKey((k) => k + 1); }} />
            {!!project.atlas.missing.length && <Alert style={{ marginTop: 8 }} type="warning" showIcon
              message={`缺失 ${project.atlas.missing.length} 张贴图`} description={<span style={{ fontSize: 11 }}>{project.atlas.missing.slice(0, 6).join('、')}{project.atlas.missing.length > 6 ? '…' : ''}</span>} />}
          </Card>
        </Layout.Sider>
        <Layout.Content style={{ display: 'flex', flexDirection: 'column', minWidth: 280 }}>
          <Flex gap={8} align="center" wrap style={{ padding: 8, background: '#141414' }}>
            <Button icon={playing ? <PauseOutlined /> : <CaretRightOutlined />} onClick={() => setPlaying(!playing)} disabled={boneEdit} />
            <Typography.Text ellipsis style={{ maxWidth: 180 }}>{animation || '（setup pose）'}</Typography.Text>
            <span>速度</span><Slider style={{ width: 90 }} min={0.1} max={2} step={0.1} value={speed} onChange={setSpeed} />
            <Switch size="small" checked={showBones} onChange={setShowBones} /> <span>骨骼</span>
            <ColorPicker value={bg} onChange={(c) => setBg(c.toHexString())} size="small" />
            <Tooltip title="重置视角（双击画布同效）"><Button icon={<AimOutlined />} onClick={() => spineRef.current?.resetView()} /></Tooltip>
            <Tooltip title="重载骨架"><Button icon={<ReloadOutlined />} onClick={() => setReloadKey((k) => k + 1)} /></Tooltip>
            <Tooltip title="用当前画面更新素材库缩略图"><Button icon={<CameraOutlined />} onClick={() => saveThumb(true)} /></Tooltip>
            {boneEdit && <Tag color="orange">骨骼编辑：左键拖骨骼点，右键平移，滚轮缩放</Tag>}
          </Flex>
          <div style={{ flex: 1, minHeight: 0 }}>
            <SpineView key={pid} ref={spineRef} pid={pid} runtime={project.runtime} reloadKey={reloadKey} equip={equipList} animation={animation} playing={playing} speed={speed}
              showBones={showBones} boneEdit={boneEdit} selectedBone={selectedBone} background={bg}
              onBonePick={setSelectedBone} onBoneMoved={onBoneChange} onLoaded={onLoaded}
              onTexturesReady={() => { if (!project.entry.thumb) setTimeout(() => saveThumb(), 400); }}
              onError={(e) => message.error(`预览失败：${e.message}`)} />
          </div>
        </Layout.Content>
        <ToolsPanel narrow={narrow} open={toolsOpen} onClose={() => setToolsOpen(false)}>
          <Tabs items={[
            {
              key: 'parts', label: '素材', children: <Space direction="vertical" style={{ width: '100%' }}>
                <Card size="small" title="风格设置"><StylePicker value={styleState} onChange={setStyleState} custom={customStyles} /></Card>
                <PartsPanel papi={papi} project={project} scope={scope} setScope={setScope} scopes={scopes} styleState={styleState} onEdit={setEditing} onChanged={() => loadProject()} />
              </Space>,
            },
            {
              key: 'equip', label: '装备', children: <EquipmentPanel papi={papi} project={project} jobs={jobs} spineRef={spineRef} skinName={scope} styleState={styleState}
                onSaved={async (n) => { await loadProject(); setReloadKey((k) => k + 1); if (n) setEquip((e) => ({ ...e, [groupOf(n)]: n })); }} />,
            },
            {
              key: 'variant', label: '新皮肤', children: <Space direction="vertical" style={{ width: '100%' }}>
                <Card size="small" title="风格设置"><StylePicker value={styleState} onChange={setStyleState} custom={customStyles} /></Card>
                <VariantPanel papi={papi} project={project} source={scope !== '__all' ? scope : project.skins[0]?.name} styleState={styleState}
                  onCreated={async (n) => { await loadProject(); setReloadKey((k) => k + 1); if (n) setEquip((e) => ({ ...e, [groupOf(n)]: n })); }} />
              </Space>,
            },
            { key: 't2i', label: '文生图', children: <Text2ImgPanel papi={papi} jobs={jobs} parts={scopeParts} onChanged={() => loadProject()} /> },
            {
              key: 'bones', label: '骨骼', children: <BonePanel editable={project.editable} bones={project.bones} selected={selectedBone} onSelect={setSelectedBone}
                boneEdit={boneEdit} setBoneEdit={(v) => { setBoneEdit(v); if (v) setShowBones(true); }}
                live={liveBone} onLiveChange={(v) => selectedBone && onBoneChange(selectedBone, v)} dirty={boneDirty}
                onSave={async () => { await papi.saveBones(boneDirty); setBoneDirty({}); message.success('骨骼已保存'); loadProject(); }}
                onResetAll={async () => { await papi.resetBones(); setBoneDirty({}); await loadProject(); setReloadKey((k) => k + 1); }} />,
            },
            {
              key: 'anim', label: '动作', children: project.editable
                ? <AnimationPanel api={papi} spineRef={spineRef} animation={animation} setAnimation={setAnimation} playing={playing} setPlaying={setPlaying} bones={info?.bones || []} />
                : <Alert type="warning" showIcon message="4.x 骨骼暂不支持关键帧编辑" />,
            },
            { key: 'audio', label: '音效', children: <AudioPanel jobs={jobs} /> },
            { key: 'export', label: '导出', children: <ExportPanel papi={papi} project={project} spineOk={!!status?.spineExe} spineRef={spineRef} equip={equip} animations={info?.animations || []} /> },
          ]} />
        </ToolsPanel>
      </Layout>
      <Drawer title="任务队列" width={480} open={jobsOpen} onClose={() => setJobsOpen(false)}><JobsList jobs={jobs} onOpenProject={onOpenProject} /></Drawer>
      <ImageEditor papi={papi} open={!!editing} part={editing} onClose={() => setEditing(null)} onSaved={() => loadProject()} />
    </Layout>
  );
}

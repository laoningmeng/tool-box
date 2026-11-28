import { useEffect, useMemo, useState, type RefObject } from 'react';
import { Alert, Button, Divider, Empty, Flex, InputNumber, Popconfirm, Select, Slider, Space, Tag, Tooltip, Typography, message } from 'antd';
import { CaretRightOutlined, PauseOutlined, PlusOutlined, DeleteOutlined, SaveOutlined, RollbackOutlined, ToolOutlined, CopyOutlined, StepBackwardOutlined, StepForwardOutlined } from '@ant-design/icons';
import type { AnimJson, Key, ProjectApi, TimelineType } from './api';
import type { SpineViewHandle } from './SpineView';

interface Props {
  api: ProjectApi;
  spineRef: RefObject<SpineViewHandle | null>;
  animation: string; setAnimation: (a: string) => void;
  playing: boolean; setPlaying: (p: boolean) => void;
  bones: string[];
}
interface Sel { bone: string; type: TimelineType; index: number }

const FPS = 30;
const r2 = (v: number) => Math.round(v * 100) / 100;
const valueNames = (t: TimelineType) => (t === 'rotate' ? ['angle'] : ['x', 'y']) as ('angle' | 'x' | 'y')[];
const TYPE_LABEL: Record<TimelineType, string> = { rotate: '旋转', translate: '位移', scale: '缩放', shear: '斜切' };
const durationOf = (a: AnimJson | null) => {
  let d = 0;
  for (const tls of Object.values(a?.bones || {})) for (const keys of Object.values(tls)) for (const k of keys || []) d = Math.max(d, k.time || 0);
  return d;
};
const curveKind = (k: Key) => (k.curve === 'stepped' ? 'stepped' : typeof k.curve === 'number' ? 'bezier' : 'linear');

function sampleKeys(keys: Key[], type: TimelineType, t: number): Record<string, number> {
  const def = type === 'scale' ? 1 : 0;
  const names = valueNames(type);
  const v = (k: Key, n: string) => (k[n as keyof Key] as number | undefined) ?? def;
  if (!keys.length) return Object.fromEntries(names.map((n) => [n, def]));
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1], ta = a.time || 0, tb = b.time || 0;
    if (t >= ta && t <= tb) { const p = a.curve === 'stepped' ? 0 : (t - ta) / (tb - ta || 1); return Object.fromEntries(names.map((n) => [n, v(a, n) + (v(b, n) - v(a, n)) * p])); }
  }
  const k = t < (keys[0].time || 0) ? keys[0] : keys[keys.length - 1];
  return Object.fromEntries(names.map((n) => [n, v(k, n)]));
}

export default function AnimationPanel({ api, spineRef, animation, setAnimation, playing, setPlaying, bones }: Props) {
  const [list, setList] = useState<{ name: string; duration: number; edited: boolean }[]>([]);
  const [data, setData] = useState<AnimJson | null>(null);
  const [dirty, setDirty] = useState(false);
  const [time, setTime] = useState(0);
  const [sel, setSel] = useState<Sel | null>(null);
  const [newBone, setNewBone] = useState<string>();
  const [newType, setNewType] = useState<TimelineType>('rotate');
  const [copyTo, setCopyTo] = useState<string>();
  const [copyPhase, setCopyPhase] = useState(0.5);

  const refreshList = () => api.animations().then(setList);
  useEffect(() => { refreshList(); }, []);
  useEffect(() => {
    setSel(null); setDirty(false);
    if (animation) api.animation(animation).then(setData);
  }, [animation]);

  const dur = useMemo(() => durationOf(data) || list.find((a) => a.name === animation)?.duration || 1, [data, list, animation]);

  // follow playback time
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setTime(r2(spineRef.current?.getTime() ?? 0)), 100);
    return () => clearInterval(t);
  }, [playing, spineRef]);

  const seek = (t: number) => {
    const v = Math.max(0, Math.min(dur, r2(t)));
    setPlaying(false);
    setTime(v);
    setTimeout(() => spineRef.current?.setTime(v), 0);
  };

  const update = (fn: (d: AnimJson) => void) => {
    if (!data) return;
    const d = structuredClone(data);
    fn(d);
    setData(d);
    setDirty(true);
    spineRef.current?.replaceAnimation(animation, d);
    if (!playing) setTimeout(() => spineRef.current?.setTime(time), 0);
  };
  const keysOf = (d: AnimJson, bone: string, type: TimelineType) => ((d.bones ||= {})[bone] ||= {})[type] ||= [];
  const sortKeys = (keys: Key[]) => keys.sort((a, b) => (a.time || 0) - (b.time || 0));

  const rows = useMemo(() => {
    const out: { bone: string; type: TimelineType; keys: Key[] }[] = [];
    for (const [bone, tls] of Object.entries(data?.bones || {})) for (const [type, keys] of Object.entries(tls)) if (keys?.length) out.push({ bone, type: type as TimelineType, keys });
    return out.sort((a, b) => a.bone.localeCompare(b.bone));
  }, [data]);
  const selKey = sel && data?.bones?.[sel.bone]?.[sel.type]?.[sel.index];

  const recordKey = (bone: string, type: TimelineType) => {
    const local = spineRef.current?.getBoneLocal(bone);
    if (!local) return;
    const k: Key = { time: time };
    if (type === 'rotate') k.angle = r2(local.rotation);
    else if (type === 'translate') { k.x = r2(local.x); k.y = r2(local.y); }
    else if (type === 'scale') { k.x = r2(local.scaleX); k.y = r2(local.scaleY); }
    else { k.x = 0; k.y = 0; }
    let index = 0;
    update((d) => {
      const keys = keysOf(d, bone, type);
      const i = keys.findIndex((x) => Math.abs((x.time || 0) - time) < 1e-3);
      if (i >= 0) keys[i] = { ...keys[i], ...k }; else keys.push(k);
      sortKeys(keys);
      index = keys.findIndex((x) => Math.abs((x.time || 0) - time) < 1e-3);
    });
    setSel({ bone, type, index });
  };

  const copyTrack = () => {
    if (!sel || !copyTo || !data) return;
    const src = data.bones?.[sel.bone]?.[sel.type] || [];
    const off = dur * copyPhase;
    update((d) => {
      let keys: Key[];
      if (!off) keys = structuredClone(src);
      else {
        const names = valueNames(sel.type);
        const edge = sampleKeys(src, sel.type, (dur - off + dur) % dur);
        keys = src.filter((k) => (k.time || 0) < dur - 1e-6).map((k) => ({ ...k, time: r2((((k.time || 0) + off) % dur)) }));
        sortKeys(keys);
        const e = (t: number): Key => ({ time: t, ...Object.fromEntries(names.map((n) => [n, r2(edge[n])])) });
        if (!keys.length || (keys[0].time || 0) > 1e-6) keys.unshift(e(0));
        keys.push(e(r2(dur)));
      }
      keysOf(d, copyTo, sel.type).splice(0, Infinity, ...keys);
    });
    message.success(`已复制到 ${copyTo}`);
  };

  const save = async () => {
    if (!data) return;
    await api.saveAnimation(animation, data);
    setDirty(false); refreshList();
    message.success('动作已保存');
  };
  const revert = async () => {
    await api.revertAnimation(animation);
    const d = await api.animation(animation);
    setData(d); setDirty(false); refreshList();
    if (d) spineRef.current?.replaceAnimation(animation, d);
  };
  const fixAll = async () => {
    const r = await api.fixGait();
    message.success(r.fixed.length ? `已修复：${r.fixed.join('、')}` : '没有需要修复的步态');
    refreshList();
    const d = await api.animation(animation);
    for (const n of r.fixed) { const a = await api.animation(n); if (a) spineRef.current?.replaceAnimation(n, a); }
    setData(d); setDirty(false);
  };

  const frameStep = 1 / FPS;
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Alert type="info" showIcon message="「修复步态」会在走/跑类动作中，为只有一侧有关键帧的左右腿骨骼补上相位差半周期的另一侧（两侧 IK 都静止的走路会生成交替步伐），可再逐帧微调。" />
      <Flex gap={8} wrap>
        <Select showSearch style={{ width: 200 }} value={animation} onChange={setAnimation}
          options={list.map((a) => ({ label: `${a.name}${a.edited ? ' ●' : ''}`, value: a.name }))} />
        <Tooltip title="为 Walk/Run 生成左右交替步伐"><Button icon={<ToolOutlined />} onClick={fixAll}>修复步态</Button></Tooltip>
        <Button type="primary" icon={<SaveOutlined />} disabled={!dirty} onClick={save}>保存</Button>
        <Popconfirm title="放弃对此动作的所有修改，恢复原始数据？" onConfirm={revert}>
          <Button icon={<RollbackOutlined />} disabled={!list.find((a) => a.name === animation)?.edited && !dirty}>还原</Button>
        </Popconfirm>
      </Flex>

      <Flex gap={6} align="center">
        <Button size="small" icon={<StepBackwardOutlined />} onClick={() => seek(time - frameStep)} />
        <Button size="small" icon={playing ? <PauseOutlined /> : <CaretRightOutlined />} onClick={() => setPlaying(!playing)} />
        <Button size="small" icon={<StepForwardOutlined />} onClick={() => seek(time + frameStep)} />
        <Slider style={{ flex: 1 }} min={0} max={dur} step={frameStep} value={time} onChange={seek} tooltip={{ formatter: (v) => `${v}s / 帧 ${Math.round((v || 0) * FPS)}` }} />
        <InputNumber size="small" style={{ width: 80 }} step={frameStep} min={0} max={dur} value={time} onChange={(v) => seek(v ?? 0)} />
        <span style={{ fontSize: 12, opacity: 0.6 }}>/ {r2(dur)}s</span>
      </Flex>

      {!data ? <Empty /> : (
        <div style={{ border: '1px solid #303030', borderRadius: 4, maxHeight: 280, overflow: 'auto' }}>
          {rows.map((row) => (
            <Flex key={row.bone + row.type} align="center" style={{ borderBottom: '1px solid #262626', height: 22 }}>
              <div style={{ width: 150, fontSize: 11, padding: '0 6px', overflow: 'hidden', whiteSpace: 'nowrap', cursor: 'pointer', color: sel?.bone === row.bone && sel.type === row.type ? '#9b87ff' : undefined }}
                onClick={() => setSel({ bone: row.bone, type: row.type, index: 0 })}>{row.bone} · {TYPE_LABEL[row.type]}</div>
              <div style={{ flex: 1, position: 'relative', height: '100%' }} onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                seek(((e.clientX - r.left) / r.width) * dur);
              }}>
                <div style={{ position: 'absolute', left: `${(time / dur) * 100}%`, top: 0, bottom: 0, width: 1, background: '#ff4d4f' }} />
                {row.keys.map((k, i) => {
                  const active = sel?.bone === row.bone && sel.type === row.type && sel.index === i;
                  return <div key={i} title={`${k.time || 0}s`} onClick={(e) => { e.stopPropagation(); setSel({ bone: row.bone, type: row.type, index: i }); seek(k.time || 0); }}
                    style={{ position: 'absolute', left: `calc(${((k.time || 0) / dur) * 100}% - 5px)`, top: 5, width: 10, height: 10, transform: 'rotate(45deg)', cursor: 'pointer',
                      background: active ? '#ffd666' : curveKind(k) === 'stepped' ? '#ff7a45' : '#7c5cff', border: '1px solid #000' }} />;
                })}
              </div>
            </Flex>
          ))}
        </div>
      )}

      {sel && selKey && (
        <>
          <Divider style={{ margin: '4px 0' }}>关键帧 · {sel.bone} · {TYPE_LABEL[sel.type]} #{sel.index + 1}</Divider>
          <Flex gap={8} wrap align="center">
            时间 <InputNumber size="small" step={frameStep} min={0} value={selKey.time || 0} style={{ width: 80 }}
              onChange={(v) => update((d) => { const keys = keysOf(d, sel.bone, sel.type); keys[sel.index].time = r2(v ?? 0); sortKeys(keys); })} />
            {valueNames(sel.type).map((n) => (
              <span key={n}>{n === 'angle' ? '角度' : n.toUpperCase()} <InputNumber size="small" step={sel.type === 'scale' ? 0.01 : 0.5} style={{ width: 90 }}
                value={(selKey[n] as number | undefined) ?? (sel.type === 'scale' ? 1 : 0)}
                onChange={(v) => update((d) => { keysOf(d, sel.bone, sel.type)[sel.index][n] = v ?? 0; })} /></span>
            ))}
            曲线 <Select size="small" style={{ width: 90 }} value={curveKind(selKey)} options={[{ label: '线性', value: 'linear' }, { label: '缓动', value: 'bezier' }, { label: '阶梯', value: 'stepped' }]}
              onChange={(c) => update((d) => {
                const k = keysOf(d, sel.bone, sel.type)[sel.index];
                delete k.curve; delete k.c2; delete k.c3; delete k.c4;
                if (c === 'stepped') k.curve = 'stepped'; else if (c === 'bezier') { k.curve = 0.33; k.c3 = 0.67; }
              })} />
            <Button size="small" danger icon={<DeleteOutlined />} onClick={() => { update((d) => { keysOf(d, sel.bone, sel.type).splice(sel.index, 1); }); setSel(null); }}>删除</Button>
          </Flex>
        </>
      )}

      <Divider style={{ margin: '4px 0' }}>添加关键帧</Divider>
      <Flex gap={8} wrap align="center">
        <Select showSearch size="small" style={{ width: 160 }} placeholder="骨骼" value={newBone ?? sel?.bone} onChange={setNewBone} options={bones.map((b) => ({ label: b, value: b }))} />
        <Select size="small" style={{ width: 80 }} value={newType} onChange={setNewType} options={(['rotate', 'translate', 'scale'] as TimelineType[]).map((t) => ({ label: TYPE_LABEL[t], value: t }))} />
        <Tooltip title="在当前时间按骨骼当前姿势插入/覆盖关键帧，再在上方修改数值">
          <Button size="small" icon={<PlusOutlined />} disabled={!(newBone ?? sel?.bone)} onClick={() => recordKey((newBone ?? sel?.bone)!, newType)}>在 {time}s 记录</Button>
        </Tooltip>
      </Flex>

      <Divider style={{ margin: '4px 0' }}>复制轨道（如左右腿交替）</Divider>
      <Flex gap={8} wrap align="center">
        <Tag>{sel ? `${sel.bone} · ${TYPE_LABEL[sel.type]}` : '先在时间轴选中一条轨道'}</Tag> →
        <Select showSearch size="small" style={{ width: 150 }} placeholder="目标骨骼" value={copyTo} onChange={setCopyTo} options={bones.map((b) => ({ label: b, value: b }))} />
        相位 <Select size="small" style={{ width: 110 }} value={copyPhase} onChange={setCopyPhase}
          options={[{ label: '同步 (0)', value: 0 }, { label: '错开 1/4', value: 0.25 }, { label: '错开半周期', value: 0.5 }]} />
        <Button size="small" icon={<CopyOutlined />} disabled={!sel || !copyTo} onClick={copyTrack}>复制</Button>
      </Flex>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
        时间轴：紫色=线性/缓动，橙色=阶梯，黄色=选中；点击轨道空白处跳转时间。修改实时生效于预览，保存后写入工作区，导出时进入 Character.json。
      </Typography.Paragraph>
    </Space>
  );
}

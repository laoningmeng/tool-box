import { useEffect, useMemo, useState, type RefObject } from 'react';
import { Alert, Button, Card, Checkbox, Empty, Flex, Image, Input, InputNumber, Progress, Radio, Segmented, Select, Slider, Space, Tag, Tooltip, Typography, message } from 'antd';
import { ExperimentOutlined, EyeOutlined, SaveOutlined, UndoOutlined, CheckCircleFilled } from '@ant-design/icons';
import type { Job, Part, Project, ProjectApi } from './api';
import type { SpineViewHandle } from './SpineView';
import type { StyleState } from './Panels';

const checker: React.CSSProperties = {
  background: 'repeating-conic-gradient(#3a3a3a 0% 25%, #2a2a2a 0% 50%) 50% / 12px 12px',
  display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4, overflow: 'hidden',
};

// quick ideas by what the part looks like (matched on slot / image names)
const IDEAS: [RegExp, string[]][] = [
  [/spear|lance|polearm|枪|矛/i, ['三叉戟，金属枪头带倒刺', '长柄战戟，月牙形刃', '火焰长枪，枪头燃烧', '冰晶长矛，半透明蓝色', '龙骨长枪，骨质枪身']],
  [/sword|blade|dagger|刀|剑/i, ['宽刃巨剑，符文刻纹', '弯刀，金色护手', '水晶短剑', '锯齿匕首', '武士刀']],
  [/axe|hammer|mace|斧|锤/i, ['双刃战斧', '雷电战锤', '尖刺流星锤', '石质巨锤']],
  [/bow|弓/i, ['精灵木弓，藤蔓缠绕', '金属复合弓', '骨弓，羽毛装饰']],
  [/staff|wand|杖/i, ['水晶法杖，顶端发光宝石', '骷髅法杖', '树枝法杖，嫩叶环绕']],
  [/shield|盾/i, ['圆形木盾，铁箍', '鸢形骑士盾，狮子纹章', '尖刺塔盾']],
  [/hair|发/i, ['双马尾', '短碎发', '长直发及腰', '丸子头', '莫西干', '卷发']],
  [/head|face|头|脸/i, ['戴眼罩的独眼', '尖耳精灵', '猫耳', '络腮胡大叔', '面具']],
  [/helm|hat|cap|盔|帽/i, ['尖顶巫师帽', '牛角头盔', '全封闭骑士盔', '皇冠']],
  [/leg|foot|shoe|boot|腿|脚|鞋/i, ['金属战靴', '皮质长靴', '草鞋', '带翅膀的靴子']],
  [/arm|hand|glove|臂|手/i, ['金属护臂', '皮革护腕', '尖刺拳套']],
  [/top|body|chest|torso|armor|cloak|身|甲|衣|披风/i, ['板甲胸甲，金色镶边', '皮甲，铆钉', '法师长袍，星纹', '链甲', '破旧披风']],
];
const ALIGN = [
  { label: '居中', value: 'center' }, { label: '底部', value: 'bottom' }, { label: '顶部', value: 'top' },
  { label: '左', value: 'left' }, { label: '右', value: 'right' },
];

export default function EquipmentPanel({ papi, project, jobs, spineRef, skinName, styleState, onSaved }: {
  papi: ProjectApi; project: Project; jobs: Job[]; spineRef: RefObject<SpineViewHandle | null>;
  skinName?: string; styleState: StyleState; onSaved: (skin?: string) => void;
}) {
  const [skin, setSkin] = useState<string | undefined>(skinName);
  const [targets, setTargets] = useState<string[]>([]);
  const [prompt, setPrompt] = useState('');
  const [useStyle, setUseStyle] = useState(false);
  const [count, setCount] = useState(4);
  const [mode, setMode] = useState<'length' | 'contain' | 'fill'>('length');
  const [align, setAlign] = useState('center');
  const [scale, setScale] = useState(1);
  const [batch, setBatch] = useState<string>();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [refits, setRefits] = useState<Record<string, string>>({});
  const [trying, setTrying] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [overwrite, setOverwrite] = useState(!project.editable);

  useEffect(() => { if (skinName && skinName !== '__all') setSkin(skinName); }, [skinName]);
  const skinInfo = project.skins.find((s) => s.name === skin);
  const base = skinInfo?.variant ? skinInfo.variant.source : skin;
  const parts: Part[] = (project.skins.find((s) => s.name === base)?.parts) || project.allParts;
  useEffect(() => { setTargets([]); setPicks({}); }, [base]);
  useEffect(() => {
    if (base) setName(`${base}_装备${project.skins.filter((s) => s.variant?.source === base).length + 1}`);
  }, [base, project.skins]);

  const ideas = useMemo(() => {
    const key = targets.join(' ');
    return IDEAS.filter(([re]) => re.test(key)).flatMap(([, list]) => list).slice(0, 10);
  }, [targets]);

  const batchJobs = jobs.filter((j) => j.type === 'design' && j.params.batch === batch);
  const byPart = useMemo(() => {
    const m: Record<string, Job[]> = {};
    for (const j of batchJobs) (m[String(j.params.target)] ||= []).push(j);
    return m;
  }, [batchJobs]);
  const done = batchJobs.filter((j) => j.status === 'done' || j.status === 'error').length;
  const urlOf = (j: Job) => refits[j.id] || (j.candidate ? `/api/gen/${j.candidate}` : undefined);

  const generate = async () => {
    if (!targets.length) return message.warning('先选择要替换的部件');
    if (!prompt.trim()) return message.warning('描述一下新装备的样子');
    const r = await papi.design({ targets, prompt, style: useStyle ? `${styleState.style} ${styleState.extra}`.trim() : undefined, count, mode, align, scale, seed: styleState.seed });
    setBatch(r.batch); setPicks({}); setRefits({});
    message.success(`已加入队列：${r.jobs.length} 个候选`);
  };
  const tryOn = (image: string, url: string | null) => {
    spineRef.current?.previewImage(image, url, parts.find((p) => p.image === image)?.version);
    setTrying((t) => { const n = { ...t }; if (url) n[image] = url; else delete n[image]; return n; });
  };
  const resetTry = () => { for (const img of Object.keys(trying)) tryOn(img, null); };
  const refitAll = async () => {
    const next: Record<string, string> = {};
    for (const j of batchJobs.filter((x) => x.status === 'done')) next[j.id] = (await papi.refit({ job: j.id, mode, align, scale })).url;
    setRefits(next);
    // keep picks / try-on pointing at the refitted versions
    setPicks((p) => Object.fromEntries(Object.entries(p).map(([img, url]) => {
      const j = batchJobs.find((x) => urlOf(x) === url || `/api/gen/${x.candidate}` === url);
      return [img, j ? next[j.id] || url : url];
    })));
    for (const [img] of Object.entries(trying)) { const url = picks[img]; const j = batchJobs.find((x) => urlOf(x) === url); if (j && next[j.id]) tryOn(img, next[j.id]); }
    message.success('已按新的适配参数重新排版');
  };
  const save = async () => {
    if (!Object.keys(picks).length) return message.warning('每个部件点选一个候选');
    try {
      const r = await papi.saveEquipment({ source: base, name, picks, overwrite });
      resetTry();
      message.success(r.mode === 'skin' ? `已保存为新装备皮肤 ${r.name}` : '已覆盖当前贴图');
      onSaved(r.mode === 'skin' ? r.name : undefined);
    } catch (e) { message.error(String((e as Error).message || e)); }
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
        以原部件为参考重新设计形状（同朝向、同透视），去背景后放回原部件的尺寸范围内，网格与骨骼不变。可在画布上试穿，满意后保存为新的装备皮肤。
      </Typography.Paragraph>
      <Select showSearch style={{ width: '100%' }} placeholder="基于哪套皮肤 / 装备" value={base}
        onChange={setSkin} options={project.skins.filter((s) => !s.variant && s.parts.length).map((s) => ({ label: `${s.name}（${s.parts.length}）`, value: s.name }))} />
      <Typography.Text strong>1. 选择要替换的部件</Typography.Text>
      {!parts.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> : (
        <Flex wrap gap={6}>
          {parts.map((p) => {
            const on = targets.includes(p.image);
            return (
              <Tooltip key={p.image} title={`${p.slot ? p.slot + ' · ' : ''}${p.image}`}>
                <div onClick={() => setTargets((t) => (on ? t.filter((x) => x !== p.image) : [...t, p.image]))}
                  style={{ ...checker, width: 64, height: 64, cursor: 'pointer', outline: on ? '2px solid #7c5cff' : '1px solid #333', position: 'relative' }}>
                  <img src={papi.orig(p.image)} style={{ maxWidth: 60, maxHeight: 60 }} />
                  {on && <CheckCircleFilled style={{ position: 'absolute', top: 2, right: 2, color: '#7c5cff' }} />}
                </div>
              </Tooltip>
            );
          })}
        </Flex>
      )}
      <Typography.Text strong>2. 描述新装备</Typography.Text>
      <Input.TextArea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="例如：三叉戟，金属枪头带倒刺 / 双马尾 / 牛角头盔 / 金属战靴" />
      {!!ideas.length && <Flex wrap gap={4}>{ideas.map((t) => <Tag key={t} style={{ cursor: 'pointer' }} onClick={() => setPrompt(t)}>{t}</Tag>)}</Flex>}
      <Checkbox checked={useStyle} onChange={(e) => setUseStyle(e.target.checked)}>同时应用「风格设置」里的美术风格（不勾选则沿用原图风格）</Checkbox>
      <Card size="small" title="尺寸适配">
        <Space direction="vertical" style={{ width: '100%' }}>
          <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)} options={[
            { label: '长度对齐（推荐：长度与原部件一致，宽度随新形状）', value: 'length' }, { label: '等比放入原部件范围', value: 'contain' }, { label: '拉伸贴满原轮廓', value: 'fill' }]} />
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>画布不够时会自动扩展：图片附件同步缩放尺寸；网格附件在保存时会按新图重建网格并插值骨骼权重，保证形状不被原轮廓裁切（试穿预览中网格部件仍按旧轮廓显示，保存后即完整）。</Typography.Text>
          <Flex align="center" gap={8}>对齐 <Segmented size="small" value={align} onChange={(v) => setAlign(v as string)} options={ALIGN} /></Flex>
          <Flex align="center" gap={8}>大小 <Slider style={{ flex: 1 }} min={0.5} max={1.3} step={0.05} value={scale} onChange={setScale} tooltip={{ formatter: (v) => `${Math.round((v || 1) * 100)}%` }} /></Flex>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>武器建议按握持端对齐（如枪柄在下选「底部」）；鞋子选「底部」保证踩地；发型/帽子选「底部」贴合头顶。大于 100% 时受原贴图画布限制。</Typography.Text>
        </Space>
      </Card>
      <Flex gap={8} align="center">
        候选数 <InputNumber min={1} max={8} value={count} onChange={(v) => setCount(v ?? 4)} style={{ width: 70 }} />
        <Button type="primary" icon={<ExperimentOutlined />} onClick={generate} disabled={!targets.length}>生成候选（{targets.length * count}）</Button>
      </Flex>

      {batch && <>
        <Typography.Text strong>3. 挑选 / 试穿</Typography.Text>
        <Progress percent={batchJobs.length ? Math.round((done / batchJobs.length) * 100) : 0} size="small" />
        <Flex gap={8}>
          <Button size="small" onClick={refitAll} disabled={!done}>用当前适配参数重排候选</Button>
          <Button size="small" icon={<UndoOutlined />} onClick={resetTry} disabled={!Object.keys(trying).length}>取消试穿</Button>
        </Flex>
        {Object.entries(byPart).map(([img, list]) => (
          <Card key={img} size="small" title={<span style={{ fontSize: 12 }}>{img}</span>}
            extra={picks[img] ? <Tag color="purple">已选</Tag> : <Tag>未选</Tag>}>
            <Flex wrap gap={6}>
              <div style={{ ...checker, width: 80, height: 80, outline: '1px dashed #666' }} title="原图">
                <img src={papi.orig(img)} style={{ maxWidth: 76, maxHeight: 76 }} />
              </div>
              {list.map((j) => {
                const url = urlOf(j);
                const sel = !!url && picks[img] === url;
                return (
                  <div key={j.id} style={{ width: 80 }}>
                    <div onClick={() => url && setPicks((p) => ({ ...p, [img]: url }))}
                      style={{ ...checker, width: 80, height: 80, cursor: url ? 'pointer' : 'default', outline: sel ? '2px solid #7c5cff' : '1px solid #333' }}>
                      {url ? <img src={url} style={{ maxWidth: 76, maxHeight: 76 }} />
                        : j.status === 'error' ? <Tooltip title={j.error}><Tag color="red">失败</Tag></Tooltip>
                          : <span style={{ fontSize: 10, opacity: 0.6, padding: 4, textAlign: 'center' }}>{j.status === 'queued' ? '排队中' : j.progress || '生成中'}</span>}
                    </div>
                    {url && <Flex gap={2} justify="center" style={{ marginTop: 2 }}>
                      <Tooltip title="在画布上试穿"><Button size="small" type={trying[img] === url ? 'primary' : 'default'} icon={<EyeOutlined />}
                        onClick={() => { tryOn(img, trying[img] === url ? null : url); setPicks((p) => ({ ...p, [img]: url })); }} /></Tooltip>
                      <Image src={`/api/gen/${j.id}_styled.png`} width={24} height={24} style={{ objectFit: 'cover', borderRadius: 3 }} title="生成原图" />
                    </Flex>}
                  </div>
                );
              })}
            </Flex>
          </Card>
        ))}
        <Typography.Text strong>4. 保存</Typography.Text>
        {project.editable
          ? <Radio.Group value={overwrite} onChange={(e) => setOverwrite(e.target.value)} options={[
            { label: '保存为新装备皮肤（推荐，原装备保留）', value: false }, { label: '覆盖当前贴图', value: true }]} />
          : <Alert type="info" showIcon message="4.x 骨骼会直接覆盖当前贴图（可随时还原）" />}
        {!overwrite && <Input addonBefore="装备名" value={name} onChange={(e) => setName(e.target.value)} />}
        <Button type="primary" icon={<SaveOutlined />} onClick={save} disabled={!Object.keys(picks).length || (!overwrite && !name)}>
          保存（{Object.keys(picks).length} 个部件）
        </Button>
      </>}
    </Space>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, InputNumber, Modal, Radio, Slider, Space, Tooltip, Typography, message } from 'antd';
import { UndoOutlined, ScissorOutlined, SaveOutlined, ClearOutlined } from '@ant-design/icons';
import type { Part, ProjectApi } from './api';

interface Props { papi: ProjectApi; open: boolean; part: Part | null; onClose: () => void; onSaved: (image: string) => void }
interface Xf { dx: number; dy: number; scale: number; rot: number; flipX: boolean }
const XF0: Xf = { dx: 0, dy: 0, scale: 1, rot: 0, flipX: false };

const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src;
});

export default function ImageEditor({ papi, open, part, onClose, onSaved }: Props) {
  const view = useRef<HTMLCanvasElement>(null);
  const work = useRef(document.createElement('canvas'));
  const mask = useRef(document.createElement('canvas'));
  const imgs = useRef<{ base?: HTMLImageElement; orig?: HTMLImageElement }>({});
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(6);
  const [tool, setTool] = useState<'erase' | 'restore' | 'none'>('erase');
  const [brush, setBrush] = useState(4);
  const [xf, setXf] = useState<Xf>(XF0);
  const [ghost, setGhost] = useState(true);
  const [mesh, setMesh] = useState(true);
  const [dilate, setDilate] = useState(1);
  const [saving, setSaving] = useState(false);
  const undo = useRef<{ mask: ImageData; xf: Xf }[]>([]);
  const cursor = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open || !part) return;
    (async () => {
      const [base, orig] = await Promise.all([loadImg(papi.img(part.image, part.version) + '&t=' + Date.now()), loadImg(papi.orig(part.image))]);
      imgs.current = { base, orig };
      const w = orig.width, h = orig.height;
      for (const c of [work.current, mask.current]) { c.width = w; c.height = h; }
      const m = mask.current.getContext('2d')!;
      m.fillStyle = '#fff'; m.fillRect(0, 0, w, h);
      undo.current = [];
      setXf(XF0);
      setSize({ w, h });
      setZoom(Math.max(1, Math.min(12, Math.floor(560 / Math.max(w, h)))));
    })();
  }, [open, part, papi]);

  const compose = useCallback(() => {
    const { base } = imgs.current;
    if (!base || !size.w) return;
    const c = work.current.getContext('2d')!;
    c.save();
    c.clearRect(0, 0, size.w, size.h);
    c.translate(size.w / 2 + xf.dx, size.h / 2 + xf.dy);
    c.rotate((xf.rot * Math.PI) / 180);
    c.scale(xf.scale * (xf.flipX ? -1 : 1), xf.scale);
    c.drawImage(base, -base.width / 2, -base.height / 2);
    c.restore();
    c.save();
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(mask.current, 0, 0);
    c.restore();
  }, [size, xf]);

  const draw = useCallback(() => {
    const cv = view.current;
    const { orig } = imgs.current;
    if (!cv || !orig || !size.w) return;
    compose();
    cv.width = size.w * zoom; cv.height = size.h * zoom;
    const c = cv.getContext('2d')!;
    const cs = Math.max(8, zoom * 4);
    for (let y = 0; y < cv.height; y += cs) for (let x = 0; x < cv.width; x += cs) {
      c.fillStyle = ((x / cs + y / cs) & 1) ? '#3a3a3a' : '#2c2c2c'; c.fillRect(x, y, cs, cs);
    }
    c.imageSmoothingEnabled = false;
    if (ghost) { c.globalAlpha = 0.25; c.drawImage(orig, 0, 0, cv.width, cv.height); c.globalAlpha = 1; }
    c.drawImage(work.current, 0, 0, cv.width, cv.height);
    if (mesh && part?.uvs && part.triangles) {
      const u = part.uvs, t = part.triangles;
      c.strokeStyle = 'rgba(0,200,255,0.6)'; c.lineWidth = 1;
      c.beginPath();
      for (let i = 0; i < t.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const a = t[i + k], b = t[i + ((k + 1) % 3)];
          c.moveTo(u[a * 2] * cv.width, u[a * 2 + 1] * cv.height);
          c.lineTo(u[b * 2] * cv.width, u[b * 2 + 1] * cv.height);
        }
      }
      c.stroke();
      if (part.hull) {
        c.strokeStyle = 'rgba(255,200,0,0.9)'; c.lineWidth = 2; c.beginPath();
        for (let i = 0; i <= part.hull; i++) {
          const v = i % part.hull;
          const x = u[v * 2] * cv.width, y = u[v * 2 + 1] * cv.height;
          if (i) c.lineTo(x, y); else c.moveTo(x, y);
        }
        c.stroke();
      }
    } else if (mesh) {
      c.strokeStyle = 'rgba(255,200,0,0.9)'; c.lineWidth = 2; c.strokeRect(1, 1, cv.width - 2, cv.height - 2);
    }
    if (cursor.current && tool !== 'none') {
      c.strokeStyle = tool === 'erase' ? '#ff4d4f' : '#52c41a';
      c.beginPath(); c.arc(cursor.current.x * zoom, cursor.current.y * zoom, brush * zoom, 0, Math.PI * 2); c.stroke();
    }
  }, [compose, size, zoom, ghost, mesh, part, tool, brush]);

  useEffect(draw, [draw]);

  const pushUndo = () => {
    undo.current.push({ mask: mask.current.getContext('2d')!.getImageData(0, 0, size.w, size.h), xf });
    if (undo.current.length > 50) undo.current.shift();
  };
  const doUndo = () => {
    const u = undo.current.pop();
    if (!u) return;
    mask.current.getContext('2d')!.putImageData(u.mask, 0, 0);
    setXf(u.xf);
    draw();
  };

  const paintAt = (x: number, y: number) => {
    const m = mask.current.getContext('2d')!;
    m.save();
    m.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over';
    m.fillStyle = '#fff';
    m.beginPath(); m.arc(x, y, brush, 0, Math.PI * 2); m.fill();
    m.restore();
  };
  const painting = useRef(false);
  const evPos = (e: React.MouseEvent) => {
    const r = view.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };

  const clipToOriginal = () => {
    const { orig } = imgs.current;
    if (!orig) return;
    pushUndo();
    const d = document.createElement('canvas'); d.width = size.w; d.height = size.h;
    const dc = d.getContext('2d')!;
    for (let oy = -dilate; oy <= dilate; oy++) for (let ox = -dilate; ox <= dilate; ox++) {
      if (ox * ox + oy * oy <= dilate * dilate) dc.drawImage(orig, ox, oy);
    }
    const m = mask.current.getContext('2d')!;
    m.save(); m.globalCompositeOperation = 'destination-in'; m.drawImage(d, 0, 0); m.restore();
    draw();
  };
  const resetMask = () => {
    pushUndo();
    const m = mask.current.getContext('2d')!;
    m.fillStyle = '#fff'; m.fillRect(0, 0, size.w, size.h);
    draw();
  };

  const save = async () => {
    if (!part) return;
    setSaving(true);
    try {
      compose();
      const blob = await new Promise<Blob>((res) => work.current.toBlob((b) => res(b!), 'image/png'));
      await papi.saveImage(part.image, blob);
      message.success('已保存');
      onSaved(part.image);
    } catch (e) { message.error(String(e)); } finally { setSaving(false); }
  };

  const setX = (k: keyof Xf, v: number | boolean) => setXf((o) => ({ ...o, [k]: v }));

  return (
    <Modal open={open} onCancel={onClose} width={1100} title={`编辑素材：${part?.image ?? ''}（${size.w}×${size.h}）`}
      footer={<Space>
        <Button icon={<UndoOutlined />} onClick={doUndo}>撤销</Button>
        <Button onClick={onClose}>关闭</Button>
        <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>保存到素材</Button>
      </Space>}>
      <div style={{ display: 'flex', gap: 16 }}>
        <div style={{ flex: 1, overflow: 'auto', maxHeight: '70vh', background: '#1f1f1f', padding: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <canvas ref={view} style={{ cursor: tool === 'none' ? 'default' : 'none' }}
            onMouseDown={(e) => { if (tool === 'none') return; pushUndo(); painting.current = true; const p = evPos(e); paintAt(p.x, p.y); draw(); }}
            onMouseMove={(e) => { const p = evPos(e); cursor.current = p; if (painting.current) paintAt(p.x, p.y); draw(); }}
            onMouseUp={() => { painting.current = false; }}
            onMouseLeave={() => { painting.current = false; cursor.current = null; draw(); }} />
        </div>
        <div style={{ width: 300 }}>
          <Typography.Title level={5}>画笔</Typography.Title>
          <Radio.Group value={tool} onChange={(e) => setTool(e.target.value)} optionType="button" buttonStyle="solid"
            options={[{ label: '橡皮擦', value: 'erase' }, { label: '恢复', value: 'restore' }, { label: '无', value: 'none' }]} />
          <div>笔刷大小 <Slider min={1} max={40} value={brush} onChange={setBrush} /></div>
          <Space wrap>
            <Tooltip title="把超出原始部件轮廓的像素去掉，保证不会溢出到其他部件/网格外">
              <Button icon={<ScissorOutlined />} onClick={clipToOriginal}>按原轮廓裁剪</Button>
            </Tooltip>
            扩展 <InputNumber min={0} max={8} value={dilate} onChange={(v) => setDilate(v ?? 0)} style={{ width: 60 }} /> px
            <Button icon={<ClearOutlined />} onClick={resetMask}>清空擦除</Button>
          </Space>
          <Typography.Title level={5} style={{ marginTop: 16 }}>对齐 / 变换</Typography.Title>
          <div>X 偏移 <Slider min={-size.w} max={size.w} step={0.5} value={xf.dx} onChange={(v) => setX('dx', v)} /></div>
          <div>Y 偏移 <Slider min={-size.h} max={size.h} step={0.5} value={xf.dy} onChange={(v) => setX('dy', v)} /></div>
          <div>缩放 <Slider min={0.3} max={2} step={0.01} value={xf.scale} onChange={(v) => setX('scale', v)} /></div>
          <div>旋转 <Slider min={-180} max={180} value={xf.rot} onChange={(v) => setX('rot', v)} /></div>
          <Space>
            <Checkbox checked={xf.flipX} onChange={(e) => setX('flipX', e.target.checked)}>水平翻转</Checkbox>
            <Button size="small" onClick={() => { pushUndo(); setXf(XF0); }}>重置变换</Button>
          </Space>
          <Typography.Title level={5} style={{ marginTop: 16 }}>显示</Typography.Title>
          <Space direction="vertical">
            <Checkbox checked={ghost} onChange={(e) => setGhost(e.target.checked)}>原图半透明叠加</Checkbox>
            <Checkbox checked={mesh} onChange={(e) => setMesh(e.target.checked)}>显示网格 / 外框（黄色=Spine 网格外轮廓）</Checkbox>
            <div>缩放 <Slider min={1} max={16} value={zoom} onChange={setZoom} /></div>
          </Space>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
            画布尺寸始终与原素材一致，网格 UV 不会失效；超出黄色外轮廓的像素在 Spine 中不会显示。
          </Typography.Paragraph>
        </div>
      </div>
    </Modal>
  );
}

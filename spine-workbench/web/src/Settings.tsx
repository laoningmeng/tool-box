import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Space, Typography, message } from 'antd';
import { api, type AppConfig } from './api';

export default function Settings({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    api.config().then((c) => form.setFieldsValue({
      ...c, libraryRoots: c.libraryRoots.join('\n'),
      stylePresets: (c.stylePresets || []).map((p) => `${p.label}|${p.value}`).join('\n'),
    }));
  }, [open, form]);
  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const prev = await api.config();
      const roots = String(v.libraryRoots || '').split(/\r?\n/).map((s: string) => s.trim()).filter(Boolean);
      const cfg: Partial<AppConfig> = {
        comfyUrl: v.comfyUrl, spineExe: v.spineExe, godotExe: v.godotExe, workflows: v.workflows, libraryRoots: roots,
        stylePresets: String(v.stylePresets || '').split(/\r?\n/).map((l: string) => l.split('|')).filter((p: string[]) => p[0]?.trim() && p[1]?.trim())
          .map((p: string[]) => ({ label: p[0].trim(), value: p.slice(1).join('|').trim() })),
      };
      await api.saveConfig(cfg);
      if (JSON.stringify(prev.libraryRoots) !== JSON.stringify(roots)) { await api.scan(); message.info('素材目录已变更，正在重新扫描'); }
      message.success('设置已保存');
      onSaved(); onClose();
    } catch (e) { message.error(String(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onCancel={onClose} title="设置" width={720} footer={<Space><Button onClick={onClose}>取消</Button><Button type="primary" loading={busy} onClick={save}>保存</Button></Space>}>
      <Form form={form} layout="vertical" size="small">
        <Form.Item label="素材目录（每行一个，递归扫描其中所有 .json / .skel 骨骼）" name="libraryRoots">
          <Input.TextArea rows={4} placeholder={'D:\\BaiduNetdiskDownload\\spine'} />
        </Form.Item>
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="支持 Spine 2.1 / 3.3–3.8 (JSON 与二进制) 以及 4.x。3.8 及以下会自动转换为 3.8 数据，可完整编辑；4.x 支持预览、贴图生成与序列帧导出。" />
        <Form.Item label="ComfyUI 地址" name="comfyUrl"><Input /></Form.Item>
        <Typography.Text strong>工作流（ComfyUI 界面导出的 JSON）</Typography.Text>
        <Form.Item label="文生图" name={['workflows', 't2i']}><Input /></Form.Item>
        <Form.Item label="图生图 / 风格化" name={['workflows', 'i2i']}><Input /></Form.Item>
        <Form.Item label="去除背景（必须走工作流）" name={['workflows', 'removeBg']}><Input /></Form.Item>
        <Form.Item label="音效生成" name={['workflows', 't2a']}><Input /></Form.Item>
        <Form.Item label="Spine 3.8 命令行 (Spine.com)，用于导出 .spine 工程" name="spineExe"><Input /></Form.Item>
        <Form.Item label="Godot 可执行文件（可选）" name="godotExe"><Input /></Form.Item>
        <Form.Item label="自定义风格预设（每行：名称|风格描述）" name="stylePresets">
          <Input.TextArea rows={3} placeholder="我的项目风格|厚涂奇幻，暖色调，金色描边" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

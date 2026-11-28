import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge, Button, Card, Dropdown, Empty, Flex, Input, Layout, List, Menu, Pagination, Progress, Segmented, Select, Space, Spin, Tag, Tooltip, Typography, message,
} from 'antd';
import {
  StarFilled, StarOutlined, FolderOpenOutlined, ReloadOutlined, PictureOutlined, SettingOutlined, AppstoreOutlined, BarsOutlined, HistoryOutlined, MoreOutlined,
} from '@ant-design/icons';
import { api, type LibEntry, type Status } from './api';
import { generateThumbs } from './thumbs';

const PAGE = 48;
const versionColor = (v: string) => (v.startsWith('4') ? 'purple' : v.startsWith('3.8') ? 'green' : v.startsWith('3') ? 'blue' : 'orange');
const fmtSize = (n: number) => (n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function Thumb({ e, h = 150 }: { e: LibEntry; h?: number }) {
  const [bad, setBad] = useState(false);
  return (
    <div style={{ height: h, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 6,
      background: 'repeating-conic-gradient(#2f2f38 0% 25%, #26262d 0% 50%) 50% / 16px 16px' }}>
      {e.thumb && !bad
        ? <img src={`/api/thumb/${e.id}?t=${e.thumb}`} onError={() => setBad(true)} style={{ maxWidth: '96%', maxHeight: h - 8, objectFit: 'contain' }} />
        : <PictureOutlined style={{ fontSize: 36, opacity: 0.25 }} />}
    </div>
  );
}

export default function Library({ onOpen, onSettings, status }: { onOpen: (e: LibEntry) => void; onSettings: () => void; status?: Status }) {
  const [q, setQ] = useState(() => sessionStorage.getItem('lib.q') || '');
  const [collection, setCollection] = useState<string | undefined>(() => sessionStorage.getItem('lib.col') || undefined);
  const [version, setVersion] = useState<string>();
  const [format, setFormat] = useState<string>();
  const [fav, setFav] = useState(false);
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('lib.view') as 'grid' | 'list') || 'grid');
  const [data, setData] = useState<{ total: number; items: LibEntry[] }>({ total: 0, items: [] });
  const [facets, setFacets] = useState<Awaited<ReturnType<typeof api.facets>>>();
  const [recent, setRecent] = useState<LibEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [thumbJob, setThumbJob] = useState<{ done: number; total: number; current?: string; failed: number } | null>(null);
  const stopRef = useRef({ stop: false });

  const params = useMemo(() => ({ q, collection, version, format, fav: fav ? 'true' : undefined }), [q, collection, version, format, fav]);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api.library({ ...params, offset: (page - 1) * PAGE, limit: PAGE })); } finally { setLoading(false); }
  }, [params, page]);

  useEffect(() => { sessionStorage.setItem('lib.q', q); sessionStorage.setItem('lib.col', collection || ''); setPage(1); }, [q, collection, version, format, fav]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);
  useEffect(() => { api.facets().then(setFacets); api.recent().then(setRecent); }, [status?.library.scanned]);
  useEffect(() => { localStorage.setItem('lib.view', view); }, [view]);

  const toggleFav = async (e: LibEntry) => {
    await api.favorite(e.id, !e.favorite);
    setData((d) => ({ ...d, items: d.items.map((x) => (x.id === e.id ? { ...x, favorite: !e.favorite } : x)) }));
  };
  const runThumbs = async (scope: 'page' | 'all') => {
    let list = data.items;
    if (scope === 'all') list = (await api.library({ ...params, offset: 0, limit: 100000 })).items;
    list = list.filter((e) => !e.thumb);
    if (!list.length) return message.info('当前范围内的缩略图都已生成');
    stopRef.current = { stop: false };
    let failed = 0;
    setThumbJob({ done: 0, total: list.length, failed: 0 });
    await generateThumbs(list, (done, total, cur, err) => {
      if (err) failed++;
      setThumbJob({ done, total, current: cur?.name, failed });
    }, stopRef.current);
    setThumbJob(null);
    message.success(`缩略图生成完成${failed ? `，${failed} 个失败` : ''}`);
    load();
  };

  const menu = (e: LibEntry) => ({
    items: [
      { key: 'open', label: '打开', onClick: () => onOpen(e) },
      { key: 'fav', label: e.favorite ? '取消收藏' : '收藏', onClick: () => toggleFav(e) },
      { key: 'dir', label: '打开所在文件夹', icon: <FolderOpenOutlined />, onClick: () => api.reveal(e.id) },
      { key: 'copy', label: '复制文件路径', onClick: () => navigator.clipboard.writeText(e.file).then(() => message.success('已复制')) },
    ],
  });
  const cols = Object.entries(facets?.collections || {}).sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'));

  return (
    <Layout style={{ height: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '0 16px', height: 52 }}>
        <Typography.Title level={4} style={{ margin: 0, color: '#fff', whiteSpace: 'nowrap' }}>Spine 美术工作台</Typography.Title>
        <Input.Search allowClear placeholder="搜索名称 / 路径 / 标签，空格分隔多个关键词" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 460 }} />
        <div style={{ flex: 1 }} />
        <Tag color={status?.comfy.online ? 'green' : 'red'}>ComfyUI {status?.comfy.online ? '在线' : '离线'}</Tag>
        <Tag color={status?.spineExe ? 'green' : 'default'}>Spine CLI</Tag>
        <Tooltip title="重新扫描素材目录"><Button icon={<ReloadOutlined spin={status?.library.scanning} />} onClick={() => api.scan().then(() => message.info('开始扫描'))}>扫描</Button></Tooltip>
        <Button icon={<SettingOutlined />} onClick={onSettings}>设置</Button>
      </Layout.Header>
      <Layout>
        <Layout.Sider width={250} theme="light" style={{ overflow: 'auto' }}>
          <Menu mode="inline" selectedKeys={[fav ? '__fav' : collection || '__all']} style={{ borderInlineEnd: 0 }}
            onClick={({ key }) => { if (key === '__fav') { setFav(true); setCollection(undefined); } else { setFav(false); setCollection(key === '__all' ? undefined : key); } }}
            items={[
              { key: '__all', icon: <AppstoreOutlined />, label: <Flex justify="space-between">全部 <Badge count={status?.library.total} overflowCount={99999} color="#555" /></Flex> },
              { key: '__fav', icon: <StarFilled style={{ color: '#fadb14' }} />, label: '收藏' },
              { type: 'divider' },
              ...cols.map(([c, n]) => ({ key: c, label: <Tooltip title={c} placement="right"><Flex justify="space-between" gap={6}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c}</span><span style={{ opacity: 0.5 }}>{n}</span></Flex></Tooltip> })),
            ]} />
          {!!recent.length && <div style={{ padding: '8px 12px' }}>
            <Typography.Text type="secondary"><HistoryOutlined /> 最近打开</Typography.Text>
            <List size="small" dataSource={recent.slice(0, 10)} renderItem={(e) => (
              <List.Item style={{ cursor: 'pointer', padding: '4px 0' }} onClick={() => onOpen(e)}>
                <Typography.Text ellipsis style={{ fontSize: 12 }}>{e.name}</Typography.Text>
              </List.Item>
            )} />
          </div>}
        </Layout.Sider>
        <Layout.Content style={{ padding: 16, overflow: 'auto' }}>
          {status?.library.scanning && <Card size="small" style={{ marginBottom: 12 }}><Spin size="small" /> 正在扫描素材目录… 已发现 {status.library.progress} 个骨骼</Card>}
          <Flex gap={8} wrap align="center" style={{ marginBottom: 12 }}>
            <Select allowClear placeholder="Spine 版本" style={{ width: 140 }} value={version} onChange={setVersion}
              options={Object.entries(facets?.versions || {}).sort().map(([v, n]) => ({ label: `${v}（${n}）`, value: v }))} />
            <Select allowClear placeholder="格式" style={{ width: 120 }} value={format} onChange={setFormat}
              options={Object.entries(facets?.formats || {}).map(([v, n]) => ({ label: `${v === 'skel' ? '二进制 .skel' : 'JSON'}（${n}）`, value: v }))} />
            <Typography.Text type="secondary">{data.total} 个结果</Typography.Text>
            <div style={{ flex: 1 }} />
            {thumbJob
              ? <Space><Progress percent={Math.round((thumbJob.done / thumbJob.total) * 100)} size="small" style={{ width: 180 }} />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{thumbJob.done}/{thumbJob.total} {thumbJob.current}</Typography.Text>
                <Button size="small" onClick={() => { stopRef.current.stop = true; }}>停止</Button></Space>
              : <Dropdown.Button icon={<MoreOutlined />} onClick={() => runThumbs('page')} menu={{ items: [{ key: 'all', label: '为当前筛选的全部结果生成', onClick: () => runThumbs('all') }] }}>
                <PictureOutlined /> 生成本页缩略图
              </Dropdown.Button>}
            <Segmented value={view} onChange={(v) => setView(v as 'grid' | 'list')} options={[{ value: 'grid', icon: <AppstoreOutlined /> }, { value: 'list', icon: <BarsOutlined /> }]} />
          </Flex>
          <Spin spinning={loading}>
            {!data.items.length ? <Empty description={status?.library.total ? '没有匹配的骨骼' : '素材库为空，请在「设置」中添加素材目录后扫描'} /> : view === 'grid' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 12 }}>
                {data.items.map((e) => (
                  <Dropdown key={e.id} trigger={['contextMenu']} menu={menu(e)}>
                    <Card hoverable size="small" styles={{ body: { padding: 8 } }} onClick={() => onOpen(e)}>
                      <div style={{ position: 'relative' }}>
                        <Thumb e={e} />
                        <span style={{ position: 'absolute', top: 4, right: 6, cursor: 'pointer', fontSize: 16 }} onClick={(ev) => { ev.stopPropagation(); toggleFav(e); }}>
                          {e.favorite ? <StarFilled style={{ color: '#fadb14' }} /> : <StarOutlined style={{ opacity: 0.5 }} />}
                        </span>
                      </div>
                      <Typography.Text strong ellipsis style={{ display: 'block', marginTop: 6 }} title={e.name}>{e.name}</Typography.Text>
                      <Typography.Text type="secondary" ellipsis style={{ display: 'block', fontSize: 11 }} title={e.rel}>{e.folder || e.collection}</Typography.Text>
                      <Space size={4} style={{ marginTop: 4 }}>
                        <Tag color={versionColor(e.version)} style={{ margin: 0 }}>{e.version}</Tag>
                        <Tag style={{ margin: 0 }}>{e.format}</Tag>
                      </Space>
                    </Card>
                  </Dropdown>
                ))}
              </div>
            ) : (
              <List dataSource={data.items} renderItem={(e) => (
                <List.Item style={{ cursor: 'pointer' }} onClick={() => onOpen(e)} actions={[
                  <span key="f" onClick={(ev) => { ev.stopPropagation(); toggleFav(e); }}>{e.favorite ? <StarFilled style={{ color: '#fadb14' }} /> : <StarOutlined />}</span>,
                  <Tooltip key="d" title="打开所在文件夹"><FolderOpenOutlined onClick={(ev) => { ev.stopPropagation(); api.reveal(e.id); }} /></Tooltip>,
                ]}>
                  <List.Item.Meta avatar={<div style={{ width: 64 }}><Thumb e={e} h={56} /></div>} title={e.name}
                    description={<span style={{ fontSize: 12 }}>{e.rel}</span>} />
                  <Space><Tag color={versionColor(e.version)}>{e.version}</Tag><Tag>{e.format}</Tag><span style={{ fontSize: 12, opacity: 0.6 }}>{fmtSize(e.size)}</span></Space>
                </List.Item>
              )} />
            )}
          </Spin>
          <Flex justify="center" style={{ marginTop: 16 }}>
            <Pagination current={page} pageSize={PAGE} total={data.total} showSizeChanger={false} onChange={setPage} hideOnSinglePage />
          </Flex>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

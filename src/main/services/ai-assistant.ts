import type {
  AiAssistInput,
  AiAssistResult,
  AiCustomNodeDraft,
  AiFlowDraft,
  GameFlowNodeType
} from '../../shared/types'
import { getDb } from '../store'
import { log } from '../logger'
import { llmChatWithMessages } from './llm'

/**
 * AI 流程助手：
 * - 把「可用组件目录 + 现有流程」塞进系统提示词，让模型给出可执行的搭建建议；
 * - 模型要搭流程 / 造组件时，回复里带一个 ```json 指令块，这里解析成结构化草案；
 * - 真正落库由渲染层调 saveFlow / saveCustomNode（走同一套 normalize / 校验）。
 */

interface NodeCatalogItem {
  type: GameFlowNodeType
  label: string
  desc: string
  /** 常用配置项说明（只写模型需要填的） */
  config?: string
}

const NODE_CATALOG: NodeCatalogItem[] = [
  { type: 'start', label: '开始', desc: '流程入口，每个流程只需要一个' },
  { type: 'task', label: '任务', desc: '通用任务 / 检查项', config: 'task（任务描述）' },
  {
    type: 'agent',
    label: 'Agent',
    desc: '把任务派给本机的编码 Agent（DeepSeek Harness / Codex / Claude Code / OpenCode / ZCode）',
    config: 'task（任务描述）；agentName 由用户在编辑器里选，AI 不要编造'
  },
  { type: 'approval', label: '人工确认', desc: '停下来等人工过一遍', config: 'note' },
  { type: 'condition', label: 'IF 判断', desc: '按条件走真 / 假分支，输出端口 true / false', config: 'expression、simulatedBranch(true|false)' },
  { type: 'loop', label: '循环', desc: '循环体重复 N 次，输出端口 body / next', config: 'loopCount(1-20)、expression' },
  { type: 'http', label: 'HTTP 请求', desc: '调用 REST 接口', config: 'method、url、headers(JSON 字符串)、body' },
  { type: 'mcp', label: 'MCP 调用', desc: '调用 MCP 服务 / 工具', config: 'server、tool、args(JSON)' },
  {
    type: 'comfy',
    label: 'ComfyUI 生成',
    desc: '跑 ComfyUI 工作流出图（本地或远程）',
    config: 'workflowId / workflowName（用户在编辑器里选）、task（提示词）、mode(local|remote)'
  },
  { type: 'batchcomfy', label: '批量处理', desc: '接抽帧 + 一个 ComfyUI 处理组件，逐张处理', config: 'batchOutputDir、batchPrefix、batchMaxFrames' },
  { type: 'llm', label: 'LLM 大模型', desc: '调用大模型做生成 / 分析', config: 'task（提示词）、system、model、temperature' },
  {
    type: 'ocr',
    label: 'OCR 识别',
    desc: '本地 Xiaomi-OCR 识别图片文字 / 表格 / 公式',
    config: 'ocrPreset(document|text|table|formula|kie)、ocrPrompt、ocrOutputDir'
  },
  { type: 'image', label: '图片加载', desc: '读一张图片（媒体库 / 本地文件 / URL）', config: 'imageKind(media|file|url)、imageRef' },
  { type: 'imagesave', label: '图片保存', desc: '汇总上游图片存到目录并传给下游', config: 'imageSaveDir、imageSavePrefix' },
  { type: 'upload', label: '文件上传', desc: '选本地文件，运行时复制到目录', config: 'files（用户在界面选，AI 留空）、targetDir' },
  { type: 'video', label: '视频', desc: '选视频预览 / 保存', config: 'videoKind(media|file|url)、videoRef' },
  {
    type: 'frames',
    label: '抽帧',
    desc: 'ffmpeg 抽帧（间隔 / 帧率 / 关键帧 / 均匀 / 场景）',
    config: 'frameStrategy(interval|fps|keyframe|count|scene)、frameCount、frameOutputDir、framePrefix'
  },
  { type: 'webhook', label: '回调入口', desc: '接收 Webhook 调用，可自动触发流程', config: 'webhookToken、webhookAutoRun' },
  { type: 'subflow', label: '子流程', desc: '把另一个流程当子任务调用', config: 'subflowId / subflowName（用户在编辑器里选）' },
  { type: 'delay', label: '延时等待', desc: '等待一段时间再继续', config: 'delayMs' },
  {
    type: 'preview',
    label: '结果预览',
    desc: '汇总上游文本 / Markdown / 图片并直接预览',
    config: 'previewSource(upstream|file)、previewFile、previewAutoOpen'
  }
]

function catalogText(): string {
  return NODE_CATALOG.map(
    (item) => `- ${item.type}（${item.label}）：${item.desc}${item.config ? `；配置：${item.config}` : ''}`
  ).join('\n')
}

function buildSystemPrompt(): string {
  const flows = (getDb().gameFlows ?? []).map((flow) => `${flow.name}（${flow.nodes.length} 节点）`)
  return [
    '你是「穷哥们的工具箱」里的流程助手，帮用户用现有组件搭开发流程，也能帮用户造新的自定义组件。',
    '',
    '## 可用组件（node.type 用括号前的英文 id）',
    catalogText(),
    '',
    '## 连线规则',
    '- edges 用节点在 nodes 数组里的下标：{"from":0,"to":1}；默认端口 out → in。',
    '- 判断节点输出端口：true / false；循环节点输出端口：body / next。',
    '- 批量处理节点的输入端口：frames（帧序列）、processor（处理器组件）。',
    '- 每个流程必须以 start 开头，通常以 end 结尾，节点不超过 12 个。',
    '',
    '## 现有流程',
    flows.length ? flows.map((name) => `- ${name}`).join('\n') : '- （暂无，这是第一个流程）',
    '',
    '## 输出格式（重要）',
    '平时用简洁的中文回答，不要输出 JSON。',
    '当用户明确要你「搭一个流程」时：先给 1~3 句方案说明，然后输出一个 ```json 代码块：',
    '{"action":"create_flow","name":"流程名","description":"一句话说明","nodes":[{"type":"start","title":"开始"},{"type":"ocr","title":"OCR 识别","config":{"ocrPreset":"document"}},{"type":"preview","title":"结果预览"}],"edges":[{"from":0,"to":1},{"from":1,"to":2}]}',
    '当用户要你「做一个新组件」时：先说明这个组件做什么，然后输出：',
    '{"action":"create_node","name":"组件名","description":"一句话说明","prompt":"给大模型的完整指令：说明输入材料是什么、要输出什么格式","color":"#7c3aed"}',
    '规则：一次只给一个 JSON 指令块；config 里不确定的值不要编造（比如 agentId / workflowId / 本地路径直接省略）；用户没要求创建时绝对不要给 JSON。',
    '自定义组件的 prompt 要自包含：运行时上游文本会拼在「--- 上游材料 ---」后面，告诉模型如何利用这些材料。'
  ].join('\n')
}

interface RawAction {
  action?: string
  name?: string
  description?: string
  color?: string
  prompt?: string
  nodes?: Array<{ type?: string; title?: string; config?: Record<string, unknown> }>
  edges?: Array<{ from?: number; to?: number; fromPort?: string; toPort?: string }>
}

const ALLOWED_TYPES = new Set<string>(NODE_CATALOG.map((item) => item.type))

/** 从回复里抠出 ```json 指令块；抠不出来就返回原文 */
function splitReply(content: string): { reply: string; action?: RawAction } {
  const block = /```json\s*([\s\S]*?)```/i.exec(content)
  const candidate = block?.[1]?.trim()
  const fallback = !block && /^\s*\{[\s\S]*"action"\s*:/.test(content) ? content.trim() : ''
  const raw = candidate || fallback
  if (!raw) return { reply: content.trim() }
  try {
    const parsed = JSON.parse(raw) as RawAction
    if (!parsed || (parsed.action !== 'create_flow' && parsed.action !== 'create_node')) {
      return { reply: content.trim() }
    }
    const reply = block ? content.replace(block[0], '').trim() : ''
    return { reply: reply || (parsed.action === 'create_flow' ? '已生成流程草案。' : '已生成组件草案。'), action: parsed }
  } catch {
    return { reply: content.trim() }
  }
}

function toFlowDraft(raw: RawAction): AiFlowDraft | undefined {
  const name = String(raw.name ?? '').trim().slice(0, 60)
  const nodes = (Array.isArray(raw.nodes) ? raw.nodes : [])
    .filter((node) => node && ALLOWED_TYPES.has(String(node.type)))
    .slice(0, 16)
    .map((node) => ({
      type: String(node.type) as GameFlowNodeType,
      title: String(node.title ?? '').trim().slice(0, 60),
      config: (node.config && typeof node.config === 'object' ? node.config : {}) as Record<string, unknown>
    }))
  if (!name || nodes.length < 2) return undefined
  if (!nodes.some((node) => node.type === 'start')) nodes.unshift({ type: 'start' as GameFlowNodeType, title: '开始', config: {} })
  const edges = (Array.isArray(raw.edges) ? raw.edges : [])
    .filter(
      (edge) =>
        edge &&
        Number.isInteger(edge.from) &&
        Number.isInteger(edge.to) &&
        Number(edge.from) >= 0 &&
        Number(edge.to) >= 0 &&
        Number(edge.from) < nodes.length &&
        Number(edge.to) < nodes.length &&
        edge.from !== edge.to
    )
    .slice(0, 40)
    .map((edge) => ({
      from: Number(edge.from),
      to: Number(edge.to),
      fromPort: edge.fromPort ? String(edge.fromPort).slice(0, 20) : 'out',
      toPort: edge.toPort ? String(edge.toPort).slice(0, 20) : 'in'
    }))
  return {
    name,
    description: String(raw.description ?? '').trim().slice(0, 200),
    nodes,
    edges
  }
}

function toNodeDraft(raw: RawAction): AiCustomNodeDraft | undefined {
  const name = String(raw.name ?? '').trim().slice(0, 40)
  const prompt = String(raw.prompt ?? '').trim().slice(0, 4000)
  if (!name || !prompt) return undefined
  return {
    name,
    description: String(raw.description ?? '').trim().slice(0, 200),
    prompt,
    color: /^#[0-9a-f]{6}$/i.test(String(raw.color ?? '')) ? String(raw.color) : '#7c3aed'
  }
}

export async function aiAssist(input: AiAssistInput): Promise<AiAssistResult> {
  const history = (Array.isArray(input?.messages) ? input.messages : [])
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant'))
    .slice(-10)
    .map((message) => ({
      role: message.role as 'user' | 'assistant',
      content: String(message.content ?? '').slice(0, 6000)
    }))
  if (!history.length) return { ok: false, reply: '', error: '先说点什么吧' }

  const result = await llmChatWithMessages(
    [{ role: 'system', content: buildSystemPrompt() }, ...history],
    { temperature: 0.4 }
  )
  if (!result.ok) {
    log('warn', 'AI 助手调用失败', result.error ?? '未知错误')
    return { ok: false, reply: '', error: result.error ?? '调用失败', model: result.model }
  }

  const { reply, action } = splitReply(result.content)
  const flow = action?.action === 'create_flow' ? toFlowDraft(action) : undefined
  const node = action?.action === 'create_node' ? toNodeDraft(action) : undefined
  log(
    'info',
    'AI 助手回复',
    `${result.content.length} 字 · ${flow ? `流程草案 ${flow.nodes.length} 节点` : node ? `组件草案 ${node.name}` : '纯对话'}`
  )
  return { ok: true, reply, flow, node, model: result.model }
}

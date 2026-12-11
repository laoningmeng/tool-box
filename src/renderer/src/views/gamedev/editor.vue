<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox, ElNotification } from 'element-plus'
import {
  ArrowLeft,
  Close,
  Delete,
  Clock,
  Fold,
  RefreshLeft,
  RefreshRight,
  FullScreen,
  Expand,
  MagicStick,
  Plus,
  Promotion,
  VideoPause,
  VideoPlay,
  View
} from '@element-plus/icons-vue'
import type {
  AgentInfo,
  AgentTask,
  WebhookEvent,
  WebhookStatus,
  ComfyWorkflow,
  CustomFlowNode,
  GameFfmpegStatus,
  LlmConfigView,
  MediaItem,
  GameFlow,
  GameFlowEdge,
  GameFlowNode,
  GameFlowNodeType
} from '@shared/types'
import { renderMarkdown } from '@renderer/utils/markdown'

/** 游戏开发 · 流程编辑器：可拖拽节点组件（逻辑 / 集成 / 工具 / Agent），连线 + 运行派发 */
const route = useRoute()
const router = useRouter()

interface NodeDef {
  type: GameFlowNodeType
  label: string
  color: string
  desc: string
  group: string
  outputs: Array<{ port: string; label: string }>
  /** 输入口（不填则只有一个默认入口 in） */
  inputs?: Array<{ port: string; label: string }>
  /** 新建节点时的默认配置 */
  defaults?: Partial<GameFlowNode['config']>
}

const NODE_DEFS: NodeDef[] = [
  {
    type: 'start',
    label: '开始',
    color: '#10b981',
    desc: '流程入口',
    group: '基础',
    outputs: [{ port: 'out', label: '下一步' }]
  },
  {
    type: 'task',
    label: '任务',
    color: '#6366f1',
    desc: '通用任务 / 检查项',
    group: '基础',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { task: '' }
  },
  {
    type: 'agent',
    label: 'Agent',
    color: '#0ea5e9',
    desc: '把任务派给某个 Agent',
    group: '基础',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { agentId: '', agentName: '', task: '' }
  },
  {
    type: 'approval',
    label: '人工确认',
    color: '#f59e0b',
    desc: '停下来人工过一遍',
    group: '基础',
    outputs: [{ port: 'out', label: '继续' }],
    defaults: { note: '' }
  },
  {
    type: 'end',
    label: '结束',
    color: '#ef4444',
    desc: '流程出口',
    group: '基础',
    outputs: []
  },
  {
    type: 'condition',
    label: 'IF 判断',
    color: '#8b5cf6',
    desc: '按条件走真 / 假分支',
    group: '逻辑',
    outputs: [
      { port: 'true', label: '真' },
      { port: 'false', label: '假' }
    ],
    defaults: { expression: '', simulatedBranch: 'true' }
  },
  {
    type: 'loop',
    label: '循环',
    color: '#d946ef',
    desc: '循环体重复执行 N 次',
    group: '逻辑',
    outputs: [
      { port: 'body', label: '循环体' },
      { port: 'next', label: '结束后' }
    ],
    defaults: { loopCount: 3, expression: '' }
  },
  {
    type: 'http',
    label: 'HTTP 请求',
    color: '#0ea5e9',
    desc: '调用 REST 接口',
    group: '集成',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { method: 'GET', url: '', headers: '', body: '' }
  },
  {
    type: 'mcp',
    label: 'MCP 调用',
    color: '#14b8a6',
    desc: '调用 MCP 服务 / 工具',
    group: '集成',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { server: '', tool: '', args: '' }
  },
  {
    type: 'batchcomfy',
    label: '批量处理',
    color: '#0d9488',
    desc: '逐个处理图片序列：接「抽帧」+ 接「ComfyUI」节点作为处理器',
    group: '集成',
    inputs: [
      { port: 'frames', label: '帧序列' },
      { port: 'processor', label: '处理组件' }
    ],
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: {
      workflowId: '',
      workflowName: '',
      batchOutputDir: '',
      batchPrefix: 'result',
      batchMaxFrames: 30,
      batchDelayMs: 300,
      batchSourceDir: '',
      batchTimeoutSec: 240
    }
  },
  {
    type: 'llm',
    label: 'LLM 大模型',
    color: '#7c3aed',
    desc: '调用 DeepSeek 等大模型做生成/分析',
    group: '集成',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { model: 'deepseek-v4-flash', system: '', task: '', temperature: 0.7 }
  },
  {
    type: 'ocr',
    label: 'OCR 识别',
    color: '#16a34a',
    desc: '调用本地 Xiaomi-OCR 识别图片里的文字 / 表格 / 公式',
    group: '集成',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: {
      imageKind: 'file',
      imageRef: '',
      imageName: '',
      ocrPreset: 'document',
      ocrPrompt: '',
      ocrMaxTokens: 4096,
      ocrOutputDir: '',
      ocrOutputPrefix: 'ocr'
    }
  },
  {
    type: 'subflow',
    label: '子流程',
    color: '#a855f7',
    desc: '把另一个流程当作当前任务的子任务调用',
    group: '逻辑',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { subflowId: '', subflowName: '' }
  },
  {
    type: 'webhook',
    label: '回调入口',
    color: '#4f46e5',
    desc: '接收 Webhook 调用（本地 HTTP 入口），可自动触发流程',
    group: '集成',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { webhookToken: '', webhookAutoRun: true }
  },
  {
    type: 'comfy',
    label: 'ComfyUI 生成',
    color: '#f97316',
    desc: '调用本地 / 远程 ComfyUI 跑指定流程',
    group: '集成',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { mode: 'local', baseUrl: 'http://127.0.0.1:8188', workflowId: '', workflowName: '', task: '' }
  },
  {
    type: 'image',
    label: '图片加载',
    color: '#06b6d4',
    desc: '从媒体库 / 本地 / URL 读取一张图片，供下游使用',
    group: '工具',
    outputs: [{ port: 'out', label: '图片' }],
    defaults: { imageKind: 'media', imageRef: '', imageName: '' }
  },
  {
    type: 'imagesave',
    label: '图片保存',
    color: '#0284c7',
    desc: '汇总上游图片（支持多张预览）保存到目录，并传给下游',
    group: '工具',
    outputs: [{ port: 'out', label: '图片序列' }],
    defaults: { imageSaveDir: '', imageSavePrefix: 'img' }
  },
  {
    type: 'upload',
    label: '文件上传',
    color: '#84cc16',
    desc: '选择本地文件，运行时复制到指定目录',
    group: '工具',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { files: [], targetDir: '' }
  },
  {
    type: 'video',
    label: '视频',
    color: '#e11d48',
    desc: '选视频预览 / 保存（媒体库 / 本地 / URL）',
    group: '工具',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { videoKind: 'media', videoRef: '', videoName: '' }
  },
  {
    type: 'frames',
    label: '抽帧',
    color: '#0891b2',
    desc: 'ffmpeg 从视频抽帧（间隔 / 帧率 / 关键帧 / 均匀 / 场景）',
    group: '工具',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: {
      frameStrategy: 'interval',
      frameIntervalSec: 1,
      frameFps: 2,
      frameCount: 12,
      frameSceneThreshold: 0.3,
      frameOutputDir: '',
      framePrefix: 'frame',
      frameFormat: 'png',
      frameMaxFrames: 60,
      frameFilePath: ''
    }
  },
  {
    type: 'preview',
    label: '结果预览',
    color: '#d946ef',
    desc: '直接预览 txt / Markdown / 图片结果（可汇总上游节点产出）',
    group: '工具',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { previewSource: 'upstream', previewFile: '', previewAutoOpen: true }
  },
  {
    // 自定义组件实例：具体名字 / 提示词来自「自定义组件」库（AI 助手生成或手写）
    type: 'custom',
    label: '自定义组件',
    color: '#7c3aed',
    desc: 'AI 生成的可复用节点：用大模型处理上游文本并输出结果',
    group: '自定义',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { customId: '', customName: '' }
  },
  {
    type: 'delay',
    label: '延时等待',
    color: '#64748b',
    desc: '等待一段时间再继续',
    group: '工具',
    outputs: [{ port: 'out', label: '下一步' }],
    defaults: { delayMs: 1000 }
  }
]

const GROUPS = ['基础', '逻辑', '集成', '工具']
const NODE_W = 196
const NODE_H = 104
const MIN_NODE_W = 140
const MIN_NODE_H = 80
const MAX_NODE_W = 560
const MAX_NODE_H = 420

function formatFileSize(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/** 节点卡片内预览图高度：跟随节点高度缩放，太小就不显示 */
function nodePreviewHeight(node: GameFlowNode): number {
  return Math.max(26, Math.min(140, Math.round(nodeHeight(node) * 0.32)))
}

function showNodePreview(node: GameFlowNode): boolean {
  return nodeHeight(node) >= 100
}

function nodeWidth(node: GameFlowNode): number {
  return Math.max(MIN_NODE_W, Math.min(MAX_NODE_W, node.width ?? NODE_W))
}

function nodeHeight(node: GameFlowNode): number {
  return Math.max(MIN_NODE_H, Math.min(MAX_NODE_H, node.height ?? NODE_H))
}

const flowId = computed(() => String(route.params.id ?? ''))
const flowName = ref('未命名流程')
const flowDesc = ref('')
const createdAt = ref('')
const nodes = ref<GameFlowNode[]>([])
const edges = ref<GameFlowEdge[]>([])
const selectedId = ref('')
const scale = ref(1)
const viewX = ref(0)
const viewY = ref(0)
const dirty = ref(false)
const saving = ref(false)
const running = ref(false)
/** 当前正在执行的节点 id（运行中发光高亮） */
const runningNodeId = ref('')
/** 终止请求：置位后不再执行后续节点，可取消的等待 / ComfyUI 任务立刻收手 */
const stopRequested = ref(false)
/** 正在终止：等当前节点收尾，按钮转圈 */
const stopping = ref(false)
/** 本次运行中在跑的 ComfyUI 任务 id，终止时逐个取消 */
const activeComfyJobs = new Set<string>()
const sidebarTab = ref<'inspector' | 'tasks'>('inspector')
const tasks = ref<AgentTask[]>([])
const agents = ref<AgentInfo[]>([])
const runLog = ref<string[]>([])
const immersive = ref(false)
/** 撤销 / 重做：快照栈（JSON 字符串） */
const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])
let historyTimer: number | null = null
let applyingHistory = false

const canUndo = computed(() => undoStack.value.length > 1)
const canRedo = computed(() => redoStack.value.length > 0)
const historyVisible = ref(false)
const historyList = ref<GameFlow[]>([])
const historyLoading = ref(false)
const restoring = ref('')
const leftCollapsed = ref(false)
const rightCollapsed = ref(false)

const editorColumns = computed(
  () => `${leftCollapsed.value ? '38px' : '168px'} minmax(0, 1fr) ${rightCollapsed.value ? '38px' : '300px'}`
)
const workflows = ref<ComfyWorkflow[]>([])
const mediaItems = ref<MediaItem[]>([])
const imagePreviews = ref<Record<string, { dataUrl: string; name: string }>>({})
const videoPreviews = ref<Record<string, { dataUrl: string; name: string }>>({})
const videoLoading = ref(false)
const videoDialogVisible = ref(false)
const ffmpegStatus = ref<GameFfmpegStatus | null>(null)
const framesResults = ref<Record<string, { count: number; dir: string; files: string[] }>>({})
const framesPreviews = ref<Record<string, string[]>>({})
const framesLoading = ref(false)
const batchProgress = ref<Record<string, { done: number; total: number; failed: number }>>({})
const allFlows = ref<GameFlow[]>([])
const activeSubflows = ref<string[]>([])
const webhookStatus = ref<WebhookStatus | null>(null)
const webhookEvents = ref<WebhookEvent[]>([])
let unsubscribeWebhook: (() => void) | null = null
const batchImagePaths = ref<Record<string, string[]>>({})
const imageSaveResults = ref<Record<string, { paths: string[]; dir: string }>>({})
const imageSavePreviews = ref<Record<string, string[]>>({})
/** OCR 节点识别结果：节点 id → 汇总文本 + 每张图的明细 */
const ocrResults = ref<
  Record<
    string,
    {
      text: string
      dir: string
      savedPath: string
      totalMs: number
      device: string
      items: Array<{ name: string; text: string; elapsedMs: number; tokens: number }>
    }
  >
>({})
/** LLM 节点返回的文本（结果预览节点汇总用） */
const llmResults = ref<Record<string, { text: string; model: string }>>({})
/** 结果预览节点：节点 id → 可预览的条目（文本 / Markdown / 图片） */
interface PreviewItem {
  name: string
  path: string
  kind: 'text' | 'markdown' | 'image'
  text?: string
  dataUrl?: string
}
const previewResults = ref<Record<string, { items: PreviewItem[]; at: number }>>({})
const previewDialogVisible = ref(false)
const previewDialogNodeId = ref('')
const previewActiveIndex = ref(0)
const previewLoading = ref(false)
/** 自定义组件库与运行结果 */
const customNodes = ref<CustomFlowNode[]>([])
const customResults = ref<Record<string, { text: string; model: string }>>({})
const customDialogVisible = ref(false)
const customDialogSaving = ref(false)
const customDialogId = ref('')
const customDraft = ref({ name: '', description: '', prompt: '', color: '#7c3aed' })
/** OCR 任务预设（从本地模型后端拉，避免前端再抄一份提示词） */
const ocrPresets = ref<Array<{ key: string; label: string; prompt: string }>>([])
const ocrRuntimeState = ref('')
const ocrRunningNodeId = ref('')
const MAX_OCR_IMAGES = 8
const savePreviewVisible = ref(false)
const savePreviewNodeId = ref('')
const savePreviewIndex = ref(0)
const savePreviewImages = ref<Array<{ name: string; dataUrl: string }>>([])
const framePreviewVisible = ref(false)
const framePreviewNodeId = ref('')
const framePreviewImages = ref<Array<{ name: string; dataUrl: string }>>([])
const framePreviewIndex = ref(0)
const framePlaying = ref(false)
const framePlayFps = ref(8)
const framePreviewLoading = ref(false)
let frameTimer: number | null = null

const FRAME_STRATEGIES = [
  { value: 'interval', label: '固定间隔（每秒抽 1/N 秒）' },
  { value: 'fps', label: '固定帧率（每秒 N 帧）' },
  { value: 'keyframe', label: '关键帧（I 帧）' },
  { value: 'count', label: '均匀抽 N 帧' },
  { value: 'scene', label: '场景切换检测' }
] as const

function frameStrategyLabel(strategy?: string): string {
  return FRAME_STRATEGIES.find((item) => item.value === strategy)?.label ?? '固定间隔'
}
const videoDialogNodeId = ref('')
const imageLoading = ref(false)
const llmConfig = ref<LlmConfigView | null>(null)
const keyDialogVisible = ref(false)
const keyInput = ref('')
const keySaving = ref(false)

const canvasRef = ref<HTMLElement | null>(null)
const gridStyle = computed(() => {
  const size = 22 * scale.value
  return {
    backgroundSize: `${size}px ${size}px`,
    backgroundPosition: `${viewX.value}px ${viewY.value}px`
  }
})

const layerStyle = computed(() => ({
  transform: `translate(${viewX.value}px, ${viewY.value}px) scale(${scale.value})`
}))

const spacePressed = ref(false)
const panning = ref<{ startX: number; startY: number; left: number; top: number } | null>(null)
const connecting = ref<{ from: string; fromPort: string; x: number; y: number } | null>(null)
const dragging = ref<{ id: string; offsetX: number; offsetY: number } | null>(null)
const resizing = ref<{ id: string; startX: number; startY: number; width: number; height: number } | null>(
  null
)

const selectedNode = computed(() => nodes.value.find((node) => node.id === selectedId.value) ?? null)

function typeDef(type: GameFlowNodeType): NodeDef {
  return NODE_DEFS.find((item) => item.type === type) ?? NODE_DEFS[1]
}

const agentOptions = computed(() =>
  agents.value.map((agent) => ({
    id: agent.id,
    name: agent.name,
    installed: agent.cli.some((cli) => cli.found) || agent.process.running
  }))
)

function randomWebhookToken(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let token = ''
  for (let index = 0; index < 20; index += 1) {
    token += chars[Math.floor(Math.random() * chars.length)]
  }
  return token
}

async function refreshWebhook(): Promise<void> {
  try {
    webhookStatus.value = await window.api.webhook.status()
    webhookEvents.value = await window.api.webhook.events()
  } catch {
    webhookStatus.value = null
  }
}

async function toggleWebhookServer(): Promise<void> {
  webhookStatus.value = webhookStatus.value?.running
    ? await window.api.webhook.stop()
    : await window.api.webhook.start()
}

function webhookUrl(token: string): string {
  return `${webhookStatus.value?.baseUrl || 'http://127.0.0.1:18573'}/hook/${token || '请先生成token'}`
}

async function copyWebhookUrl(token: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(webhookUrl(token))
    ElMessage.success('Webhook 地址已复制')
  } catch {
    ElMessage.warning('复制失败，请手动选择地址')
  }
}

function handleWebhookHit(event: WebhookEvent): void {
  void refreshWebhook()
  if (event.flowId === flowId.value) {
    const hitLog = `⚡ 收到 Webhook 调用（${event.method}）· ${event.payload ? event.payload.slice(0, 160) : '空请求体'}`
    sidebarTab.value = 'tasks'
    const targetNode = nodes.value.find((item) => item.id === event.nodeId)
    if (targetNode?.config.webhookAutoRun !== false) {
      if (running.value) {
        runLog.value.push(hitLog)
        return
      }
      ElMessage.info('收到 Webhook 调用，自动运行流程')
      void runFlow(hitLog)
    } else {
      runLog.value.push(hitLog)
      ElNotification({ title: '收到 Webhook 调用', message: event.flowName, type: 'info' })
    }
    return
  }
  ElNotification({
    title: '收到 Webhook 调用',
    message: `${event.flowName}（当前不在该流程）`,
    type: 'info'
  })
}

function newNodeId(): string {
  return `node_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
}

function makeNode(type: GameFlowNodeType, title?: string): GameFlowNode {
  const def = typeDef(type)
  return {
    id: newNodeId(),
    type,
    title: title || def.label,
    x: 0,
    y: 0,
    config: { agentId: '', agentName: '', task: '', note: '', ...(def.defaults ?? {}) }
  }
}

/* --------------------------- 自定义组件（AI 生成） --------------------------- */

function customNodeOf(node: GameFlowNode): CustomFlowNode | undefined {
  return customNodes.value.find((item) => item.id === node.config.customId)
}

/** 自定义节点用定义里的颜色，其它节点用组件类型色 */
function nodeColor(node: GameFlowNode): string {
  if (node.type === 'custom') return customNodeOf(node)?.color || typeDef(node.type).color
  return typeDef(node.type).color
}

/** 节点卡片顶部显示的类型名 */
function nodeTypeLabel(node: GameFlowNode): string {
  return node.type === 'custom' ? '自定义组件' : typeDef(node.type).label
}

function addCustomNode(def: CustomFlowNode): void {
  const offset = nodes.value.length * 36
  const node = makeNode('custom', def.name)
  node.config.customId = def.id
  node.config.customName = def.name
  node.x = Math.round(180 + (offset % 400) - NODE_W / 2)
  node.y = Math.round(160 + (offset % 460) - NODE_H / 2)
  nodes.value.push(node)
  selectedId.value = node.id
  sidebarTab.value = 'inspector'
  markDirty()
}

function openCustomNodeEditor(node: GameFlowNode): void {
  const def = customNodeOf(node)
  if (!def) {
    ElMessage.warning('这个自定义组件已经不在组件库里了：到「开发流程管理 → AI 助手」重新生成一个')
    return
  }
  customDialogId.value = def.id
  customDraft.value = {
    name: def.name,
    description: def.description,
    prompt: def.prompt,
    color: def.color
  }
  customDialogVisible.value = true
}

async function saveCustomNodeDefinition(): Promise<void> {
  if (customDialogSaving.value) return
  const name = customDraft.value.name.trim()
  const prompt = customDraft.value.prompt.trim()
  if (!name) {
    ElMessage.warning('组件名不能为空')
    return
  }
  if (!prompt) {
    ElMessage.warning('提示词不能为空')
    return
  }
  customDialogSaving.value = true
  try {
    const saved = await window.api.customNodes.save({
      id: customDialogId.value,
      name,
      description: customDraft.value.description.trim(),
      prompt,
      color: customDraft.value.color
    })
    customNodes.value = customNodes.value.map((item) => (item.id === saved.id ? saved : item))
    for (const item of nodes.value) {
      if (item.config.customId === saved.id) item.config.customName = saved.name
    }
    customDialogVisible.value = false
    ElMessage.success('组件已更新，用到它的节点会按新提示词运行')
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
  } finally {
    customDialogSaving.value = false
  }
}

async function removeCustomNodeDefinition(node: GameFlowNode): Promise<void> {
  const def = customNodeOf(node)
  if (!def) return
  try {
    await ElMessageBox.confirm(
      `删除组件「${def.name}」？已经放进流程里的节点会变成不可用（可以重新生成再替换）。`,
      '删除自定义组件',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  const result = await window.api.customNodes.remove(def.id)
  if (result.ok) {
    customNodes.value = customNodes.value.filter((item) => item.id !== def.id)
    ElMessage.success('已删除自定义组件')
  }
}

function flowSnapshot(): string {
  return JSON.stringify({
    nodes: nodes.value,
    edges: edges.value,
    selectedId: selectedId.value
  })
}

function resetHistory(): void {
  if (historyTimer !== null) {
    window.clearTimeout(historyTimer)
    historyTimer = null
  }
  undoStack.value = [flowSnapshot()]
  redoStack.value = []
}

/** 把当前画布状态记进撤销栈（400ms 防抖，连续拖拽只记一次） */
function scheduleHistory(): void {
  if (applyingHistory) return
  if (historyTimer !== null) window.clearTimeout(historyTimer)
  historyTimer = window.setTimeout(() => {
    historyTimer = null
    const snapshot = flowSnapshot()
    if (undoStack.value[undoStack.value.length - 1] === snapshot) return
    undoStack.value.push(snapshot)
    if (undoStack.value.length > 50) undoStack.value.shift()
    redoStack.value = []
  }, 400)
}

function applyHistorySnapshot(snapshot: string): void {
  try {
    const data = JSON.parse(snapshot) as {
      nodes: GameFlowNode[]
      edges: GameFlowEdge[]
      selectedId: string
    }
    applyingHistory = true
    nodes.value = data.nodes ?? []
    edges.value = data.edges ?? []
    selectedId.value = data.selectedId ?? ''
    applyingHistory = false
    dirty.value = true
  } catch {
    applyingHistory = false
  }
}

function undo(): void {
  if (historyTimer !== null) {
    window.clearTimeout(historyTimer)
    historyTimer = null
    const snapshot = flowSnapshot()
    if (undoStack.value[undoStack.value.length - 1] !== snapshot) undoStack.value.push(snapshot)
  }
  if (undoStack.value.length <= 1) {
    ElMessage.info('没有可撤销的操作了')
    return
  }
  const current = undoStack.value.pop()
  if (current) redoStack.value.push(current)
  const previous = undoStack.value[undoStack.value.length - 1]
  if (previous) applyHistorySnapshot(previous)
}

function redo(): void {
  const next = redoStack.value.pop()
  if (!next) {
    ElMessage.info('没有可重做的操作了')
    return
  }
  undoStack.value.push(next)
  applyHistorySnapshot(next)
}

function markDirty(): void {
  dirty.value = true
  scheduleHistory()
}

function formatTime(iso: string): string {
  if (!iso) return '-'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { hour12: false })
}

function onFramesPreviewClosed(): void {
  stopFramePlay()
}

async function openHistory(): Promise<void> {
  historyLoading.value = true
  historyVisible.value = true
  try {
    historyList.value = await window.api.gameDev.flowHistory(flowId.value)
  } catch (error) {
    ElMessage.error(`读取历史失败：${(error as Error).message}`)
    historyList.value = []
  } finally {
    historyLoading.value = false
  }
}

async function restoreVersion(version: GameFlow): Promise<void> {
  if (restoring.value) return
  restoring.value = version.updatedAt
  try {
    await window.api.gameDev.restoreFlowVersion(flowId.value, version.updatedAt)
    await loadFlow()
    ElMessage.success(`已恢复到 ${formatTime(version.updatedAt)} 的版本`)
    historyVisible.value = false
  } catch (error) {
    ElMessage.error(`恢复失败：${(error as Error).message}`)
  } finally {
    restoring.value = ''
  }
}

function addNodeAt(type: GameFlowNodeType, x: number, y: number): void {
  const node = makeNode(type)
  if (node.type === 'webhook' && !node.config.webhookToken) {
    node.config.webhookToken = randomWebhookToken()
  }
  node.x = Math.round(x - NODE_W / 2)
  node.y = Math.round(y - NODE_H / 2)
  nodes.value.push(node)
  selectedId.value = node.id
  sidebarTab.value = 'inspector'
  markDirty()
}

function addNode(type: GameFlowNodeType): void {
  const offset = nodes.value.length * 36
  addNodeAt(type, 180 + (offset % 400), 160 + (offset % 460))
}

/** 从左侧组件面板拖到画布：拖拽时带上节点类型，松手按坐标落点创建 */
function onPaletteDragStart(event: DragEvent, type: GameFlowNodeType): void {
  if (!event.dataTransfer) return
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData('application/x-flow-node', type)
  event.dataTransfer.setData('text/plain', type)
}

function onCanvasDragOver(event: DragEvent): void {
  if (event.dataTransfer?.types.includes('application/x-flow-node')) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }
}

function onCanvasDrop(event: DragEvent): void {
  const type = event.dataTransfer?.getData('application/x-flow-node') as GameFlowNodeType | ''
  if (!type) return
  event.preventDefault()
  const world = screenToWorld(event.clientX, event.clientY)
  addNodeAt(type, world.x, world.y)
}

function toggleImmersive(): void {
  immersive.value = !immersive.value
}

/* ------------------------------ 无限画布：视图变换 / 快捷命令 ------------------------------ */

function clampScale(value: number): number {
  return Math.max(0.2, Math.min(3, Math.round(value * 100) / 100))
}

/** 屏幕坐标 → 画布世界坐标 */
function screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect) return { x: 0, y: 0 }
  return {
    x: (clientX - rect.left - viewX.value) / scale.value,
    y: (clientY - rect.top - viewY.value) / scale.value
  }
}

function viewportCenter(): { x: number; y: number } {
  const rect = canvasRef.value?.getBoundingClientRect()
  return { x: (rect?.width ?? 800) / 2, y: (rect?.height ?? 600) / 2 }
}

/** 以屏幕上某一点为中心缩放（默认视口中心） */
function zoomAt(factor: number, screenX?: number, screenY?: number): void {
  const center = viewportCenter()
  const mx = screenX ?? center.x
  const my = screenY ?? center.y
  const worldX = (mx - viewX.value) / scale.value
  const worldY = (my - viewY.value) / scale.value
  const next = clampScale(scale.value * factor)
  if (next === scale.value) return
  scale.value = next
  viewX.value = mx - worldX * next
  viewY.value = my - worldY * next
}

function zoomIn(): void {
  zoomAt(1.1)
}

function zoomOut(): void {
  zoomAt(1 / 1.1)
}

/** 缩放回 100%，并把当前视图中心作为锚点 */
function resetZoom(): void {
  const center = viewportCenter()
  const worldX = (center.x - viewX.value) / scale.value
  const worldY = (center.y - viewY.value) / scale.value
  scale.value = 1
  viewX.value = center.x - worldX
  viewY.value = center.y - worldY
}

/** 滚轮缩放：以鼠标位置为中心 */
function onCanvasWheel(event: WheelEvent): void {
  event.preventDefault()
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect) return
  const mx = event.clientX - rect.left
  const my = event.clientY - rect.top
  const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
  zoomAt(factor, mx, my)
}

/** 空格 + 鼠标拖动画布（无限画布平移） */
function onCanvasPanStart(event: PointerEvent): void {
  if (!spacePressed.value || event.button !== 0) return
  const container = canvasRef.value
  if (!container) return
  panning.value = {
    startX: event.clientX,
    startY: event.clientY,
    left: viewX.value,
    top: viewY.value
  }
  container.setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function onCanvasPanMove(event: PointerEvent): void {
  const state = panning.value
  if (!state) return
  viewX.value = state.left + (event.clientX - state.startX)
  viewY.value = state.top + (event.clientY - state.startY)
}

function onCanvasPanEnd(event?: PointerEvent): void {
  const container = canvasRef.value
  if (container && event && container.hasPointerCapture?.(event.pointerId)) {
    container.releasePointerCapture(event.pointerId)
  }
  panning.value = null
}

/** 方向键平移视图 */
function scrollCanvasBy(dx: number, dy: number): void {
  viewX.value += dx
  viewY.value += dy
}

function moveSelected(dx: number, dy: number): void {
  const node = selectedNode.value
  if (!node) return
  node.x = Math.round(Math.max(-100000, Math.min(100000, node.x + dx)))
  node.y = Math.round(Math.max(-100000, Math.min(100000, node.y + dy)))
  markDirty()
}

function duplicateSelected(): void {
  const node = selectedNode.value
  if (!node) return
  const copy: GameFlowNode = {
    ...node,
    id: newNodeId(),
    title: `${node.title} 副本`,
    x: node.x + 28,
    y: node.y + 28,
    config: { ...node.config }
  }
  nodes.value.push(copy)
  selectedId.value = copy.id
  markDirty()
}

/** 适应画布：把所有节点缩放平移到可视区域内 */
function fitView(): void {
  const container = canvasRef.value
  if (!container) return
  if (!nodes.value.length) {
    scale.value = 1
    viewX.value = 0
    viewY.value = 0
    return
  }
  const minX = Math.min(...nodes.value.map((node) => node.x))
  const minY = Math.min(...nodes.value.map((node) => node.y))
  const maxX = Math.max(...nodes.value.map((node) => node.x + nodeWidth(node)))
  const maxY = Math.max(...nodes.value.map((node) => node.y + nodeHeight(node)))
  const pad = 60
  const width = maxX - minX + pad * 2
  const height = maxY - minY + pad * 2
  const nextScale = clampScale(
    Math.min((container.clientWidth - 24) / width, (container.clientHeight - 24) / height, 1.4)
  )
  scale.value = nextScale
  viewX.value = (container.clientWidth - width * nextScale) / 2 - (minX - pad) * nextScale
  viewY.value = (container.clientHeight - height * nextScale) / 2 - (minY - pad) * nextScale
}

/** 数字键 1~9 快速添加组件 */
function addByIndex(index: number): void {
  const def = NODE_DEFS[index]
  if (def) addNode(def.type)
}

function removeNode(id: string): void {
  nodes.value = nodes.value.filter((node) => node.id !== id)
  edges.value = edges.value.filter((edge) => edge.from !== id && edge.to !== id)
  if (selectedId.value === id) selectedId.value = ''
  markDirty()
}

function selectNode(node: GameFlowNode): void {
  selectedId.value = node.id
  sidebarTab.value = 'inspector'
}

/* ------------------------------ 端口位置 ------------------------------ */

function outputPortY(node: GameFlowNode, port: string): number {
  const outputs = typeDef(node.type).outputs
  const index = Math.max(0, outputs.findIndex((item) => item.port === port))
  const height = nodeHeight(node)
  if (outputs.length <= 1) return node.y + height / 2
  const top = node.y + height * 0.32
  const gap = height * 0.36
  return top + index * gap
}

function outputPortX(node: GameFlowNode): number {
  return node.x + nodeWidth(node)
}

function inputDefs(node: GameFlowNode): Array<{ port: string; label: string }> {
  return typeDef(node.type).inputs ?? [{ port: 'in', label: '输入' }]
}

function inputPortY(node: GameFlowNode, port?: string): number {
  const inputs = inputDefs(node)
  const index = Math.max(
    0,
    inputs.findIndex((item) => item.port === (port ?? inputs[0].port))
  )
  const height = nodeHeight(node)
  if (inputs.length <= 1) return node.y + height / 2
  const top = node.y + height * 0.32
  const gap = height * 0.36
  return top + index * gap
}

function firstInputPort(node: GameFlowNode): string {
  return inputDefs(node)[0]?.port ?? 'in'
}

/* ------------------------------ 拖拽节点 ------------------------------ */

function onNodePointerDown(event: PointerEvent, node: GameFlowNode): void {
  if (event.button !== 0 || spacePressed.value) return
  const target = event.target as HTMLElement
  if (target.closest('.port')) return
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect) return
  selectNode(node)
  const world = screenToWorld(event.clientX, event.clientY)
  dragging.value = {
    id: node.id,
    offsetX: world.x - node.x,
    offsetY: world.y - node.y
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function onCanvasPointerMove(event: PointerEvent): void {
  const world = screenToWorld(event.clientX, event.clientY)
  if (dragging.value) {
    const node = nodes.value.find((item) => item.id === dragging.value?.id)
    if (!node) return
    node.x = Math.round(world.x - dragging.value.offsetX)
    node.y = Math.round(world.y - dragging.value.offsetY)
    markDirty()
    return
  }
  if (connecting.value) connecting.value = { ...connecting.value, x: world.x, y: world.y }
}

function onCanvasPointerUp(): void {
  dragging.value = null
}

function startResize(event: PointerEvent, node: GameFlowNode): void {
  event.stopPropagation()
  resizing.value = {
    id: node.id,
    startX: event.clientX,
    startY: event.clientY,
    width: nodeWidth(node),
    height: nodeHeight(node)
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function onResizeMove(event: PointerEvent): void {
  const state = resizing.value
  if (!state) return
  const node = nodes.value.find((item) => item.id === state.id)
  if (!node) return
  const dx = (event.clientX - state.startX) / scale.value
  const dy = (event.clientY - state.startY) / scale.value
  node.width = Math.round(Math.max(MIN_NODE_W, Math.min(MAX_NODE_W, state.width + dx)))
  node.height = Math.round(Math.max(MIN_NODE_H, Math.min(MAX_NODE_H, state.height + dy)))
  markDirty()
}

function endResize(event?: PointerEvent): void {
  resizing.value = null
  const target = event?.currentTarget as HTMLElement | null
  if (event && target?.hasPointerCapture?.(event.pointerId)) {
    target.releasePointerCapture(event.pointerId)
  }
}

/* ------------------------------ 连线 ------------------------------ */

function startConnect(event: PointerEvent, node: GameFlowNode, port: string): void {
  if (spacePressed.value) return
  event.stopPropagation()
  const world = screenToWorld(event.clientX, event.clientY)
  connecting.value = { from: node.id, fromPort: port, x: world.x, y: world.y }
}

function finishConnect(event: PointerEvent, target: GameFlowNode, toPort?: string): void {
  event.stopPropagation()
  const from = connecting.value
  connecting.value = null
  if (!from || from.from === target.id) return
  const fromPort = from.fromPort || 'out'
  const port = toPort || firstInputPort(target)
  if (
    edges.value.some(
      (edge) =>
        edge.from === from.from &&
        edge.to === target.id &&
        (edge.fromPort ?? 'out') === fromPort &&
        (edge.toPort ?? firstInputPort(target)) === port
    )
  ) {
    return
  }
  edges.value.push({
    id: `edge_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`,
    from: from.from,
    to: target.id,
    fromPort,
    toPort: port
  })
  markDirty()
}

function removeEdge(id: string): void {
  edges.value = edges.value.filter((edge) => edge.id !== id)
  markDirty()
}

const edgeBox = computed(() => {
  const points: Array<{ x: number; y: number }> = []
  for (const node of nodes.value) {
    points.push({ x: node.x, y: node.y })
    points.push({ x: node.x + nodeWidth(node), y: node.y + nodeHeight(node) })
  }
  if (connecting.value) points.push({ x: connecting.value.x, y: connecting.value.y })
  if (!points.length) return { x: 0, y: 0, width: 1, height: 1 }
  const pad = 80
  const minX = Math.min(...points.map((point) => point.x)) - pad
  const minY = Math.min(...points.map((point) => point.y)) - pad
  const maxX = Math.max(...points.map((point) => point.x)) + pad
  const maxY = Math.max(...points.map((point) => point.y)) + pad
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
})

const edgePaths = computed(() => {
  const box = edgeBox.value
  return edges.value
    .map((edge) => {
      const from = nodes.value.find((node) => node.id === edge.from)
      const to = nodes.value.find((node) => node.id === edge.to)
      if (!from || !to) return null
      const x1 = outputPortX(from) - box.x
      const y1 = outputPortY(from, edge.fromPort ?? 'out') - box.y
      const x2 = to.x - box.x
      const y2 = inputPortY(to, edge.toPort) - box.y
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.5)
      return { id: edge.id, d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}` }
    })
    .filter((item): item is { id: string; d: string } => Boolean(item))
})

const tempPath = computed(() => {
  if (!connecting.value) return ''
  const from = nodes.value.find((node) => node.id === connecting.value?.from)
  if (!from) return ''
  const box = edgeBox.value
  const x1 = outputPortX(from) - box.x
  const y1 = outputPortY(from, connecting.value.fromPort) - box.y
  const x2 = connecting.value.x - box.x
  const y2 = connecting.value.y - box.y
  return `M ${x1} ${y1} C ${x1 + 70} ${y1}, ${x2 - 70} ${y2}, ${x2} ${y2}`
})

/* ------------------------------ 节点摘要 ------------------------------ */

function nodeSummary(node: GameFlowNode): { title: string; sub: string } {
  const config = node.config
  switch (node.type) {
    case 'agent':
      return {
        title: config.agentName || '未选择 Agent',
        sub: config.task || '（没有任务内容）'
      }
    case 'condition':
      return { title: '条件', sub: config.expression || '（未设置条件表达式）' }
    case 'loop':
      return { title: `循环 ≤ ${config.loopCount ?? 3} 次`, sub: config.expression || '循环体走「循环体」端口' }
    case 'http':
      return { title: `${config.method || 'GET'} 请求`, sub: config.url || '（未填 URL）' }
    case 'mcp':
      return { title: config.server || '未填 MCP 服务', sub: config.tool || '（未填工具名）' }
    case 'upload':
      return {
        title: `${(config.files ?? []).length} 个文件`,
        sub:
          (config.files ?? []).map((f) => f.name).slice(0, 2).join('、') ||
          (config.targetDir ? '已设置目标目录' : '（还没选文件）')
      }
    case 'subflow':
      return {
        title: config.subflowName || '未选择子流程',
        sub: config.subflowId ? '作为子任务调用' : '（从流程库选一个流程）'
      }
    case 'webhook':
      return {
        title: '回调入口',
        sub: config.webhookToken ? `token …${config.webhookToken.slice(-6)}` : '（还没有 token）'
      }
    case 'batchcomfy': {
      const progress = batchProgress.value[node.id]
      const processor = processorNode(node)
      const framesSource = framesSourceNode(node)
      return {
        title: progress
          ? `进度 ${progress.done}/${progress.total}${progress.failed ? ` · 失败 ${progress.failed}` : ''}`
          : processor
            ? `处理器：${processor.title}`
            : '未接处理组件',
        sub: framesSource
          ? `帧序列：${framesSource.title}`
          : config.batchSourceDir
            ? '帧序列：来自目录'
            : '帧序列：未连接'
      }
    }
    case 'frames': {
      const result = framesResults.value[node.id]
      return {
        title: frameStrategyLabel(node.config.frameStrategy),
        sub: result
          ? `已抽 ${result.count} 帧`
          : node.config.frameOutputDir
            ? '已设置输出目录'
            : '（还没设置输出目录）'
      }
    }
    case 'video':
      return {
        title: node.config.videoName || '未选择视频',
        sub:
          node.config.videoKind === 'media'
            ? '媒体库'
            : node.config.videoKind === 'file'
              ? '本地文件'
              : '远程 URL'
      }
    case 'imagesave': {
      const result = imageSaveResults.value[node.id]
      const count = result?.paths.length ?? 0
      return {
        title: count ? `已保存 ${count} 张` : '图片保存',
        sub: count
          ? '点击卡片预览'
          : node.config.imageSaveDir
            ? '已设置输出目录'
            : '（未设置输出目录）'
      }
    }
    case 'custom': {
      const def = customNodeOf(node)
      const result = customResults.value[node.id]
      return {
        title: def?.name || node.config.customName || '自定义组件',
        sub: !def
          ? '（组件已删除，去 AI 助手重新生成）'
          : result
            ? `已输出 ${result.text.length} 字`
            : def.description || '运行到大模型处理上游文本'
      }
    }
    case 'preview': {
      const result = previewResults.value[node.id]
      if (result?.items.length) {
        const images = result.items.filter((item) => item.kind === 'image').length
        const texts = result.items.length - images
        return {
          title: `已收集 ${result.items.length} 项`,
          sub:
            [texts ? `${texts} 个文本` : '', images ? `${images} 张图片` : '']
              .filter(Boolean)
              .join(' · ') || '点击卡片预览'
        }
      }
      return {
        title: node.config.previewSource === 'file' ? '本地文件预览' : '汇总上游结果',
        sub:
          node.config.previewSource === 'file'
            ? node.config.previewFile
              ? fileBaseName(node.config.previewFile)
              : '（还没选文件）'
            : '支持文本 / Markdown / 图片'
      }
    }
    case 'image':
      return {
        title: node.config.imageName || '未选择图片',
        sub:
          node.config.imageKind === 'media'
            ? '媒体库'
            : node.config.imageKind === 'file'
              ? '本地文件'
              : '远程 URL'
      }
    case 'llm':
      return {
        title: config.model || 'deepseek-v4-flash',
        sub: config.task || '（没有提示词）'
      }
    case 'ocr': {
      const result = ocrResults.value[node.id]
      const label = ocrPresetLabel(config.ocrPreset)
      if (result) {
        return {
          title: `已识别 ${result.items.length} 张 · ${result.text.length} 字`,
          sub: `${label} · ${Math.round(result.totalMs)}ms`
        }
      }
      return {
        title: label,
        sub:
          ocrRunningNodeId.value === node.id
            ? '识别中…'
            : config.imageName || config.imageRef || '（未选图片，可接上游图片节点）'
      }
    }
    case 'comfy': {
      const inputs = config.useUpstreamImages === false ? 0 : imageInputNodes(node).length
      return {
        title: config.workflowName || '未选择流程',
        sub: `${config.mode === 'remote' ? config.baseUrl || '远程地址未填' : '本地 ComfyUI'}${inputs ? ` · 入参 ${inputs}` : ''}`
      }
    }
    case 'delay':
      return { title: `等待 ${config.delayMs ?? 1000} ms`, sub: '执行到此处会暂停' }
    case 'task':
      return { title: '任务', sub: config.task || config.note || '（未填写内容）' }
    case 'approval':
      return { title: '人工确认', sub: config.note || '运行时暂停，等待人工过审' }
    default:
      return { title: node.title, sub: typeDef(node.type).desc }
  }
}

/* ------------------------------ 保存 / 加载 ------------------------------ */

function toFlow(): GameFlow {
  // 深拷贝成纯数据：节点配置里有 files / images 等嵌套数组，直接传 Vue 响应式代理会报 "could not be cloned"
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
  return plain({
    id: flowId.value,
    name: flowName.value.trim() || '未命名流程',
    description: flowDesc.value,
    nodes: nodes.value,
    edges: edges.value,
    createdAt: createdAt.value,
    updatedAt: ''
  }) as GameFlow
}

async function save(): Promise<GameFlow | null> {
  saving.value = true
  try {
    const saved = await window.api.gameDev.saveFlow(toFlow())
    createdAt.value = saved.createdAt
    dirty.value = false
    ElMessage.success('流程已保存')
    return saved
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
    return null
  } finally {
    saving.value = false
  }
}

async function loadFlow(): Promise<void> {
  const list = await window.api.gameDev.listFlows()
  const flow = list.find((item) => item.id === flowId.value)
  if (!flow) {
    ElMessage.warning('流程不存在，已返回列表')
    void router.replace('/game-dev/flows')
    return
  }
  flowName.value = flow.name
  flowDesc.value = flow.description
  createdAt.value = flow.createdAt
  nodes.value = flow.nodes.map((node) => ({ ...node, config: { ...node.config } }))
  edges.value = flow.edges.map((edge) => ({ ...edge }))
  for (const node of nodes.value) {
    if (node.type === 'image' && node.config.imageRef) void loadImagePreview(node)
    if (node.type === 'video' && node.config.videoRef) void loadVideoPreview(node)
  }
  dirty.value = false
  resetHistory()
  if (nodes.value.length) requestAnimationFrame(() => fitView())
  if (!nodes.value.length) {
    const start = makeNode('start')
    const task = makeNode('task')
    const agent = makeNode('agent')
    const end = makeNode('end')
    start.x = 80
    start.y = 200
    task.x = 360
    task.y = 200
    agent.x = 640
    agent.y = 200
    end.x = 920
    end.y = 200
    task.config.task = '整理需求与素材清单'
    nodes.value = [start, task, agent, end]
    edges.value = [
      { id: 'edge_seed_1', from: start.id, to: task.id, fromPort: 'out' },
      { id: 'edge_seed_2', from: task.id, to: agent.id, fromPort: 'out' },
      { id: 'edge_seed_3', from: agent.id, to: end.id, fromPort: 'out' }
    ]
    dirty.value = true
    resetHistory()
  }
}

async function loadSideData(): Promise<void> {
  window.api.gameDev.ffmpegStatus().then((status) => {
    ffmpegStatus.value = status
  })
  const [taskList, agentList, workflowList, llmView, mediaList, flowList, customNodeList] = await Promise.all([
    window.api.gameDev.listTasks(),
    window.api.agent.list(),
    window.api.comfy.workflows(),
    window.api.llm.config(),
    window.api.media.list(),
    window.api.gameDev.listFlows(),
    window.api.customNodes.list()
  ])
  tasks.value = taskList
  agents.value = agentList
  workflows.value = workflowList
  llmConfig.value = llmView
  mediaItems.value = mediaList
  allFlows.value = flowList
  customNodes.value = customNodeList
}

/* ------------------------------ 运行引擎 ------------------------------ */

/** 运行上下文：当前执行的流程（子流程调用时切换到子流程的节点 / 连线） */
interface RunContext {
  nodes: GameFlowNode[]
  edges: GameFlowEdge[]
  flowId: string
  flowName: string
}

function edgesFrom(node: GameFlowNode, ctx?: RunContext): GameFlowEdge[] {
  const list = ctx ? ctx.edges : edges.value
  return list.filter((edge) => edge.from === node.id)
}

function incomingEdges(node: GameFlowNode, port?: string, ctx?: RunContext): GameFlowEdge[] {
  const list = ctx ? ctx.edges : edges.value
  return list.filter(
    (edge) =>
      edge.to === node.id &&
      (port === undefined || (edge.toPort ?? firstInputPort(node)) === port)
  )
}

function incomingNodes(node: GameFlowNode, port?: string, ctx?: RunContext): GameFlowNode[] {
  const list = ctx ? ctx.nodes : nodes.value
  return incomingEdges(node, port, ctx)
    .map((edge) => list.find((item) => item.id === edge.from))
    .filter((item): item is GameFlowNode => Boolean(item))
}

/** 批量处理节点：取「处理组件」输入口的上游节点 */
function processorNode(node: GameFlowNode, ctx?: RunContext): GameFlowNode | null {
  const fromPort = incomingNodes(node, 'processor', ctx)[0]
  if (fromPort) return fromPort
  const comfy = incomingNodes(node, undefined, ctx).find((item) => item.type === 'comfy')
  return comfy ?? null
}

/** 批量处理节点：取「帧序列」输入口的上游抽帧节点 */
function framesSourceNode(node: GameFlowNode, ctx?: RunContext): GameFlowNode | null {
  const direct = incomingNodes(node, 'frames', ctx)[0]
  if (direct) return direct
  return incomingNodes(node, undefined, ctx).find((item) => item.type === 'frames') ?? null
}

/** 能作为 ComfyUI 图片入参的上游节点（图片 / 文件上传） */
function imageInputNodes(node: GameFlowNode, ctx?: RunContext): GameFlowNode[] {
  return incomingNodes(node, undefined, ctx).filter(
    (item) => item.type === 'image' || item.type === 'upload' || item.type === 'imagesave'
  )
}

/** 收集上游连线节点提供的参考图，上传到 ComfyUI input，返回文件名列表 */
async function collectUpstreamImages(node: GameFlowNode, ctx?: RunContext): Promise<string[]> {
  const names: string[] = []
  const sources = incomingNodes(node, undefined, ctx)
  if (!sources.length) return names
  for (const source of sources) {
    if (source.type === 'image') {
      const kind = source.config.imageKind ?? 'media'
      const ref = source.config.imageRef ?? ''
      if (!ref) continue
      runLog.value.push(`  · 入参：上传图片「${source.config.imageName || ref}」（${kind}）`)
      let result: { ok: boolean; name?: string; error?: string } = { ok: false }
      if (kind === 'media') {
        const item = mediaItems.value.find((entry) => entry.id === ref)
        if (!item) {
          runLog.value.push('    ✗ 媒体库里找不到这张图')
          continue
        }
        result = await window.api.comfy.uploadOutput(item.filename, item.subfolder ?? '')
      } else if (kind === 'file') {
        result = await window.api.comfy.uploadPath(ref)
      } else {
        result = await window.api.comfy.uploadUrl(ref)
      }
      if (result.ok && result.name) names.push(result.name)
      else runLog.value.push(`    ✗ ${result.error || '上传失败'}`)
    } else if (source.type === 'imagesave') {
      const saved = imageSaveResults.value[source.id]
      const paths = saved?.paths ?? []
      for (const imagePath of paths.slice(0, 4)) {
        const result = await window.api.comfy.uploadPath(imagePath)
        if (result.ok && result.name) names.push(result.name)
        else runLog.value.push(`    ✗ ${result.error || '上传失败'}`)
      }
    } else if (source.type === 'upload') {
      const imageFiles = (source.config.files ?? []).filter((file) =>
        /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name || file.path)
      )
      for (const file of imageFiles) {
        runLog.value.push(`  · 入参：上传文件「${file.name}」`)
        const result = await window.api.comfy.uploadPath(file.path)
        if (result.ok && result.name) names.push(result.name)
        else runLog.value.push(`    ✗ ${result.error || '上传失败'}`)
      }
    }
    if (names.length >= 4) break
  }
  return names.slice(0, 4)
}

async function dispatchNode(node: GameFlowNode): Promise<boolean> {
  const agentId = node.config.agentId ?? ''
  const agentName = node.config.agentName || agentOptions.value.find((item) => item.id === agentId)?.name || ''
  const task = (node.config.task || node.title).trim()
  if (!agentId || !agentName) {
    ElMessage.warning(`节点「${node.title}」还没选 Agent`)
    return false
  }
  if (!task) {
    ElMessage.warning(`节点「${node.title}」没有任务内容`)
    return false
  }
  try {
    const created = await window.api.gameDev.dispatchTask({
      flowId: flowId.value,
      flowName: flowName.value,
      nodeId: node.id,
      nodeTitle: node.title,
      agentId,
      agentName,
      task
    })
    tasks.value = [created, ...tasks.value]
    await window.api.gameDev.updateTaskStatus(created.id, 'running')
    runLog.value.push(`  → 调起 ${agentName} 执行任务…`)
    const result = await window.api.agent.runTask({
      agentId,
      prompt: task,
      cwd: node.config.agentCwd || undefined
    })
    const output = (result.output || '').trim()
    const tail = output.split(/\r?\n/).filter(Boolean).slice(-8).join('\n')
    if (tail) {
      for (const line of tail.split('\n')) runLog.value.push(`  │ ${line.slice(0, 300)}`)
    }
    if (result.ok) {
      await window.api.gameDev.updateTaskStatus(created.id, 'done', output)
      created.status = 'done'
      created.message = output
      runLog.value.push(`  ✓ ${agentName} 执行完成（${Math.round(result.durationMs / 1000)}s）`)
      ElMessage.success(`${agentName} 执行完成`)
    } else {
      const message = result.error || '执行失败'
      await window.api.gameDev.updateTaskStatus(created.id, 'failed', output || message)
      created.status = 'failed'
      created.message = output || message
      runLog.value.push(`  ✗ ${agentName} 执行失败：${message.slice(0, 300)}`)
      ElMessage.error(`${agentName} 执行失败：${message.slice(0, 120)}`)
    }
    return result.ok
  } catch (error) {
    runLog.value.push(`  ✗ 派发失败：${(error as Error).message}`)
    ElMessage.error(`派发失败：${(error as Error).message}`)
    return false
  }
}

async function runHttpNode(node: GameFlowNode): Promise<void> {
  const url = (node.config.url ?? '').trim()
  if (!url) {
    runLog.value.push('  ✗ HTTP：没有填 URL')
    return
  }
  runLog.value.push(`  → ${node.config.method || 'GET'} ${url}`)
  const result = await window.api.gameDev.httpRequest({
    method: node.config.method || 'GET',
    url,
    headers: node.config.headers || '',
    body: node.config.body || ''
  })
  if (result.error) {
    runLog.value.push(`  ✗ ${result.error}`)
    return
  }
  runLog.value.push(`  ✓ HTTP ${result.status}${result.ok ? '' : '（非 2xx）'}：${result.body.slice(0, 120)}`)
}

async function loadImagePreview(node: GameFlowNode): Promise<void> {
  const kind = node.config.imageKind ?? 'media'
  const ref = node.config.imageRef ?? ''
  if (!ref) {
    ElMessage.warning('先选择图片')
    return
  }
  imageLoading.value = true
  try {
    const result = await window.api.gameDev.resolveImage({ kind, ref })
    if (!result.ok || !result.dataUrl) {
      ElMessage.error(result.error || '预览失败')
      return
    }
    imagePreviews.value = {
      ...imagePreviews.value,
      [node.id]: { dataUrl: result.dataUrl, name: result.name || node.config.imageName || 'image.png' }
    }
    if (result.name && !node.config.imageName) {
      node.config.imageName = result.name
    }
  } finally {
    imageLoading.value = false
  }
}

async function loadVideoPreview(node: GameFlowNode): Promise<void> {
  const kind = node.config.videoKind ?? 'media'
  const ref = node.config.videoRef ?? ''
  if (!ref) {
    ElMessage.warning('先选择视频')
    return
  }
  videoLoading.value = true
  try {
    const result = await window.api.gameDev.resolveVideo({ kind, ref })
    if (!result.ok || !result.dataUrl) {
      ElMessage.error(result.error || '预览失败')
      return
    }
    videoPreviews.value = {
      ...videoPreviews.value,
      [node.id]: { dataUrl: result.dataUrl, name: result.name || node.config.videoName || 'video.mp4' }
    }
    if (result.name && !node.config.videoName) node.config.videoName = result.name
  } finally {
    videoLoading.value = false
  }
}

async function pickVideoFile(): Promise<void> {
  const node = selectedNode.value
  if (!node) return
  const result = await window.api.gameDev.pickVideo()
  if (!result.ok) {
    if (result.error) ElMessage.error(result.error)
    return
  }
  node.config.videoKind = 'file'
  node.config.videoRef = result.path ?? ''
  node.config.videoName = result.name ?? ''
  if (result.dataUrl) {
    videoPreviews.value = {
      ...videoPreviews.value,
      [node.id]: { dataUrl: result.dataUrl, name: result.name ?? 'video.mp4' }
    }
  }
  markDirty()
}

function selectMediaVideo(node: GameFlowNode, mediaId: string): void {
  const item = mediaItems.value.find((entry) => entry.id === mediaId)
  node.config.videoKind = 'media'
  node.config.videoRef = mediaId
  node.config.videoName = item?.filename ?? ''
  markDirty()
  void loadVideoPreview(node)
}

function frameSources(node: GameFlowNode): GameFlowNode[] {
  return incomingNodes(node).filter((item) => item.type === 'video' && item.config.videoRef)
}

async function runFramesNode(node: GameFlowNode): Promise<void> {
  const cfg = node.config
  runLog.value.push(`  · 抽帧策略：${frameStrategyLabel(cfg.frameStrategy)}`)
  let kind: 'file' | 'media' | 'url' = 'file'
  let ref = ''
  const upstream = frameSources(node)[0]
  if (upstream) {
    kind = upstream.config.videoKind ?? 'media'
    ref = upstream.config.videoRef ?? ''
    runLog.value.push(`  · 来源：上游视频节点「${upstream.title}」`)
  } else if (cfg.frameFilePath) {
    kind = 'file'
    ref = cfg.frameFilePath
    runLog.value.push(`  · 来源：本地视频 ${cfg.frameFilePath}`)
  }
  if (!ref) {
    runLog.value.push('  ✗ 没有视频来源：连一个视频节点，或在检查器里选本地视频')
    return
  }
  if (!cfg.frameOutputDir) {
    runLog.value.push('  ✗ 还没有设置输出目录')
    return
  }
  framesLoading.value = true
  try {
    runLog.value.push(`  → ffmpeg 抽帧到 ${cfg.frameOutputDir}`)
    const result = await window.api.gameDev.extractFrames({
      kind,
      ref,
      strategy: cfg.frameStrategy || 'interval',
      intervalSec: cfg.frameIntervalSec ?? 1,
      fps: cfg.frameFps ?? 2,
      count: cfg.frameCount ?? 12,
      sceneThreshold: cfg.frameSceneThreshold ?? 0.3,
      outputDir: cfg.frameOutputDir,
      prefix: cfg.framePrefix || 'frame',
      format: cfg.frameFormat === 'jpg' ? 'jpg' : 'png',
      maxFrames: cfg.frameMaxFrames ?? 60
    })
    if (!result.ok) {
      runLog.value.push(`  ✗ ${result.error || '抽帧失败'}`)
      return
    }
    framesResults.value = {
      ...framesResults.value,
      [node.id]: { count: result.count, dir: result.dir ?? '', files: result.files }
    }
    runLog.value.push(`  ✓ 抽出 ${result.count} 帧 → ${result.dir}`)
    if (result.duration) runLog.value.push(`  · 视频时长：${result.duration.toFixed(1)}s`)
    const previews: string[] = []
    for (const framePath of result.files.slice(0, 4)) {
      const preview = await window.api.gameDev.resolveImage({ kind: 'file', ref: framePath })
      if (preview.ok && preview.dataUrl) previews.push(preview.dataUrl)
    }
    framesPreviews.value = { ...framesPreviews.value, [node.id]: previews }
  } finally {
    framesLoading.value = false
  }
}

function stopFramePlay(): void {
  framePlaying.value = false
  if (frameTimer !== null) {
    window.clearInterval(frameTimer)
    frameTimer = null
  }
}

function toggleFramePlay(): void {
  if (framePlaying.value) {
    stopFramePlay()
    return
  }
  if (framePreviewImages.value.length <= 1) return
  framePlaying.value = true
  frameTimer = window.setInterval(() => {
    const total = framePreviewImages.value.length
    if (!total) return
    framePreviewIndex.value = (framePreviewIndex.value + 1) % total
  }, Math.max(40, Math.round(1000 / Math.max(1, framePlayFps.value))))
}

function stepFrame(delta: number): void {
  const total = framePreviewImages.value.length
  if (!total) return
  stopFramePlay()
  framePreviewIndex.value = (framePreviewIndex.value + delta + total) % total
}

async function openFramesPreview(node: GameFlowNode): Promise<void> {
  const result = framesResults.value[node.id]
  if (!result || !result.files.length) {
    ElMessage.warning('还没有抽帧结果，先运行一次流程')
    return
  }
  framePreviewNodeId.value = node.id
  framePreviewIndex.value = 0
  framePreviewImages.value = []
  framePreviewVisible.value = true
  framePreviewLoading.value = true
  stopFramePlay()
  try {
    const files = result.files.slice(0, 120)
    const images: Array<{ name: string; dataUrl: string }> = []
    for (const filePath of files) {
      const resolved = await window.api.gameDev.resolveImage({ kind: 'file', ref: filePath })
      if (resolved.ok && resolved.dataUrl) {
        images.push({ name: resolved.name || filePath.split(/[\\/]/).pop() || 'frame', dataUrl: resolved.dataUrl })
      }
      if (images.length >= 120) break
    }
    framePreviewImages.value = images
    if (result.count > 120) {
      ElMessage.info(`共 ${result.count} 帧，只预览前 120 帧`)
    }
  } finally {
    framePreviewLoading.value = false
  }
}

function closeFramesPreview(): void {
  stopFramePlay()
  framePreviewVisible.value = false
}

/** 批量处理节点的上游帧来源：优先用上游抽帧节点本次运行的帧，否则读它的输出目录 */
async function batchInputFrames(node: GameFlowNode, ctx?: RunContext): Promise<Array<{ path: string; name: string }>> {
  const framesNode = framesSourceNode(node, ctx)
  if (framesNode) {
    const result = framesResults.value[framesNode.id]
    if (result?.files.length) {
      return result.files.map((filePath) => ({
        path: filePath,
        name: filePath.split(/[\\/]/).pop() ?? 'frame.png'
      }))
    }
    if (framesNode.config.frameOutputDir) {
      const listed = await window.api.gameDev.listImages(framesNode.config.frameOutputDir)
      if (listed.length) return listed.map((file) => ({ path: file.path, name: file.name }))
    }
  }
  const saveNode = incomingNodes(node, undefined, ctx).find((item) => item.type === 'imagesave')
  if (saveNode) {
    const saved = imageSaveResults.value[saveNode.id]
    if (saved?.paths.length) {
      return saved.paths.map((imagePath) => ({
        path: imagePath,
        name: imagePath.split(/[\\/]/).pop() ?? 'image.png'
      }))
    }
  }
  if (framesNode) return []
  const sourceDir = (node.config.batchSourceDir ?? '').trim()
  if (sourceDir) {
    const listed = await window.api.gameDev.listImages(sourceDir)
    return listed.map((file) => ({ path: file.path, name: file.name }))
  }
  return []
}

async function runBatchComfyNode(node: GameFlowNode, ctx?: RunContext): Promise<void> {
  const cfg = node.config
  const processor = processorNode(node, ctx)
  const workflowId = processor?.config.workflowId || cfg.workflowId || ''
  const workflowName = processor?.config.workflowName || cfg.workflowName || workflowId
  if (!processor) {
    runLog.value.push('  ✗ 批量处理：没有接「处理组件」——把一个 ComfyUI 节点连到本节点的「处理组件」输入口')
    return
  }
  if (!workflowId) {
    runLog.value.push(`  ✗ 批量处理：处理组件「${processor.title}」还没选工作流`)
    return
  }
  if (processor.config.mode === 'remote') {
    runLog.value.push('  ! 批量处理暂只支持本地 ComfyUI（处理组件为远程模式）')
  }
  runLog.value.push(`  · 处理器：ComfyUI 节点「${processor.title}」→ 工作流「${workflowName}」`)
  const frames = await batchInputFrames(node, ctx)
  if (!frames.length) {
    runLog.value.push('  ✗ 批量处理：没有输入图片序列（把「抽帧」节点连到本节点的「帧序列」输入口，或填图片目录）')
    return
  }
  const outputDir = (cfg.batchOutputDir ?? '').trim()
  const limit = Math.max(1, Math.min(500, Math.round(cfg.batchMaxFrames ?? 30)))
  const targets = frames.slice(0, limit)
  runLog.value.push(`  · 批量处理：${targets.length}/${frames.length} 张`)
  if (outputDir) runLog.value.push(`  · 输出目录：${outputDir}`)
  batchProgress.value = { ...batchProgress.value, [node.id]: { done: 0, total: targets.length, failed: 0 } }
  let done = 0
  let failed = 0
  const delay = Math.max(0, Math.min(10000, cfg.batchDelayMs ?? 300))
  const timeoutMs = Math.max(10000, Math.min(1800000, (cfg.batchTimeoutSec ?? 240) * 1000))
  for (let index = 0; index < targets.length; index += 1) {
    if (stopRequested.value) break
    const frame = targets[index]
    const label = `[${index + 1}/${targets.length}] ${frame.name}`
    runLog.value.push(`  → ${label} 上传中…`)
    try {
      const uploaded = await window.api.comfy.uploadPath(frame.path)
      if (!uploaded.ok || !uploaded.name) throw new Error(uploaded.error || '上传失败')
      runLog.value.push(`    · 已上传为 ${uploaded.name}`)
      const { jobId } = await window.api.comfy.run({
        workflowId,
        inputs: { images: [uploaded.name] }
      })
      activeComfyJobs.add(jobId)
      const deadline = Date.now() + timeoutMs
      let finished = false
      let lastProgress = -1
      while (Date.now() < deadline) {
        if (!(await sleepUnlessStopped(1200))) break
        const job = await window.api.comfy.job(jobId)
        if (!job) continue
        const percent = Math.round((job.progress ?? 0) * 100)
        if (percent >= 0 && Math.abs(percent - lastProgress) >= 10) {
          lastProgress = percent
          runLog.value.push(`    · 进度 ${percent}%`)
        }
        if (job.status === 'success') {
          const output = (job.outputs ?? [])[0]
          if (output && outputDir) {
            const image = await window.api.comfy.output(
              output.filename,
              output.subfolder ?? '',
              output.storage || 'output'
            )
            const ext = output.filename.toLowerCase().endsWith('.jpg') ? 'jpg' : 'png'
            const stem = frame.name.replace(/\.[^.]+$/, '')
            const saved = await window.api.gameDev.saveImageTo({
              dataUrl: image.dataUrl,
              targetDir: outputDir,
              fileName: `${cfg.batchPrefix || 'result'}_${stem}.${ext}`
            })
            if (saved.ok) {
              runLog.value.push(`    ✓ ${saved.path}`)
              batchImagePaths.value = {
                ...batchImagePaths.value,
                [node.id]: [...(batchImagePaths.value[node.id] ?? []), saved.path as string]
              }
            } else {
              runLog.value.push(`    ! 保存失败：${saved.error || ''}`)
            }
          } else {
            runLog.value.push(`    ✓ 完成：${output?.filename ?? '无输出文件'}`)
          }
          finished = true
          done += 1
          break
        }
        if (job.status === 'failed' || job.status === 'canceled') {
          if (stopRequested.value) break
          throw new Error(job.message || job.status)
        }
      }
      activeComfyJobs.delete(jobId)
      if (!finished) {
        await window.api.comfy.cancel(jobId).catch(() => null)
        if (stopRequested.value) {
          runLog.value.push('    ⏹ 已终止，该任务已取消')
          break
        }
        throw new Error('等待 ComfyUI 超时（已取消该任务）')
      }
    } catch (error) {
      failed += 1
      runLog.value.push(`    ✗ ${label} 失败：${(error as Error).message}`)
    }
    batchProgress.value = {
      ...batchProgress.value,
      [node.id]: { done, total: targets.length, failed }
    }
    if (delay > 0 && index < targets.length - 1 && !(await sleepUnlessStopped(delay))) break
  }
  if (stopRequested.value) {
    runLog.value.push(`  ⏹ 已终止：本次处理到 ${done} / ${targets.length}${failed ? `，失败 ${failed}` : ''}`)
  } else {
    runLog.value.push(`  ${failed ? '⚠' : '✓'} 批量处理结束：成功 ${done} / 共 ${targets.length}${failed ? `，失败 ${failed}` : ''}`)
  }
}

async function pickFramesVideo(node: GameFlowNode): Promise<void> {
  const result = await window.api.gameDev.pickVideo()
  if (!result.ok) {
    if (result.error) ElMessage.error(result.error)
    return
  }
  node.config.frameFilePath = result.path ?? ''
  markDirty()
}

async function ensureVideoPreview(node: GameFlowNode): Promise<string> {
  if (videoPreviews.value[node.id]?.dataUrl) return videoPreviews.value[node.id].dataUrl
  await loadVideoPreview(node)
  return videoPreviews.value[node.id]?.dataUrl ?? ''
}

function videoFileName(node: GameFlowNode, name: string): string {
  const custom = (node.config.videoSaveName ?? '').trim()
  if (!custom) return name || 'video.mp4'
  return /\.(mp4|webm|mov|mkv|avi|gif)$/i.test(custom) ? custom : `${custom}.mp4`
}

/** 播放视频（节点卡片 / 检查器点开） */
function openVideoDialog(node: GameFlowNode): void {
  videoDialogNodeId.value = node.id
  videoDialogVisible.value = true
  if (!videoPreviews.value[node.id]?.dataUrl) void loadVideoPreview(node)
}

/** 保存：有指定目录就直接写进去，没有就弹「另存为」 */
async function saveVideoNode(node?: GameFlowNode): Promise<boolean> {
  const target = node ?? selectedNode.value
  if (!target) return false
  const dataUrl = await ensureVideoPreview(target)
  if (!dataUrl) {
    ElMessage.warning('还没有可保存的视频')
    return false
  }
  const saveDir = (target.config.videoSaveDir ?? '').trim()
  const name = videoFileName(target, videoPreviews.value[target.id]?.name || target.config.videoName || 'video.mp4')
  if (saveDir) {
    const result = await window.api.gameDev.saveVideoTo({ dataUrl, targetDir: saveDir, fileName: name })
    if (result.ok) {
      ElMessage.success(`已保存到：${result.path}`)
      return true
    }
    ElMessage.error(result.error || '保存失败')
    return false
  }
  const result = await window.api.gameDev.saveVideo({
    dataUrl,
    suggestedName: name
  })
  if (result.ok) {
    ElMessage.success(`已保存：${result.path}`)
    return true
  }
  if (!result.canceled) ElMessage.error(result.error || '保存失败')
  return false
}

/** 另存为（总是弹系统保存框） */
async function saveVideoAs(node?: GameFlowNode): Promise<void> {
  const target = node ?? selectedNode.value
  if (!target) return
  const dataUrl = await ensureVideoPreview(target)
  if (!dataUrl) {
    ElMessage.warning('还没有可保存的视频')
    return
  }
  const result = await window.api.gameDev.saveVideo({
    dataUrl,
    suggestedName: videoFileName(target, videoPreviews.value[target.id]?.name || target.config.videoName || 'video.mp4')
  })
  if (result.ok) ElMessage.success(`已保存：${result.path}`)
  else if (!result.canceled) ElMessage.error(result.error || '保存失败')
}

/** 汇总上游节点的图片：图片加载 / 抽帧 / 批量处理 / 图片保存 */
async function collectUpstreamImageData(node: GameFlowNode, ctx?: RunContext): Promise<Array<{ name: string; dataUrl: string }>> {
  const images: Array<{ name: string; dataUrl: string }> = []
  for (const source of incomingNodes(node, undefined, ctx)) {
    if (source.type === 'image') {
      const kind = source.config.imageKind ?? 'media'
      const ref = source.config.imageRef ?? ''
      if (!ref) continue
      const resolved = await window.api.gameDev.resolveImage({ kind, ref })
      if (resolved.ok && resolved.dataUrl) {
        images.push({
          name: resolved.name || source.config.imageName || 'image.png',
          dataUrl: resolved.dataUrl
        })
      }
      continue
    }
    if (source.type === 'frames') {
      const frames = framesResults.value[source.id]
      for (const framePath of frames?.files ?? []) {
        const resolved = await window.api.gameDev.resolveImage({ kind: 'file', ref: framePath })
        if (resolved.ok && resolved.dataUrl) {
          images.push({
            name: resolved.name || framePath.split(/[\\/]/).pop() || 'frame.png',
            dataUrl: resolved.dataUrl
          })
        }
      }
      continue
    }
    if (source.type === 'batchcomfy') {
      for (const imagePath of batchImagePaths.value[source.id] ?? []) {
        const resolved = await window.api.gameDev.resolveImage({ kind: 'file', ref: imagePath })
        if (resolved.ok && resolved.dataUrl) {
          images.push({
            name: resolved.name || imagePath.split(/[\\/]/).pop() || 'image.png',
            dataUrl: resolved.dataUrl
          })
        }
      }
      continue
    }
    if (source.type === 'imagesave') {
      for (const imagePath of imageSaveResults.value[source.id]?.paths ?? []) {
        const resolved = await window.api.gameDev.resolveImage({ kind: 'file', ref: imagePath })
        if (resolved.ok && resolved.dataUrl) {
          images.push({
            name: resolved.name || imagePath.split(/[\\/]/).pop() || 'image.png',
            dataUrl: resolved.dataUrl
          })
        }
      }
    }
  }
  return images
}

function syncImageSavePreviews(nodeId: string): void {
  const result = imageSaveResults.value[nodeId]
  if (!result) return
  void (async () => {
    const previews: string[] = []
    for (const imagePath of result.paths.slice(0, 60)) {
      const resolved = await window.api.gameDev.resolveImage({ kind: 'file', ref: imagePath })
      if (resolved.ok && resolved.dataUrl) previews.push(resolved.dataUrl)
    }
    imageSavePreviews.value = { ...imageSavePreviews.value, [nodeId]: previews }
  })()
}

async function runImageSaveNode(node: GameFlowNode, ctx?: RunContext): Promise<void> {
  const images = await collectUpstreamImageData(node, ctx)
  if (!images.length) {
    runLog.value.push('  ✗ 图片保存：没有上游图片（连图片加载 / 抽帧 / 批量处理 / 图片保存节点）')
    return
  }
  const dir = (node.config.imageSaveDir ?? '').trim()
  const prefix = (node.config.imageSavePrefix || 'img').replace(/[\\/:*?"<>|]/g, '_')
  const paths: string[] = []
  if (!dir) {
    runLog.value.push(`  · 图片保存：共 ${images.length} 张，未设置输出目录（仅预览 / 传递给下游，不落盘）`)
    imageSaveResults.value = { ...imageSaveResults.value, [node.id]: { paths: [], dir: '' } }
    imageSavePreviews.value = {
      ...imageSavePreviews.value,
      [node.id]: images.slice(0, 60).map((item) => item.dataUrl)
    }
    return
  }
  runLog.value.push(`  · 图片保存：${images.length} 张 → ${dir}`)
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index]
    const extMatch = image.dataUrl.match(/^data:image\/([a-z+]+)/i)
    const ext = extMatch?.[1] === 'jpeg' ? 'jpg' : extMatch?.[1] || 'png'
    const saved = await window.api.gameDev.saveImageTo({
      dataUrl: image.dataUrl,
      targetDir: dir,
      fileName: `${prefix}_${String(index).padStart(3, '0')}.${ext}`
    })
    if (saved.ok && saved.path) {
      paths.push(saved.path)
      runLog.value.push(`    ✓ ${saved.path}`)
    } else {
      runLog.value.push(`    ! 第 ${index + 1} 张保存失败：${saved.error || ''}`)
    }
  }
  imageSaveResults.value = { ...imageSaveResults.value, [node.id]: { paths, dir } }
  syncImageSavePreviews(node.id)
  runLog.value.push(`  ✓ 图片保存完成：${paths.length}/${images.length} 张`)
}

async function openImageSavePreview(node: GameFlowNode): Promise<void> {
  const result = imageSaveResults.value[node.id]
  const images = imageSavePreviews.value[node.id] ?? []
  if (!result || !images.length) {
    ElMessage.warning('还没有可预览的图片，先运行一次流程')
    return
  }
  savePreviewNodeId.value = node.id
  savePreviewImages.value = result.paths
    .map((imagePath, index) => ({
      name: imagePath.split(/[\\/]/).pop() || `image_${index}.png`,
      dataUrl: images[index] ?? ''
    }))
    .filter((item) => item.dataUrl)
  savePreviewIndex.value = 0
  savePreviewVisible.value = true
}

/* ------------------------------ 结果预览节点 ------------------------------ */

const previewItems = computed<PreviewItem[]>(
  () => previewResults.value[previewDialogNodeId.value]?.items ?? []
)
const previewActiveItem = computed<PreviewItem | null>(
  () => previewItems.value[previewActiveIndex.value] ?? null
)
const previewActiveHtml = computed(() =>
  previewActiveItem.value?.kind === 'markdown'
    ? renderMarkdown(previewActiveItem.value.text ?? '')
    : ''
)
const previewNodeTitle = computed(
  () => nodes.value.find((item) => item.id === previewDialogNodeId.value)?.title ?? '结果预览'
)
const previewDialogTitle = computed(() =>
  previewNodeTitle.value && previewNodeTitle.value !== '结果预览'
    ? `结果预览 · ${previewNodeTitle.value}`
    : '结果预览'
)

function showPreviewDialog(nodeId: string): void {
  previewDialogNodeId.value = nodeId
  previewActiveIndex.value = 0
  previewDialogVisible.value = true
}

/** 节点卡片缩略图：有图片结果就显示第一张 */
function previewThumb(node: GameFlowNode): string {
  return previewResults.value[node.id]?.items.find((item) => item.kind === 'image' && item.dataUrl)?.dataUrl ?? ''
}

async function readPreviewFileIntoItem(
  filePath: string,
  fallbackName?: string
): Promise<PreviewItem | null> {
  const read = await window.api.gameDev.readPreviewFile(filePath)
  if (!read.ok || !read.kind) {
    runLog.value.push(`  ! 读不出预览内容：${read.error ?? filePath}`)
    return null
  }
  return {
    name: read.name || fallbackName || fileBaseName(filePath),
    path: read.path || filePath,
    kind: read.kind,
    text: read.text,
    dataUrl: read.dataUrl
  }
}

/** 汇总上游节点产出的可预览资源：OCR 文本 / LLM 文本 / 图片 / 抽帧 / 文件 */
async function collectPreviewItems(node: GameFlowNode, ctx?: RunContext): Promise<PreviewItem[]> {
  const items: PreviewItem[] = []
  const seen = new Set<string>()
  const add = (item: PreviewItem): void => {
    const key = item.path ? `path:${item.path}` : `name:${item.kind}:${item.name}`
    if (seen.has(key)) return
    seen.add(key)
    items.push(item)
  }
  const addFile = async (filePath: string, fallbackName?: string): Promise<void> => {
    if (!filePath) return
    const item = await readPreviewFileIntoItem(filePath, fallbackName)
    if (item) add(item)
  }

  for (const source of incomingNodes(node, undefined, ctx)) {
    if (items.length >= 40) break
    switch (source.type) {
      case 'ocr': {
        const result = ocrResults.value[source.id]
        if (result?.text) {
          add({
            name: `${source.title}.md`,
            path: '',
            kind: 'markdown',
            text: result.text
          })
        }
        if (result?.savedPath) await addFile(result.savedPath)
        break
      }
      case 'llm': {
        const result = llmResults.value[source.id]
        if (result?.text) {
          add({ name: `${source.title}.md`, path: '', kind: 'markdown', text: result.text })
        }
        break
      }
      case 'custom': {
        const result = customResults.value[source.id]
        if (result?.text) {
          add({ name: `${source.title}.md`, path: '', kind: 'markdown', text: result.text })
        }
        break
      }
      case 'image': {
        const kind = source.config.imageKind ?? 'media'
        const ref = (source.config.imageRef ?? '').trim()
        if (!ref) break
        const resolved = await window.api.gameDev.resolveImage({ kind, ref })
        if (resolved.ok && resolved.dataUrl) {
          add({
            name: resolved.name || source.config.imageName || fileBaseName(ref),
            path: '',
            kind: 'image',
            dataUrl: resolved.dataUrl
          })
        } else {
          runLog.value.push(`  ! 图片读取失败：${resolved.error ?? ref}`)
        }
        break
      }
      case 'imagesave': {
        for (const imagePath of imageSaveResults.value[source.id]?.paths ?? []) {
          await addFile(imagePath)
        }
        break
      }
      case 'frames': {
        for (const framePath of framesResults.value[source.id]?.files ?? []) {
          await addFile(framePath)
        }
        break
      }
      case 'batchcomfy': {
        for (const imagePath of batchImagePaths.value[source.id] ?? []) {
          await addFile(imagePath)
        }
        break
      }
      case 'upload': {
        for (const file of source.config.files ?? []) {
          await addFile(file.path, file.name)
        }
        break
      }
      default:
        break
    }
  }
  return items.slice(0, 40)
}

async function loadPreviewItems(node: GameFlowNode, ctx?: RunContext): Promise<PreviewItem[]> {
  if ((node.config.previewSource ?? 'upstream') === 'file') {
    const filePath = (node.config.previewFile ?? '').trim()
    if (!filePath) return []
    const item = await readPreviewFileIntoItem(filePath)
    return item ? [item] : []
  }
  return collectPreviewItems(node, ctx)
}

/** 自定义组件：把上游文本交给组件定义里的大模型指令处理 */
async function runCustomNode(node: GameFlowNode, ctx?: RunContext): Promise<void> {
  const def = customNodeOf(node)
  if (!def) {
    runLog.value.push('  ✗ 自定义组件不存在（可能已被删除）：到「开发流程管理 → AI 助手」重新生成一个')
    return
  }
  const items = await collectPreviewItems(node, ctx)
  const materials = items.filter((item) => item.kind !== 'image' && (item.text ?? '').trim())
  runLog.value.push(`  · 组件「${def.name}」· 上游文本 ${materials.length} 段`)
  const context = materials.map((item) => `### ${item.name}\n\n${item.text}`).join('\n\n')
  const prompt = context ? `${def.prompt}\n\n--- 上游材料 ---\n${context}` : def.prompt
  try {
    const result = await window.api.llm.chat({
      prompt,
      system: '你是流程里的自定义组件：按指令处理输入，直接输出结果，不要寒暄、不要解释。',
      temperature: 0.3
    })
    if (!result.ok) {
      const hint =
        result.error === '返回内容为空'
          ? '返回内容为空：这个组件多半需要上游文本，检查是否连了 OCR / LLM / 文件节点，或把提示词写得更自包含'
          : result.error || '调用失败'
      runLog.value.push(`  ✗ ${hint}`)
      return
    }
    customResults.value = {
      ...customResults.value,
      [node.id]: { text: result.content, model: result.model || '' }
    }
    runLog.value.push(`  ✓ 输出 ${result.content.length} 字（${result.model || '默认模型'}）`)
  } catch (error) {
    runLog.value.push(`  ✗ ${(error as Error).message}`)
  }
}

async function runPreviewNode(node: GameFlowNode, ctx?: RunContext): Promise<void> {
  runLog.value.push(
    `  · 来源：${(node.config.previewSource ?? 'upstream') === 'file' ? '本地文件' : '上游节点结果'}`
  )
  const items = await loadPreviewItems(node, ctx)
  if (!items.length) {
    runLog.value.push('  ✗ 没有可预览的内容：先跑通上游节点，或改成「本地文件」模式选一个文件')
    return
  }
  previewResults.value = { ...previewResults.value, [node.id]: { items, at: Date.now() } }
  const images = items.filter((item) => item.kind === 'image').length
  runLog.value.push(
    `  ✓ 可预览 ${items.length} 项（文本 ${items.length - images} / 图片 ${images}）`
  )
  if (node.config.previewAutoOpen !== false) showPreviewDialog(node.id)
}

async function openPreviewDialog(node: GameFlowNode): Promise<void> {
  if (previewResults.value[node.id]?.items.length) {
    showPreviewDialog(node.id)
    return
  }
  if ((node.config.previewSource ?? 'upstream') === 'file') {
    await previewLocalFile(node)
    return
  }
  previewLoading.value = true
  try {
    const items = await collectPreviewItems(node)
    if (!items.length) {
      ElMessage.warning('还没有可预览的结果：先运行一次流程，或改成「本地文件」模式选一个文件')
      return
    }
    previewResults.value = { ...previewResults.value, [node.id]: { items, at: Date.now() } }
    showPreviewDialog(node.id)
  } finally {
    previewLoading.value = false
  }
}

async function pickPreviewFile(): Promise<void> {
  const node = selectedNode.value
  if (!node) return
  const result = await window.api.gameDev.pickPreviewFile()
  if (!result.ok) {
    if (result.error) ElMessage.error(result.error)
    return
  }
  node.config.previewSource = 'file'
  node.config.previewFile = result.file?.path ?? ''
  markDirty()
  await previewLocalFile(node)
}

async function previewLocalFile(node: GameFlowNode): Promise<void> {
  const filePath = (node.config.previewFile ?? '').trim()
  if (!filePath) {
    ElMessage.warning('先选一个文件')
    return
  }
  previewLoading.value = true
  try {
    const item = await readPreviewFileIntoItem(filePath)
    if (!item) {
      ElMessage.error('这个文件读不出来，换一个试试（支持 txt / md / 图片）')
      return
    }
    previewResults.value = { ...previewResults.value, [node.id]: { items: [item], at: Date.now() } }
    showPreviewDialog(node.id)
  } finally {
    previewLoading.value = false
  }
}

async function copyPreviewText(): Promise<void> {
  const item = previewActiveItem.value
  if (!item || item.kind === 'image' || !item.text) return
  try {
    await navigator.clipboard.writeText(item.text)
    ElMessage.success('内容已复制')
  } catch (error) {
    ElMessage.error(`复制失败：${(error as Error).message}`)
  }
}

function openPreviewItem(index: number): void {
  previewActiveIndex.value = index
}

async function pushAgentTaskToChat(node: GameFlowNode): Promise<void> {
  const text = (node.config.task || '').trim()
  if (!text) {
    ElMessage.warning('先填写任务内容')
    return
  }
  const result = await window.api.agent.pushDshChat({ text, submit: true })
  if (result.ok) ElMessage.success(result.message || '已发送到 DSH 对话')
  else ElMessage.warning(result.message || '发送失败')
}

async function pickUploadFiles(node: GameFlowNode): Promise<void> {
  const result = await window.api.gameDev.pickFiles()
  if (!result.ok) {
    if (result.error) ElMessage.error(result.error)
    return
  }
  const existing = new Set((node.config.files ?? []).map((file) => file.path))
  const merged = [...(node.config.files ?? [])]
  for (const file of result.files) {
    if (!existing.has(file.path)) merged.push(file)
  }
  node.config.files = merged.slice(0, 50)
  markDirty()
}

function removeUploadFile(node: GameFlowNode, filePath: string): void {
  node.config.files = (node.config.files ?? []).filter((file) => file.path !== filePath)
  markDirty()
}

async function pickImageFile(): Promise<void> {
  const node = selectedNode.value
  if (!node) return
  const result = await window.api.gameDev.pickImage()
  if (!result.ok) {
    if (result.error) ElMessage.error(result.error)
    return
  }
  node.config.imageKind = 'file'
  node.config.imageRef = result.path ?? ''
  node.config.imageName = result.name ?? ''
  if (result.dataUrl) {
    imagePreviews.value = {
      ...imagePreviews.value,
      [node.id]: { dataUrl: result.dataUrl, name: result.name ?? 'image.png' }
    }
  }
  markDirty()
}

function selectMediaImage(node: GameFlowNode, mediaId: string): void {
  const item = mediaItems.value.find((entry) => entry.id === mediaId)
  node.config.imageKind = 'media'
  node.config.imageRef = mediaId
  node.config.imageName = item?.filename ?? ''
  markDirty()
  void loadImagePreview(node)
}

async function saveImageNode(): Promise<void> {
  const node = selectedNode.value
  if (!node) return
  const preview = imagePreviews.value[node.id]
  if (!preview) {
    await loadImagePreview(node)
  }
  const dataUrl = imagePreviews.value[node.id]?.dataUrl
  if (!dataUrl) {
    ElMessage.warning('还没有可保存的图片')
    return
  }
  const result = await window.api.gameDev.saveImage({
    dataUrl,
    suggestedName: preview?.name || node.config.imageName || 'image.png'
  })
  if (result.ok) ElMessage.success(`已保存：${result.path}`)
  else if (!result.canceled) ElMessage.error(result.error || '保存失败')
}

async function runLlmNode(node: GameFlowNode): Promise<void> {
  const prompt = (node.config.task ?? '').trim()
  if (!prompt) {
    runLog.value.push('  ✗ LLM：没有提示词')
    return
  }
  runLog.value.push(`  → ${node.config.model || 'deepseek-v4-flash'} 调用中…`)
  const result = await window.api.llm.chat({
    prompt,
    system: node.config.system || '',
    model: node.config.model || 'deepseek-v4-flash',
    temperature: node.config.temperature ?? 0.7
  })
  if (!result.ok) {
    runLog.value.push(`  ✗ ${result.error || '调用失败'}`)
    return
  }
  const content = result.content.replace(/\s+/g, ' ').slice(0, 240)
  llmResults.value = {
    ...llmResults.value,
    [node.id]: { text: result.content, model: result.model || node.config.model || '' }
  }
  runLog.value.push(`  ✓ 返回（${result.model || node.config.model}）：${content}${result.content.length > 240 ? '…' : ''}`)
  if (result.usage) {
    runLog.value.push(`  · tokens：输入 ${result.usage.promptTokens} / 输出 ${result.usage.completionTokens}`)
  }
}

/* ------------------------------- OCR 节点 -------------------------------- */

/** 后端没起来时的兜底标签（提示词仍由后端提供，这里只用于显示） */
const OCR_PRESET_FALLBACK: Array<{ key: string; label: string }> = [
  { key: 'document', label: '整页解析（Markdown）' },
  { key: 'text', label: '纯文本转写' },
  { key: 'table', label: '表格转 OTSL' },
  { key: 'formula', label: '公式转 LaTeX' },
  { key: 'kie', label: '关键信息抽取（JSON）' }
]

function ocrPresetLabel(key?: string): string {
  const target = key || 'document'
  return (
    ocrPresets.value.find((item) => item.key === target)?.label ??
    OCR_PRESET_FALLBACK.find((item) => item.key === target)?.label ??
    '整页解析'
  )
}

/** 预设列表与模型状态从本地大模型后端取，避免提示词在前端再抄一份 */
async function refreshOcrPresets(): Promise<void> {
  try {
    const status = await window.api.localModel.status(false)
    ocrPresets.value = status.presets
    ocrRuntimeState.value = status.runtime.state
  } catch {
    ocrPresets.value = []
  }
}

function applyOcrPreset(node: GameFlowNode, key: string): void {
  node.config.ocrPreset = key
  const preset = ocrPresets.value.find((item) => item.key === key)
  if (preset) node.config.ocrPrompt = preset.prompt
  markDirty()
}

async function pickOcrOutputDir(): Promise<void> {
  const node = selectedNode.value
  if (!node) return
  const picked = await window.api.system.pickDirectory()
  if (picked) {
    node.config.ocrOutputDir = picked
    markDirty()
  }
}

function fileBaseName(target: string): string {
  return target.split(/[\\/]/).pop() ?? target
}

/** 汇总 OCR 的输入图：优先用上游图片节点，其次用节点自己选的图 */
async function ocrImageSources(
  node: GameFlowNode,
  ctx?: RunContext
): Promise<Array<{ name: string; path?: string; base64?: string }>> {
  const sources: Array<{ name: string; path?: string; base64?: string }> = []
  const push = (item: { name: string; path?: string; base64?: string }): void => {
    if (sources.length < MAX_OCR_IMAGES) sources.push(item)
  }

  for (const source of incomingNodes(node, undefined, ctx)) {
    if (source.type === 'image') {
      const kind = source.config.imageKind ?? 'media'
      const ref = (source.config.imageRef ?? '').trim()
      if (!ref) continue
      if (kind === 'file') {
        push({ name: source.config.imageName || fileBaseName(ref), path: ref })
        continue
      }
      const resolved = await window.api.gameDev.resolveImage({ kind, ref })
      if (resolved.ok && resolved.dataUrl) {
        push({ name: resolved.name || source.config.imageName || fileBaseName(ref), base64: resolved.dataUrl })
      } else {
        runLog.value.push(`  ! 上游图片读不出来：${ref}（${resolved.error ?? '未知原因'}）`)
      }
      continue
    }
    if (source.type === 'frames') {
      for (const framePath of framesResults.value[source.id]?.files ?? []) {
        push({ name: fileBaseName(framePath), path: framePath })
      }
      continue
    }
    if (source.type === 'imagesave') {
      for (const imagePath of imageSaveResults.value[source.id]?.paths ?? []) {
        push({ name: fileBaseName(imagePath), path: imagePath })
      }
      continue
    }
    if (source.type === 'batchcomfy') {
      for (const imagePath of batchImagePaths.value[source.id] ?? []) {
        push({ name: fileBaseName(imagePath), path: imagePath })
      }
    }
  }

  if (sources.length) return sources

  // 没有上游：用节点自己选的图片
  const kind = node.config.imageKind ?? 'file'
  const ref = (node.config.imageRef ?? '').trim()
  if (!ref) return sources
  if (kind === 'file') {
    sources.push({ name: node.config.imageName || fileBaseName(ref), path: ref })
    return sources
  }
  const resolved = await window.api.gameDev.resolveImage({ kind, ref })
  if (resolved.ok && resolved.dataUrl) {
    sources.push({ name: resolved.name || fileBaseName(ref), base64: resolved.dataUrl })
  }
  return sources
}

async function runOcrNode(node: GameFlowNode, ctx?: RunContext): Promise<void> {
  const preset = node.config.ocrPreset || 'document'
  const prompt = (node.config.ocrPrompt ?? '').trim()
  const maxTokens = Math.min(16384, Math.max(128, node.config.ocrMaxTokens ?? 4096))
  const sources = await ocrImageSources(node, ctx)
  if (!sources.length) {
    runLog.value.push('  ✗ OCR：没有图片（连「图片加载 / 抽帧 / 批量处理 / 图片保存」节点，或在右侧自己选一张）')
    return
  }

  runLog.value.push(`  · ${sources.length} 张图 · 任务「${ocrPresetLabel(preset)}」· 最多 ${maxTokens} token`)
  if (ocrRuntimeState.value !== 'ready') {
    runLog.value.push('  · 模型还没加载，首次会自动加载（约 6-10 秒）')
  }

  ocrRunningNodeId.value = node.id
  const startedAt = performance.now()
  const items: Array<{ name: string; text: string; elapsedMs: number; tokens: number }> = []
  const failures: string[] = []
  let device = ''

  for (const [index, source] of sources.entries()) {
    runLog.value.push(`  → [${index + 1}/${sources.length}] ${source.name}`)
    try {
      const result = await window.api.localModel.infer({
        imagePath: source.path ?? '',
        imageBase64: source.base64 ?? '',
        preset,
        prompt,
        maxNewTokens: maxTokens,
        autoLoad: true
      })
      device = result.device
      ocrRuntimeState.value = 'ready'
      items.push({
        name: source.name,
        text: result.text,
        elapsedMs: result.elapsedMs,
        tokens: result.outputTokens
      })
      const preview = result.text.replace(/\s+/g, ' ').slice(0, 80)
      runLog.value.push(
        `    ✓ ${result.outputTokens} token · ${(result.elapsedMs / 1000).toFixed(1)}s：${preview}${result.text.length > 80 ? '…' : ''}`
      )
    } catch (error) {
      const message = (error as Error).message
      failures.push(`${source.name}：${message}`)
      runLog.value.push(`    ✗ ${message}`)
    }
  }

  const totalMs = performance.now() - startedAt
  ocrRunningNodeId.value = ''
  if (!items.length) {
    runLog.value.push(`  ✗ OCR 全部失败${failures.length ? `：${failures[0]}` : ''}`)
    return
  }

  const text =
    items.length === 1
      ? items[0].text
      : items.map((item) => `## ${item.name}\n\n${item.text}`).join('\n\n---\n\n')

  const dir = (node.config.ocrOutputDir ?? '').trim()
  let savedPath = ''
  if (dir) {
    const prefix = (node.config.ocrOutputPrefix || 'ocr').replace(/[\\/:*?"<>|]/g, '_')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const saved = await window.api.gameDev.saveTextTo({
      content: text,
      dir,
      fileName: `${prefix}-${stamp}.md`
    })
    if (saved.ok && saved.path) {
      savedPath = saved.path
      runLog.value.push(`  ✓ 结果已保存：${saved.path}`)
    } else if (saved.error) {
      runLog.value.push(`  ! 保存失败：${saved.error}`)
    }
  }

  ocrResults.value = {
    ...ocrResults.value,
    [node.id]: { text, dir, savedPath, totalMs, device, items }
  }
  runLog.value.push(
    `  ✓ OCR 完成：${items.length} 张 / ${text.length} 字 / ${(totalMs / 1000).toFixed(1)}s${failures.length ? `（失败 ${failures.length} 张）` : ''}`
  )
}

async function copyOcrResult(node: GameFlowNode): Promise<void> {
  const result = ocrResults.value[node.id]
  if (!result?.text) return
  try {
    await navigator.clipboard.writeText(result.text)
    ElMessage.success('识别结果已复制')
  } catch (error) {
    ElMessage.error(`复制失败：${(error as Error).message}`)
  }
}

async function saveOcrResult(node: GameFlowNode): Promise<void> {
  const result = ocrResults.value[node.id]
  if (!result?.text) return
  const dir = (node.config.ocrOutputDir ?? '').trim()
  const prefix = (node.config.ocrOutputPrefix || 'ocr').replace(/[\\/:*?"<>|]/g, '_')
  const saved = await window.api.gameDev.saveTextTo({
    content: result.text,
    dir,
    fileName: `${prefix}-${Date.now().toString(36)}.md`
  })
  if (saved.canceled) return
  if (!saved.ok) {
    ElMessage.error(`保存失败：${saved.error ?? '未知错误'}`)
    return
  }
  if (saved.path) {
    ocrResults.value = {
      ...ocrResults.value,
      [node.id]: { ...result, dir, savedPath: saved.path }
    }
    ElMessage.success(`已保存到 ${saved.path}`)
  }
}

async function saveLlmKey(): Promise<void> {
  const key = keyInput.value.trim()
  if (!key) {
    ElMessage.warning('请输入 API Key')
    return
  }
  keySaving.value = true
  try {
    llmConfig.value = await window.api.llm.saveConfig({ apiKey: key })
    keyDialogVisible.value = false
    keyInput.value = ''
    ElMessage.success('API Key 已保存（加密存储）')
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
  } finally {
    keySaving.value = false
  }
}

async function runUploadNode(node: GameFlowNode): Promise<void> {
  const files = node.config.files ?? []
  runLog.value.push(`  · 文件节点：${files.length} 个文件`)
  if (!files.length) {
    runLog.value.push('  ✗ 还没有选择文件')
    return
  }
  const targetDir = (node.config.targetDir ?? '').trim()
  if (!targetDir) {
    runLog.value.push(`  · 没有填目标目录，仅登记：${files.map((f) => f.name).join(', ')}`)
    return
  }
  const result = await window.api.gameDev.copyFiles({
    paths: files.map((file) => file.path),
    targetDir
  })
  if (!result.ok) {
    runLog.value.push(`  ✗ 复制失败：${result.error || result.errors.join(' / ') || '未知错误'}`)
    return
  }
  runLog.value.push(`  ✓ 已复制 ${result.copied.length} 个文件 → ${result.targetDir}`)
  for (const error of result.errors.slice(0, 3)) runLog.value.push(`  ! ${error}`)
}

async function runComfyNode(node: GameFlowNode, ctx?: RunContext): Promise<void> {
  const workflowId = node.config.workflowId ?? ''
  if (!workflowId) {
    runLog.value.push('  ✗ ComfyUI：还没选工作流')
    return
  }
  const prompt = node.config.task || ''
  if (node.config.mode === 'remote') {
    const baseUrl = node.config.baseUrl || ''
    if (node.config.useUpstreamImages !== false && incomingNodes(node, undefined, ctx).length) {
      runLog.value.push('  ! 远程模式暂不支持上传上游参考图，仅传提示词')
    }
    runLog.value.push(`  → 远程 ComfyUI：${baseUrl} · 流程 ${node.config.workflowName || workflowId}`)
    const result = await window.api.gameDev.comfyRun({ baseUrl, workflowId, prompt })
    runLog.value.push(`  ${result.ok ? '✓' : '✗'} ${result.message}`)
    return
  }
  runLog.value.push(`  → 本地 ComfyUI：流程 ${node.config.workflowName || workflowId}`)
  try {
    let images: string[] = []
    if (node.config.useUpstreamImages !== false && incomingNodes(node, undefined, ctx).length) {
      images = await collectUpstreamImages(node, ctx)
      runLog.value.push(`  · 入参参考图：${images.length} 张`)
    }
    const { jobId } = await window.api.comfy.run({
      workflowId,
      inputs: images.length ? { prompt, images } : { prompt }
    })
    activeComfyJobs.add(jobId)
    try {
      const deadline = Date.now() + 240000
      while (Date.now() < deadline) {
        if (!(await sleepUnlessStopped(1500))) {
          await window.api.comfy.cancel(jobId).catch(() => null)
          runLog.value.push('  ⏹ 已终止，ComfyUI 任务已取消')
          return
        }
        const job = await window.api.comfy.job(jobId)
        if (!job) break
        if (job.status === 'success') {
          runLog.value.push(`  ✓ 生成完成：${(job.outputs ?? []).map((item) => item.filename).join(', ') || '无输出'}`)
          return
        }
        if (job.status === 'failed' || job.status === 'canceled') {
          runLog.value.push(
            stopRequested.value ? '  ⏹ 已终止，ComfyUI 任务已取消' : `  ✗ 任务失败：${job.message || job.status}`
          )
          return
        }
      }
      runLog.value.push(stopRequested.value ? '  ⏹ 已终止' : '  ✗ 等待本地 ComfyUI 超时')
    } finally {
      activeComfyJobs.delete(jobId)
    }
  } catch (error) {
    runLog.value.push(`  ✗ ${(error as Error).message}`)
  }
}

/** 把另一个流程作为子任务执行 */
async function runSubflowNode(node: GameFlowNode, depth: number, ctx?: RunContext): Promise<void> {
  const subflowId = (node.config.subflowId ?? '').trim()
  if (!subflowId) {
    runLog.value.push('  ✗ 子流程：还没有选择要调用的流程')
    return
  }
  if (subflowId === (ctx ? ctx.flowId : flowId.value)) {
    runLog.value.push('  ✗ 子流程：不能调用自己（会死循环）')
    return
  }
  if (activeSubflows.value.includes(subflowId)) {
    runLog.value.push('  ✗ 子流程：检测到循环调用，已跳过')
    return
  }
  if (depth > 40) {
    runLog.value.push('  ⚠ 子流程嵌套太深，停止执行')
    return
  }
  const list = await window.api.gameDev.listFlows()
  const flow = list.find((item) => item.id === subflowId)
  if (!flow) {
    runLog.value.push(`  ✗ 子流程不存在：${node.config.subflowName || subflowId}`)
    return
  }
  activeSubflows.value = [...activeSubflows.value, subflowId]
  runningNodeId.value = node.id
  runLog.value.push(`  ▶ 子流程「${flow.name}」开始（${flow.nodes.length} 节点）`)
  try {
    const subCtx: RunContext = {
      nodes: flow.nodes.map((item) => ({ ...item, config: { ...item.config } })),
      edges: flow.edges.map((item) => ({ ...item })),
      flowId: flow.id,
      flowName: flow.name
    }
    const entry =
      subCtx.nodes.find((item) => item.type === 'start') ??
      subCtx.nodes.find((item) => item.type === 'webhook') ??
      subCtx.nodes.find(
        (item) => !subCtx.edges.some((edge) => edge.to === item.id)
      ) ??
      subCtx.nodes[0]
    if (!entry) {
      runLog.value.push('  ✗ 子流程是空的，没有可执行的节点')
      return
    }
    await runNode(entry, depth + 1, subCtx)
    runLog.value.push(`  ✓ 子流程「${flow.name}」结束`)
  } finally {
    activeSubflows.value = activeSubflows.value.filter((item) => item !== subflowId)
    runningNodeId.value = node.id
  }
}

async function runNode(node: GameFlowNode, depth: number, ctx?: RunContext): Promise<void> {
  /* 每个节点边界都是终止点：终止后整条链（含循环体 / 分支 / 子流程）直接断掉 */
  if (stopRequested.value) return
  if (depth > 60) {
    runLog.value.push('  ⚠ 流程太深，停止执行')
    return
  }
  const def = typeDef(node.type)
  runningNodeId.value = node.id
  runLog.value.push(`▶ ${def.label} · ${node.title}`)
  switch (node.type) {
    case 'agent':
      runLog.value.push(`  · 派发给 ${node.config.agentName || '（未指定）'}`)
      if (await dispatchNode(node)) runLog.value.push('  ✓ 任务已创建')
      else runLog.value.push('  ✗ 跳过派发')
      break
    case 'http':
      await runHttpNode(node)
      break
    case 'mcp':
      runLog.value.push(
        `  · MCP 调用 ${node.config.server || '（未填服务）'} / ${node.config.tool || '（未填工具）'}（参数见节点配置；接入 MCP 客户端后可真实执行）`
      )
      break
    case 'upload':
      await runUploadNode(node)
      break
    case 'frames':
      await runFramesNode(node)
      break
    case 'batchcomfy':
      await runBatchComfyNode(node, ctx)
      break
    case 'webhook':
      runLog.value.push(
        `  · 回调入口：token ${node.config.webhookToken || '（无）'}（Webhook 地址见节点配置）`
      )
      break
    case 'subflow':
      await runSubflowNode(node, depth, ctx)
      break
    case 'imagesave':
      await runImageSaveNode(node, ctx)
      break
    case 'preview':
      await runPreviewNode(node, ctx)
      break
    case 'custom':
      await runCustomNode(node, ctx)
      break
    case 'video': {
      runLog.value.push(
        `  · 视频节点：${node.config.videoName || node.config.videoRef || '（未选择）'}`
      )
      const saveDir = (node.config.videoSaveDir ?? '').trim()
      if (!saveDir) {
        runLog.value.push('  · 未设置保存位置，可在右侧点「保存视频」或填保存目录')
        break
      }
      runLog.value.push(`  → 保存到：${saveDir}`)
      const saved = await saveVideoNode(node)
      if (saved) runLog.value.push('  ✓ 视频已保存')
      break
    }
    case 'comfy':
      await runComfyNode(node, ctx)
      break
    case 'llm':
      await runLlmNode(node)
      break
    case 'ocr':
      await runOcrNode(node, ctx)
      break
    case 'image':
      runLog.value.push(`  · 图片节点：${node.config.imageName || node.config.imageRef || '（未选择）'}（可在右侧预览 / 保存）`)
      break
    case 'delay':
      if (await sleepUnlessStopped(Math.min(node.config.delayMs ?? 1000, 5000))) {
        runLog.value.push(`  · 已等待 ${node.config.delayMs ?? 1000}ms`)
      } else {
        runLog.value.push('  ⏹ 等待被终止')
      }
      break
    case 'condition': {
      const branch = node.config.simulatedBranch ?? 'true'
      runLog.value.push(`  · 条件：${node.config.expression || '（未填写）'} → 走「${branch === 'true' ? '真' : '假'}」分支`)
      break
    }
    case 'loop':
      runLog.value.push(`  · 循环体执行 ${node.config.loopCount ?? 3} 次`)
      break
    default:
      break
  }

  const ctxNodes = ctx ? ctx.nodes : nodes.value
  const outputs = edgesFrom(node, ctx)
  if (node.type === 'condition') {
    const branch = node.config.simulatedBranch ?? 'true'
    const next = outputs.filter((edge) => (edge.fromPort ?? 'out') === branch)
    for (const edge of next) {
      const target = ctxNodes.find((item) => item.id === edge.to)
      if (target) await runNode(target, depth + 1, ctx)
    }
    return
  }
  if (node.type === 'loop') {
    const body = outputs.filter((edge) => edge.fromPort === 'body')
    const after = outputs.filter((edge) => edge.fromPort === 'next')
    const times = Math.max(1, Math.min(node.config.loopCount ?? 3, 10))
    for (let index = 0; index < times; index += 1) {
      runLog.value.push(`  ↻ 第 ${index + 1}/${times} 轮`)
      for (const edge of body) {
        const target = ctxNodes.find((item) => item.id === edge.to)
        if (target) await runNode(target, depth + 1, ctx)
      }
    }
    for (const edge of after) {
      const target = ctxNodes.find((item) => item.id === edge.to)
      if (target) await runNode(target, depth + 1, ctx)
    }
    return
  }
  for (const edge of outputs) {
    const target = ctxNodes.find((item) => item.id === edge.to)
    if (target) await runNode(target, depth + 1, ctx)
  }
}

/**
 * 可被「终止」打断的等待：返回 false 表示期间收到了终止请求。
 * 运行引擎里所有轮询 / 延时都走它，点击终止后最多约 120ms 就能收手。
 */
async function sleepUnlessStopped(ms: number): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, ms)
  for (;;) {
    if (stopRequested.value) return false
    const left = deadline - Date.now()
    if (left <= 0) return true
    await new Promise((resolve) => setTimeout(resolve, Math.min(120, left)))
  }
}

/** 终止本次运行：不再调度后续节点，并取消在跑的 ComfyUI 任务 */
function stopRun(): void {
  if (!running.value || stopRequested.value) return
  stopRequested.value = true
  stopping.value = true
  runLog.value.push('⏹ 收到终止请求：后续节点不再执行，正在取消可取消的任务…')
  for (const jobId of activeComfyJobs) {
    void window.api.comfy.cancel(jobId).catch(() => null)
  }
}

async function runFlow(initialLog: string | Event = ''): Promise<void> {
  const hint = typeof initialLog === 'string' ? initialLog : ''
  if (!nodes.value.length) {
    ElMessage.warning('先加几个节点')
    return
  }
  running.value = true
  runningNodeId.value = ''
  stopRequested.value = false
  stopping.value = false
  activeComfyJobs.clear()
  runLog.value = hint ? [hint] : []
  ocrResults.value = {}
  llmResults.value = {}
  previewResults.value = {}
  customResults.value = {}
  try {
    if (dirty.value) {
      const saved = await save()
      if (!saved) return
    }
    const start =
      nodes.value.find((node) => node.type === 'start') ??
      nodes.value.find((node) => node.type === 'webhook')
    if (!start) {
      ElMessage.warning('需要有一个「开始」或「回调入口」节点')
      return
    }
    await runNode(start, 0)
    if (stopRequested.value) {
      runLog.value.push('⏹ 已终止：后续节点没有执行')
      // 切到「任务」页，让终止日志直接可见
      sidebarTab.value = 'tasks'
      ElMessage.info('已终止流程')
      return
    }
    runLog.value.push('— 流程跑完 —')
    sidebarTab.value = 'tasks'
    ElMessage.success('流程运行完成')
  } finally {
    running.value = false
    runningNodeId.value = ''
    stopRequested.value = false
    stopping.value = false
    activeComfyJobs.clear()
  }
}

async function autoLayout(): Promise<void> {
  const start = nodes.value.find((node) => node.type === 'start') ?? nodes.value[0]
  const order: GameFlowNode[] = []
  const visited = new Set<string>()
  const queue = start ? [start] : [...nodes.value]
  while (queue.length) {
    const node = queue.shift()
    if (!node || visited.has(node.id)) continue
    visited.add(node.id)
    order.push(node)
    for (const edge of edgesFrom(node)) {
      const next = nodes.value.find((item) => item.id === edge.to)
      if (next) queue.push(next)
    }
  }
  for (const node of nodes.value) if (!visited.has(node.id)) order.push(node)
  order.forEach((node, index) => {
    node.x = 90 + (index % 4) * 290
    node.y = 110 + Math.floor(index / 4) * 180
  })
  markDirty()
}

async function markTask(task: AgentTask, status: AgentTask['status']): Promise<void> {
  await window.api.gameDev.updateTaskStatus(task.id, status)
  task.status = status
  await loadSideData()
}

async function removeTask(task: AgentTask): Promise<void> {
  await window.api.gameDev.removeTask(task.id)
  tasks.value = tasks.value.filter((item) => item.id !== task.id)
}

function onKeydown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement
  const inField = Boolean(
    target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  )
  const mod = event.ctrlKey || event.metaKey

  // 保存 / 运行 / 复制：输入框里也生效
  if (mod && event.key.toLowerCase() === 'z') {
    if (inField) return
    event.preventDefault()
    if (event.shiftKey) redo()
    else undo()
    return
  }
  if (mod && event.key.toLowerCase() === 'y') {
    if (inField) return
    event.preventDefault()
    redo()
    return
  }
  if (mod && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void save()
    return
  }
  if (mod && event.key === 'Enter') {
    event.preventDefault()
    void runFlow()
    return
  }
  if (mod && event.key.toLowerCase() === 'd') {
    event.preventDefault()
    duplicateSelected()
    return
  }
  if (inField) return

  if (event.code === 'Space') {
    event.preventDefault()
    spacePressed.value = true
    return
  }

  if (event.key === 'Escape') {
    connecting.value = null
    if (immersive.value) immersive.value = false
    return
  }

  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (selectedId.value) {
      event.preventDefault()
      removeNode(selectedId.value)
    }
    return
  }

  // 移动：方向键移动选中节点；没有选中时平移画布
  const arrowMap: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1]
  }
  const arrow = arrowMap[event.key]
  if (arrow) {
    event.preventDefault()
    if (selectedNode.value) {
      const step = event.shiftKey ? 1 : 10
      moveSelected(arrow[0] * step, arrow[1] * step)
    } else {
      const step = event.shiftKey ? 20 : 80
      scrollCanvasBy(-arrow[0] * step, -arrow[1] * step)
    }
    return
  }

  // 缩放
  if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    zoomIn()
    return
  }
  if (event.key === '-' || event.key === '_') {
    event.preventDefault()
    zoomOut()
    return
  }
  if (event.key === '0') {
    event.preventDefault()
    resetZoom()
    return
  }
  if (event.key.toLowerCase() === 'f') {
    event.preventDefault()
    if (event.shiftKey) fitView()
    else toggleImmersive()
    return
  }
  if (event.key.toLowerCase() === 'b') {
    event.preventDefault()
    fitView()
    return
  }

  // 数字键 1~9：快速添加组件
  const digit = Number(event.key)
  if (Number.isInteger(digit) && digit >= 1 && digit <= 9 && !mod) {
    event.preventDefault()
    addByIndex(digit - 1)
  }
}

function onKeyup(event: KeyboardEvent): void {
  if (event.code === 'Space') {
    spacePressed.value = false
    panning.value = null
  }
}

function onWindowBlur(): void {
  spacePressed.value = false
  panning.value = null
}

watch(
  () => route.params.id,
  async (next, prev) => {
    if (!next || next === prev) return
    stopFramePlay()
    await loadFlow()
  }
)

onMounted(async () => {
  void window.api.webhook.start().then((status) => {
    webhookStatus.value = status
  })
  void refreshWebhook()
  unsubscribeWebhook = window.api.webhook.onHit(handleWebhookHit)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  window.addEventListener('blur', onWindowBlur)
  await Promise.all([loadFlow(), loadSideData()])
  void refreshOcrPresets()
})
onBeforeUnmount(() => {
  unsubscribeWebhook?.()
  unsubscribeWebhook = null
  stopFramePlay()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  window.removeEventListener('blur', onWindowBlur)
})
</script>

<template>
  <div class="app-page editor-page" :class="{ 'is-immersive': immersive }">
    <header class="page-head">
      <div class="editor-title">
        <el-button link :icon="ArrowLeft" @click="router.push('/game-dev/flows')">返回</el-button>
        <el-input v-model="flowName" class="editor-title__input" @input="markDirty" />
        <span v-if="dirty" class="dirty-dot" title="未保存">● 未保存</span>
      </div>
      <div class="page-actions">
        <el-button :icon="RefreshLeft" :disabled="!canUndo" title="撤销（Ctrl+Z）" @click="undo">撤销</el-button>
        <el-button :icon="RefreshRight" :disabled="!canRedo" title="重做（Ctrl+Y）" @click="redo">重做</el-button>
        <el-button :icon="Clock" @click="openHistory">历史版本</el-button>
        <el-button :icon="MagicStick" @click="autoLayout">自动整理</el-button>
        <el-button :loading="saving" @click="save">保存</el-button>
        <el-button type="primary" :icon="VideoPlay" :loading="running" @click="runFlow()">运行流程</el-button>
        <el-button
          :icon="VideoPause"
          :disabled="!running"
          :loading="stopping"
          title="终止本次运行：不再执行后续节点，并取消在跑的 ComfyUI 任务"
          @click="stopRun()"
          >终止</el-button
        >
        <el-button :icon="FullScreen" @click="toggleImmersive">全屏</el-button>
      </div>
    </header>

    <div v-if="immersive" class="immersive-bar">
      <span class="immersive-bar__name">{{ flowName }}</span>
      <el-button size="small" :icon="MagicStick" @click="autoLayout">自动整理</el-button>
      <el-button size="small" :loading="saving" @click="save">保存</el-button>
      <el-button size="small" type="primary" :icon="VideoPlay" :loading="running" @click="runFlow()">运行流程</el-button>
      <el-button size="small" :icon="VideoPause" :disabled="!running" :loading="stopping" title="终止本次运行" @click="stopRun()"
        >终止</el-button
      >
      <el-button size="small" :icon="FullScreen" @click="toggleImmersive">退出全屏（Esc）</el-button>
    </div>

    <div class="editor-body" :style="{ gridTemplateColumns: editorColumns }">
      <aside class="panel palette" :class="{ 'is-collapsed': leftCollapsed }">
        <header v-if="!leftCollapsed" class="panel__head palette-head">
          <div class="palette-head__text">
            <h2 class="panel__title">节点组件</h2>
            <span class="text-muted">点击 / 拖入画布</span>
          </div>
          <el-button link size="small" :icon="Fold" title="收起组件面板" @click="leftCollapsed = true" />
        </header>
        <button v-else type="button" class="collapse-rail" title="展开组件面板" @click="leftCollapsed = false">
          <el-icon><Expand /></el-icon>
          <span class="collapse-rail__label">组件</span>
        </button>
        <div v-if="!leftCollapsed" class="panel__body palette-body">
          <template v-for="group in GROUPS" :key="group">
            <div class="palette-group">{{ group }}</div>
            <button
              v-for="def in NODE_DEFS.filter((item) => item.group === group)"
              :key="def.type"
              type="button"
              class="palette-item"
              :style="{ '--node-color': def.color }"
              :title="`${def.label} · ${def.desc}（点击添加，或拖到画布）`"
              draggable="true"
              @dragstart="onPaletteDragStart($event, def.type)"
              @click="addNode(def.type)"
            >
              <span class="palette-item__dot" />
              <span class="palette-item__text">
                <strong>{{ def.label }}</strong>
                <span>{{ def.desc }}</span>
              </span>
              <el-icon><Plus /></el-icon>
            </button>
          </template>
          <template v-if="customNodes.length">
            <div class="palette-group palette-group--custom">自定义组件</div>
            <button
              v-for="def in customNodes"
              :key="def.id"
              type="button"
              class="palette-item"
              :style="{ '--node-color': def.color }"
              :title="`${def.name} · ${def.description || '大模型处理上游文本'}（点击添加，或拖到画布）`"
              @click="addCustomNode(def)"
            >
              <span class="palette-item__dot" />
              <span class="palette-item__text">
                <strong>{{ def.name }}</strong>
                <span>{{ def.description || '自定义组件' }}</span>
              </span>
              <el-icon><Plus /></el-icon>
            </button>
          </template>
          <p class="palette-hint">
            点组件或拖到画布上添加（数字键 1~9 快速添加）；拖节点标题栏移动；从右侧圆点连线；
            选中节点用方向键微调、Delete 删除；无限画布：滚轮缩放、空格 + 拖动平移，节点可放到任意位置。
          </p>
        </div>
      </aside>

      <section class="panel canvas-panel">
        <header class="panel__head">
          <h2 class="panel__title">画布</h2>
          <div class="canvas-tools">
            <el-button size="small" @click="zoomOut">−</el-button>
            <span class="num">{{ Math.round(scale * 100) }}%</span>
            <el-button size="small" @click="zoomIn">＋</el-button>
            <el-button size="small" @click="resetZoom">100%</el-button>
            <el-button size="small" @click="fitView">适应画布</el-button>
            <el-popover placement="bottom-end" :width="330" trigger="click" title="快捷命令">
              <template #reference>
                <el-button size="small">快捷键</el-button>
              </template>
              <div class="shortcut-list">
                <div class="shortcut-row"><kbd>Ctrl</kbd><kbd>Z</kbd><span>撤销上一步操作</span></div>
                <div class="shortcut-row"><kbd>Ctrl</kbd><kbd>Y</kbd><span>重做（Ctrl+Shift+Z 同效）</span></div>
                <div class="shortcut-row"><kbd>Ctrl</kbd><kbd>S</kbd><span>保存流程</span></div>
                <div class="shortcut-row"><kbd>Ctrl</kbd><kbd>Enter</kbd><span>运行流程</span></div>
                <div class="shortcut-row"><kbd>Ctrl</kbd><kbd>D</kbd><span>复制选中节点</span></div>
                <div class="shortcut-row"><kbd>Delete</kbd><span>删除选中节点 / 连线</span></div>
                <div class="shortcut-row"><kbd>方向键</kbd><span>移动选中节点（无选中时平移画布）</span></div>
                <div class="shortcut-row"><kbd>Shift</kbd><span>+ 方向键微调 1px</span></div>
                <div class="shortcut-row"><kbd>滚轮</kbd><span>以鼠标位置为中心缩放画布</span></div>
                <div class="shortcut-row"><kbd>+</kbd><kbd>−</kbd><span>放大 / 缩小画布</span></div>
                <div class="shortcut-row"><kbd>空格</kbd><span>按住 + 鼠标拖动 = 平移画布</span></div>
                <div class="shortcut-row"><kbd>0</kbd><span>缩放回 100%</span></div>
                <div class="shortcut-row"><kbd>B</kbd><span>适应画布（Fit View）</span></div>
                <div class="shortcut-row"><kbd>Shift</kbd><kbd>F</kbd><span>适应画布</span></div>
                <div class="shortcut-row"><kbd>F</kbd><span>全屏 / 退出全屏</span></div>
                <div class="shortcut-row"><kbd>1</kbd>~<kbd>9</kbd><span>快速添加面板第 1~9 个组件</span></div>
                <div class="shortcut-row"><kbd>Esc</kbd><span>取消连线 / 退出全屏</span></div>
              </div>
            </el-popover>
          </div>
        </header>
        <div
          ref="canvasRef"
          class="canvas-viewport"
          :class="{ 'is-space-pan': spacePressed, 'is-panning': Boolean(panning) }"
          :style="gridStyle"
          @wheel.prevent="onCanvasWheel"
          @pointerdown="onCanvasPanStart"
          @pointermove="onCanvasPanMove"
          @pointerup="onCanvasPanEnd"
          @pointercancel="onCanvasPanEnd"
          @click.self="selectedId = ''"
          @dragover="onCanvasDragOver"
          @drop="onCanvasDrop"
        >
          <div class="canvas-layer" :class="{ 'is-flow-running': running }" :style="layerStyle">
            <svg
              class="edges"
              :width="edgeBox.width"
              :height="edgeBox.height"
              :style="{ left: `${edgeBox.x}px`, top: `${edgeBox.y}px` }"
            >
              <path
                v-for="path in edgePaths"
                :key="path.id"
                :d="path.d"
                class="edge"
                @click.stop="removeEdge(path.id)"
              >
                <title>点击删除这条连线</title>
              </path>
              <path v-if="connecting" :d="tempPath" class="edge is-temp" />
            </svg>

            <article
              v-for="node in nodes"
              :key="node.id"
              class="node"
              :class="{ 'is-selected': selectedId === node.id, 'is-running': runningNodeId === node.id }"
              :style="{
                left: `${node.x}px`,
                top: `${node.y}px`,
                width: `${nodeWidth(node)}px`,
                height: `${nodeHeight(node)}px`,
                '--node-color': nodeColor(node)
              }"
              @pointermove="onCanvasPointerMove"
              @pointerup="onCanvasPointerUp"
              @click.stop="selectNode(node)"
            >
              <header class="node__head" @pointerdown="onNodePointerDown($event, node)">
                <span class="node__type">{{ nodeTypeLabel(node) }}</span>
                <span class="node__title" :title="node.title">{{ node.title }}</span>
                <span v-if="runningNodeId === node.id" class="node__run-badge">运行中</span>
              </header>
              <div class="node__body">
                <img
                  v-if="node.type === 'imagesave' && imageSavePreviews[node.id]?.length && showNodePreview(node)"
                  :src="imageSavePreviews[node.id][0]"
                  class="node__thumb"
                  :style="{ height: `${nodePreviewHeight(node)}px` }"
                  alt=""
                  title="点击预览所有图片"
                  @pointerdown.stop
                  @click.stop="openImageSavePreview(node)"
                />
                <img
                  v-if="node.type === 'image' && imagePreviews[node.id] && showNodePreview(node)"
                  :src="imagePreviews[node.id].dataUrl"
                  class="node__thumb"
                  :style="{ height: `${nodePreviewHeight(node)}px` }"
                  alt=""
                />
                <img
                  v-if="node.type === 'frames' && framesPreviews[node.id]?.length && showNodePreview(node)"
                  :src="framesPreviews[node.id][0]"
                  class="node__thumb"
                  :style="{ height: `${nodePreviewHeight(node)}px` }"
                  alt=""
                  title="点击预览所有抽帧"
                  @pointerdown.stop
                  @click.stop="openFramesPreview(node)"
                />
                <img
                  v-if="node.type === 'preview' && previewThumb(node) && showNodePreview(node)"
                  :src="previewThumb(node)"
                  class="node__thumb"
                  :style="{ height: `${nodePreviewHeight(node)}px` }"
                  alt=""
                  title="点击预览结果"
                  @pointerdown.stop
                  @click.stop="openPreviewDialog(node)"
                />
                <div
                  v-if="node.type === 'video' && videoPreviews[node.id] && showNodePreview(node)"
                  class="node__video"
                  :style="{ height: `${nodePreviewHeight(node)}px` }"
                  title="点击播放视频"
                  @pointerdown.stop
                  @click.stop="openVideoDialog(node)"
                >
                  <video :src="videoPreviews[node.id].dataUrl" muted preload="metadata" playsinline />
                  <span class="node__video-play">▶</span>
                </div>
                <div class="node__text">
                  <span class="node__agent">{{ nodeSummary(node).title }}</span>
                  <span
                    v-if="
                      !(
                        (node.type === 'image' || node.type === 'video' || node.type === 'frames' || node.type === 'preview') &&
                        showNodePreview(node) &&
                        nodeHeight(node) < 160
                      )
                    "
                    class="node__task"
                  >
                    {{ nodeSummary(node).sub }}
                  </span>
                  <span
                    v-if="!showNodePreview(node) && (node.type === 'image' || node.type === 'video' || node.type === 'frames' || node.type === 'preview')"
                    class="node__preview-hint"
                  >
                    放大节点可预览
                  </span>
                </div>
              </div>
              <span
                v-for="input in inputDefs(node)"
                :key="input.port"
                class="port port--in"
                :class="{ 'port--multi': inputDefs(node).length > 1 }"
                :style="{ top: `${inputPortY(node, input.port) - node.y}px` }"
                :title="input.label"
                @pointerup.stop="finishConnect($event, node, input.port)"
              >
                <em v-if="inputDefs(node).length > 1" class="port__label port__label--in">
                  {{ input.label }}
                </em>
              </span>
              <span
                v-for="output in typeDef(node.type).outputs"
                :key="output.port"
                class="port port--out"
                :class="{ 'port--multi': typeDef(node.type).outputs.length > 1 }"
                :style="{ top: `${outputPortY(node, output.port) - node.y}px` }"
                :title="output.label"
                @pointerdown.stop="startConnect($event, node, output.port)"
              >
                <em v-if="typeDef(node.type).outputs.length > 1" class="port__label">{{ output.label }}</em>
              </span>
              <span
                class="resize-handle"
                title="拖动调整宽高"
                @pointerdown="startResize($event, node)"
                @pointermove="onResizeMove"
                @pointerup="endResize"
                @pointercancel="endResize"
              />
              </article>
            </div>
          </div>
        </section>

      <aside class="panel inspector" :class="{ 'is-collapsed': rightCollapsed }">
        <header v-if="!rightCollapsed" class="panel__head inspector-head">
          <div class="inspector-tabs">
            <button
              type="button"
              :class="{ 'is-active': sidebarTab === 'inspector' }"
              @click="sidebarTab = 'inspector'"
            >
              节点配置
            </button>
            <button
              type="button"
              :class="{ 'is-active': sidebarTab === 'tasks' }"
              @click="sidebarTab = 'tasks'"
            >
              任务 ({{ tasks.length }})
            </button>
          </div>
          <el-button link size="small" :icon="Fold" title="收起配置面板" @click="rightCollapsed = true" />
        </header>
        <button v-else type="button" class="collapse-rail" title="展开配置面板" @click="rightCollapsed = false">
          <el-icon><Expand /></el-icon>
          <span class="collapse-rail__label">配置</span>
        </button>
        <div v-if="!rightCollapsed" class="panel__body inspector-body">
          <template v-if="sidebarTab === 'inspector'">
            <template v-if="selectedNode">
              <el-form label-position="top" size="small">
                <el-form-item label="节点标题">
                  <el-input v-model="selectedNode.title" maxlength="60" @input="markDirty" />
                </el-form-item>
                <el-form-item label="类型">
                  <el-tag :color="typeDef(selectedNode.type).color" effect="dark" style="color: #fff">
                    {{ typeDef(selectedNode.type).label }}
                  </el-tag>
                  <span class="text-muted inspector-type-hint">{{ typeDef(selectedNode.type).desc }}</span>
                </el-form-item>
                <el-form-item label="宽 / 高">
                  <div class="size-row">
                    <el-input-number
                      :model-value="nodeWidth(selectedNode)"
                      :min="MIN_NODE_W"
                      :max="MAX_NODE_W"
                      :step="10"
                      size="small"
                      controls-position="right"
                      @update:model-value="
                        (value: number | undefined) => {
                          selectedNode!.width = Math.round(Number(value) || MIN_NODE_W)
                          markDirty()
                        }
                      "
                    />
                    <span class="text-muted">×</span>
                    <el-input-number
                      :model-value="nodeHeight(selectedNode)"
                      :min="MIN_NODE_H"
                      :max="MAX_NODE_H"
                      :step="10"
                      size="small"
                      controls-position="right"
                      @update:model-value="
                        (value: number | undefined) => {
                          selectedNode!.height = Math.round(Number(value) || MIN_NODE_H)
                          markDirty()
                        }
                      "
                    />
                  </div>
                </el-form-item>

                <template v-if="selectedNode.type === 'agent'">
                  <el-form-item label="分配给 Agent">
                    <el-select
                      :model-value="selectedNode.config.agentId || ''"
                      placeholder="选择 Agent"
                      @update:model-value="
                        (value: string) => {
                          selectedNode!.config.agentId = value
                          selectedNode!.config.agentName = agentOptions.find((item) => item.id === value)?.name ?? ''
                          markDirty()
                        }
                      "
                    >
                      <el-option
                        v-for="option in agentOptions"
                        :key="option.id"
                        :label="`${option.name}${option.installed ? '' : '（未检测到运行环境）'}`"
                        :value="option.id"
                      />
                    </el-select>
                  </el-form-item>
                  <el-button
                    size="small"
                    type="primary"
                    plain
                    style="margin-bottom: 10px"
                    :disabled="!selectedNode.config.task"
                    @click="pushAgentTaskToChat(selectedNode)"
                  >
                    复制并切到 DSH 对话
                  </el-button>
                  <el-form-item label="工作目录（可选）">
                    <el-input
                      v-model="selectedNode.config.agentCwd"
                      placeholder="留空用用户主目录，例如 D:/projects/my-game"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="任务内容 / 提示词">
                    <el-input
                      v-model="selectedNode.config.task"
                      type="textarea"
                      :rows="6"
                      maxlength="4000"
                      placeholder="例如：用 Godot 4 实现玩家移动与二段跳，输出脚本与场景说明"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-button
                    type="primary"
                    plain
                    size="small"
                    :icon="Promotion"
                    :disabled="!selectedNode.config.agentId"
                    @click="dispatchNode(selectedNode)"
                  >
                    只派发这个任务
                  </el-button>
                </template>

                <template v-else-if="selectedNode.type === 'task'">
                  <el-form-item label="任务内容">
                    <el-input
                      v-model="selectedNode.config.task"
                      type="textarea"
                      :rows="4"
                      maxlength="4000"
                      placeholder="这一步要做什么（运行到这里会在日志里记录）"
                      @input="markDirty"
                    />
                  </el-form-item>
                </template>

                <template v-else-if="selectedNode.type === 'condition'">
                  <el-form-item label="条件表达式">
                    <el-input
                      v-model="selectedNode.config.expression"
                      type="textarea"
                      :rows="3"
                      maxlength="2000"
                      placeholder="例如：result.score > 0.8"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="运行时走哪个分支（模拟）">
                    <el-radio-group
                      :model-value="selectedNode.config.simulatedBranch || 'true'"
                      @update:model-value="
                        (value: string | number | boolean | undefined) => {
                          selectedNode!.config.simulatedBranch = value === 'false' ? 'false' : 'true'
                          markDirty()
                        }
                      "
                    >
                      <el-radio-button label="true">真</el-radio-button>
                      <el-radio-button label="false">假</el-radio-button>
                    </el-radio-group>
                  </el-form-item>
                </template>

                <template v-else-if="selectedNode.type === 'loop'">
                  <el-form-item label="最大循环次数">
                    <el-input-number
                      v-model="selectedNode.config.loopCount"
                      :min="1"
                      :max="20"
                      @change="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="循环条件（可选说明）">
                    <el-input
                      v-model="selectedNode.config.expression"
                      maxlength="500"
                      placeholder="例如：直到所有部件生成完毕"
                      @input="markDirty"
                    />
                  </el-form-item>
                </template>

                <template v-else-if="selectedNode.type === 'http'">
                  <el-form-item label="方法">
                    <el-select v-model="selectedNode.config.method" @change="markDirty">
                      <el-option v-for="method in ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']" :key="method" :label="method" :value="method" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="URL">
                    <el-input v-model="selectedNode.config.url" placeholder="https://api.example.com/data" @input="markDirty" />
                  </el-form-item>
                  <el-form-item label="Headers（JSON）">
                    <el-input
                      v-model="selectedNode.config.headers"
                      type="textarea"
                      :rows="2"
                      placeholder='{"Authorization": "Bearer xxx"}'
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="Body（JSON / 文本）">
                    <el-input
                      v-model="selectedNode.config.body"
                      type="textarea"
                      :rows="3"
                      placeholder='{"name": "demo"}'
                      @input="markDirty"
                    />
                  </el-form-item>
                </template>

                <template v-else-if="selectedNode.type === 'mcp'">
                  <el-form-item label="MCP 服务（名称 / 地址）">
                    <el-input v-model="selectedNode.config.server" placeholder="例如：filesystem / http://127.0.0.1:3001" @input="markDirty" />
                  </el-form-item>
                  <el-form-item label="工具名">
                    <el-input v-model="selectedNode.config.tool" placeholder="例如：read_file" @input="markDirty" />
                  </el-form-item>
                  <el-form-item label="参数（JSON）">
                    <el-input
                      v-model="selectedNode.config.args"
                      type="textarea"
                      :rows="3"
                      placeholder='{"path": "C:/project"}'
                      @input="markDirty"
                    />
                  </el-form-item>
                </template>

                <template v-else-if="selectedNode.type === 'frames'">
                  <el-form-item label="ffmpeg">
                    <el-tag :type="ffmpegStatus?.available ? 'success' : 'danger'" size="small">
                      {{ ffmpegStatus?.available ? `已就绪 ${ffmpegStatus.version ?? ''}` : '未检测到' }}
                    </el-tag>
                    <span v-if="!ffmpegStatus?.available" class="text-muted inspector-type-hint">
                      安装 ffmpeg 并加入 PATH 后重开应用
                    </span>
                  </el-form-item>

                  <el-form-item label="视频来源">
                    <div class="frames-source">
                      <span v-if="frameSources(selectedNode).length" class="text-muted">
                        上游视频节点：{{ frameSources(selectedNode).map((item) => item.title).join('、') }}
                      </span>
                      <div v-else class="image-file-row">
                        <el-button size="small" @click="pickFramesVideo(selectedNode)">选择本地视频…</el-button>
                        <span class="mono image-file-name">{{ selectedNode.config.frameFilePath || '未选择' }}</span>
                      </div>
                    </div>
                  </el-form-item>

                  <el-form-item label="抽帧策略">
                    <el-select
                      :model-value="selectedNode.config.frameStrategy || 'interval'"
                      @update:model-value="
                        (value: string) => {
                          selectedNode!.config.frameStrategy = value as 'interval' | 'fps' | 'keyframe' | 'count' | 'scene'
                          markDirty()
                        }
                      "
                    >
                      <el-option
                        v-for="strategy in FRAME_STRATEGIES"
                        :key="strategy.value"
                        :label="strategy.label"
                        :value="strategy.value"
                      />
                    </el-select>
                  </el-form-item>

                  <el-form-item v-if="selectedNode.config.frameStrategy === 'interval' || !selectedNode.config.frameStrategy" label="间隔秒数">
                    <el-input-number v-model="selectedNode.config.frameIntervalSec" :min="0.05" :max="600" :step="0.5" @change="markDirty" />
                  </el-form-item>
                  <el-form-item v-else-if="selectedNode.config.frameStrategy === 'fps'" label="每秒帧数">
                    <el-input-number v-model="selectedNode.config.frameFps" :min="0.01" :max="60" :step="0.5" @change="markDirty" />
                  </el-form-item>
                  <el-form-item v-else-if="selectedNode.config.frameStrategy === 'count'" label="抽出帧数">
                    <el-input-number v-model="selectedNode.config.frameCount" :min="1" :max="2000" :step="1" @change="markDirty" />
                  </el-form-item>
                  <el-form-item v-else-if="selectedNode.config.frameStrategy === 'scene'" label="场景变化阈值">
                    <el-slider
                      v-model="selectedNode.config.frameSceneThreshold"
                      :min="0.05"
                      :max="0.9"
                      :step="0.05"
                      @change="markDirty"
                    />
                  </el-form-item>

                  <el-form-item label="输出目录">
                    <el-input
                      v-model="selectedNode.config.frameOutputDir"
                      placeholder="例如：D:/project/assets/frames"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="文件名前缀 / 格式">
                    <div class="size-row">
                      <el-input v-model="selectedNode.config.framePrefix" placeholder="frame" @input="markDirty" />
                      <el-select v-model="selectedNode.config.frameFormat" style="width: 90px" @change="markDirty">
                        <el-option label="PNG" value="png" />
                        <el-option label="JPG" value="jpg" />
                      </el-select>
                    </div>
                  </el-form-item>
                  <el-form-item label="最大帧数">
                    <el-input-number v-model="selectedNode.config.frameMaxFrames" :min="1" :max="2000" :step="10" @change="markDirty" />
                  </el-form-item>

                  <div v-if="framesResults[selectedNode.id]" class="frames-result">
                    <div class="frames-result__head">
                      <div class="frames-result__title">
                        <strong>已抽 {{ framesResults[selectedNode.id].count }} 帧</strong>
                        <el-button
                          size="small"
                          type="primary"
                          plain
                          @click="openFramesPreview(selectedNode)"
                        >
                          预览全部
                        </el-button>
                      </div>
                      <span class="text-muted mono">{{ framesResults[selectedNode.id].dir }}</span>
                    </div>
                    <div v-if="framesPreviews[selectedNode.id]?.length" class="frames-strip">
                      <img
                        v-for="(src, index) in framesPreviews[selectedNode.id]"
                        :key="index"
                        :src="src"
                        alt=""
                        @click="openFramesPreview(selectedNode)"
                      />
                    </div>
                  </div>
                  <p v-else class="agent-hint">
                    运行到这个节点会用 ffmpeg 抽帧到输出目录（同名旧帧会先清掉）；支持间隔、帧率、关键帧、均匀 N 帧、场景切换五种策略。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'video'">
                  <el-form-item label="视频来源">
                    <el-radio-group
                      :model-value="selectedNode.config.videoKind || 'media'"
                      @update:model-value="
                        (value: string | number | boolean | undefined) => {
                          selectedNode!.config.videoKind = value === 'file' ? 'file' : value === 'url' ? 'url' : 'media'
                          selectedNode!.config.videoRef = ''
                          markDirty()
                        }
                      "
                    >
                      <el-radio-button label="media">媒体库</el-radio-button>
                      <el-radio-button label="file">本地文件</el-radio-button>
                      <el-radio-button label="url">远程 URL</el-radio-button>
                    </el-radio-group>
                  </el-form-item>

                  <el-form-item v-if="selectedNode.config.videoKind === 'media'" label="选择媒体库视频">
                    <el-select
                      :model-value="selectedNode.config.videoRef || ''"
                      placeholder="选择视频"
                      filterable
                      @update:model-value="(value: string) => selectMediaVideo(selectedNode!, value)"
                    >
                      <el-option
                        v-for="item in mediaItems.filter((entry) => entry.type === 'video')"
                        :key="item.id"
                        :label="item.filename"
                        :value="item.id"
                      />
                    </el-select>
                  </el-form-item>

                  <el-form-item v-else-if="selectedNode.config.videoKind === 'file'" label="本地视频">
                    <div class="image-file-row">
                      <el-button size="small" :loading="videoLoading" @click="pickVideoFile">选择视频…</el-button>
                      <span class="mono image-file-name">{{ selectedNode.config.videoRef || '未选择' }}</span>
                    </div>
                  </el-form-item>

                  <el-form-item v-else label="远程视频 URL">
                    <el-input
                      v-model="selectedNode.config.videoRef"
                      placeholder="https://.../video.mp4"
                      @input="markDirty"
                    />
                    <el-button size="small" style="margin-top: 6px" :loading="videoLoading" @click="loadVideoPreview(selectedNode)">
                      加载预览
                    </el-button>
                  </el-form-item>

                  <el-form-item label="保存位置（目录）">
                    <el-input
                      v-model="selectedNode.config.videoSaveDir"
                      placeholder="例如：D:/project/assets/videos（运行到此节点自动保存）"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="保存文件名（可选）">
                    <el-input
                      v-model="selectedNode.config.videoSaveName"
                      placeholder="留空用原文件名，例如：walk_cycle.mp4"
                      @input="markDirty"
                    />
                  </el-form-item>

                  <div v-if="videoPreviews[selectedNode.id]" class="image-preview-block">
                    <video :src="videoPreviews[selectedNode.id].dataUrl" controls autoplay loop muted preload="metadata" />
                    <div class="image-preview-actions">
                      <span class="text-muted mono">{{ videoPreviews[selectedNode.id].name }}</span>
                      <div class="video-actions">
                        <el-button size="small" type="primary" plain @click="saveVideoNode()">保存视频</el-button>
                        <el-button size="small" @click="saveVideoAs()">另存为…</el-button>
                      </div>
                    </div>
                  </div>
                  <p v-else class="agent-hint">
                    选好视频后点「加载预览」；填了保存位置运行时会自动存盘，也可以手动「保存视频」/「另存为…」。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'upload'">
                  <el-form-item label="本地文件">
                    <el-button size="small" @click="pickUploadFiles(selectedNode)">选择文件…（可多选）</el-button>
                    <span class="text-muted inspector-type-hint">{{ (selectedNode.config.files ?? []).length }} 个</span>
                  </el-form-item>
                  <div v-if="(selectedNode.config.files ?? []).length" class="file-list">
                    <div v-for="file in selectedNode.config.files ?? []" :key="file.path" class="file-row">
                      <span class="file-row__name mono" :title="file.path">{{ file.name }}</span>
                      <span class="file-row__size num">{{ formatFileSize(file.size) }}</span>
                      <el-button link type="danger" size="small" :icon="Close" @click="removeUploadFile(selectedNode, file.path)" />
                    </div>
                  </div>
                  <el-form-item label="运行时复制到目录（可选）">
                    <el-input
                      v-model="selectedNode.config.targetDir"
                      placeholder="例如：D:/project/assets/refs"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <p class="agent-hint">
                    选中的文件随流程保存（只记路径）；运行到该节点时，如果填了目标目录就把文件复制过去（同名自动加时间后缀）。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'imagesave'">
                  <el-form-item label="上游图片">
                    <div class="frames-source">
                      <span v-if="incomingNodes(selectedNode).length" class="text-muted">
                        {{ incomingNodes(selectedNode).map((item) => `${typeDef(item.type).label}「${item.title}」`).join('、') }}
                      </span>
                      <span v-else class="text-muted">
                        把「图片加载 / 抽帧 / 批量处理 / 图片保存」节点连到本节点，汇总它们的图片
                      </span>
                    </div>
                  </el-form-item>
                  <el-form-item label="保存位置（目录）">
                    <el-input
                      v-model="selectedNode.config.imageSaveDir"
                      placeholder="例如：D:/project/assets/final（运行到此节点自动保存）"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="文件名前缀">
                    <el-input v-model="selectedNode.config.imageSavePrefix" placeholder="img" @input="markDirty" />
                  </el-form-item>
                  <el-button
                    v-if="imageSaveResults[selectedNode.id]?.paths.length"
                    size="small"
                    type="primary"
                    plain
                    @click="openImageSavePreview(selectedNode)"
                  >
                    预览全部（{{ imageSaveResults[selectedNode.id].paths.length }} 张）
                  </el-button>
                  <div v-if="imageSaveResults[selectedNode.id]" class="frames-result">
                    <div class="frames-result__head">
                      <strong>已保存 {{ imageSaveResults[selectedNode.id].paths.length }} 张</strong>
                      <span class="text-muted mono">{{ imageSaveResults[selectedNode.id].dir || '（未设置目录）' }}</span>
                    </div>
                    <div v-if="imageSavePreviews[selectedNode.id]?.length" class="frames-strip">
                      <img
                        v-for="(src, index) in imageSavePreviews[selectedNode.id].slice(0, 6)"
                        :key="index"
                        :src="src"
                        alt=""
                        @click="openImageSavePreview(selectedNode)"
                      />
                    </div>
                  </div>
                  <p v-else class="agent-hint">
                    运行到这个节点会把上游的所有图片保存到指定目录（前缀_序号.png），并作为「图片序列」输出给下游
                    ComfyUI / 批量处理节点。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'custom'">
                  <template v-if="customNodeOf(selectedNode)">
                    <el-form-item label="组件">
                      <div class="custom-node-info">
                        <strong>{{ customNodeOf(selectedNode)?.name }}</strong>
                        <span class="text-muted">
                          {{ customNodeOf(selectedNode)?.description || '自定义组件（大模型处理上游文本）' }}
                        </span>
                      </div>
                    </el-form-item>
                    <el-form-item label="提示词">
                      <pre class="custom-node-prompt">{{ customNodeOf(selectedNode)?.prompt }}</pre>
                    </el-form-item>
                    <div class="custom-node-actions">
                      <el-button size="small" @click="openCustomNodeEditor(selectedNode)">编辑组件</el-button>
                      <el-button size="small" type="danger" plain @click="removeCustomNodeDefinition(selectedNode)">
                        删除组件
                      </el-button>
                    </div>
                    <div v-if="customResults[selectedNode.id]" class="preview-result">
                      <div class="preview-result__head">
                        <strong>最近输出 · {{ customResults[selectedNode.id].text.length }} 字</strong>
                        <span class="text-muted">{{ customResults[selectedNode.id].model }}</span>
                      </div>
                      <pre class="custom-node-prompt">{{ customResults[selectedNode.id].text }}</pre>
                    </div>
                    <p v-else class="agent-hint">
                      运行到该节点时，会把上游的文本 / OCR / 大模型结果作为「上游材料」，按上面的提示词交给大模型处理；
                      输出可以再接「结果预览」或下一个自定义组件。
                    </p>
                  </template>
                  <p v-else class="agent-hint">
                    这个自定义组件已经不在组件库里了（可能被删除）。到「开发流程管理 → AI 助手」重新生成一个，再放回流程里。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'preview'">
                  <el-form-item label="预览来源">
                    <el-radio-group
                      :model-value="selectedNode.config.previewSource || 'upstream'"
                      @update:model-value="
                        (value: string | number | boolean | undefined) => {
                          selectedNode!.config.previewSource = value === 'file' ? 'file' : 'upstream'
                          markDirty()
                        }
                      "
                    >
                      <el-radio-button label="upstream">上游结果</el-radio-button>
                      <el-radio-button label="file">本地文件</el-radio-button>
                    </el-radio-group>
                  </el-form-item>

                  <template v-if="selectedNode.config.previewSource === 'file'">
                    <el-form-item label="文件">
                      <div class="image-file-row">
                        <el-button size="small" :icon="View" @click="pickPreviewFile">选择文件…</el-button>
                        <span class="mono image-file-name" :title="selectedNode.config.previewFile || ''">
                          {{ selectedNode.config.previewFile || '未选择' }}
                        </span>
                      </div>
                    </el-form-item>
                    <el-button
                      size="small"
                      type="primary"
                      plain
                      :loading="previewLoading"
                      @click="previewLocalFile(selectedNode)"
                    >
                      立即预览
                    </el-button>
                    <p class="agent-hint">
                      支持 .txt / .md / .json / .log 等文本，以及 png / jpg / webp / gif / bmp / svg 图片；
                      选完文件会自动打开预览。
                    </p>
                  </template>

                  <template v-else>
                    <el-form-item label="上游节点">
                      <span v-if="incomingNodes(selectedNode).length" class="text-muted">
                        {{
                          incomingNodes(selectedNode)
                            .map((item) => `${typeDef(item.type).label}「${item.title}」`)
                            .join('、')
                        }}
                      </span>
                      <span v-else class="text-muted">
                        把「OCR 识别 / LLM 大模型 / 图片加载 / 抽帧 / 图片保存 / 文件上传」连到本节点，运行后汇总它们的结果
                      </span>
                    </el-form-item>
                    <el-button
                      size="small"
                      type="primary"
                      plain
                      :loading="previewLoading"
                      @click="openPreviewDialog(selectedNode)"
                    >
                      立即收集并预览
                    </el-button>
                  </template>

                  <el-form-item label="运行时">
                    <el-switch
                      :model-value="selectedNode.config.previewAutoOpen !== false"
                      active-text="自动弹出预览"
                      size="small"
                      @update:model-value="
                        (value: string | number | boolean | undefined) => {
                          selectedNode!.config.previewAutoOpen = Boolean(value)
                          markDirty()
                        }
                      "
                    />
                  </el-form-item>

                  <div v-if="previewResults[selectedNode.id]?.items.length" class="preview-result">
                    <div class="preview-result__head">
                      <strong>已收集 {{ previewResults[selectedNode.id].items.length }} 项</strong>
                      <el-button size="small" type="primary" plain @click="showPreviewDialog(selectedNode.id)">
                        打开预览
                      </el-button>
                    </div>
                    <ul class="preview-result__list">
                      <li v-for="(item, index) in previewResults[selectedNode.id].items.slice(0, 8)" :key="index">
                        <span class="preview-kind" :class="`is-${item.kind}`">
                          {{ item.kind === 'image' ? '图片' : item.kind === 'markdown' ? 'MD' : '文本' }}
                        </span>
                        <span class="mono preview-result__name" :title="item.path || item.name">{{ item.name }}</span>
                      </li>
                    </ul>
                  </div>
                  <p v-else class="agent-hint">
                    运行时汇总上游结果：文本 / Markdown 直接渲染，图片直接显示；也可以切到「本地文件」随手预览一个文件。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'image'">
                  <el-form-item label="图片来源">
                    <el-radio-group
                      :model-value="selectedNode.config.imageKind || 'media'"
                      @update:model-value="
                        (value: string | number | boolean | undefined) => {
                          selectedNode!.config.imageKind = value === 'file' ? 'file' : value === 'url' ? 'url' : 'media'
                          selectedNode!.config.imageRef = ''
                          markDirty()
                        }
                      "
                    >
                      <el-radio-button label="media">媒体库</el-radio-button>
                      <el-radio-button label="file">本地文件</el-radio-button>
                      <el-radio-button label="url">远程 URL</el-radio-button>
                    </el-radio-group>
                  </el-form-item>

                  <el-form-item v-if="selectedNode.config.imageKind === 'media'" label="选择媒体库图片">
                    <el-select
                      :model-value="selectedNode.config.imageRef || ''"
                      placeholder="选择图片"
                      filterable
                      @update:model-value="(value: string) => selectMediaImage(selectedNode!, value)"
                    >
                      <el-option
                        v-for="item in mediaItems.filter((entry) => entry.type === 'image')"
                        :key="item.id"
                        :label="item.filename"
                        :value="item.id"
                      />
                    </el-select>
                  </el-form-item>

                  <el-form-item v-else-if="selectedNode.config.imageKind === 'file'" label="本地图片">
                    <div class="image-file-row">
                      <el-button size="small" @click="pickImageFile">选择图片…</el-button>
                      <span class="mono image-file-name">{{ selectedNode.config.imageRef || '未选择' }}</span>
                    </div>
                  </el-form-item>

                  <el-form-item v-else label="远程图片 URL">
                    <el-input
                      v-model="selectedNode.config.imageRef"
                      placeholder="https://.../image.png"
                      @input="markDirty"
                    />
                    <el-button size="small" style="margin-top: 6px" @click="loadImagePreview(selectedNode)">
                      加载预览
                    </el-button>
                  </el-form-item>

                  <div v-if="imagePreviews[selectedNode.id]" class="image-preview-block">
                    <img :src="imagePreviews[selectedNode.id].dataUrl" alt="预览" />
                    <div class="image-preview-actions">
                      <span class="text-muted mono">{{ imagePreviews[selectedNode.id].name }}</span>
                      <el-button size="small" type="primary" plain @click="saveImageNode">保存图片</el-button>
                    </div>
                  </div>
                  <p v-else class="agent-hint">
                    选好图片后点「加载预览」；预览出来后可保存到本地（保存对话框自选路径）。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'llm'">
                  <el-form-item label="服务提供方">
                    <el-tag type="success">DeepSeek</el-tag>
                    <span class="inspector-type-hint">API Key：{{ llmConfig?.hasKey ? llmConfig.maskedKey : '未配置' }}</span>
                  </el-form-item>
                  <el-form-item label="模型">
                    <el-select
                      :model-value="selectedNode.config.model || 'deepseek-v4-flash'"
                      @update:model-value="
                        (value: string) => {
                          selectedNode!.config.model = value
                          markDirty()
                        }
                      "
                    >
                      <el-option
                        v-for="model in llmConfig?.models ?? []"
                        :key="model.id"
                        :label="`${model.name}（${model.id}）`"
                        :value="model.id"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="系统提示词">
                    <el-input
                      v-model="selectedNode.config.system"
                      type="textarea"
                      :rows="3"
                      maxlength="4000"
                      placeholder="例如：你是资深 Godot 4 游戏开发助手，回答用中文。"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="提示词">
                    <el-input
                      v-model="selectedNode.config.task"
                      type="textarea"
                      :rows="6"
                      maxlength="8000"
                      placeholder="交给大模型的输入（可写需求、代码问题、文本处理指令）"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="温度">
                    <el-input-number
                      v-model="selectedNode.config.temperature"
                      :min="0"
                      :max="2"
                      :step="0.1"
                      @change="markDirty"
                    />
                  </el-form-item>
                  <div class="llm-key-row">
                    <el-button size="small" @click="keyDialogVisible = true">
                      {{ llmConfig?.hasKey ? '更新 API Key' : '配置 API Key' }}
                    </el-button>
                    <span class="text-muted">保存在本机（safeStorage 加密）</span>
                  </div>
                </template>

                <template v-else-if="selectedNode.type === 'ocr'">
                  <el-form-item label="识别任务">
                    <el-select
                      :model-value="selectedNode.config.ocrPreset || 'document'"
                      placeholder="选择识别任务"
                      @update:model-value="(value: string) => applyOcrPreset(selectedNode!, value)"
                    >
                      <el-option
                        v-for="item in ocrPresets.length ? ocrPresets : OCR_PRESET_FALLBACK"
                        :key="item.key"
                        :label="item.label"
                        :value="item.key"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="提示词">
                    <el-input
                      v-model="selectedNode.config.ocrPrompt"
                      type="textarea"
                      :rows="5"
                      maxlength="2000"
                      placeholder="留空则用所选任务自带的提示词；也可以自己写，例如「只提取表格里的数字」"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="最大 token">
                    <el-input-number
                      v-model="selectedNode.config.ocrMaxTokens"
                      :min="128"
                      :max="16384"
                      :step="512"
                      @change="markDirty"
                    />
                  </el-form-item>

                  <el-form-item label="图片来源">
                    <el-radio-group
                      :model-value="selectedNode.config.imageKind || 'file'"
                      @update:model-value="
                        (value: string | number | boolean | undefined) => {
                          selectedNode!.config.imageKind = value === 'media' ? 'media' : value === 'url' ? 'url' : 'file'
                          selectedNode!.config.imageRef = ''
                          markDirty()
                        }
                      "
                    >
                      <el-radio-button label="file">本地文件</el-radio-button>
                      <el-radio-button label="media">媒体库</el-radio-button>
                      <el-radio-button label="url">远程 URL</el-radio-button>
                    </el-radio-group>
                  </el-form-item>

                  <el-form-item v-if="selectedNode.config.imageKind === 'media'" label="媒体库图片">
                    <el-select
                      :model-value="selectedNode.config.imageRef || ''"
                      placeholder="选择图片"
                      filterable
                      @update:model-value="(value: string) => selectMediaImage(selectedNode!, value)"
                    >
                      <el-option
                        v-for="item in mediaItems.filter((entry) => entry.type === 'image')"
                        :key="item.id"
                        :label="item.filename"
                        :value="item.id"
                      />
                    </el-select>
                  </el-form-item>

                  <el-form-item v-else-if="selectedNode.config.imageKind === 'url'" label="远程图片 URL">
                    <el-input
                      v-model="selectedNode.config.imageRef"
                      placeholder="https://.../image.png"
                      @input="markDirty"
                    />
                    <el-button size="small" style="margin-top: 6px" @click="loadImagePreview(selectedNode)">
                      加载预览
                    </el-button>
                  </el-form-item>

                  <el-form-item v-else label="本地图片">
                    <div class="image-file-row">
                      <el-button size="small" @click="pickImageFile">选择图片…</el-button>
                      <span class="mono image-file-name">{{ selectedNode.config.imageRef || '未选择' }}</span>
                    </div>
                  </el-form-item>

                  <div v-if="imagePreviews[selectedNode.id]" class="image-preview-block">
                    <img :src="imagePreviews[selectedNode.id].dataUrl" alt="待识别图片" />
                  </div>
                  <p class="agent-hint">
                    连了「图片加载 / 抽帧 / 批量处理 / 图片保存」节点时优先识别上游的图（一次最多 8 张）；
                    没连才用上面这张。
                  </p>

                  <el-form-item label="结果保存目录">
                    <div class="image-file-row">
                      <el-input
                        v-model="selectedNode.config.ocrOutputDir"
                        placeholder="留空则只在页面显示"
                        @input="markDirty"
                      />
                      <el-button size="small" @click="pickOcrOutputDir">选择…</el-button>
                    </div>
                  </el-form-item>
                  <el-form-item label="文件名前缀">
                    <el-input
                      v-model="selectedNode.config.ocrOutputPrefix"
                      placeholder="ocr"
                      @input="markDirty"
                    />
                  </el-form-item>

                  <div v-if="ocrResults[selectedNode.id]" class="ocr-result">
                    <div class="ocr-result__head">
                      <div class="ocr-result__meta">
                        <strong>识别结果</strong>
                        <span class="text-muted">
                          {{ ocrResults[selectedNode.id].items.length }} 张 ·
                          {{ ocrResults[selectedNode.id].text.length }} 字 ·
                          {{ Math.round(ocrResults[selectedNode.id].totalMs) }}ms
                        </span>
                      </div>
                      <div class="ocr-result__actions">
                        <el-button size="small" @click="copyOcrResult(selectedNode)">复制</el-button>
                        <el-button size="small" type="primary" plain @click="saveOcrResult(selectedNode)">
                          保存结果
                        </el-button>
                      </div>
                    </div>
                    <pre class="ocr-result__text">{{ ocrResults[selectedNode.id].text }}</pre>
                    <p v-if="ocrResults[selectedNode.id].savedPath" class="text-muted mono ocr-result__path">
                      {{ ocrResults[selectedNode.id].savedPath }}
                    </p>
                  </div>
                  <p v-else class="agent-hint">
                    点「运行流程」时会真实调用本地 OCR 服务（Xiaomi-OCR）。
                    <template v-if="ocrRuntimeState === 'ready'">模型已加载。</template>
                    <template v-else>模型未加载时会先自动加载（约 6-10 秒）。</template>
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'subflow'">
                  <el-form-item label="调用子流程">
                    <el-select
                      :model-value="selectedNode.config.subflowId || ''"
                      placeholder="选择流程库里的流程"
                      filterable
                      @update:model-value="
                        (value: string) => {
                          selectedNode!.config.subflowId = value
                          selectedNode!.config.subflowName =
                            allFlows.find((item) => item.id === value)?.name ?? ''
                          markDirty()
                        }
                      "
                    >
                      <el-option
                        v-for="flow in allFlows.filter((item) => item.id !== flowId)"
                        :key="flow.id"
                        :label="`${flow.name}（${flow.nodes.length} 节点 / ${flow.edges.length} 连线）`"
                        :value="flow.id"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="当前子流程">
                    <span class="text-muted">
                      {{ selectedNode.config.subflowName || '未选择' }}
                      <template v-if="selectedNode.config.subflowId">· 运行到此节点时会完整执行它的流程</template>
                    </span>
                  </el-form-item>
                  <el-button size="small" @click="loadSideData">刷新流程列表</el-button>
                  <p class="agent-hint">
                    子流程和主流程共享运行日志、当前节点高亮；子流程结果（抽帧 / 图片 / 批量处理产物）会写进同一份运行时结果，
                    子流程结束后继续走本节点的连线。禁止调用自己或形成循环引用。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'webhook'">
                  <el-form-item label="Webhook 服务">
                    <el-tag :type="webhookStatus?.running ? 'success' : 'info'" size="small">
                      {{ webhookStatus?.running ? `运行中 :${webhookStatus.port}` : '未启动' }}
                    </el-tag>
                    <el-button size="small" style="margin-left: 8px" @click="toggleWebhookServer">
                      {{ webhookStatus?.running ? '停止' : '启动' }}
                    </el-button>
                    <el-button size="small" @click="refreshWebhook">刷新</el-button>
                  </el-form-item>
                  <el-form-item label="Token">
                    <div class="size-row">
                      <el-input v-model="selectedNode.config.webhookToken" placeholder="生成或填写 token" @input="markDirty" />
                      <el-button size="small" @click="selectedNode!.config.webhookToken = randomWebhookToken(); markDirty()">
                        生成
                      </el-button>
                    </div>
                  </el-form-item>
                  <el-form-item label="调用地址">
                    <div class="webhook-url">
                      <span class="mono">{{ webhookUrl(selectedNode.config.webhookToken || '') }}</span>
                      <el-button link size="small" @click="copyWebhookUrl(selectedNode.config.webhookToken || '')">
                        复制
                      </el-button>
                    </div>
                  </el-form-item>
                  <el-form-item label="收到调用后">
                    <el-switch
                      :model-value="selectedNode.config.webhookAutoRun !== false"
                      active-text="自动运行流程"
                      size="small"
                      @update:model-value="
                        (value: string | number | boolean) => {
                          selectedNode!.config.webhookAutoRun = Boolean(value)
                          markDirty()
                        }
                      "
                    />
                  </el-form-item>
                  <el-form-item label="最近调用">
                    <div v-if="webhookEvents.length" class="webhook-events">
                      <div v-for="event in webhookEvents.slice(0, 10)" :key="event.receivedAt + event.token" class="webhook-event">
                        <span class="mono">{{ formatTime(event.receivedAt) }}</span>
                        <span>{{ event.flowName }}</span>
                        <span class="mono webhook-event__payload">{{ event.payload ? event.payload.slice(0, 120) : '(空)' }}</span>
                      </div>
                    </div>
                    <span v-else class="text-muted">还没有收到调用</span>
                  </el-form-item>
                  <p class="agent-hint">
                    外部系统 POST 到上面的地址即可触发本流程（请求体不限制 JSON）；只监听本机 127.0.0.1，默认端口 18573。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'batchcomfy'">
                  <el-form-item label="输入口「帧序列」">
                    <div class="frames-source">
                      <span v-if="framesSourceNode(selectedNode)" class="text-muted">
                        上游：{{ framesSourceNode(selectedNode)!.title }}
                        <template v-if="framesResults[framesSourceNode(selectedNode)!.id]">
                          （已抽 {{ framesResults[framesSourceNode(selectedNode)!.id].count }} 帧）
                        </template>
                      </span>
                      <el-input
                        v-else
                        v-model="selectedNode.config.batchSourceDir"
                        placeholder="没连抽帧节点时，填图片目录（如 D:/project/assets/frames）"
                        @input="markDirty"
                      />
                    </div>
                  </el-form-item>
                  <el-form-item label="输入口「处理组件」">
                    <div class="frames-source">
                      <span v-if="processorNode(selectedNode)" class="text-muted">
                        ComfyUI 节点「{{ processorNode(selectedNode)!.title }}」→ 工作流
                        {{ processorNode(selectedNode)!.config.workflowName || '未选择' }}
                      </span>
                      <span v-else class="text-muted">
                        把「ComfyUI 生成」节点连到本节点的「处理组件」输入口，用它的工作流逐张处理
                      </span>
                    </div>
                  </el-form-item>
                  <el-form-item label="输出目录">
                    <el-input
                      v-model="selectedNode.config.batchOutputDir"
                      placeholder="去背景结果保存到这里（如 D:/project/assets/no_bg）"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="文件名前缀 / 最大张数">
                    <div class="size-row">
                      <el-input v-model="selectedNode.config.batchPrefix" placeholder="result" @input="markDirty" />
                      <el-input-number v-model="selectedNode.config.batchMaxFrames" :min="1" :max="500" :step="5" @change="markDirty" />
                    </div>
                  </el-form-item>
                  <el-form-item label="每张间隔 / 超时（毫秒 / 秒）">
                    <div class="size-row">
                      <el-input-number v-model="selectedNode.config.batchDelayMs" :min="0" :max="10000" :step="100" @change="markDirty" />
                      <el-input-number v-model="selectedNode.config.batchTimeoutSec" :min="10" :max="1800" :step="30" @change="markDirty" />
                    </div>
                  </el-form-item>
                  <div v-if="batchProgress[selectedNode.id]" class="batch-progress">
                    <el-progress
                      :percentage="
                        Math.round(
                          (batchProgress[selectedNode.id].done /
                            Math.max(1, batchProgress[selectedNode.id].total)) *
                            100
                        )
                      "
                      :status="batchProgress[selectedNode.id].failed ? 'warning' : 'success'"
                    />
                    <span class="text-muted">
                      成功 {{ batchProgress[selectedNode.id].done }} / {{ batchProgress[selectedNode.id].total }}
                      <template v-if="batchProgress[selectedNode.id].failed">
                        · 失败 {{ batchProgress[selectedNode.id].failed }}
                      </template>
                    </span>
                  </div>
                  <p v-else class="agent-hint">
                    把「抽帧」节点连到本节点：逐帧上传到 ComfyUI → 跑所选工作流（如去背景）→ 结果按前缀存到输出目录。
                    单张失败会跳过继续处理后面的帧。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'comfy'">
                  <el-form-item label="服务">
                    <el-radio-group
                      :model-value="selectedNode.config.mode || 'local'"
                      @update:model-value="
                        (value: string | number | boolean | undefined) => {
                          selectedNode!.config.mode = value === 'remote' ? 'remote' : 'local'
                          markDirty()
                        }
                      "
                    >
                      <el-radio-button label="local">本地 ComfyUI</el-radio-button>
                      <el-radio-button label="remote">远程 ComfyUI</el-radio-button>
                    </el-radio-group>
                  </el-form-item>
                  <el-form-item v-if="selectedNode.config.mode === 'remote'" label="远程地址">
                    <el-input
                      v-model="selectedNode.config.baseUrl"
                      placeholder="http://127.0.0.1:8188 或 https://example.com/comfy"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-form-item label="工作流">
                    <el-select
                      :model-value="selectedNode.config.workflowId || ''"
                      placeholder="选择工作流"
                      filterable
                      @update:model-value="
                        (value: string) => {
                          selectedNode!.config.workflowId = value
                          selectedNode!.config.workflowName =
                            workflows.find((item) => item.id === value)?.name ?? ''
                          markDirty()
                        }
                      "
                    >
                      <el-option
                        v-for="workflow in workflows"
                        :key="workflow.id"
                        :label="`${workflow.name}（${workflow.nodeCount} 节点）`"
                        :value="workflow.id"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="入参（来自连线的上游节点）">
                    <el-switch
                      :model-value="selectedNode.config.useUpstreamImages !== false"
                      active-text="使用上游参考图"
                      size="small"
                      @update:model-value="
                        (value: string | number | boolean) => {
                          selectedNode!.config.useUpstreamImages = Boolean(value)
                          markDirty()
                        }
                      "
                    />
                  </el-form-item>
                  <div v-if="imageInputNodes(selectedNode).length" class="comfy-inputs">
                    <div v-for="source in imageInputNodes(selectedNode)" :key="source.id" class="comfy-input-row">
                      <span class="comfy-input-row__type" :style="{ background: typeDef(source.type).color }">
                        {{ typeDef(source.type).label }}
                      </span>
                      <span class="comfy-input-row__name">{{ source.title }}</span>
                      <span class="comfy-input-row__info">
                        <template v-if="source.type === 'image'">1 张图</template>
                        <template v-else-if="source.type === 'imagesave'">
                          {{ imageSaveResults[source.id]?.paths.length ?? 0 }} 张图
                        </template>
                        <template v-else-if="source.type === 'upload'">
                          {{ (source.config.files ?? []).length }} 个文件
                        </template>
                        <template v-else>不作为图片入参</template>
                      </span>
                    </div>
                  </div>
                  <p v-else class="agent-hint">
                    把「图片」或「文件上传」节点连到本节点，运行时会自动上传这些文件到 ComfyUI 的 input，并按连线顺序
                    填到流程的 LoadImage（参考图）节点上（最多 4 张，图生图 / 3 参考图流程直接可用）。
                  </p>
                  <el-form-item label="提示词（覆盖流程里的正向提示词）">
                    <el-input
                      v-model="selectedNode.config.task"
                      type="textarea"
                      :rows="4"
                      maxlength="2000"
                      placeholder="留空则用流程里的原始提示词"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <p class="agent-hint">
                    本地模式走应用内的 ComfyUI 设置（出图会进媒体库）；远程模式直接请求该地址。跑的是「工作流管理」里的流程。
                  </p>
                </template>

                <template v-else-if="selectedNode.type === 'delay'">
                  <el-form-item label="等待毫秒">
                    <el-input-number
                      v-model="selectedNode.config.delayMs"
                      :min="0"
                      :max="60000"
                      :step="500"
                      @change="markDirty"
                    />
                  </el-form-item>
                </template>

                <el-form-item v-if="selectedNode.type !== 'agent'" label="备注">
                  <el-input
                    v-model="selectedNode.config.note"
                    type="textarea"
                    :rows="3"
                    maxlength="2000"
                    placeholder="补充说明"
                    @input="markDirty"
                  />
                </el-form-item>
              </el-form>
              <el-button type="danger" plain size="small" :icon="Delete" @click="removeNode(selectedNode.id)">
                删除节点
              </el-button>
            </template>
            <el-empty v-else description="点画布上的节点进行配置" :image-size="60" />
          </template>

          <template v-else>
            <div class="run-log">
              <p v-if="!runLog.length" class="text-muted">还没有运行记录</p>
              <p v-for="(line, index) in runLog" :key="index">{{ line }}</p>
            </div>
            <div v-if="tasks.length" class="task-mini-list">
              <div v-for="task in tasks.slice(0, 20)" :key="task.id" class="task-mini" :class="`is-${task.status}`">
                <div class="task-mini__head">
                  <strong>{{ task.agentName }}</strong>
                  <span class="text-muted">{{ task.nodeTitle }}</span>
                  <el-button link size="small" :icon="Close" @click="removeTask(task)" />
                </div>
                <p class="task-mini__text">{{ task.task }}</p>
                <p v-if="task.message" class="task-mini__msg">{{ task.message.slice(0, 260) }}</p>
                <div class="task-mini__actions">
                  <el-button size="small" link @click="markTask(task, 'running')">进行中</el-button>
                  <el-button size="small" link type="success" @click="markTask(task, 'done')">完成</el-button>
                </div>
              </div>
            </div>
            <el-empty v-else description="运行流程或点「只派发这个任务」后，任务会出现在这里" :image-size="60" />
          </template>
        </div>
      </aside>
    </div>

    <el-dialog
      v-model="framePreviewVisible"
      title="抽帧预览"
      width="860px"
      append-to-body
      destroy-on-close
      @closed="onFramesPreviewClosed"
    >
      <div v-loading="framePreviewLoading" class="frames-preview">
        <template v-if="framePreviewImages.length">
          <div class="frames-preview__stage" @click="toggleFramePlay">
            <img :src="framePreviewImages[framePreviewIndex].dataUrl" alt="frame" />
            <span class="frames-preview__badge">
              {{ framePreviewIndex + 1 }} / {{ framePreviewImages.length }}
            </span>
            <span v-if="!framePlaying" class="frames-preview__play">▶</span>
          </div>
          <div class="frames-preview__controls">
            <el-button size="small" @click="stepFrame(-1)">上一帧</el-button>
            <el-button size="small" type="primary" @click="toggleFramePlay">
              {{ framePlaying ? '暂停' : '播放序列' }}
            </el-button>
            <el-button size="small" @click="stepFrame(1)">下一帧</el-button>
            <span class="frames-preview__fps">
              帧率
              <el-input-number v-model="framePlayFps" :min="1" :max="60" size="small" style="width: 90px" />
              fps
            </span>
            <span class="text-muted mono frames-preview__name">{{ framePreviewImages[framePreviewIndex].name }}</span>
          </div>
          <div class="frames-preview__strip">
            <img
              v-for="(frame, index) in framePreviewImages"
              :key="frame.name"
              :src="frame.dataUrl"
              :class="{ 'is-active': index === framePreviewIndex }"
              alt=""
              @click="stepFrame(index - framePreviewIndex)"
            />
          </div>
          <p class="text-muted frames-preview__hint">
            点击大图或「播放序列」按帧率循环播放抽帧结果；点下方缩略图跳帧。共
            {{ framesResults[framePreviewNodeId]?.count ?? framePreviewImages.length }} 帧。
          </p>
        </template>
        <el-empty v-else description="还没有可预览的帧" :image-size="60" />
      </div>
      <template #footer>
        <el-button @click="closeFramesPreview">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="savePreviewVisible" title="图片预览" width="860px" append-to-body>
      <div v-if="savePreviewImages.length" class="frames-preview">
        <div
          class="frames-preview__stage"
          @click="savePreviewIndex = (savePreviewIndex + 1) % savePreviewImages.length"
        >
          <img :src="savePreviewImages[savePreviewIndex].dataUrl" alt="image" />
          <span class="frames-preview__badge">{{ savePreviewIndex + 1 }} / {{ savePreviewImages.length }}</span>
        </div>
        <div class="frames-preview__controls">
          <el-button
            size="small"
            @click="savePreviewIndex = (savePreviewIndex - 1 + savePreviewImages.length) % savePreviewImages.length"
          >
            上一张
          </el-button>
          <el-button
            size="small"
            @click="savePreviewIndex = (savePreviewIndex + 1) % savePreviewImages.length"
          >
            下一张
          </el-button>
          <span class="text-muted mono frames-preview__name">{{ savePreviewImages[savePreviewIndex].name }}</span>
        </div>
        <div class="frames-preview__strip">
          <img
            v-for="(image, index) in savePreviewImages"
            :key="image.name + index"
            :src="image.dataUrl"
            :class="{ 'is-active': index === savePreviewIndex }"
            alt=""
            @click="savePreviewIndex = index"
          />
        </div>
        <p class="text-muted frames-preview__hint">
          点击大图切下一张，或点下方缩略图跳转；共 {{ savePreviewImages.length }} 张。
        </p>
      </div>
      <el-empty v-else description="还没有可预览的图片" :image-size="60" />
      <template #footer>
        <el-button @click="savePreviewVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="customDialogVisible"
      title="编辑自定义组件"
      width="560px"
      append-to-body
      destroy-on-close
    >
      <el-form label-width="72px">
        <el-form-item label="名称">
          <el-input v-model="customDraft.name" maxlength="40" show-word-limit />
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="customDraft.description" maxlength="200" placeholder="一句话说明这个组件做什么" />
        </el-form-item>
        <el-form-item label="颜色">
          <el-color-picker v-model="customDraft.color" />
        </el-form-item>
        <el-form-item label="提示词">
          <el-input
            v-model="customDraft.prompt"
            type="textarea"
            :rows="8"
            resize="vertical"
            placeholder="告诉大模型怎么处理上游材料：输入是什么、要输出什么格式"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="customDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="customDialogSaving" @click="saveCustomNodeDefinition">
          保存
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="previewDialogVisible"
      :title="previewDialogTitle"
      width="920px"
      append-to-body
      destroy-on-close
    >
      <div v-loading="previewLoading" class="preview-dialog">
        <template v-if="previewItems.length">
          <aside class="preview-dialog__side">
            <button
              v-for="(item, index) in previewItems"
              :key="index"
              type="button"
              class="preview-dialog__item"
              :class="{ 'is-active': index === previewActiveIndex }"
              @click="openPreviewItem(index)"
            >
              <span class="preview-kind" :class="`is-${item.kind}`">
                {{ item.kind === 'image' ? '图片' : item.kind === 'markdown' ? 'MD' : '文本' }}
              </span>
              <span class="preview-dialog__name" :title="item.path || item.name">{{ item.name }}</span>
            </button>
          </aside>
          <section class="preview-dialog__body">
            <template v-if="previewActiveItem">
              <img
                v-if="previewActiveItem.kind === 'image'"
                :src="previewActiveItem.dataUrl"
                alt="预览"
                class="preview-dialog__image"
              />
              <div
                v-else-if="previewActiveItem.kind === 'markdown'"
                class="preview-md"
                v-html="previewActiveHtml"
              ></div>
              <pre v-else class="preview-dialog__text">{{ previewActiveItem.text }}</pre>
              <p class="preview-dialog__path mono">
                {{ previewActiveItem.path || '（上游节点运行时结果，未落盘）' }}
              </p>
            </template>
          </section>
        </template>
        <el-empty v-else description="还没有可预览的内容" :image-size="60" />
      </div>
      <template #footer>
        <el-button
          v-if="previewActiveItem && previewActiveItem.kind !== 'image'"
          @click="copyPreviewText"
        >
          复制内容
        </el-button>
        <el-button @click="previewDialogVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="videoDialogVisible" title="视频预览" width="720px" append-to-body>
      <div v-if="videoPreviews[videoDialogNodeId]" class="video-dialog">
        <video :src="videoPreviews[videoDialogNodeId].dataUrl" controls autoplay loop muted playsinline />
        <div class="image-preview-actions">
          <span class="text-muted mono">{{ videoPreviews[videoDialogNodeId].name }}</span>
          <div class="video-actions">
            <el-button size="small" type="primary" plain @click="saveVideoNode(nodes.find((n) => n.id === videoDialogNodeId))">
              保存视频
            </el-button>
            <el-button size="small" @click="saveVideoAs(nodes.find((n) => n.id === videoDialogNodeId))">
              另存为…
            </el-button>
          </div>
        </div>
      </div>
      <el-empty v-else description="视频还没有加载出来" :image-size="60" />
      <template #footer>
        <el-button @click="videoDialogVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="historyVisible" title="历史版本（每次保存自动留档，最多 10 份）" width="640px" append-to-body>
      <div v-loading="historyLoading" class="history-list">
        <p v-if="!historyLoading && !historyList.length" class="text-muted history-empty">
          还没有历史版本：保存一次后，下次保存时会把旧版本自动存进来。
        </p>
        <div v-for="version in historyList" :key="version.updatedAt" class="history-row">
          <div class="history-row__main">
            <strong>{{ version.name }}</strong>
            <span class="text-muted">
              {{ formatTime(version.updatedAt) }} · {{ version.nodes.length }} 节点 / {{ version.edges.length }} 连线
            </span>
          </div>
          <el-button
            size="small"
            type="primary"
            plain
            :loading="restoring === version.updatedAt"
            @click="restoreVersion(version)"
          >
            恢复此版本
          </el-button>
        </div>
      </div>
      <template #footer>
        <el-button @click="historyVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="keyDialogVisible" title="配置 DeepSeek API Key" width="460px" append-to-body>
      <p class="text-muted key-dialog-hint">
        Key 仅保存在本机数据库（safeStorage 加密），不会上传。可在
        <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">DeepSeek 开放平台</a>
        创建。
      </p>
      <el-input
        v-model="keyInput"
        type="password"
        show-password
        placeholder="sk-..."
        :disabled="keySaving"
        @keyup.enter="saveLlmKey"
      />
      <template #footer>
        <el-button @click="keyDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="keySaving" @click="saveLlmKey">保存</el-button>
      </template>
    </el-dialog>

    <section class="editor-footer">
      <span class="text-muted">{{ flowDesc || '流程说明' }}</span>
      <el-input v-model="flowDesc" size="small" placeholder="流程说明（可选）" class="editor-footer__desc" @input="markDirty" />
    </section>
  </div>
</template>

<style scoped>
.editor-page {
  height: 100%;
  min-height: 0;
  overflow: hidden;
  gap: 10px;
}

.editor-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.editor-title__input {
  width: 280px;
}

.editor-title__input :deep(.el-input__wrapper) {
  font-size: 18px;
  font-weight: 600;
}

.dirty-dot {
  font-size: 11px;
  color: #b45309;
}

.page-actions {
  display: flex;
  gap: 8px;
}

.editor-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr) 300px;
  gap: 10px;
}

.palette,
.inspector {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.palette-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  overflow-y: auto;
}

.palette-head {
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.palette-head__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.palette-head .text-muted {
  font-size: 10px;
}

.inspector-head {
  justify-content: space-between;
  gap: 6px;
}

/* 折叠态：只剩一条竖排把手 */
.palette.is-collapsed,
.inspector.is-collapsed {
  overflow: hidden;
}

.collapse-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 100%;
  padding: 8px 0;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: 16px;
  cursor: pointer;
  transition: color var(--dur-fast) linear, background var(--dur-fast) linear;
}

.collapse-rail:hover {
  background: var(--accent-softer);
  color: var(--accent);
}

.collapse-rail__label {
  font-size: 11px;
  letter-spacing: 0.08em;
  writing-mode: vertical-rl;
  text-orientation: upright;
}

.palette-group {
  margin-top: 4px;
  font-size: 10.5px;
  color: var(--text-tertiary);
  letter-spacing: 0.04em;
}

.palette-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  cursor: pointer;
  text-align: left;
  font-size: 12px;
  transition: border-color var(--dur-fast) linear;
}

.palette-item:hover {
  border-color: color-mix(in srgb, var(--node-color) 55%, var(--border-color));
}

.palette-item__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--node-color);
  flex: none;
}

.palette-item__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}

.palette-item__text span {
  font-size: 9.5px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-hint {
  margin: 8px 0 2px;
  font-size: 10.5px;
  line-height: 1.7;
  color: var(--text-tertiary);
}

.canvas-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.canvas-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.shortcut-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.shortcut-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.shortcut-row span {
  margin-left: 6px;
  color: var(--text-tertiary);
}

.shortcut-row kbd {
  display: inline-block;
  min-width: 18px;
  padding: 1px 5px;
  border: 1px solid var(--border-color);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 10.5px;
  font-family: inherit;
  text-align: center;
}

.canvas-viewport {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  cursor: default;
  background-color: #0b1220;
  background-image: radial-gradient(
    circle,
    color-mix(in srgb, var(--text-tertiary) 32%, transparent) 1px,
    transparent 1px
  );
  touch-action: none;
}

.canvas-viewport.is-space-pan {
  cursor: grab;
}

.canvas-viewport.is-space-pan.is-panning {
  cursor: grabbing;
}

.canvas-layer {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.edges {
  position: absolute;
  overflow: visible;
  pointer-events: none;
}

.edge {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 65%, #64748b);
  stroke-width: 2;
  pointer-events: stroke;
  cursor: pointer;
}

.edge:hover {
  stroke: #ef4444;
}

.edge.is-temp {
  stroke-dasharray: 6 5;
  stroke: #94a3b8;
  pointer-events: none;
}

.node {
  position: absolute;
  border: 1px solid color-mix(in srgb, var(--node-color) 45%, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  box-shadow: var(--shadow-md);
  overflow: visible;
  cursor: pointer;
}

.node.is-selected {
  box-shadow: 0 0 0 2px var(--accent);
}

/* 运行中的节点：发光呼吸 + 边框高亮，其余节点降透明突出当前步骤 */
.canvas-layer.is-flow-running .node:not(.is-running) {
  opacity: 0.62;
  transition: opacity 200ms linear;
}

.node.is-running {
  z-index: 3;
  border-color: var(--accent);
  animation: node-running-glow 1.5s ease-in-out infinite;
}

.node.is-running .node__head {
  background: color-mix(in srgb, var(--accent) 22%, var(--bg-surface));
}

.node.is-running::after {
  content: '';
  position: absolute;
  inset: -3px;
  border-radius: calc(var(--radius-md) + 3px);
  border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
  pointer-events: none;
}

@keyframes node-running-glow {
  0%,
  100% {
    box-shadow:
      0 0 0 2px var(--accent),
      0 0 10px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  50% {
    box-shadow:
      0 0 0 2px var(--accent),
      0 0 26px color-mix(in srgb, var(--accent) 70%, transparent);
  }
}

.node__run-badge {
  flex: none;
  margin-left: auto;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  font-size: 9px;
  line-height: 15px;
  letter-spacing: 0.02em;
  animation: node-badge-blink 1.2s ease-in-out infinite;
}

@keyframes node-badge-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}

.resize-handle {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 14px;
  height: 14px;
  z-index: 3;
  cursor: nwse-resize;
  opacity: 0;
  transition: opacity var(--dur-fast) linear;
  background: linear-gradient(
    135deg,
    transparent 0 52%,
    color-mix(in srgb, var(--node-color) 70%, transparent) 52% 100%
  );
  border-bottom-right-radius: var(--radius-md);
}

.node:hover .resize-handle,
.node.is-selected .resize-handle {
  opacity: 1;
}

.node__head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  border-radius: var(--radius-md) var(--radius-md) 0 0;
  background: color-mix(in srgb, var(--node-color) 16%, var(--bg-surface));
  cursor: grab;
  user-select: none;
}

.node__type {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--node-color);
  color: #fff;
  font-size: 10px;
  flex: none;
}

.node__title {
  font-size: 11.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  font-size: 10.5px;
  color: var(--text-secondary);
  min-height: 0;
  height: calc(100% - 30px);
  box-sizing: border-box;
  overflow: hidden;
}

.node__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow: hidden;
}

.node__preview-hint {
  font-size: 9.5px;
  color: var(--text-tertiary);
  opacity: 0.8;
}

.node__agent {
  color: var(--node-color);
  font-size: 11px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 0 0 auto;
}

.node__task {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.port {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--bg-surface);
  background: var(--node-color);
  transform: translateY(-50%);
  z-index: 2;
}

.port--in {
  left: -7px;
}

.port--out {
  right: -7px;
  cursor: crosshair;
}

.port--multi {
  right: -7px;
}

.port__label {
  position: absolute;
  right: 14px;
  top: 50%;
  transform: translateY(-50%);
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--node-color) 22%, var(--bg-surface));
  color: var(--text-secondary);
  font-size: 9.5px;
  font-style: normal;
  white-space: nowrap;
}

.port__label--in {
  right: auto;
  left: 14px;
}

.inspector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.inspector-tabs {
  display: flex;
  gap: 6px;
}

.inspector-tabs button {
  padding: 3px 9px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

.inspector-tabs button.is-active {
  border-color: transparent;
  background: var(--accent);
  color: #fff;
}

.node__video {
  position: relative;
  width: 100%;
  height: 40px;
  flex: 0 0 auto;
  border-radius: 4px;
  overflow: hidden;
  cursor: pointer;
  background: #000;
}

.node__video video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}

.node__video-play {
  position: absolute;
  right: 4px;
  bottom: 2px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 9px;
  line-height: 14px;
}

.video-dialog video {
  width: 100%;
  max-height: 420px;
  border-radius: var(--radius-md);
  background: #000;
}

.video-actions {
  display: flex;
  gap: 6px;
}

.node__thumb {
  width: 100%;
  height: 34px;
  flex: 0 0 auto;
  object-fit: cover;
  border-radius: 4px;
  display: block;
}

.file-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
  max-height: 160px;
  overflow-y: auto;
}

.file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-size: 10.5px;
}

.file-row__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-row__size {
  flex: none;
  color: var(--text-tertiary);
}

.image-file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.image-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  color: var(--text-tertiary);
}

.image-preview-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.image-preview-block video {
  width: 100%;
  max-height: 240px;
  border-radius: var(--radius-sm);
  background: #000;
}

.image-preview-block img {
  width: 100%;
  max-height: 220px;
  object-fit: contain;
  border-radius: var(--radius-sm);
  background:
    repeating-conic-gradient(#1f2937 0% 25%, #0b1220 0% 50%) 50% / 14px 14px;
}

.image-preview-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
}

.comfy-inputs {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}

.comfy-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-size: 10.5px;
}

.comfy-input-row__type {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  color: #fff;
  font-size: 9.5px;
}

.comfy-input-row__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.comfy-input-row__info {
  flex: none;
  color: var(--text-tertiary);
}

.frames-result__title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.frames-strip img {
  cursor: pointer;
}

.frames-preview {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 120px;
}

.frames-preview__stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 320px;
  border-radius: var(--radius-md);
  background:
    repeating-conic-gradient(#1f2937 0% 25%, #0b1220 0% 50%) 50% / 16px 16px;
  cursor: pointer;
  overflow: hidden;
}

.frames-preview__stage img {
  max-width: 100%;
  max-height: 420px;
  object-fit: contain;
}

.frames-preview__badge {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 1px 8px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 11px;
}

.frames-preview__play {
  position: absolute;
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.45);
  color: #fff;
  font-size: 20px;
  pointer-events: none;
}

.frames-preview__controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.frames-preview__fps {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.frames-preview__name {
  margin-left: auto;
  font-size: 10.5px;
}

.frames-preview__strip {
  display: flex;
  gap: 4px;
  overflow-x: auto;
  padding-bottom: 4px;
}

.frames-preview__strip img {
  width: 64px;
  height: 44px;
  object-fit: cover;
  border-radius: 4px;
  border: 2px solid transparent;
  cursor: pointer;
  flex: none;
  background: #0b1220;
}

.frames-preview__strip img.is-active {
  border-color: var(--accent);
}

.frames-preview__hint {
  margin: 0;
  font-size: 11px;
}

.webhook-url {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  font-size: 10.5px;
}

.webhook-url .mono {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}

.webhook-events {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  max-height: 180px;
  overflow-y: auto;
}

.webhook-event {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-size: 10px;
}

.webhook-event__payload {
  color: var(--text-tertiary);
  word-break: break-all;
}

.batch-progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.batch-progress .text-muted {
  font-size: 10.5px;
}

.frames-source {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  min-width: 0;
}

.frames-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.frames-result__head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11px;
}

.frames-result__head .mono {
  font-size: 10px;
  color: var(--text-tertiary);
  word-break: break-all;
}

/* OCR 节点：识别结果面板 */
.ocr-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.ocr-result__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ocr-result__meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 11.5px;
  min-width: 0;
}

.ocr-result__meta .text-muted {
  font-size: 10.5px;
}

.ocr-result__actions {
  display: flex;
  gap: 4px;
}

.ocr-result__text {
  margin: 0;
  max-height: 260px;
  overflow: auto;
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
}

.ocr-result__path {
  font-size: 10px;
  word-break: break-all;
  margin: 0;
}

.frames-strip {
  display: flex;
  gap: 4px;
  overflow: hidden;
}

.frames-strip img {
  width: calc(25% - 3px);
  height: 54px;
  object-fit: cover;
  border-radius: 4px;
  background:
    repeating-conic-gradient(#1f2937 0% 25%, #0b1220 0% 50%) 50% / 12px 12px;
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 420px;
  overflow-y: auto;
  min-height: 60px;
}

.history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.history-row__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-size: 12px;
}

.history-row__main strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-row__main .text-muted {
  font-size: 10.5px;
}

.history-empty {
  margin: 6px 0;
  font-size: 12px;
}

.llm-key-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.llm-key-row .text-muted {
  font-size: 10.5px;
}

.key-dialog-hint {
  margin: 0 0 10px;
  font-size: 11.5px;
  line-height: 1.7;
}

.key-dialog-hint a {
  color: var(--accent);
}

.agent-hint {
  margin: 0;
  font-size: 11px;
  color: var(--text-tertiary);
  line-height: 1.7;
}

.size-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.size-row .el-input-number {
  width: 110px;
}

.inspector-type-hint {
  margin-left: 8px;
  font-size: 10.5px;
}

.run-log {
  margin-bottom: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-size: 11px;
  line-height: 1.7;
  color: var(--text-secondary);
  max-height: 190px;
  overflow-y: auto;
}

.run-log p {
  margin: 0;
  white-space: pre-wrap;
}

.task-mini-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.task-mini {
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border-left: 3px solid #f59e0b;
}

.task-mini.is-running {
  border-left-color: #0ea5e9;
}

.task-mini.is-done {
  border-left-color: #10b981;
}

.task-mini.is-failed {
  border-left-color: #ef4444;
}

.task-mini__msg {
  margin: 2px 0 4px;
  padding: 4px 6px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-tertiary);
  font-size: 10px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 84px;
  overflow-y: auto;
}

.task-mini__head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 11.5px;
}

.task-mini__head strong {
  color: var(--accent);
}

.task-mini__head .text-muted {
  flex: 1;
  font-size: 10.5px;
}

.task-mini__text {
  margin: 4px 0 2px;
  font-size: 10.5px;
  color: var(--text-tertiary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.task-mini__actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}

.editor-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11px;
}

.editor-footer__desc {
  flex: 1;
}

/* 全屏：钉满内容区（保留标题栏窗口按钮），只留画布与浮層工具条 */
.editor-page.is-immersive {
  position: fixed;
  top: var(--titlebar-height);
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  height: auto;
  padding: 8px;
  gap: 8px;
  background: var(--bg-page);
}

.editor-page.is-immersive .page-head,
.editor-page.is-immersive .editor-footer {
  display: none;
}

.editor-page.is-immersive .editor-body {
  grid-template-columns: 168px minmax(0, 1fr) 300px;
}

.immersive-bar {
  position: fixed;
  top: calc(var(--titlebar-height) + 10px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 62;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-surface) 88%, transparent);
  box-shadow: var(--shadow-md);
  backdrop-filter: blur(8px);
}

.immersive-bar__name {
  max-width: 220px;
  padding: 0 6px;
  font-size: 12px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 结果预览节点：配置面板里的结果清单 */
.preview-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 4px 0 10px;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.preview-result__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
}

.preview-result__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 180px;
  overflow: auto;
}

.preview-result__list li {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
}

.preview-result__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}

.preview-kind {
  flex: none;
  padding: 0 5px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-surface);
  color: var(--text-tertiary);
  font-size: 9.5px;
  line-height: 16px;
}

.preview-kind.is-markdown {
  color: var(--info);
  border-color: color-mix(in srgb, var(--info) 30%, transparent);
  background: var(--info-soft);
}

.preview-kind.is-image {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.preview-kind.is-text {
  color: var(--success);
  border-color: color-mix(in srgb, var(--success) 32%, transparent);
  background: var(--success-soft);
}

/* 结果预览弹窗 */
.preview-dialog {
  display: flex;
  gap: 14px;
  min-height: 420px;
}

.preview-dialog__side {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 212px;
  max-height: 520px;
  padding-right: 10px;
  overflow: auto;
  border-right: 1px solid var(--border-color);
}

.preview-dialog__item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.preview-dialog__item:hover {
  background: var(--bg-hover);
}

.preview-dialog__item.is-active {
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.preview-dialog__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
}

.preview-dialog__body {
  flex: 1;
  min-width: 0;
  max-height: 520px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
}

.preview-dialog__image {
  max-width: 100%;
  max-height: 470px;
  object-fit: contain;
  border-radius: var(--radius-sm);
  background:
    repeating-conic-gradient(#1f2937 0% 25%, #0b1220 0% 50%) 50% / 16px 16px;
}

.preview-dialog__text {
  margin: 0;
  padding: 10px;
  max-height: 470px;
  overflow: auto;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
}

.preview-dialog__path {
  margin: 0;
  font-size: 10px;
  color: var(--text-tertiary);
  word-break: break-all;
}

/* Markdown 渲染（结果预览） */
.preview-md {
  padding: 12px 14px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 12.5px;
  line-height: 1.75;
  word-break: break-word;
}

.preview-md h1,
.preview-md h2,
.preview-md h3,
.preview-md h4,
.preview-md h5,
.preview-md h6 {
  margin: 16px 0 8px;
  line-height: 1.4;
  font-weight: 600;
}

.preview-md h1 {
  font-size: 20px;
}

.preview-md h2 {
  font-size: 17px;
}

.preview-md h3 {
  font-size: 15px;
}

.preview-md h4,
.preview-md h5,
.preview-md h6 {
  font-size: 13px;
}

.preview-md > :first-child {
  margin-top: 0;
}

.preview-md p {
  margin: 8px 0;
}

.preview-md ul,
.preview-md ol {
  margin: 8px 0;
  padding-left: 22px;
}

.preview-md li {
  margin: 2px 0;
}

.preview-md code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-hover);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.preview-md pre.md-pre {
  margin: 10px 0;
  padding: 10px 12px;
  overflow: auto;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-color);
}

.preview-md pre.md-pre code {
  padding: 0;
  background: transparent;
  font-size: 11.5px;
  line-height: 1.6;
}

.preview-md blockquote {
  margin: 10px 0;
  padding: 6px 12px;
  border-left: 3px solid var(--accent-border);
  background: var(--bg-subtle);
  color: var(--text-secondary);
}

.preview-md hr {
  margin: 14px 0;
  border: none;
  border-top: 1px solid var(--border-color);
}

.preview-md a {
  color: var(--accent);
  text-decoration: none;
}

.preview-md a:hover {
  text-decoration: underline;
}

.preview-md img {
  max-width: 100%;
  border-radius: var(--radius-sm);
}

.preview-md table {
  width: 100%;
  margin: 10px 0;
  border-collapse: collapse;
  font-size: 12px;
}

.preview-md th,
.preview-md td {
  padding: 5px 8px;
  border: 1px solid var(--border-color);
  text-align: left;
  vertical-align: top;
}

.preview-md th {
  background: var(--bg-subtle);
  font-weight: 600;
}

/* 自定义组件（AI 生成）：配置面板 */
.custom-node-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.custom-node-info strong {
  font-size: 12.5px;
}

.custom-node-info .text-muted {
  font-size: 11px;
  line-height: 1.5;
}

.custom-node-prompt {
  margin: 0;
  width: 100%;
  max-height: 180px;
  overflow: auto;
  padding: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-secondary);
}

.custom-node-actions {
  display: flex;
  gap: 6px;
  margin-bottom: 10px;
}

.palette-group--custom {
  color: var(--accent);
}

@media (max-width: 1200px) {
  .editor-body {
    grid-template-columns: 150px minmax(0, 1fr) 270px;
  }
}
</style>

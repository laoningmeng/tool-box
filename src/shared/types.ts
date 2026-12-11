/**
 * 全应用 IPC 契约：渲染层 ↔ 主进程 ↔ 本地后端。
 * 新增能力时先在这里加类型，再按 channels → preload → ipc → renderer 的顺序实现。
 */

export type ThemeMode = 'light' | 'dark' | 'system'
export type LanguageCode = 'zh-CN' | 'en-US'
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type BackupInterval = 'daily' | 'weekly' | 'manual'

export interface AppSettings {
  /** 产品名（标题栏、关于页展示） */
  systemName: string
  /** 公司 / 团队名 */
  company: string
  themeMode: ThemeMode
  /** 主题色（HEX），会动态生成 Element Plus 的 primary 色阶 */
  accentColor: string
  /** 紧凑布局 */
  compactMode: boolean
  /** 是否显示面包屑 */
  showBreadcrumb: boolean
  language: LanguageCode
  /** 时区标识，仅用于展示/业务扩展 */
  timezone: string
  /** 开机自启 */
  autoLaunch: boolean
  /** 最小化到托盘 */
  minimizeToTray: boolean
  /** 关闭到托盘 */
  closeToTray: boolean
  logLevel: LogLevel
  /** 最大并发任务数 */
  maxConcurrent: number
  /** 自动备份数据库 */
  autoBackup: boolean
  backupInterval: BackupInterval
  /** 退出时清理缓存 */
  clearCacheOnExit: boolean
  /** 数据目录（图片/导出等），留空用默认 */
  dataDir: string
  /** 模型目录（如需要本地模型） */
  modelDir: string
  /** ComfyUI 服务地址（工作流模块用） */
  comfyUrl: string
  /** 启动时拉起本地 Python 后端 */
  autoStartPython: boolean
}

export interface AppSystemInfo {
  appName: string
  appVersion: string
  electron: string
  chrome: string
  node: string
  v8: string
  platform: string
  arch: string
  cpuModel: string
  cpuCores: number
  /** 已格式化的可读文本，例如 "39.9 GB / 63.8 GB" */
  totalMemory: string
  freeMemory: string
  /** 已格式化的运行时长，例如 "1 分钟" */
  uptime: string
  packaged: boolean
  userDataPath: string
  dataPath: string
  logsPath: string
}

export interface UpdateCheckResult {
  current: string
  latest: string
  hasUpdate: boolean
  notes?: string
  checkedAt: string
}

export interface BackupResult {
  ok: boolean
  filePath?: string
  size?: number
  message?: string
}

export interface PythonRuntimeInfo {
  available: boolean
  running: boolean
  version: string
  executable: string
  runtimeDir: string
  port: number
  backendVersion: string
  error?: string
}

export interface PythonStatus {
  ready: boolean
  version: string
  executable: string
  components: Record<string, boolean>
  error?: string
}

/* ------------------------------- 通用资源模块 ------------------------------- */

export interface ResourceItem {
  id: string
  name: string
  category: string
  tags: string[]
  description: string
  /** 0~100 的进度/健康度等，业务自行定义语义 */
  score: number
  status: 'active' | 'paused' | 'draft'
  createdAt: string
  updatedAt: string
}

export interface ResourceInput {
  name: string
  category: string
  tags: string[]
  description: string
  score: number
  status: ResourceItem['status']
}

export interface ResourceQuery {
  page: number
  pageSize: number
  keyword?: string
  category?: string
  status?: ResourceItem['status'] | 'all'
}

export interface PagedResult<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface ResourceSummary {
  total: number
  active: number
  paused: number
  draft: number
  categories: Array<{ name: string; count: number }>
}

/* -------------------------------- 工作流模块 -------------------------------- */

export type WorkflowCategory = 't2i' | 'i2i' | 'i2v' | 't2a' | 'split'

export interface ComfyStatus {
  connected: boolean
  url: string
  version: string
  device: string
  vram: string
  queueRunning: number
  queuePending: number
  error: string
}

export interface ComfyInputs {
  prompt?: string
  negative?: string
  width?: number
  height?: number
  steps?: number
  cfg?: number
  seed?: number
  image?: string
  /** 多参考图（图生图 2/3 参考图、图生视频等，按 LoadImage 节点顺序映射） */
  images?: string[]
  denoise?: number
  frames?: number
  fps?: number
}

export interface ComfyWorkflow {
  id: string
  name: string
  category: WorkflowCategory
  description: string
  fileName: string
  nodeCount: number
  models: string[]
  tags: string[]
  builtin: boolean
  runnable: boolean
  /** 需要上传几张参考图（按 LoadImage 节点数统计） */
  imageInputs?: number
  /** 流程自带的采样参数默认值（执行页优先用它预填，避免把 turbo 流程跑成高步数/高 CFG） */
  defaults?: WorkflowDefaults
  format: string
  createdAt: string
  updatedAt: string
}

export interface WorkflowDefaults {
  steps?: number
  cfg?: number
  width?: number
  height?: number
}

export interface ComfyParseReport {
  format: 'comfy-api' | 'comfy-ui' | 'unknown'
  fileName: string
  nodeCount: number
  classTypes: Array<{ classType: string; count: number }>
  models: string[]
  category: WorkflowCategory | null
  categoryConfidence: 'high' | 'medium' | 'low' | 'none'
  inputs: Partial<Record<string, boolean>>
  outputs: Array<{ node: string; classType: string; type: 'image' | 'video' | 'audio' }>
  /** 需要几张参考图（LoadImage 节点数） */
  imageInputs: number
  /** 从图里解析出的采样默认值 */
  defaults?: WorkflowDefaults
  runnable: boolean
  warnings: string[]
}

export interface ComfyParseResult {
  ok: boolean
  canceled?: boolean
  fileName?: string
  report?: ComfyParseReport
  graph?: Record<string, unknown>
}

export interface ComfyRunRequest {
  workflowId: string
  inputs: ComfyInputs
}

export interface ComfyJob {
  id: string
  workflowId: string
  workflowName: string
  category: WorkflowCategory
  status: 'running' | 'success' | 'failed' | 'canceled'
  progress: number
  message: string
  logs: string[]
  outputs: Array<{
    filename: string
    type: string
    subfolder: string
    bytes: number
    key?: string
    label?: string
    storage?: string
  }>
  startedAt: number
  finishedAt: number | null
  elapsed: number
}

/** 角色拆分的一次产出：封面 + 所有图层归一组展示 */
export interface MediaBatch {
  id: string
  jobId: string
  workflowId: string
  workflowName: string
  createdAt: string
  cover?: { filename: string; subfolder: string; storage?: string }
  layers: Array<{ filename: string; subfolder: string; storage?: string; label?: string }>
}

/** 游戏开发 · 流程引擎 */
export type GameFlowNodeType =
  | 'start'
  | 'task'
  | 'agent'
  | 'approval'
  | 'condition'
  | 'loop'
  | 'http'
  | 'mcp'
  | 'comfy'
  | 'llm'
  | 'ocr'
  | 'image'
  | 'imagesave'
  | 'upload'
  | 'video'
  | 'frames'
  | 'batchcomfy'
  | 'webhook'
  | 'subflow'
  | 'delay'
  | 'preview'
  | 'custom'
  | 'end'

export interface GameFlowNodeConfig {
  /** agent 节点：分配给哪个 Agent（id / name 来自 Agent 管理） */
  agentId?: string
  agentName?: string
  /** agent 节点的工作目录（可选） */
  agentCwd?: string
  /** 任务描述 / 提示词 */
  task?: string
  /** 补充说明 */
  note?: string
  /** condition / loop：条件表达式（运行时判断，例如 score > 0.8） */
  expression?: string
  /** condition：模拟运行走哪个分支 */
  simulatedBranch?: 'true' | 'false'
  /** loop：最大循环次数 */
  loopCount?: number
  /** http：请求方法 / 地址 / Headers(JSON) / Body */
  method?: string
  url?: string
  headers?: string
  body?: string
  /** mcp：服务地址 / 名称、工具名、参数(JSON) */
  server?: string
  tool?: string
  args?: string
  /** delay：等待毫秒数 */
  delayMs?: number
  /** comfy：本地 / 远程模式 */
  mode?: 'local' | 'remote'
  /** comfy：远程 ComfyUI 地址（mode=remote 时使用） */
  baseUrl?: string
  /** comfy：工作流模块里的流程 id / 名称 */
  workflowId?: string
  workflowName?: string
  /** llm：模型 id / 系统提示词 / 温度 */
  model?: string
  system?: string
  temperature?: number
  /** ocr：识别任务预设（document / text / table / formula / kie），后端内置对应提示词 */
  ocrPreset?: string
  /** ocr：自定义提示词，留空则用预设自带的提示词 */
  ocrPrompt?: string
  /** ocr：单张图最多生成多少 token */
  ocrMaxTokens?: number
  /** ocr：识别结果（Markdown）保存目录 / 文件名前缀；留空则只在页面显示 */
  ocrOutputDir?: string
  ocrOutputPrefix?: string
  /** image：来源类型 / 引用（媒体库 id、本地路径、远程 URL）/ 显示名 */
  imageKind?: 'media' | 'file' | 'url'
  imageRef?: string
  imageName?: string
  /** upload：文件列表 / 运行时复制到的目标目录 */
  files?: GameFlowFile[]
  targetDir?: string
  /** comfy：是否把上游连线的图片/文件节点作为参考图入参 */
  useUpstreamImages?: boolean
  /** video：来源类型 / 引用（媒体库 id、本地路径、远程 URL）/ 显示名 */
  videoKind?: 'media' | 'file' | 'url'
  videoRef?: string
  videoName?: string
  /** video：保存目录 / 保存文件名（运行时自动保存到这里） */
  videoSaveDir?: string
  videoSaveName?: string
  /** frames：抽帧策略 / 参数 / 输出配置 */
  frameStrategy?: 'interval' | 'fps' | 'keyframe' | 'count' | 'scene'
  frameIntervalSec?: number
  frameFps?: number
  frameCount?: number
  frameSceneThreshold?: number
  frameOutputDir?: string
  framePrefix?: string
  frameFormat?: 'png' | 'jpg'
  frameMaxFrames?: number
  /** frames：本地视频来源（没有上游视频节点时用） */
  frameFilePath?: string
  /** batchcomfy：批量跑工作流（复用 workflowId / workflowName） */
  batchOutputDir?: string
  batchPrefix?: string
  batchMaxFrames?: number
  batchDelayMs?: number
  /** batchcomfy：没有上游抽帧节点时，从目录里的图片序列处理 */
  batchSourceDir?: string
  /** batchcomfy：单张耗时较长时的轮询上限（秒） */
  batchTimeoutSec?: number
  /** imagesave：图片保存目录 / 文件名前缀 */
  imageSaveDir?: string
  imageSavePrefix?: string
  /** webhook：回调 token / 收到调用后是否自动运行流程 */
  webhookToken?: string
  webhookAutoRun?: boolean
  /** subflow：被调用的子流程 id / 名称 */
  subflowId?: string
  subflowName?: string
  /** preview：预览来源（汇总上游结果 / 直接选一个本地文件） */
  previewSource?: 'upstream' | 'file'
  /** preview：直接预览的本地文件路径（txt / md / 图片） */
  previewFile?: string
  /** preview：运行到该节点时自动弹出预览窗口 */
  previewAutoOpen?: boolean
  /** custom：自定义组件（AI 生成 / 手写）的 id 与显示名 */
  customId?: string
  customName?: string
}

export interface GameFlowNode {
  id: string
  type: GameFlowNodeType
  title: string
  x: number
  y: number
  /** 组件宽度 / 高度（可拖右下角调整） */
  width?: number
  height?: number
  config: GameFlowNodeConfig
}

export interface GameFlowEdge {
  id: string
  from: string
  to: string
  /** 从哪个输出端口连出：out / true / false / body / next */
  fromPort?: string
  /** 连到哪个输入口：in / frames / processor */
  toPort?: string
}

export interface GameFlow {
  id: string
  name: string
  description: string
  nodes: GameFlowNode[]
  edges: GameFlowEdge[]
  createdAt: string
  updatedAt: string
}

export type AgentTaskStatus = 'pending' | 'running' | 'done' | 'failed'

export interface AgentTask {
  id: string
  flowId: string
  flowName: string
  nodeId: string
  nodeTitle: string
  agentId: string
  agentName: string
  task: string
  status: AgentTaskStatus
  /** Agent 输出摘要 / 错误信息 */
  message?: string
  createdAt: string
}

export interface AgentTaskInput {
  flowId: string
  flowName: string
  nodeId: string
  nodeTitle: string
  agentId: string
  agentName: string
  task: string
}

export interface GameHttpRequestInput {
  method: string
  url: string
  headers?: string
  body?: string
}

export interface GameHttpResponse {
  ok: boolean
  status: number
  body: string
  error?: string
}

export interface GameFlowFile {
  path: string
  name: string
  size: number
}

export interface GameFilePickResult {
  ok: boolean
  canceled?: boolean
  files: GameFlowFile[]
  error?: string
}

export interface GameFileCopyInput {
  paths: string[]
  targetDir: string
}

export interface GameFileCopyResult {
  ok: boolean
  copied: string[]
  errors: string[]
  targetDir?: string
  error?: string
}

export interface GameTextSaveInput {
  content: string
  /** 目标目录；留空时弹出系统保存对话框 */
  dir?: string
  fileName?: string
}

export interface GameTextSaveResult {
  ok: boolean
  canceled?: boolean
  path?: string
  bytes?: number
  error?: string
}

/** 结果预览：可预览的资源类型 */
export type GamePreviewKind = 'text' | 'markdown' | 'image'

export interface GamePreviewPickResult {
  ok: boolean
  canceled?: boolean
  file?: GameFlowFile
  error?: string
}

export interface GamePreviewReadResult {
  ok: boolean
  path?: string
  name?: string
  kind?: GamePreviewKind
  /** 文本 / Markdown 内容 */
  text?: string
  /** 图片 data URL */
  dataUrl?: string
  bytes?: number
  /** 文本被截断（超大文件只读前 2MB） */
  truncated?: boolean
  error?: string
}

export interface GameVideoPickResult {
  ok: boolean
  canceled?: boolean
  path?: string
  name?: string
  dataUrl?: string
  bytes?: number
  error?: string
}

export interface GameVideoResolveInput {
  kind: 'media' | 'file' | 'url'
  ref: string
}

export interface GameVideoResolveResult {
  ok: boolean
  name?: string
  dataUrl?: string
  bytes?: number
  error?: string
}

export interface GameVideoSaveInput {
  dataUrl: string
  suggestedName?: string
}

export interface WebhookStatus {
  running: boolean
  port: number
  baseUrl: string
  hits: number
  error?: string
}

export interface WebhookEvent {
  token: string
  flowId: string
  flowName: string
  nodeId: string
  nodeTitle: string
  method: string
  payload: string
  receivedAt: string
}

export interface WebhookApi {
  status(): Promise<WebhookStatus>
  start(): Promise<WebhookStatus>
  stop(): Promise<WebhookStatus>
  events(): Promise<WebhookEvent[]>
  /** 订阅调用事件，返回取消订阅函数 */
  onHit(callback: (event: WebhookEvent) => void): () => void
}

export interface GameFfmpegStatus {
  available: boolean
  ffmpeg?: string
  ffprobe?: string
  version?: string
  error?: string
}

export interface GameFramesInput {
  kind: 'file' | 'media' | 'url'
  ref: string
  strategy: 'interval' | 'fps' | 'keyframe' | 'count' | 'scene'
  intervalSec?: number
  fps?: number
  count?: number
  sceneThreshold?: number
  outputDir: string
  prefix?: string
  format?: 'png' | 'jpg'
  maxFrames?: number
}

export interface GameFramesResult {
  ok: boolean
  count: number
  files: string[]
  dir?: string
  duration?: number
  command?: string
  error?: string
}

export interface GameVideoSaveToInput {
  dataUrl: string
  targetDir: string
  fileName?: string
}

export interface GameVideoSaveToResult {
  ok: boolean
  path?: string
  error?: string
}

export interface GameVideoSaveResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

export interface GameImagePickResult {
  ok: boolean
  canceled?: boolean
  path?: string
  name?: string
  dataUrl?: string
  error?: string
}

export interface GameImageResolveInput {
  kind: 'media' | 'file' | 'url'
  ref: string
}

export interface GameImageResolveResult {
  ok: boolean
  name?: string
  dataUrl?: string
  error?: string
}

export interface GameImageSaveInput {
  dataUrl: string
  suggestedName?: string
}

export interface GameImageSaveToInput {
  dataUrl: string
  targetDir: string
  fileName?: string
}

export interface GameImageSaveToResult {
  ok: boolean
  path?: string
  error?: string
}

export interface GameImageSaveResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

export interface GameComfyRunInput {
  baseUrl: string
  workflowId: string
  prompt?: string
  negative?: string
}

export interface GameComfyRunResult {
  ok: boolean
  message: string
  outputs: string[]
}

export interface GameDevApi {
  listFlows(): Promise<GameFlow[]>
  saveFlow(flow: GameFlow): Promise<GameFlow>
  flowHistory(flowId: string): Promise<GameFlow[]>
  restoreFlowVersion(flowId: string, versionAt: string): Promise<GameFlow>
  removeFlow(id: string): Promise<{ ok: boolean }>
  listTasks(): Promise<AgentTask[]>
  dispatchTask(input: AgentTaskInput): Promise<AgentTask>
  updateTaskStatus(id: string, status: AgentTaskStatus, message?: string): Promise<{ ok: boolean }>
  removeTask(id: string): Promise<{ ok: boolean }>
  httpRequest(input: GameHttpRequestInput): Promise<GameHttpResponse>
  comfyRun(input: GameComfyRunInput): Promise<GameComfyRunResult>
  pickImage(): Promise<GameImagePickResult>
  resolveImage(input: GameImageResolveInput): Promise<GameImageResolveResult>
  saveImage(input: GameImageSaveInput): Promise<GameImageSaveResult>
  pickFiles(): Promise<GameFilePickResult>
  copyFiles(input: GameFileCopyInput): Promise<GameFileCopyResult>
  pickVideo(): Promise<GameVideoPickResult>
  resolveVideo(input: GameVideoResolveInput): Promise<GameVideoResolveResult>
  saveVideo(input: GameVideoSaveInput): Promise<GameVideoSaveResult>
  saveVideoTo(input: GameVideoSaveToInput): Promise<GameVideoSaveToResult>
  ffmpegStatus(): Promise<GameFfmpegStatus>
  extractFrames(input: GameFramesInput): Promise<GameFramesResult>
  saveImageTo(input: GameImageSaveToInput): Promise<GameImageSaveToResult>
  /** 保存文本（OCR 结果等）：给 dir 就直接写进去，否则弹保存对话框 */
  saveTextTo(input: GameTextSaveInput): Promise<GameTextSaveResult>
  listImages(dir: string): Promise<GameFlowFile[]>
  /** 结果预览：选一个可预览的本地文件（txt / md / 图片） */
  pickPreviewFile(): Promise<GamePreviewPickResult>
  /** 结果预览：读取文件内容（文本 / Markdown 返回 text，图片返回 dataUrl） */
  readPreviewFile(filePath: string): Promise<GamePreviewReadResult>
}

/** Agent 管理：本机编码 Agent 的检测结果 */
export interface AgentCliInfo {
  command: string
  found: boolean
  path: string
  version: string
}

export interface AgentDirEntry {
  path: string
  exists: boolean
}

export interface AgentProcessInfo {
  running: boolean
  pids: number[]
  names: string[]
}

export interface AgentInfo {
  id: string
  name: string
  description: string
  launchCommand: string
  cli: AgentCliInfo[]
  dirs: {
    config: AgentDirEntry[]
    install: AgentDirEntry[]
  }
  process: AgentProcessInfo
  /** 能否从命令行指定模型 / 档位，以及候选值 */
  tuning: AgentTuning
}

/** 「模型 / 档位」下拉里的一个候选 */
export interface AgentTuningOption {
  value: string
  label: string
}

/**
 * Agent 的运行参数能力：
 * 各 CLI 的 flag 不一样（codex 用 -m + -c model_reasoning_effort，
 * claude 用 --model + --effort），所以候选值和是否支持由主进程给出。
 */
export interface AgentTuning {
  modelSupported: boolean
  effortSupported: boolean
  /** 能否切换渠道（目前只有 Claude Code：DeepSeek 的 Anthropic 兼容端点） */
  providerSupported: boolean
  providers: AgentTuningOption[]
  models: AgentTuningOption[]
  efforts: AgentTuningOption[]
  /** 从 CLI 自己的配置文件里读到的默认模型（读不到为空） */
  detectedModel: string
  /** 不支持时的说明（dsh 这类模型由 profile / 配置决定的 Agent） */
  hint: string
}

/** Agent 的 skill 目录里的一项（只读展示，不做启停） */
export interface AgentSkillInfo {
  /** 目录名 */
  id: string
  /** SKILL.md frontmatter 里的 name（缺失时退回目录名） */
  name: string
  description: string
  /** skill 目录绝对路径 */
  dir: string
  /** SKILL.md 路径（缺失时为空） */
  entry: string
  valid: boolean
  error?: string
}

export interface AgentSkillRoot {
  path: string
  exists: boolean
  count: number
}

export interface AgentSkillsSummary {
  agentId: string
  roots: AgentSkillRoot[]
  skills: AgentSkillInfo[]
  validCount: number
  invalidCount: number
  scannedAt: string
}

/** 落库的每个 Agent 的运行设置；空字符串 = 用 CLI 自己的默认 */
export interface AgentRunSettings {
  /** 渠道：'' = 用 CLI 自己的配置；claude 目前支持 'deepseek'（DeepSeek 的 Anthropic 兼容端点） */
  provider: string
  model: string
  effort: string
}

/**
 * 启动命令预览：
 * launch = 交互式 TUI（「启动 CLI」用），exec = 后台一次性任务（流程派发用）。
 * 两者参数不一定相同：OpenCode 的 TUI 不接受 --model，只有 run 子命令支持。
 */
export interface AgentCommandPreview {
  launch: string
  exec: string
  /** 渠道说明（如 Claude Code 走 DeepSeek 端点时会注入 ANTHROPIC_* 环境变量） */
  note: string
}

export interface AgentLaunchResult {
  ok: boolean
  message?: string
}

export interface DshCliStatus {
  credentialsFile: string
  exists: boolean
  hasApiKey: boolean
  maskedApiKey: string
  sessionId: string
  cliHint: string
}

export interface AgentRunInput {
  agentId: string
  prompt: string
  /** 工作目录（默认用户主目录） */
  cwd?: string
  /** 超时毫秒，默认 10 分钟 */
  timeoutMs?: number
}

export interface AgentRunResult {
  ok: boolean
  exitCode: number | null
  output: string
  error?: string
  command?: string
  durationMs: number
}

export interface AgentApi {
  list(): Promise<AgentInfo[]>
  openDir(target: string): Promise<{ ok: boolean; message?: string }>
  launch(id: string): Promise<AgentLaunchResult>
  runTask(input: AgentRunInput): Promise<AgentRunResult>
  /** 所有 Agent 的运行设置（模型 / 档位） */
  settings(): Promise<Record<string, AgentRunSettings>>
  /** 保存某个 Agent 的模型 / 档位，返回最新全量设置 */
  saveSettings(id: string, settings: AgentRunSettings): Promise<Record<string, AgentRunSettings>>
  /** 带上当前设置后真正会执行的启动命令（含参数） */
  previewCommand(id: string): Promise<AgentCommandPreview>
  /** 扫描该 Agent 的 skills 目录（SKILL.md + frontmatter），只读 */
  skills(id: string): Promise<AgentSkillsSummary>
  /** DSH CLI 凭据状态（API Key / 当前桌面会话 id） */
  dshCliStatus(): Promise<DshCliStatus>
  /** 写入 DSH CLI 使用的 DeepSeek API Key（自动备份 credentials 文件） */
  saveDshApiKey(apiKey: string): Promise<DshCliStatus>
  /** 把任务文本推送到正在运行的 DSH 桌面对话（激活窗口 + 粘贴 + 回车） */
  pushDshChat(input: { text: string; submit?: boolean }): Promise<{ ok: boolean; message?: string }>
}

/** Spine 美术工作台（sidecar 服务）状态 */
export interface SpineWorkbenchStatus {
  running: boolean
  starting: boolean
  port: number
  url: string
  pid: number | null
  error: string
  logTail: string[]
}

export interface SpineWorkbenchApi {
  status(): Promise<SpineWorkbenchStatus>
  start(): Promise<SpineWorkbenchStatus>
  stop(): Promise<SpineWorkbenchStatus>
  openInBrowser(): Promise<{ ok: boolean }>
}

export interface ComfyOutputFile {
  filename: string
  subfolder?: string
  bytes: number
  mtime: number
}

export interface PsdLayer {
  index: number
  name: string
  kind: string
  visible: boolean
  left: number
  top: number
  width: number
  height: number
  thumb: string | null
  /** 非透明像素占比，0 = 空图层 */
  coverage: number
}

export interface PsdLayerSheet {
  width: number
  height: number
  layers: PsdLayer[]
}

export interface PsdLayerImage {
  name: string
  width: number
  height: number
  dataUrl: string
}

export interface ComfyOutputFileList {
  dir: string
  files: ComfyOutputFile[]
  reason?: string
}

/** 媒体库条目：工作流生成结果的文件引用 */
export type MediaKind = 'image' | 'video' | 'audio'

export interface MediaItem {
  id: string
  filename: string
  subfolder: string
  /** ComfyUI 文件类型：output 正式结果 / temp 临时预览 */
  storage?: string
  type: MediaKind
  bytes: number
  promptId: string
  jobId?: string
  workflowId: string
  workflowName: string
  category: WorkflowCategory | ''
  createdAt: string
}

export interface MediaSyncResult {
  added: number
  total: number
  error?: string
}

export interface MediaApi {
  list(): Promise<MediaItem[]>
  sync(): Promise<MediaSyncResult>
  remove(id: string): Promise<{ ok: boolean }>
  /** 批量删除记录 */
  removeMany(ids: string[]): Promise<{ removed: number }>
  /** 角色拆分批次 */
  batches(): Promise<MediaBatch[]>
  removeBatch(id: string): Promise<{ ok: boolean }>
}

export interface ComfyOutputData {
  dataUrl: string
  mime: string
  bytes: number
}

/* -------------------------------- 3D 模型 -------------------------------- */

/** 模型来源工具：本地导入的模型分别由这三个工具导出 */
export type ModelSource = 'tripo' | 'meshy' | 'blender' | 'unknown'

export type ModelFormat = 'glb' | 'gltf' | 'fbx' | 'obj' | 'blend' | 'zip' | 'other'

/** 部件分组：把若干部件打成一个可命名、可导出的组（如「双手持枪」） */
export interface ModelPartGroup {
  id: string
  name: string
  /** ModelViewer 给出的稳定结构路径（如 "0.3.12"），跨次加载不变 */
  partKeys: string[]
  createdAt: string
}

/** 烘焙后的绑定姿态：每根骨骼的局部变换（按骨骼名存） */
export interface ModelBonePose {
  name: string
  position: [number, number, number]
  quaternion: [number, number, number, number]
}

export interface ModelAsset {
  id: string
  name: string
  /** 来源工具（按路径与扩展名自动识别，可在列表里手动改） */
  source: ModelSource
  format: ModelFormat
  /** 源文件绝对路径，库只做引用，不复制文件 */
  path: string
  /** 字节数 */
  size: number
  note: string
  tags: string[]
  /** 在实验台里保存的部件分组 */
  groups?: ModelPartGroup[]
  /** 绑定到模型的动作（动作库生成 / 精修后保存） */
  actions?: ModelAction[]
  /** 部件备注（part 结构路径 -> 备注文字），仅本地辅助，不写入模型文件 */
  partNotes?: Record<string, string>
  /** 烘焙到模型的绑定姿态；存在时所有动作都以它为基准 */
  bindPose?: ModelBonePose[]
  createdAt: string
  updatedAt: string
  /** 查询时实时计算（文件是否还在），不落库 */
  exists?: boolean
}

/** 一条骨骼轨道：times 严格递增，quats 是展平的局部四元数 (x,y,z,w) */
export interface ModelActionTrack {
  bone: string
  times: number[]
  quats: number[]
}

export type ModelActionOrigin = 'native' | 'library' | 'custom'

/** 绑定在模型上的动作片段 */
export interface ModelAction {
  id: string
  name: string
  duration: number
  loop: boolean
  fps: number
  origin: ModelActionOrigin
  /** origin=library 时记录动作库 kind */
  sourceKind?: string
  tracks: ModelActionTrack[]
  /** 是否经过手动精修 */
  edited: boolean
  createdAt: string
}

/** 外部动作文件（Mixamo FBX / glb），主进程读字节交给渲染层解析 */
export interface ActionAssetFile {
  name: string
  bytes: Uint8Array
}

export interface ModelActionInput {
  name: string
  duration: number
  loop: boolean
  fps?: number
  origin?: ModelActionOrigin
  sourceKind?: string
  tracks: ModelActionTrack[]
  edited?: boolean
}

export interface ModelInput {
  name?: string
  source?: ModelSource
  note?: string
  tags?: string[]
}

export interface ModelQuery {
  keyword?: string
  source?: ModelSource | 'all'
  format?: ModelFormat | 'all'
}

export interface ModelSummary {
  total: number
  /** 总体积（字节） */
  bytes: number
  bySource: Record<ModelSource, number>
}

export interface ModelImportResult {
  ok: boolean
  canceled: boolean
  /** 新入库数量 */
  added: number
  /** 已存在（同路径）跳过数量 */
  skipped: number
  items: ModelAsset[]
  message?: string
}

/** 密钥类配置的对外视图：永远不回传明文 */
export interface SecretState {
  configured: boolean
  /** 形如 sk-ab••••1a2b，未配置为空串 */
  masked: string
}

export interface ModelConfigView {
  defaultImportDir: string
  autoDetectSource: boolean
  tripo: SecretState
  meshy: SecretState
  /** 当前系统是否提供安全存储（Windows DPAPI / macOS Keychain） */
  secureStorage: boolean
}

export interface ModelConfigPatch {
  /** 传空串表示清除；不传表示不改 */
  tripoApiKey?: string
  meshyApiKey?: string
  defaultImportDir?: string
  autoDetectSource?: boolean
}

/** 落库形态：密钥可能是 `enc:v1:` 密文，渲染层不要直接使用 */
/** LLM 大模型配置（API Key 用 safeStorage 加密后落库） */
export interface LlmConfigStored {
  apiKey: string
  baseUrl: string
  model: string
}

export interface LlmModel {
  id: string
  name: string
  description: string
}

export interface LlmConfigView {
  provider: string
  models: LlmModel[]
  baseUrl: string
  model: string
  hasKey: boolean
  maskedKey: string
}

export interface LlmConfigInput {
  apiKey?: string
  baseUrl?: string
  model?: string
}

export interface LlmChatInput {
  prompt: string
  system?: string
  model?: string
  temperature?: number
}

export interface LlmChatResult {
  ok: boolean
  content: string
  model?: string
  error?: string
  usage?: { promptTokens: number; completionTokens: number }
}

export interface LlmApi {
  config(): Promise<LlmConfigView>
  saveConfig(input: LlmConfigInput): Promise<LlmConfigView>
  chat(input: LlmChatInput): Promise<LlmChatResult>
}

/* --------------------------- AI 流程助手 / 自定义组件 --------------------------- */

/** 自定义组件（AI 生成或手动创建）：流程编辑器「自定义组件」分组里的节点 */
export interface CustomFlowNode {
  id: string
  name: string
  description: string
  /** 运行时交给大模型的提示词模板（上游文本会拼在后面的「上游材料」里） */
  prompt: string
  color: string
  createdAt: string
  updatedAt: string
}

export interface CustomNodeInput {
  id?: string
  name: string
  description?: string
  prompt: string
  color?: string
}

export interface AiChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AiAssistInput {
  messages: AiChatMessage[]
}

/** AI 生成流程时给出的节点草案（type 用组件类型 id，config 只填关键项） */
export interface AiFlowDraftNode {
  type: GameFlowNodeType
  title?: string
  config?: Record<string, unknown>
}

export interface AiFlowDraftEdge {
  /** 节点在 nodes 数组里的下标 */
  from: number
  to: number
  fromPort?: string
  toPort?: string
}

export interface AiFlowDraft {
  name: string
  description?: string
  nodes: AiFlowDraftNode[]
  edges: AiFlowDraftEdge[]
}

export interface AiCustomNodeDraft {
  name: string
  description?: string
  prompt: string
  color?: string
}

export interface AiAssistResult {
  ok: boolean
  /** 去掉 JSON 指令后的对话正文（Markdown） */
  reply: string
  flow?: AiFlowDraft
  node?: AiCustomNodeDraft
  model?: string
  error?: string
}

export interface AiApi {
  assist(input: AiAssistInput): Promise<AiAssistResult>
}

export interface CustomNodesApi {
  list(): Promise<CustomFlowNode[]>
  save(input: CustomNodeInput): Promise<CustomFlowNode>
  remove(id: string): Promise<{ ok: boolean }>
}

export interface ModelConfigStored {
  tripoApiKey: string
  meshyApiKey: string
  defaultImportDir: string
  autoDetectSource: boolean
}

export interface ModelExportResult {
  ok: boolean
  canceled?: boolean
  /** 导出文件路径 */
  path?: string
  /** 导出后自动登记进模型库的新资产 */
  asset?: ModelAsset
  bytes?: number
  message?: string
}

export interface ModelApi {
  list(query?: ModelQuery): Promise<ModelAsset[]>
  summary(): Promise<ModelSummary>
  /**
   * 导入模型：不传 paths 时打开系统文件选择框（支持多选）；
   * 传了 paths 则直接按这些路径入库（供拖拽导入 / 自动化验收使用）。
   */
  import(paths?: string[]): Promise<ModelImportResult>
  update(id: string, input: ModelInput): Promise<ModelAsset>
  remove(id: string): Promise<{ ok: boolean }>
  /** 读取模型文件字节（预览 / 实验台用），只读、不落盘 */
  readFile(id: string): Promise<Uint8Array>
  /** 在系统文件管理器中定位该模型 */
  reveal(id: string): Promise<void>
  /** 保存部件分组 */
  saveGroup(modelId: string, name: string, partKeys: string[]): Promise<ModelPartGroup>
  removeGroup(modelId: string, groupId: string): Promise<{ ok: boolean }>
  /** 保存一帧精修后的动作，绑定到模型 */
  saveAction(modelId: string, input: ModelActionInput): Promise<ModelAction>
  removeAction(modelId: string, actionId: string): Promise<{ ok: boolean }>
  /** 保存部件备注（空字符串 = 清除），返回该模型最新的备注表 */
  setPartNote(modelId: string, partKey: string, note: string): Promise<Record<string, string>>
  /** 选择并读取外部动作文件（.fbx / .glb / .gltf） */
  pickActionFiles(): Promise<ActionAssetFile[]>
  /** 保存/清除烘焙的绑定姿态（null = 恢复原始绑定姿态） */
  saveBindPose(modelId: string, pose: ModelBonePose[] | null): Promise<ModelAsset>
  /**
   * 导出一组部件为 glb 文件，并自动登记进模型库。
   * 不传 targetPath 时弹保存对话框（自动化测试可直接给路径）。
   */
  exportGroup(payload: {
    modelId: string
    name: string
    bytes: Uint8Array
    targetPath?: string
  }): Promise<ModelExportResult>
}

/** 密钥连通性检测结果 */
export interface ApiKeyTestResult {
  ok: boolean
  /** HTTP 状态码；网络层失败为 0 */
  status: number
  /** 可直接展示的结论，例如「可用 · 余额 1000」 */
  message: string
  latencyMs: number
  /** 远端返回的额度等附加信息 */
  detail?: string
}

export interface ModelConfigApi {
  get(): Promise<ModelConfigView>
  save(patch: ModelConfigPatch): Promise<ModelConfigView>
  pickImportDir(): Promise<string | null>
  /**
   * 检测 API Key 是否可用。
   * 传 apiKey 时测这次输入的值（还没保存也行），不传则测已保存的密钥。
   */
  test(tool: 'tripo' | 'meshy', apiKey?: string): Promise<ApiKeyTestResult>
}

/* ------------------------------- 本地大模型 ------------------------------- */

/** 本地模型存储路径配置（落库） */
export interface LocalModelConfigStored {
  xiaomiOcr: XiaomiOcrConfig
}

export interface XiaomiOcrConfig {
  /** 模型目录或 model.safetensors 文件路径，留空表示未配置 */
  modelDir: string
  /** 推理设备：auto = 有 CUDA 就用 GPU */
  device: 'auto' | 'cuda' | 'cpu'
  /** 单次识别最多生成多少 token */
  maxNewTokens: number
}

export interface LocalModelConfigPatch {
  xiaomiOcr?: Partial<XiaomiOcrConfig>
}

/** 模型目录里的单个文件检查结果 */
export interface LocalModelFileState {
  name: string
  required: boolean
  present: boolean
  bytes: number
  /** 缺失文件的补救说明 */
  hint?: string
}

/** 内置 Python 运行时里推理依赖的状态 */
export interface LocalModelEnv {
  pythonVersion: string
  torch: string
  transformers: string
  torchvision: string
  pillow: string
  /** torch 是否探测到 CUDA */
  cudaAvailable: boolean
  cudaDevice: string
  cudaVersion: string
  /** 本次实际会用的设备与精度 */
  device: string
  dtype: string
  missing: string[]
  error?: string
}

/** 模型在 Python 进程里的加载状态 */
export interface XiaomiOcrRuntime {
  state: 'idle' | 'loading' | 'ready' | 'error'
  modelDir: string
  device: string
  dtype: string
  loadedAt: string
  loadSeconds: number
  lastError: string
  requestCount: number
  lastInferMs: number
}

export interface LocalModelPromptPreset {
  key: string
  label: string
  prompt: string
}

export interface XiaomiOcrStatus {
  id: 'xiaomi-ocr'
  name: string
  repo: string
  pageUrl: string
  /** 配置里填的原始路径 */
  configuredPath: string
  /** 解析后的模型目录 */
  modelDir: string
  dirExists: boolean
  weightPath: string
  weightBytes: number
  files: LocalModelFileState[]
  /** 模型文件是否齐全 */
  filesReady: boolean
  /** 文件 + 依赖都就绪才算可用 */
  ready: boolean
  notes: string[]
  presets: LocalModelPromptPreset[]
  env: LocalModelEnv | null
  runtime: XiaomiOcrRuntime
  /** 后端 REST 服务的端口与令牌，用于页面上的 curl 示例 */
  rest: LocalModelRestInfo
  checkedAt: string
}

export interface LocalModelRestInfo {
  baseUrl: string
  token: string
  docsUrl: string
}

export interface XiaomiOcrInferInput {
  /** 本地图片路径（与 imageBase64 二选一） */
  imagePath?: string
  /** dataURL / base64，媒体库或远程图片走这个 */
  imageBase64?: string
  /** preset 与 prompt 二选一，都传时 prompt 优先 */
  preset?: string
  prompt?: string
  maxNewTokens?: number
  /** 图片还没加载时先自动加载模型 */
  autoLoad?: boolean
}

export interface XiaomiOcrInferResult {
  text: string
  preset: string
  prompt: string
  imagePath: string
  imageBytes: number
  device: string
  dtype: string
  modelDir: string
  elapsedMs: number
  promptTokens: number
  outputTokens: number
  maxNewTokens: number
  finishedAt: string
}

export interface LocalModelFillResult {
  ok: boolean
  modelDir: string
  downloaded: string[]
  skipped: string[]
  failed: Array<{ name: string; error: string }>
}

export interface LocalModelImagePickResult {
  ok: boolean
  canceled?: boolean
  path?: string
  name?: string
  /** 预览用 dataURL（不落盘） */
  dataUrl?: string
  bytes?: number
  error?: string
}

export interface LocalModelApi {
  config(): Promise<LocalModelConfigStored>
  saveConfig(patch: LocalModelConfigPatch): Promise<LocalModelConfigStored>
  /** 选择模型目录（只返回路径，不写入配置） */
  pickModelDir(): Promise<string | null>
  /** 选择一张图片并返回预览 dataURL */
  pickImage(): Promise<LocalModelImagePickResult>
  /** 读取模型文件状态 + 依赖状态（deep=true 时会 import torch 探测 GPU，较慢） */
  status(deep?: boolean): Promise<XiaomiOcrStatus>
  /** 把模型加载进内置 Python 进程（首次会慢，之后常驻显存） */
  load(): Promise<XiaomiOcrStatus>
  unload(): Promise<XiaomiOcrStatus>
  /** 从 ModelScope 补齐 config.json / tokenizer 等小文件 */
  fillFiles(): Promise<LocalModelFillResult>
  infer(input: XiaomiOcrInferInput): Promise<XiaomiOcrInferResult>
}

/* ---------------------------------- API ---------------------------------- */

export interface SettingsApi {
  get(): Promise<AppSettings>
  save(patch: Partial<AppSettings>): Promise<AppSettings>
  reset(): Promise<AppSettings>
  export(): Promise<{ ok: boolean; file?: string; canceled?: boolean }>
  import(): Promise<{ ok: boolean; canceled?: boolean; settings?: AppSettings }>
}

export interface SystemApi {
  info(): Promise<AppSystemInfo>
  openPath(target: 'userData' | 'logs' | 'data' | 'models'): Promise<void>
  pickDirectory(): Promise<string | null>
  pickModelDirectory(): Promise<string | null>
  cacheSize(): Promise<number>
  clearCache(): Promise<number>
  backupNow(): Promise<BackupResult>
  checkUpdate(): Promise<UpdateCheckResult>
}

export interface WindowApi {
  minimize(): void
  toggleMaximize(): void
  close(): void
  isMaximized(): Promise<boolean>
  /** 切换系统全屏（F11 那种真全屏，不含应用内布局） */
  toggleFullscreen(): Promise<boolean>
  isFullscreen(): Promise<boolean>
  /**
   * 同步 Windows 原生窗口按钮覆盖层（titleBarOverlay）的配色。
   * color 要等于自绘标题栏右端的纯色，否则右上角会出现一块不同颜色的矩形。
   */
  setTitlebar(options: { color: string; symbolColor: string }): void
}

export interface ResourceApi {
  list(query: ResourceQuery): Promise<PagedResult<ResourceItem>>
  summary(): Promise<ResourceSummary>
  create(input: ResourceInput): Promise<ResourceItem>
  update(id: string, input: Partial<ResourceInput>): Promise<ResourceItem>
  remove(id: string): Promise<{ ok: boolean }>
  categories(): Promise<string[]>
}

export interface PythonApi {
  status(): Promise<PythonStatus>
  runtime(): Promise<PythonRuntimeInfo>
  restart(): Promise<PythonRuntimeInfo>
}

export interface ComfyApi {
  status(): Promise<ComfyStatus>
  workflows(category?: WorkflowCategory): Promise<ComfyWorkflow[]>
  parseFile(filePath?: string): Promise<ComfyParseResult>
  uploadWorkflow(payload: {
    fileName: string
    name: string
    category: WorkflowCategory
    graph: Record<string, unknown>
    description?: string
    tags?: string[]
    runnable: boolean
    format: string
  }): Promise<ComfyWorkflow>
  removeWorkflow(id: string): Promise<{ ok: boolean }>
  run(request: ComfyRunRequest): Promise<{ jobId: string }>
  jobs(category?: WorkflowCategory): Promise<ComfyJob[]>
  job(jobId: string): Promise<ComfyJob | null>
  cancel(jobId: string): Promise<{ ok: boolean }>
  uploadImage(): Promise<{ ok: boolean; canceled?: boolean; name?: string }>
  /** 把媒体库（ComfyUI output）里的图片复制到 input，作为参考图 */
  uploadOutput(filename: string, subfolder: string): Promise<{ ok: boolean; name?: string }>
  /** 把本地文件上传到 ComfyUI input（流程节点入参） */
  uploadPath(path: string): Promise<{ ok: boolean; name?: string; error?: string }>
  /** 下载远程图片并上传到 ComfyUI input（流程节点入参） */
  uploadUrl(url: string): Promise<{ ok: boolean; name?: string; error?: string }>
  /** 列出 ComfyUI 输出目录里的文件（PSD 等） */
  outputFiles(ext?: string, since?: number): Promise<ComfyOutputFileList>
  /** 解析 PSD 图层清单 + 缩略图 */
  psdLayers(filename: string, subfolder: string, thumb?: number): Promise<PsdLayerSheet>
  /** 取 PSD 某个图层的完整图片 */
  psdLayerImage(filename: string, subfolder: string, index: number): Promise<PsdLayerImage>
  output(filename: string, subfolder: string, storage?: string): Promise<ComfyOutputData>
  openComfy(): Promise<void>
}

export interface BridgeApi {
  settings: SettingsApi
  system: SystemApi
  window: WindowApi
  resource: ResourceApi
  model: ModelApi
  modelConfig: ModelConfigApi
  localModel: LocalModelApi
  python: PythonApi
  comfy: ComfyApi
  media: MediaApi
  spineWorkbench: SpineWorkbenchApi
  agent: AgentApi
  gameDev: GameDevApi
  llm: LlmApi
  ai: AiApi
  customNodes: CustomNodesApi
  webhook: WebhookApi
}

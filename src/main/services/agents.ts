import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { app, shell } from 'electron'
import { log } from '../logger'
import { getLlmApiKeyPlain } from './llm'
import { readStoredApiKey } from './dsh-cli'
import { getAgentSettings, saveAgentSettings } from '../store'
import type {
  AgentCommandPreview,
  AgentInfo,
  AgentLaunchResult,
  AgentRunInput,
  AgentRunResult,
  AgentRunSettings,
  AgentSkillInfo,
  AgentSkillRoot,
  AgentSkillsSummary,
  AgentTuning,
  AgentTuningOption
} from '../../shared/types'

/**
 * Agent 管理：检测本机的几个编码 Agent（DeepSeek Harness / Codex / ZCode）
 * - CLI 是否在 PATH 里、版本
 * - 配置目录 / 安装目录是否存在
 * - 进程是否在运行
 * 并支持打开目录、在新终端里启动 CLI
 */

interface AgentDefinition {
  id: string
  name: string
  description: string
  /** CLI 命令名（按优先级） */
  cliNames: string[]
  /** 进程名匹配（小写包含） */
  processPatterns: string[]
  configCandidates: string[]
  installCandidates: string[]
  /** skill 目录候选（CLI 启动时会从这里加载 SKILL.md） */
  skillCandidates: string[]
  launchCommand: string
  docs?: string
}

const HOME = os.homedir()
const LOCALAPPDATA = process.env.LOCALAPPDATA ?? path.join(HOME, 'AppData', 'Local')
const APPDATA = process.env.APPDATA ?? path.join(HOME, 'AppData', 'Roaming')

function homeDir(): string {
  return HOME
}

const DEFINITIONS: AgentDefinition[] = [
  {
    id: 'dsh',
    name: 'DeepSeek Harness',
    description: 'DeepSeek 官方编码 Agent（桌面端 + dsh CLI），当前会话就运行在它里面。',
    cliNames: ['dsh'],
    processPatterns: ['deepseek harness', 'deepseek-harness', 'dsh.exe'],
    configCandidates: [path.join(HOME, '.dsh'), process.env.DSH_PROFILE_DIR ?? ''],
    installCandidates: [
      'D:\\software\\deepseek-harness',
      path.join(LOCALAPPDATA, 'Programs', 'DeepSeek Harness'),
      path.join(APPDATA, 'DeepSeek Harness')
    ],
    skillCandidates: [path.join(HOME, '.dsh', 'skills'), path.join(HOME, '.agents', 'skills')],
    launchCommand: 'dsh'
  },
  {
    id: 'codex',
    name: 'Codex',
    description: 'OpenAI Codex 编码 Agent（Microsoft Store 桌面版 + 内置 codex.exe）。',
    cliNames: ['codex', 'codex.cmd'],
    processPatterns: ['codex.exe', 'codex-windows-sandbox-service', 'codex-computer-use'],
    configCandidates: [path.join(HOME, '.codex'), path.join(APPDATA, 'Codex'), path.join(APPDATA, 'OpenAI')],
    installCandidates: [
      path.join(LOCALAPPDATA, 'Programs', 'codex'),
      path.join(LOCALAPPDATA, 'Programs', 'OpenAI Codex'),
      'C:\\Program Files\\WindowsApps'
    ],
    skillCandidates: [path.join(HOME, '.codex', 'skills'), path.join(HOME, '.agents', 'skills')],
    launchCommand: 'codex'
  },
  {
    id: 'claude',
    name: 'Claude Code',
    description: 'Anthropic 的终端编码 Agent（Claude Code CLI），支持自定义 Anthropic 兼容端点。',
    cliNames: ['claude', 'claude.cmd'],
    processPatterns: ['claude.exe', 'claude-code'],
    configCandidates: [path.join(HOME, '.claude'), path.join(HOME, '.config', 'claude')],
    installCandidates: [
      path.join(LOCALAPPDATA, 'Programs', 'claude'),
      path.join(HOME, '.local', 'bin'),
      path.join(APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code')
    ],
    skillCandidates: [path.join(HOME, '.claude', 'skills')],
    launchCommand: 'claude'
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    description: '开源的终端编码 Agent（SST opencode），支持多模型与本地服务。',
    cliNames: ['opencode', 'opencode.cmd'],
    processPatterns: ['opencode.exe', 'opencode'],
    configCandidates: [
      path.join(HOME, '.config', 'opencode'),
      path.join(HOME, '.opencode'),
      path.join(APPDATA, 'opencode'),
      path.join(LOCALAPPDATA, 'opencode')
    ],
    installCandidates: [
      path.join(LOCALAPPDATA, 'Programs', 'opencode'),
      path.join(APPDATA, 'npm', 'node_modules', 'opencode-ai'),
      path.join(HOME, '.bun', 'install', 'global', 'node_modules', 'opencode-ai'),
      'D:\\software\\opencode'
    ],
    skillCandidates: [
      path.join(HOME, '.config', 'opencode', 'skills'),
      path.join(HOME, '.opencode', 'skills')
    ],
    launchCommand: 'opencode'
  },
  {
    id: 'zcode',
    name: 'ZCode',
    description: '智谱 ZCode 编码 Agent（本地 CLI / 编辑器）。',
    cliNames: ['zcode', 'zcode.cmd'],
    processPatterns: ['zcode.exe', 'zcode'],
    configCandidates: [path.join(HOME, '.zcode'), path.join(APPDATA, 'zcode'), path.join(APPDATA, 'ZCode')],
    installCandidates: [
      path.join(LOCALAPPDATA, 'Programs', 'zcode'),
      path.join(LOCALAPPDATA, 'Programs', 'ZCode'),
      'D:\\software\\zcode',
      'D:\\software\\ZCode'
    ],
    skillCandidates: [path.join(HOME, '.zcode', 'skills')],
    launchCommand: 'zcode'
  }
]

function pathDirectories(): string[] {
  return (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((item) => item.trim().replace(/^"|"$/g, ''))
    .filter(Boolean)
}

function findOnPath(names: string[]): { command: string; path: string } | null {
  const dirs = pathDirectories()
  const extensions = process.platform === 'win32' ? ['.cmd', '.exe', '.ps1', '.bat', ''] : ['']
  for (const name of names) {
    for (const dir of dirs) {
      for (const extension of extensions) {
        const candidate = path.join(dir, name + extension)
        try {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return { command: name, path: candidate }
          }
        } catch {
          continue
        }
      }
    }
  }
  return null
}

function powershellPath(): string {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  const candidate = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return fs.existsSync(candidate) ? candidate : 'powershell'
}

function probeVersion(cliPath: string): Promise<string> {
  return new Promise((resolve) => {
    const lower = cliPath.toLowerCase()
    const isPowerShell = lower.endsWith('.ps1')
    const isBatch = lower.endsWith('.cmd') || lower.endsWith('.bat')
    let file = cliPath
    let args = ['--version']
    if (isPowerShell) {
      file = powershellPath()
      args = ['-NoProfile', '-Command', `& "${cliPath}" --version`]
    } else if (isBatch) {
      file = process.env.ComSpec ?? 'cmd.exe'
      args = ['/c', cliPath, '--version']
    }
    execFile(
      file,
      args,
      { windowsHide: true, timeout: 6000 },
      (error, stdout, stderr) => {
        const output = `${stdout ?? ''}${stderr ?? ''}`
        const line = output
          .split(/\r?\n/)
          .map((item) => item.trim())
          .filter(Boolean)
          .find((item) => /\d+\.\d+/.test(item))
        if (line) {
          resolve(line.slice(0, 80))
          return
        }
        if (error) log('warn', 'Agent 版本探测失败', `${cliPath}：${error.message}`)
        resolve(error ? '' : output.trim().slice(0, 80))
      }
    )
  })
}

function runningProcesses(): Promise<Array<{ pid: number; name: string }>> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve([])
      return
    }
    execFile('tasklist.exe', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 8000 }, (error, stdout) => {
      if (error || !stdout) {
        resolve([])
        return
      }
      const rows: Array<{ pid: number; name: string }> = []
      for (const line of stdout.split(/\r?\n/)) {
        const parts = line.match(/"([^"]*)","([^"]*)","([^"]*)"/)
        if (!parts) continue
        const name = parts[1]
        const pid = Number(parts[2])
        if (name && Number.isFinite(pid)) rows.push({ pid, name })
      }
      resolve(rows)
    })
  })
}

function findFirstExisting(candidates: string[]): { path: string; exists: boolean }[] {
  const results: Array<{ path: string; exists: boolean }> = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    let exists = false
    try {
      exists = fs.existsSync(candidate)
    } catch {
      exists = false
    }
    results.push({ path: candidate, exists })
  }
  return results
}

/* ---------------------------- 模型 / 档位（运行参数） ---------------------------- */

const EFFORTS_STANDARD: AgentTuningOption[] = [
  { value: 'low', label: '低 · 快，省 token' },
  { value: 'medium', label: '中 · 默认' },
  { value: 'high', label: '高 · 推理更细' }
]

const EFFORTS_CLAUDE: AgentTuningOption[] = [
  ...EFFORTS_STANDARD,
  { value: 'xhigh', label: '极高' },
  { value: 'max', label: '最大 · 最慢最稳' }
]

/** OpenCode 的档位就是模型后面 `#variant`，名字与它自己 TUI 里一致 */
const EFFORTS_OPENCODE: AgentTuningOption[] = [
  { value: 'low', label: 'Low · 低' },
  { value: 'medium', label: 'Medium · 中' },
  { value: 'high', label: 'High · 高' },
  { value: 'xhigh', label: 'Xhigh · 极高' },
  { value: 'max', label: 'Max · 最大' }
]

/** 各 CLI 的常见模型候选；真正的「默认值」从它自己的配置里读 */
const MODEL_PRESETS: Record<string, string[]> = {
  codex: ['gpt-5.1-codex-max', 'gpt-5.1-codex', 'gpt-5.1', 'gpt-5-codex', 'deepseek-flash'],
  claude: [
    'deepseek-v4-flash',
    'deepseek-v4-pro',
    'deepseek-v4-flash-vision-exp',
    'opus',
    'sonnet',
    'haiku'
  ],
  opencode: [
    'opencode/claude-opus-5-5',
    'opencode/claude-sonnet-5-5',
    'opencode/claude-haiku-5-5',
    'opencode/gpt-6-luna',
    'opencode/gpt-6-astra',
    'opencode/deepseek-v4-pro',
    'opencode/gemini-4-neon',
    'opencode/glm-5.3'
  ],
  dsh: [],
  zcode: []
}

/** Claude Code 的可用渠道：cli = 用它自己 settings.json 里的配置 */
const CLAUDE_PROVIDERS: AgentTuningOption[] = [
  { value: 'cli', label: 'CLI 默认（~/.claude/settings.json）' },
  { value: 'deepseek', label: 'DeepSeek（Anthropic 兼容端点）' }
]

const CLAUDE_DEEPSEEK_BASE = 'https://api.deepseek.com/anthropic'

/**
 * Claude Code 走 DeepSeek 渠道：
 * Claude Code 会把 ~/.claude/settings.json 里的 env 覆盖到进程环境，直接设环境变量没用，
 * 所以写成一份临时 settings 文件，用 `--settings <file>` 加载（优先级高于用户配置，且不改用户的文件）。
 * Key 复用本机已有的 DeepSeek 凭据：本应用 LLM 配置 > dsh 凭据文件。
 */
function claudeDeepSeekArgs(settings: AgentRunSettings): { args: string[]; note: string } {
  if (settings.provider !== 'deepseek') return { args: [], note: '' }
  const model = settings.model.trim() || 'deepseek-v4-flash'
  const key = getLlmApiKeyPlain() || readStoredApiKey()
  const dir = path.join(app.getPath('userData'), 'agent-settings')
  const file = path.join(dir, 'claude-deepseek.json')
  const payload = {
    env: {
      ANTHROPIC_BASE_URL: CLAUDE_DEEPSEEK_BASE,
      ANTHROPIC_MODEL: model,
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'deepseek-v4-flash-vision-exp',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-v4-pro',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      ...(key ? { ANTHROPIC_AUTH_TOKEN: key } : {})
    }
  }
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf-8')
  } catch (error) {
    log('warn', '写入 Claude Code 渠道配置失败', (error as Error).message)
  }
  return {
    args: ['--settings', file],
    note:
      `渠道 DeepSeek：${CLAUDE_DEEPSEEK_BASE} · ANTHROPIC_MODEL=${model} · ` +
      (key ? 'Key 已就绪' : '未找到 DeepSeek Key，可能无法认证')
  }
}

function readTextFile(file: string): string {
  try {
    return fs.readFileSync(file, 'utf-8')
  } catch {
    return ''
  }
}

/** 从各 CLI 自己的配置里读默认模型，放到下拉第一项 */
function detectConfiguredModel(id: string): string {
  if (id === 'codex') {
    const text = readTextFile(path.join(HOME, '.codex', 'config.toml'))
    return /^\s*model\s*=\s*"([^"]+)"/m.exec(text)?.[1] ?? ''
  }
  if (id === 'claude') {
    try {
      const parsed = JSON.parse(readTextFile(path.join(HOME, '.claude', 'settings.json'))) as {
        model?: string
        env?: Record<string, string>
      }
      return String(parsed.env?.ANTHROPIC_MODEL ?? parsed.model ?? '')
    } catch {
      return ''
    }
  }
  if (id === 'opencode') {
    try {
      const parsed = JSON.parse(
        readTextFile(path.join(HOME, '.config', 'opencode', 'opencode.json'))
      ) as { model?: string }
      return String(parsed.model ?? '')
    } catch {
      return ''
    }
  }
  return ''
}

function agentTuning(id: string): AgentTuning {
  const detectedModel = detectConfiguredModel(id)
  const models: AgentTuningOption[] = []
  if (detectedModel) {
    models.push({ value: detectedModel, label: `${detectedModel}（CLI 当前配置）` })
  }
  for (const preset of MODEL_PRESETS[id] ?? []) {
    if (preset === detectedModel) continue
    models.push({ value: preset, label: preset })
  }
  switch (id) {
    case 'codex':
      return {
        modelSupported: true,
        effortSupported: true,
        providerSupported: false,
        providers: [],
        models,
        efforts: EFFORTS_STANDARD,
        detectedModel,
        hint: '启动参数：-m <模型> -c model_reasoning_effort=<档位>'
      }
    case 'claude':
      return {
        modelSupported: true,
        effortSupported: true,
        providerSupported: true,
        providers: CLAUDE_PROVIDERS,
        models,
        efforts: EFFORTS_CLAUDE,
        detectedModel,
        hint: '启动参数：--model <模型> --effort <档位>；选 DeepSeek 渠道会用 --settings 临时文件切端点（不改 ~/.claude/settings.json）'
      }
    case 'opencode':
      return {
        modelSupported: true,
        effortSupported: true,
        providerSupported: false,
        providers: [],
        models,
        efforts: EFFORTS_OPENCODE,
        detectedModel,
        hint: 'TUI 里用 /models 选择；这里的设置用于后台任务（opencode run），档位以 #low 追加'
      }
    case 'dsh':
      return {
        modelSupported: false,
        effortSupported: false,
        providerSupported: false,
        providers: [],
        models,
        efforts: [],
        detectedModel,
        hint: 'dsh 不提供 -m 参数，模型由 profile / 配置决定'
      }
    default:
      return {
        modelSupported: false,
        effortSupported: false,
        providerSupported: false,
        providers: [],
        models,
        efforts: [],
        detectedModel,
        hint: '该 CLI 未提供模型 / 档位参数'
      }
  }
}

/**
 * 把设置翻译成 CLI 参数（各 Agent 的 flag 不同，集中在这里维护）。
 * mode='interactive' 是 TUI 启动，mode='exec' 是一次性后台任务：
 * OpenCode 的 TUI 不接受 --model（会直接打印帮助退出），只有 run 子命令支持。
 */
function buildAgentArgs(
  id: string,
  settings: AgentRunSettings,
  mode: 'interactive' | 'exec'
): string[] {
  const model = (settings.model ?? '').trim()
  const effort = (settings.effort ?? '').trim()
  switch (id) {
    case 'codex': {
      const args: string[] = []
      if (model) args.push('-m', model)
      if (effort) args.push('-c', `model_reasoning_effort=${effort}`)
      return args
    }
    case 'claude': {
      const args: string[] = []
      if (model) args.push('--model', model)
      if (effort) args.push('--effort', effort)
      return args
    }
    case 'opencode': {
      if (mode !== 'exec' || !model) return []
      // OpenCode 的档位写在模型里：provider/model#variant
      const [base, inlineVariant] = model.split('#')
      const variant = effort || inlineVariant || ''
      return ['--model', variant ? `${base}#${variant}` : base]
    }
    default:
      return []
  }
}

function settingOf(id: string): AgentRunSettings {
  return getAgentSettings()[id] ?? { provider: '', model: '', effort: '' }
}

function quoteArg(value: string): string {
  return /[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value
}

/** 页面展示 / 复制用：交互式启动命令 + 后台任务命令 + 渠道说明 */
export function previewAgentCommand(id: string): AgentCommandPreview {
  const definition = DEFINITIONS.find((item) => item.id === id)
  if (!definition) return { launch: '', exec: '', note: '' }
  const settings = settingOf(id)
  const channel = id === 'claude' ? claudeDeepSeekArgs(settings) : { args: [] as string[], note: '' }
  const launchArgs = [...channel.args, ...buildAgentArgs(id, settings, 'interactive')]
  const execArgs = [
    ...(RUN_ARGS[id] ?? []),
    ...channel.args,
    ...buildAgentArgs(id, settings, 'exec')
  ]
  return {
    launch: [definition.launchCommand, ...launchArgs.map(quoteArg)].join(' '),
    exec: [definition.launchCommand, ...execArgs.map(quoteArg)].join(' ') + ' "<prompt>"',
    note: channel.note
  }
}

export function listAgentSettings(): Record<string, AgentRunSettings> {
  return getAgentSettings()
}

export function updateAgentSettings(
  id: string,
  settings: AgentRunSettings
): Record<string, AgentRunSettings> {
  log('info', 'Agent 运行设置', `${id} → model=${settings.model || '(默认)'} effort=${settings.effort || '(默认)'}`)
  return saveAgentSettings(id, settings)
}

export async function listAgents(): Promise<AgentInfo[]> {
  const processes = await runningProcesses()
  const list: AgentInfo[] = []
  for (const definition of DEFINITIONS) {
    const cli = findOnPath(definition.cliNames)
    const version = cli ? await probeVersion(cli.path) : ''
    const matched = processes.filter((item) =>
      definition.processPatterns.some((pattern) => item.name.toLowerCase().includes(pattern))
    )
    list.push({
      id: definition.id,
      name: definition.name,
      description: definition.description,
      launchCommand: definition.launchCommand,
      cli: definition.cliNames.map((command) => ({
        command,
        found: Boolean(cli && cli.command === command),
        path: cli && cli.command === command ? cli.path : '',
        version: cli && cli.command === command ? version : ''
      })),
      dirs: {
        config: findFirstExisting(definition.configCandidates),
        install: findFirstExisting(definition.installCandidates)
      },
      process: {
        running: matched.length > 0,
        pids: matched.map((item) => item.pid),
        names: [...new Set(matched.map((item) => item.name))]
      },
      tuning: agentTuning(definition.id)
    })
  }
  return list
}

/* ------------------------------- Skills ---------------------------------- */

/** 解析 SKILL.md 的 YAML frontmatter（只取 name / description，支持 > 与 | 折行） */
function parseSkillFrontmatter(text: string): { name: string; description: string } | null {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const match = /^---\n([\s\S]*?)\n---/.exec(normalized)
  if (!match) return null
  const result = { name: '', description: '' }
  const lines = match[1].split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[index])
    if (!kv) continue
    const key = kv[1]
    let value = kv[2].trim()
    if (/^[>|][+-]?$/.test(value)) {
      const parts: string[] = []
      for (let next = index + 1; next < lines.length; next += 1) {
        if (!lines[next].trim()) break
        if (!/^\s+/.test(lines[next])) break
        parts.push(lines[next].trim())
        index = next
      }
      value = parts.join(' ')
    } else {
      value = value.replace(/^["']|["']$/g, '')
    }
    if (key === 'name' && !result.name) result.name = value
    if (key === 'description' && !result.description) result.description = value
  }
  return result
}

function readSkillDir(dir: string, folderName: string): AgentSkillInfo {
  const entry = path.join(dir, 'SKILL.md')
  const base: AgentSkillInfo = {
    id: folderName,
    name: folderName,
    description: '',
    dir,
    entry: '',
    valid: false
  }
  let exists = false
  try {
    exists = fs.existsSync(entry)
  } catch {
    exists = false
  }
  if (!exists) return { ...base, error: '缺少 SKILL.md' }
  try {
    const text = fs.readFileSync(entry, 'utf-8').slice(0, 8000)
    const frontmatter = parseSkillFrontmatter(text)
    if (!frontmatter) {
      return { ...base, entry, error: '缺少 YAML frontmatter（--- ... ---），CLI 加载会报错' }
    }
    return {
      ...base,
      entry,
      valid: true,
      name: frontmatter.name || folderName,
      description: frontmatter.description
    }
  } catch (error) {
    return { ...base, entry, error: (error as Error).message }
  }
}

/** 扫描该 Agent 的 skills 目录：只读，不启停、不修改 */
export async function listAgentSkills(agentId: string): Promise<AgentSkillsSummary> {
  const definition = DEFINITIONS.find((item) => item.id === agentId)
  if (!definition) throw new Error(`未知 Agent：${agentId}`)

  const roots: AgentSkillRoot[] = definition.skillCandidates.map((dir) => {
    let exists = false
    try {
      exists = fs.existsSync(dir) && fs.statSync(dir).isDirectory()
    } catch {
      exists = false
    }
    return { path: dir, exists, count: 0 }
  })

  const skills: AgentSkillInfo[] = []
  const seen = new Set<string>()
  for (const root of roots) {
    if (!root.exists) continue
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(root.path, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const dir = path.join(root.path, entry.name)
      // 很多 skill 是用 junction / 符号链接挂进来的（cc-switch、bailian 安装器都这么干），
      // Dirent.isDirectory() 对链接返回 false，必须 statSync 跟进去判断
      let stats: fs.Stats
      try {
        stats = fs.statSync(dir)
      } catch {
        continue
      }
      if (!stats.isDirectory()) continue
      // 去重按真实路径：同一份 skill 被链到多个目录时只算一次
      let key = dir.toLowerCase()
      try {
        key = fs.realpathSync(dir).toLowerCase()
      } catch {
        /* 链接失效时退回路径本身 */
      }
      if (seen.has(key)) continue
      seen.add(key)
      skills.push(readSkillDir(dir, entry.name))
      root.count += 1
    }
  }

  skills.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  const validCount = skills.filter((item) => item.valid).length
  return {
    agentId,
    roots,
    skills,
    validCount,
    invalidCount: skills.length - validCount,
    scannedAt: new Date().toISOString()
  }
}

export async function openAgentDir(target: string): Promise<{ ok: boolean; message?: string }> {
  if (!target) return { ok: false, message: '路径为空' }
  try {
    if (!fs.existsSync(target)) return { ok: false, message: `路径不存在：${target}` }
    const error = await shell.openPath(target)
    return error ? { ok: false, message: error } : { ok: true }
  } catch (error) {
    return { ok: false, message: (error as Error).message }
  }
}

/** 各 Agent 的非交互执行参数（一次任务、打印结果、退出） */
const RUN_ARGS: Record<string, string[]> = {
  dsh: ['headless'],
  codex: ['exec'],
  claude: ['-p'],
  opencode: ['run'],
  zcode: ['-p']
}

/**
 * 真正调用 Agent CLI 执行任务（非交互：一次性任务，输出文本后退出）
 * 通过 PowerShell 传参，避免中文 / 空格 / 引号在 cmd 下被拆坏；prompt 用 base64 传输。
 */
/** dsh 优先使用桌面版自带的新版 CLI（与桌面会话格式一致），否则回退 PATH 里的 dsh */
function resolveDshLauncher(): { file: string; prefixArgs: string[]; bundled: boolean } | null {
  const exe = process.env.DSH_NODE_EXECUTABLE
  const installDir = process.env.DSH_INSTALL_DIR
  if (exe && installDir) {
    const bin = path.join(installDir, 'lib', 'bin.js')
    try {
      if (fs.existsSync(exe) && fs.existsSync(bin)) {
        return { file: exe, prefixArgs: [bin], bundled: true }
      }
    } catch {
      /* 忽略 asar 探测失败 */
    }
  }
  const cli = findOnPath(DEFINITIONS.find((item) => item.id === 'dsh')?.cliNames ?? ['dsh'])
  return cli ? { file: cli.path, prefixArgs: [], bundled: false } : null
}

/**
 * 通过 ACP（Agent Client Protocol）驱动桌面版自带的 dsh 运行时执行任务
 * - 用 Electron 以 node 模式运行 app.asar 内的新版 dsh CLI（与桌面会话同一套账号凭据）
 * - initialize → session/new → session/prompt，实时收集 agent_message_chunk
 */
function runDshAcp(
  prompt: string,
  cwd: string,
  timeoutMs: number,
  exe: string,
  bin: string
): Promise<AgentRunResult> {
  const startedAt = Date.now()
  return new Promise((resolve) => {
    const child = spawn(exe, [bin, '--profile', 'acp'], {
      cwd,
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let buffer = ''
    let text = ''
    let sessionId = ''
    let settled = false
    const send = (message: Record<string, unknown>) => {
      try {
        child.stdin.write(JSON.stringify(message) + '\n')
      } catch {
        /* ignore */
      }
    }
    const finish = (ok: boolean, error?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      resolve({
        ok,
        exitCode: ok ? 0 : 1,
        output: text.trim(),
        error,
        command: 'dsh acp (session/new → session/prompt)',
        durationMs: Date.now() - startedAt
      })
    }
    const timer = setTimeout(() => finish(false, 'DSH ACP 执行超时'), timeoutMs)
    const handle = (line: string) => {
      let message: any
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (message.method === 'session/update') {
        const update = message.params?.update
        if (update?.sessionUpdate === 'agent_message_chunk') {
          text += update.content?.text ?? ''
        }
        return
      }
      if (message.id === 1 && message.result) {
        send({
          jsonrpc: '2.0',
          id: 2,
          method: 'session/new',
          params: { cwd, mcpServers: [] }
        })
        return
      }
      if (message.id === 2) {
        if (message.error) {
          finish(false, `DSH 会话创建失败：${message.error.message ?? 'unknown'}`)
          return
        }
        sessionId = message.result?.sessionId ?? ''
        send({
          jsonrpc: '2.0',
          id: 3,
          method: 'session/prompt',
          params: { sessionId, prompt: [{ type: 'text', text: prompt }] }
        })
        return
      }
      if (message.id === 3) {
        if (message.error) {
          finish(false, `DSH 执行失败：${message.error.message ?? 'unknown'}`)
          return
        }
        const stopReason = message.result?.stopReason
        finish(stopReason !== 'error', stopReason === 'error' ? 'stopReason=error' : undefined)
      }
    }
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (line) handle(line)
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim()
      if (line) log('info', 'dsh acp stderr', line.slice(0, 200))
    })
    child.on('error', (error) => finish(false, error.message))
    child.on('close', () => {
      if (!settled) finish(false, 'DSH ACP 进程提前退出')
    })
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } })
  })
}

export function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  const startedAt = Date.now()
  return new Promise((resolve) => {
    const definition = DEFINITIONS.find((item) => item.id === input.agentId)
    if (!definition) {
      resolve({ ok: false, exitCode: null, output: '', error: `未知 Agent：${input.agentId}`, durationMs: 0 })
      return
    }
    const prompt = String(input.prompt ?? '').trim()
    if (!prompt) {
      resolve({ ok: false, exitCode: null, output: '', error: '任务是空的', durationMs: 0 })
      return
    }
    const cli = findOnPath(definition.cliNames)
    const cliPath = cli?.command ?? ''
    const cliFile = cli?.path ?? ''
    if (!cliPath) {
      resolve({
        ok: false,
        exitCode: null,
        output: '',
        error: `没有找到 ${definition.name} 的命令行：请先安装并把 ${definition.cliNames[0]} 加入 PATH`,
        durationMs: 0
      })
      return
    }
    const cwd = String(input.cwd ?? '').trim() || homeDir()
    if (!fs.existsSync(cwd)) {
      resolve({ ok: false, exitCode: null, output: '', error: `工作目录不存在：${cwd}`, durationMs: 0 })
      return
    }
    const launcher =
      definition.id === 'dsh' ? resolveDshLauncher() : { file: cliFile, prefixArgs: [] as string[], bundled: false }
    if (!launcher) {
      resolve({ ok: false, exitCode: null, output: '', error: '没有找到 dsh 命令行', durationMs: 0 })
      return
    }
    const runArgs = [...launcher.prefixArgs, ...(RUN_ARGS[definition.id] ?? ['--help'])]
    const runSettings = settingOf(definition.id)
    // 渠道（Claude Code → DeepSeek）：--settings <临时配置文件>
    if (definition.id === 'claude') {
      runArgs.push(...claudeDeepSeekArgs(runSettings).args)
    }
    // 模型 / 档位：各 CLI 的 flag 不同，统一由 buildAgentArgs 翻译
    runArgs.push(...buildAgentArgs(definition.id, runSettings, 'exec'))
    // dsh：如果本应用运行在某个 DSH 桌面会话里，把任务追加进那个会话（推送给正在运行的桌面会话执行）
    // 只有桌面版自带的新版 CLI 才能读取新版会话事件；PATH 里的旧版会拒绝
    if (definition.id === 'dsh' && launcher.bundled && process.env.DSH_SESSION_ID) {
      runArgs.push('--session-id', process.env.DSH_SESSION_ID)
    }
    if (definition.id === 'dsh' && launcher.bundled) {
      // 桌面版自带新版 dsh：通过 ACP 走账号凭据执行（headless 一次性 runner 无法组合会话 preset）
      const timeoutMs = Math.max(30000, Math.min(1800000, Number(input.timeoutMs) || 600000))
      log('info', 'Agent 执行任务（ACP）', `cwd=${cwd}`)
      void runDshAcp(prompt, cwd, timeoutMs, launcher.file, launcher.prefixArgs[0] ?? '').then(resolve)
      return
    }
    const promptB64 = Buffer.from(prompt, 'utf8').toString('base64')
    // PowerShell 里 `& cmd 'a','b'` 会被当成"一个数组参数"，必须用 @() 数组 + splatting 展开
    const arrayLiteral = runArgs.map((item) => `'${item.replace(/'/g, "''")}'`).join(', ')
    const script = [
      '$OutputEncoding = [System.Text.Encoding]::UTF8',
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      `$prompt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${promptB64}'))`,
      `$argList = @(${arrayLiteral})`,
      `& '${cliFile.replace(/'/g, "''")}' @argList $prompt`,
      'exit $LASTEXITCODE'
    ].join('; ')
    const command = `${cliPath} ${runArgs.join(' ')} "<prompt>"`
    const timeoutMs = Math.max(30000, Math.min(1800000, Number(input.timeoutMs) || 600000))
    log('info', 'Agent 执行任务', `${definition.name} · cwd=${cwd}`)
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { cwd, windowsHide: true, env: process.env }
    )
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      try {
        child.kill()
      } catch {
        /* ignore */
      }
    }, timeoutMs)
    const finish = (exitCode: number | null, extraError?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const output = (stdout + (stderr ? `\n[stderr] ${stderr}` : '')).trim()
      const ok = exitCode === 0 && !extraError
      resolve({
        ok,
        exitCode,
        output: output.slice(-8000),
        error: extraError || (ok ? undefined : `退出码 ${exitCode ?? '超时'}`),
        command,
        durationMs: Date.now() - startedAt
      })
    }
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      if (stdout.length > 200000) stdout = stdout.slice(-120000)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 200000) stderr = stderr.slice(-120000)
    })
    child.on('error', (error) => finish(null, error.message))
    child.on('close', (code) => finish(code))
  })
}

export async function launchAgent(id: string): Promise<AgentLaunchResult> {
  const definition = DEFINITIONS.find((item) => item.id === id)
  if (!definition) return { ok: false, message: `未知 Agent：${id}` }
  const cli = findOnPath(definition.cliNames)
  if (!cli) {
    return { ok: false, message: `没有在 PATH 里找到 ${definition.cliNames[0]}，可在系统终端里手动启动` }
  }
  const settings = settingOf(id)
  const channel = id === 'claude' ? claudeDeepSeekArgs(settings) : { args: [] as string[], note: '' }
  const args = [...channel.args, ...buildAgentArgs(id, settings, 'interactive')]
  const missingKey = Boolean(channel.note.includes('未找到 DeepSeek Key'))
  const argText = args.map((item) => `"${item}"`).join(' ')
  const lowerCli = cli.path.toLowerCase()
  const command = lowerCli.endsWith('.ps1')
    ? `powershell -NoProfile -NoExit -Command & '${cli.path}' ${argText}`.trim()
    : `"${cli.path}" ${argText}`.trim()
  try {
    spawn('cmd.exe', ['/c', 'start', '""', 'cmd.exe', '/k', command], {
      windowsHide: false,
      detached: true,
      stdio: 'ignore',
      env: process.env
    }).unref()
    log(
      'info',
      '启动 Agent CLI',
      `${definition.name} → ${cli.path} ${args.join(' ')}${channel.note ? ` (${channel.note})` : ''}`.trim()
    )
    const channelNote = channel.note ? `（DeepSeek 渠道${missingKey ? '，未找到 Key' : ''}）` : ''
    return {
      ok: true,
      message: args.length
        ? `已在新终端启动：${definition.launchCommand} ${args.join(' ')}${channelNote}`
        : `已在新终端启动：${cli.path}${channelNote}`
    }
  } catch (error) {
    return { ok: false, message: (error as Error).message }
  }
}

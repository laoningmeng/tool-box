import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { shell } from 'electron'
import { log } from '../logger'
import { getLlmApiKeyPlain } from './llm'
import type { AgentInfo, AgentLaunchResult, AgentRunInput, AgentRunResult } from '../../shared/types'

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
    launchCommand: 'codex'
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
      }
    })
  }
  return list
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
  const lowerCli = cli.path.toLowerCase()
  const command = lowerCli.endsWith('.ps1')
    ? `powershell -NoProfile -NoExit -Command & '${cli.path}'`
    : `"${cli.path}"`
  try {
    spawn('cmd.exe', ['/c', 'start', '""', 'cmd.exe', '/k', command], {
      windowsHide: false,
      detached: true,
      stdio: 'ignore'
    }).unref()
    log('info', '启动 Agent CLI', `${definition.name} → ${cli.path}`)
    return { ok: true, message: `已在新终端启动：${cli.path}` }
  } catch (error) {
    return { ok: false, message: (error as Error).message }
  }
}

import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { log } from '../logger'

/**
 * Spine 美术工作台（opencode-assets）作为本地 sidecar 服务：
 * - 源码在 <repo>/spine-workbench，Node/Express 服务 + 已构建好的 React 前端（web/dist）
 * - 主进程负责启动 / 停止 / 健康检查，渲染层用 iframe 打开 http://127.0.0.1:<port>
 * - 用系统 node 启动（PATH 里没有时回退到 Electron 自带的 Node：ELECTRON_RUN_AS_NODE）
 */

const DEFAULT_PORT = 5180
const START_TIMEOUT_MS = 30_000

interface WorkbenchStatus {
  running: boolean
  starting: boolean
  port: number
  url: string
  pid: number | null
  error: string
  logTail: string[]
}

let child: ChildProcess | null = null
let starting = false
let lastError = ''
let logTail: string[] = []

function workbenchDir(): string {
  const candidates = [
    path.join(app.getAppPath(), 'spine-workbench'),
    path.join(process.cwd(), 'spine-workbench'),
    path.join(process.resourcesPath, 'spine-workbench')
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'server', 'index.js'))) return candidate
  }
  return candidates[0]
}

function pushLog(line: string): void {
  const text = line.trimEnd()
  if (!text) return
  logTail.push(text)
  if (logTail.length > 200) logTail = logTail.slice(-200)
  log('info', '[spine-workbench]', text)
}

function readConfigPort(): number {
  try {
    const file = path.join(workbenchDir(), 'workbench.config.json')
    if (!fs.existsSync(file)) return DEFAULT_PORT
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    const port = Number(data.port)
    return Number.isFinite(port) && port > 0 ? port : DEFAULT_PORT
  } catch {
    return DEFAULT_PORT
  }
}

function httpGet(url: string, timeoutMs = 1500): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { timeout: timeoutMs }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => (body += chunk))
      response.on('end', () => resolve(body))
    })
    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', reject)
  })
}

async function isHealthy(port: number): Promise<boolean> {
  try {
    const body = await httpGet(`http://127.0.0.1:${port}/api/status`)
    return body.includes('"comfy"')
  } catch {
    return false
  }
}

function resolveNodeCommand(): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  const env: NodeJS.ProcessEnv = { ...process.env }
  const explicit = process.env.SPINE_WORKBENCH_NODE
  if (explicit && fs.existsSync(explicit)) {
    return { command: explicit, args: [], env }
  }
  // 打包后的 Electron 里 running node 就是 Electron 的可执行文件，需要 RUN_AS_NODE
  return { command: process.execPath, args: [], env: { ...env, ELECTRON_RUN_AS_NODE: '1' } }
}

export async function status(): Promise<WorkbenchStatus> {
  const port = readConfigPort()
  const running = starting ? false : await isHealthy(port)
  return {
    running,
    starting,
    port,
    url: `http://127.0.0.1:${port}/`,
    pid: child?.pid ?? null,
    error: lastError,
    logTail: logTail.slice(-30)
  }
}

export async function start(): Promise<WorkbenchStatus> {
  const port = readConfigPort()
  if (starting) return status()
  if (await isHealthy(port)) {
    lastError = ''
    return status()
  }
  const dir = workbenchDir()
  if (!fs.existsSync(path.join(dir, 'server', 'index.js'))) {
    lastError = `找不到工作台目录：${dir}`
    return status()
  }
  starting = true
  lastError = ''
  logTail = []
  const { command, args, env } = resolveNodeCommand()
  pushLog(`启动工作台：${command} server/index.js（${dir}）`)
  try {
    child = spawn(command, [...args, 'server/index.js'], {
      cwd: dir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    child.stdout?.on('data', (chunk: Buffer) => pushLog(chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => pushLog(chunk.toString('utf8')))
    child.on('exit', (code) => {
      pushLog(`工作台进程退出：${code ?? 'null'}`)
      child = null
    })
    const deadline = Date.now() + START_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (await isHealthy(port)) {
        starting = false
        pushLog(`工作台已就绪：http://127.0.0.1:${port}/`)
        return status()
      }
      if (child === null) {
        starting = false
        lastError = `工作台启动失败（进程已退出）${logTail.slice(-3).join(' / ')}`
        return status()
      }
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
    starting = false
    lastError = `工作台启动超时（${START_TIMEOUT_MS / 1000}s）`
  } catch (error) {
    starting = false
    lastError = `工作台启动失败：${(error as Error).message}`
  }
  return status()
}

export async function stop(): Promise<WorkbenchStatus> {
  if (child) {
    pushLog('停止工作台…')
    child.kill()
    child = null
  } else {
    // 不是本进程起的（比如手动起的服务器），按端口兜底结束
    const port = readConfigPort()
    try {
      const body = await httpGet(`http://127.0.0.1:${port}/api/shutdown`, 1500)
      void body
    } catch {
      /* 没有 shutdown 接口就算了，交给用户手动关 */
    }
  }
  return status()
}

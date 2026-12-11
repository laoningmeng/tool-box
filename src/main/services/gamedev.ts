import type { AgentTask, AgentTaskInput, AgentTaskStatus, GameFlow } from '../../shared/types'
import { getDb, now, persist } from '../store'
import { log } from '../logger'

/** 游戏开发 · 流程引擎：流程 CRUD + 派发给 Agent 的任务 */

export function listGameFlows(): GameFlow[] {
  return [...(getDb().gameFlows ?? [])].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
}

function normalizeFlow(flow: GameFlow): GameFlow {
  const name = String(flow?.name ?? '').trim().slice(0, 60)
  if (!name) throw new Error('流程名不能为空')
  const nodes = (Array.isArray(flow.nodes) ? flow.nodes : [])
    .filter((node) => node && typeof node.id === 'string')
    .map((node) => ({
      id: String(node.id),
      type: node.type,
      title: String(node.title ?? '').slice(0, 80),
      x: Math.round(Number(node.x) || 0),
      y: Math.round(Number(node.y) || 0),
      width: Math.max(140, Math.min(560, Math.round(Number(node.width) || 196))),
      height: Math.max(80, Math.min(420, Math.round(Number(node.height) || 104))),
      config: {
        agentId: node.config?.agentId ? String(node.config.agentId).slice(0, 60) : '',
        agentName: node.config?.agentName ? String(node.config.agentName).slice(0, 60) : '',
        agentCwd: String(node.config?.agentCwd ?? '').slice(0, 1000),
        task: String(node.config?.task ?? '').slice(0, 4000),
        note: String(node.config?.note ?? '').slice(0, 2000),
        expression: String(node.config?.expression ?? '').slice(0, 2000),
        simulatedBranch: (node.config?.simulatedBranch === 'false' ? 'false' : 'true') as 'true' | 'false',
        loopCount: Math.max(1, Math.min(20, Math.round(Number(node.config?.loopCount) || 3))),
        method: String(node.config?.method ?? 'GET').toUpperCase().slice(0, 10),
        url: String(node.config?.url ?? '').slice(0, 2000),
        headers: String(node.config?.headers ?? '').slice(0, 4000),
        body: String(node.config?.body ?? '').slice(0, 8000),
        server: String(node.config?.server ?? '').slice(0, 300),
        tool: String(node.config?.tool ?? '').slice(0, 200),
        args: String(node.config?.args ?? '').slice(0, 4000),
        delayMs: Math.max(0, Math.min(60000, Math.round(Number(node.config?.delayMs) || 500))),
        mode: (node.config?.mode === 'remote' ? 'remote' : 'local') as 'local' | 'remote',
        baseUrl: String(node.config?.baseUrl ?? '').slice(0, 300),
        workflowId: String(node.config?.workflowId ?? '').slice(0, 120),
        workflowName: String(node.config?.workflowName ?? '').slice(0, 120),
        model: String(node.config?.model ?? 'deepseek-chat').slice(0, 80),
        system: String(node.config?.system ?? '').slice(0, 4000),
        temperature: Math.max(0, Math.min(2, Number(node.config?.temperature ?? 0.7) || 0)),
        imageKind: (node.config?.imageKind === 'file' || node.config?.imageKind === 'url'
          ? node.config.imageKind
          : 'media') as 'media' | 'file' | 'url',
        imageRef: String(node.config?.imageRef ?? '').slice(0, 1000),
        imageName: String(node.config?.imageName ?? '').slice(0, 200),
        files: (Array.isArray(node.config?.files) ? node.config.files : [])
          .slice(0, 50)
          .map((file) => ({
            path: String(file?.path ?? '').slice(0, 1000),
            name: String(file?.name ?? '').slice(0, 200),
            size: Math.max(0, Math.round(Number(file?.size) || 0))
          }))
          .filter((file) => file.path),
        targetDir: String(node.config?.targetDir ?? '').slice(0, 1000),
        useUpstreamImages: node.config?.useUpstreamImages !== false,
        videoKind: (node.config?.videoKind === 'file' || node.config?.videoKind === 'url'
          ? node.config.videoKind
          : 'media') as 'media' | 'file' | 'url',
        videoRef: String(node.config?.videoRef ?? '').slice(0, 1000),
        videoName: String(node.config?.videoName ?? '').slice(0, 200),
        videoSaveDir: String(node.config?.videoSaveDir ?? '').slice(0, 1000),
        videoSaveName: String(node.config?.videoSaveName ?? '').slice(0, 200),
        frameStrategy: (['interval', 'fps', 'keyframe', 'count', 'scene'].includes(
          String(node.config?.frameStrategy)
        )
          ? node.config?.frameStrategy
          : 'interval') as 'interval' | 'fps' | 'keyframe' | 'count' | 'scene',
        frameIntervalSec: Math.max(0.05, Math.min(600, Number(node.config?.frameIntervalSec) || 1)),
        frameFps: Math.max(0.01, Math.min(60, Number(node.config?.frameFps) || 1)),
        frameCount: Math.max(1, Math.min(2000, Math.round(Number(node.config?.frameCount) || 12))),
        frameSceneThreshold: Math.max(
          0.05,
          Math.min(0.9, Number(node.config?.frameSceneThreshold) || 0.3)
        ),
        frameOutputDir: String(node.config?.frameOutputDir ?? '').slice(0, 1000),
        framePrefix: String(node.config?.framePrefix ?? 'frame').slice(0, 60),
        frameFormat: (node.config?.frameFormat === 'jpg' ? 'jpg' : 'png') as 'png' | 'jpg',
        frameMaxFrames: Math.max(
          1,
          Math.min(2000, Math.round(Number(node.config?.frameMaxFrames) || 60))
        ),
        frameFilePath: String(node.config?.frameFilePath ?? '').slice(0, 1000),
        batchOutputDir: String(node.config?.batchOutputDir ?? '').slice(0, 1000),
        batchPrefix: String(node.config?.batchPrefix ?? 'result').slice(0, 60),
        batchMaxFrames: Math.max(
          1,
          Math.min(500, Math.round(Number(node.config?.batchMaxFrames) || 30))
        ),
        batchDelayMs: Math.max(0, Math.min(10000, Math.round(Number(node.config?.batchDelayMs) || 300))),
        batchSourceDir: String(node.config?.batchSourceDir ?? '').slice(0, 1000),
        batchTimeoutSec: Math.max(
          10,
          Math.min(1800, Math.round(Number(node.config?.batchTimeoutSec) || 240))
        ),
        imageSaveDir: String(node.config?.imageSaveDir ?? '').slice(0, 1000),
        imageSavePrefix: String(node.config?.imageSavePrefix ?? 'img').slice(0, 60),
        // OCR 节点：任务预设 + 提示词 + 生成上限 + 结果保存
        ocrPreset: (['document', 'text', 'table', 'formula', 'kie'].includes(
          String(node.config?.ocrPreset)
        )
          ? node.config?.ocrPreset
          : 'document') as 'document' | 'text' | 'table' | 'formula' | 'kie',
        ocrPrompt: String(node.config?.ocrPrompt ?? '').slice(0, 2000),
        ocrMaxTokens: Math.max(
          128,
          Math.min(16384, Math.round(Number(node.config?.ocrMaxTokens) || 4096))
        ),
        ocrOutputDir: String(node.config?.ocrOutputDir ?? '').slice(0, 1000),
        ocrOutputPrefix: String(node.config?.ocrOutputPrefix ?? 'ocr').slice(0, 60),
        webhookToken: String(node.config?.webhookToken ?? '').slice(0, 80),
        webhookAutoRun: node.config?.webhookAutoRun !== false,
        subflowId: String(node.config?.subflowId ?? '').slice(0, 120),
        subflowName: String(node.config?.subflowName ?? '').slice(0, 120),
        // 结果预览：来源（上游汇总 / 本地文件）+ 文件路径 + 运行时自动弹窗
        previewSource: (node.config?.previewSource === 'file' ? 'file' : 'upstream') as
          | 'upstream'
          | 'file',
        previewFile: String(node.config?.previewFile ?? '').slice(0, 1000),
        previewAutoOpen: node.config?.previewAutoOpen !== false,
        // 自定义组件：只存组件 id + 显示名，提示词从组件库里取（AI 生成 / 手写共用）
        customId: String(node.config?.customId ?? '').slice(0, 120),
        customName: String(node.config?.customName ?? '').slice(0, 60)
      }
    }))
  const ids = new Set(nodes.map((node) => node.id))
  const edges = (Array.isArray(flow.edges) ? flow.edges : [])
    .filter((edge) => edge && ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to)
    .map((edge) => ({
      id: String(edge.id),
      from: String(edge.from),
      to: String(edge.to),
      fromPort: edge.fromPort ? String(edge.fromPort).slice(0, 20) : 'out',
      toPort: edge.toPort ? String(edge.toPort).slice(0, 20) : 'in'
    }))
  return {
    id: String(flow.id ?? ''),
    name,
    description: String(flow.description ?? '').slice(0, 400),
    nodes,
    edges,
    createdAt: String(flow.createdAt || now()),
    updatedAt: now()
  }
}

export function saveGameFlow(flow: GameFlow): GameFlow {
  const db = getDb()
  const item = normalizeFlow(flow)
  if (!item.id) {
    item.id = `flow_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
    item.createdAt = now()
  }
  const index = db.gameFlows.findIndex((entry) => entry.id === item.id)
  if (index >= 0) {
    // 覆盖前把旧版本存进历史，误覆盖 / 改坏了可以回滚
    const history = db.flowHistory ?? (db.flowHistory = {})
    const list = history[item.id] ?? (history[item.id] = [])
    list.unshift(JSON.parse(JSON.stringify(db.gameFlows[index])) as GameFlow)
    if (list.length > 10) list.length = 10
    db.gameFlows[index] = item
  } else {
    db.gameFlows.unshift(item)
  }
  persist()
  log('info', '保存开发流程', `${item.name}（${item.nodes.length} 节点 / ${item.edges.length} 连线）`)
  return item
}

/** 流程的历史版本（不含当前版本） */
export function listFlowHistory(id: string): GameFlow[] {
  const list = getDb().flowHistory?.[id] ?? []
  return JSON.parse(JSON.stringify(list)) as GameFlow[]
}

/** 把某个历史版本恢复为当前版本（当前版本会先存进历史，便于再次撤销） */
export function restoreFlowVersion(id: string, versionAt: string): GameFlow {
  const db = getDb()
  const snapshot = (db.flowHistory?.[id] ?? []).find((entry) => entry.updatedAt === versionAt)
  if (!snapshot) throw new Error('历史版本不存在')
  const index = db.gameFlows.findIndex((entry) => entry.id === id)
  if (index < 0) throw new Error('流程不存在')
  const history = db.flowHistory ?? (db.flowHistory = {})
  const list = history[id] ?? (history[id] = [])
  list.unshift(JSON.parse(JSON.stringify(db.gameFlows[index])) as GameFlow)
  if (list.length > 10) list.length = 10
  const restored = { ...JSON.parse(JSON.stringify(snapshot)) as GameFlow, updatedAt: now() }
  db.gameFlows[index] = restored
  persist()
  log('info', '恢复流程历史版本', `${restored.name} · ${versionAt}`)
  return restored
}

export function removeGameFlow(id: string): { ok: boolean } {
  const db = getDb()
  const before = db.gameFlows.length
  db.gameFlows = db.gameFlows.filter((item) => item.id !== id)
  if (db.gameFlows.length === before) return { ok: false }
  persist()
  return { ok: true }
}

export function listAgentTasks(): AgentTask[] {
  return [...(getDb().agentTasks ?? [])].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

export function dispatchAgentTask(input: AgentTaskInput): AgentTask {
  const task = String(input?.task ?? '').trim()
  if (!task) throw new Error('任务内容不能为空')
  const agentName = String(input?.agentName ?? '').trim() || String(input?.agentId ?? 'agent')
  const item: AgentTask = {
    id: `atask_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    flowId: String(input.flowId ?? ''),
    flowName: String(input.flowName ?? ''),
    nodeId: String(input.nodeId ?? ''),
    nodeTitle: String(input.nodeTitle ?? ''),
    agentId: String(input.agentId ?? ''),
    agentName,
    task: task.slice(0, 8000),
    status: 'pending',
    createdAt: now()
  }
  getDb().agentTasks.unshift(item)
  if (getDb().agentTasks.length > 500) getDb().agentTasks = getDb().agentTasks.slice(0, 500)
  persist()
  log('info', '派发 Agent 任务', `${agentName} · ${item.nodeTitle || item.task.slice(0, 20)}`)
  return item
}

export function updateAgentTaskStatus(
  id: string,
  status: AgentTaskStatus,
  message?: string
): { ok: boolean } {
  const db = getDb()
  const item = db.agentTasks.find((entry) => entry.id === id)
  if (!item) return { ok: false }
  item.status = status
  if (message !== undefined) item.message = String(message).slice(0, 8000)
  persist()
  return { ok: true }
}

export function removeAgentTask(id: string): { ok: boolean } {
  const db = getDb()
  const before = db.agentTasks.length
  db.agentTasks = db.agentTasks.filter((item) => item.id !== id)
  if (db.agentTasks.length === before) return { ok: false }
  persist()
  return { ok: true }
}
